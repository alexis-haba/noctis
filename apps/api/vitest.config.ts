import { defineConfig } from 'vitest/config';

// Tests de l'API sur une base PostgreSQL dédiée (noctis_api_test, instance de test 55433), recréée à chaque
// exécution : aucune interférence avec les tests de packages/db. Requêtes par injection Fastify (sans réseau).
export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 180_000,
    include: ['test/**/*.test.ts'],
  },
});
