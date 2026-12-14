# ADR 0007 — HTTPS local pour les essais sur téléphone

**Contexte :** service worker, stockage persistant et installation exigent HTTPS. Les essais sur téléphones réels se font sur le réseau Wi-Fi local (D30).

**Décision :**
- `scripts/certs.mjs` crée une autorité « NOCTIS Dev CA » avec des **contraintes de nom critiques** : localhost, 10/8, 172.16/12, 192.168/16, 127/8 ;
- cette autorité signe un certificat serveur couvrant les adresses IP du poste ;
- les clés restent dans `.local/certs/`, non versionné ;
- aucune modification du magasin de certificats de Windows ;
- les tests automatisés acceptent le certificat par son empreinte SPKI.

**Conséquences :**
- installation manuelle du certificat de l'autorité sur chaque téléphone d'essai ;
- une autorité divulguée ne permettrait pas d'usurper un site public (vérifié : un certificat `example.com` signé par elle est rejeté).
