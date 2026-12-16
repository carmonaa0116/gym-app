import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './worker/worker.ts',
      miniflare: {
        compatibilityDate: '2026-12-01',
        d1Databases: ['DB'],
        bindings: { API_KEY: 'clave-de-prueba', TIMEZONE: 'Europe/Madrid' },
      },
    }),
  ],
});
