import { defineConfig } from 'vitest/config';

// Pruebas del frontend (datos, sync, paridad con el Worker). El e2e va aparte (vitest.e2e.config.ts)
// porque necesita un servidor vacío y estas suites escriben en el suyo.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['./e2e/global-setup.ts', './e2e/web-account.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    setupFiles: ['./e2e/setup-idb.ts'],
  },
});
