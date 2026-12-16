import { defineConfig } from 'vitest/config';

// Prueba de extremo a extremo en Chrome real, con su propio Worker y su propia base de datos vacía.
export default defineConfig({
  test: {
    include: ['e2e/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['./e2e/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    setupFiles: ['./e2e/setup-idb.ts'],
  },
});
