# ADR 0009 — API d'identité et point de décision unique des droits

**Contexte :** l'étape 0.9 demande une API NestJS (D25) avec session unique révocable, PIN par appareil, 2FA obligatoire pour la plateforme et limitation des tentatives. L'étape 0.10 demande un contrôle des droits **unique**, réutilisé par l'API et par la synchronisation. Les décisions D32 à D34 ajoutent une mission de remplacement, une clôture exceptionnelle et des accords nominatifs sans PIN d'autrui.

**Décision :**
- **NestJS 12 sur Fastify** (`apps/api`), injection explicite (`@Inject(Token)`) sans dépendre des métadonnées de type. Les décorateurs « legacy » sont activés seulement dans `apps/api`. Les tests passent par l'injection Fastify (aucun port ouvert). L'exécution passe par une compilation `tsc` vers `dist/`, puisque Node ne retire pas les décorateurs. L'API écoute sur **127.0.0.1:3180 en HTTPS** (certificat de développement D30).
- **Jetons opaques**, et non des JWT : un jeton d'accès de 15 minutes et un jeton de rafraîchissement à rotation, tous deux stockés **hachés** (SHA-256) dans `platform.session`. Toute révocation prend effet **à l'appel suivant**, sans liste noire. La réutilisation d'un jeton de rafraîchissement déjà tourné ferme la session.
- **Session unique** : l'ouverture d'une session révoque la précédente, sous verrou consultatif par compte. L'index unique partiel de la migration 0002 sert de dernier rempart.
- **argon2id natif de Node 24** (`crypto.argon2`, m = 19 Mio, t = 2, p = 1, format PHC), sans dépendance native. Il hache les mots de passe et les PIN. Un compte inconnu coûte le même temps de calcul, pour empêcher l'énumération.
- **PIN** : 6 chiffres, propre à un appareil, enregistré dans `device_binding`. Il ne redonne un accès qu'à la session encore active de cet appareil. 5 erreurs le bloquent ; seule une connexion par mot de passe le débloque.
- **Clé d'accord D34** : une clé HMAC de 32 octets, générée à la configuration du PIN et remise une seule fois à l'appareil. Le serveur la conserve chiffrée (AES-256-GCM, clé du serveur hors dépôt). Le code d'accord vaut HMAC(club, opération, droit, responsable, tranche de 10 minutes), sur 6 chiffres. Il se calcule hors ligne et ne vaut que pour une seule opération. La clé d'un responsable présente sur l'appareil du demandeur n'est jamais utilisée.
- **2FA de la plateforme** : TOTP (RFC 6238), secret chiffré, chaque code accepté une seule fois. Sans 2FA, la session est limitée à `mfa_setup`, qui ne permet que de configurer la 2FA.
- **Club actif porté par la session**, jamais par l'URL : `/club/...` pose `app.club_id` à partir de la session, et la RLS fait le reste. Un identifiant d'un autre club donne donc **404**, sans fuite d'existence. L'auteur et l'appareil d'une opération envoyée doivent être ceux de la session.
- **Révocation et retrait (D21)** : une session révoquée avec son appareil, ou un membre retiré, peut encore **envoyer** ses opérations en attente. Le moteur les place en quarantaine (`DEVICE_REVOKED`, `MEMBER_INACTIVE`) ; rien d'autre n'est accessible.
- **Point de décision unique** : `packages/db/src/engine/rights.ts` (`decideFor`) combine le rôle à l'instant de la saisie, les missions en cours (une mission liée à une soirée ne vaut que pour elle), les ajustements bornés et la formule (figée dans la soirée, D22). Il s'appuie sur `permissions.decideEffective` du domaine. Le moteur (`ctx.require`), l'API (`ClubService.require`) et le diagnostic (`rightsReport` / `explain`) l'utilisent tous.
- **Identité hors contexte de club** : deux fonctions `SECURITY DEFINER` étroites (`invitation_find`, `account_memberships`) lisent l'invitation et les clubs d'un compte avant que le club soit connu. L'activation écrit ensuite le membre dans le contexte du club invité.

**Conséquences :**
- chaque requête authentifiée consulte la base, pour un coût négligeable à l'échelle visée ; la révocation est immédiate et testable ;
- un vol de la base ne livre ni jeton, ni PIN, ni clé d'accord, ni secret TOTP en clair ;
- les tests d'API utilisent leur propre base (`noctis_api_test`) et s'exécutent après ceux de `packages/db` : les migrations de deux bases sur la même instance ne doivent pas se croiser sur les rôles communs ;
- les tests ne sont plus mis en cache par turbo : un test d'intégration dépend de la base, pas seulement du code.
