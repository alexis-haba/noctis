# ADR 0001 — Monorepo et stack

**Contexte :** les règles de calcul doivent être identiques sur le téléphone (hors ligne) et sur le serveur (D25).
**Décision :**
- un dépôt unique pnpm + Turborepo, en TypeScript partout ;
- `packages/domain` est importé tel quel par la PWA (React + Vite) et par l'API (NestJS) ;
- PostgreSQL pour les garanties transactionnelles et la RLS.

**Conséquences :**
- une seule version des règles ;
- les paquets internes sont consommés depuis leurs sources TypeScript (`exports: ./src/index.ts`) ;
- la compilation de l'API (décorateurs NestJS) sera traitée en 0.9.
