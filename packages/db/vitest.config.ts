import { defineConfig } from 'vitest/config';

// Tests d'intégration sur le vrai PostgreSQL de test (port 55433) : base recréée, migrée et peuplée une fois.
// Exécution séquentielle des fichiers : une seule soirée en exploitation par établissement (D28).
export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 180_000,
    include: ['test/**/*.test.ts'],
  },
});
