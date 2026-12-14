# ADR 0004 — Bases de données locales

**Contexte :**
- Docker n'est pas encore installé ;
- les services PostgreSQL 18 (port 5432) et 13 (port 5434) appartiennent à d'autres projets.

**Décision :**
- `scripts/db.mjs` choisit le moteur :
  - **Docker** (projet `noctis`, conteneurs `noctis-*`, volumes `noctis_*`) s'il est disponible ;
  - sinon des **instances dédiées** créées avec les binaires PG 18 dans `.local/pg/` ;
- ports 55432 (développement) et 55433 (test, sans fsync) ;
- écoute sur 127.0.0.1 uniquement ;
- mot de passe généré ;
- paramètres de locale identiques dans les deux moteurs (`builtin C.UTF-8`, fuseau UTC).

**Conséquences :**
- les services existants ne sont jamais touchés ;
- le passage à Docker est automatique dès son installation.
