# Décisions d'architecture (ADR)

| # | Titre | Statut |
|---|---|---|
| [0001](0001-monorepo-stack.md) | Monorepo pnpm/Turborepo, React PWA, NestJS, PostgreSQL | Acceptée |
| [0002](0002-node-24-local.md) | Node 24 local au projet, sans changer le Node global | Acceptée |
| [0003](0003-typescript-6.md) | TypeScript 6.0 plutôt que 7.0 | Acceptée |
| [0004](0004-bases-locales.md) | Bases PostgreSQL propres à NOCTIS, Docker ou binaires locaux | Acceptée |
| [0005](0005-isolation-rls.md) | Isolation par `club_id`, clés composites et RLS forcée | Acceptée |
| [0006](0006-registre-journal.md) | Registre en écritures équilibrées et journal d'opérations idempotent | Acceptée |
| [0007](0007-https-local.md) | HTTPS local par une autorité de développement restreinte | Acceptée |
| [0008](0008-migrations-sql-moteur.md) | Migrations SQL d'abord, moteur d'opérations sur le pilote `pg` | Acceptée |
| [0009](0009-api-identite-droits.md) | API d'identité (jetons opaques, session unique, PIN, 2FA) et point de décision unique des droits | Acceptée |
