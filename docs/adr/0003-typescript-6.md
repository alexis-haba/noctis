# ADR 0003 — TypeScript 6.0

**Contexte :** TypeScript 7.0 (compilateur natif) est disponible, mais typescript-eslint 8 exige une version inférieure à 6.1.
**Décision :** TypeScript ~6.0, avec `erasableSyntaxOnly` (code exécutable directement par Node 24 sans transpilation, pour les scripts et le labo).
**Conséquences :** migration vers TypeScript 7 dès que l'outillage de lint le permettra. L'option `erasableSyntaxOnly` facilite cette migration.
