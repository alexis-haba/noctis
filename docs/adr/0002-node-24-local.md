# ADR 0002 — Node 24 local au projet

**Contexte :**
- le poste utilise Node 20 en global (nvm-windows) pour d'autres projets ;
- Node 20 n'est plus maintenu, et D30 demande de ne pas perturber les autres projets.

**Décision :**
- `devEngines.runtime` (pnpm 10) : pnpm télécharge Node 24 dans le projet et l'utilise pour tous les scripts ;
- le Node global n'est pas modifié ;
- `pnpm env:check` refuse une autre version.

**Conséquences :**
- les commandes passent par `pnpm` (`pnpm verify`, `pnpm db:up`…) ;
- lancer `node` directement utilise Node 20, et la vérification le signale.
