# ADR 0005 — Isolation des établissements

**Contexte :** l'isolation est la première priorité (D24). Le schéma v0.1 la confiait uniquement à l'API.
**Décision :** une défense en trois couches :
1. `club_id` sur chaque table métier, avec des clés étrangères **composites** `(club_id, …)` : une ligne ne peut pas référencer un autre club ;
2. **RLS activée et forcée** sur toutes les tables des clubs, avec un filtre sur `current_setting('app.club_id')` posé par transaction. L'application utilise un rôle sans `BYPASSRLS` ;
3. l'API fixe le club depuis la session et répond « introuvable » hors périmètre.

Le schéma `platform` (comptes, abonnements, audit plateforme) est séparé.

**Conséquences :**
- la suite de tests d'isolation est générée à partir du catalogue PostgreSQL : toute nouvelle table est couverte d'office ;
- les vues consolidées multi-clubs (patron, Pro) passeront par des fonctions dédiées et auditées.
