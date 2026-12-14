# ADR 0008 — Migrations SQL d'abord, moteur d'opérations au-dessus du pilote `pg`

**Contexte :** les garanties de NOCTIS (isolation, immuabilité, équilibre du registre, non-négativité, plafonds de droits) doivent tenir même si le code applicatif se trompe. Elles vivent donc dans PostgreSQL : RLS, déclencheurs, contraintes, contraintes différées. Un ORM générateur de migrations ne les exprime pas, ou mal.

**Décision :**
- Les migrations sont des fichiers SQL versionnés (`packages/db/migrations/NNNN_nom.sql`). Ils sont appliqués dans l'ordre, chacun dans sa transaction, par `packages/db/src/migrate.ts`.
- Chaque migration appliquée est enregistrée avec sa somme SHA-256. Une migration modifiée après application est **refusée** : on corrige par une nouvelle migration (exemples : 0007, 0008, 0009, 0010).
- Toute nouvelle table du schéma `club` passe par `club.secure_table()`, qui pose la RLS forcée, la politique, l'interdiction de suppression et les droits. Un contrôle en fin de migration et un méta-test refusent toute table non isolée.
- Le moteur d'opérations (`applyOperation`) utilise directement le pilote `pg`, avec des requêtes paramétrées. Drizzle reste possible plus tard pour les lectures typées de l'API, sans jamais générer de migration.
- Seuls les comptes du registre soumis à « jamais négatif » ont un solde matérialisé et verrouillé (migration 0010). Les autres soldes se calculent à partir des écritures (vue `club.account_balance`).

**Conséquences :**
- les règles critiques sont vérifiées par la base, y compris contre l'administrateur ;
- les tests d'intégration tournent sur un vrai PostgreSQL 18 (pas de base simulée) ;
- le rôle `noctis_migrator` sera créé avec le déploiement ; en local, l'administrateur de l'instance NOCTIS applique les migrations.
