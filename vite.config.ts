import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { serviceWorker } from './vite-sw.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  // En desarrollo, la API es el Worker local (npm run dev:api)
  server: { proxy: { '/api': 'http://localhost:8787' } },
  build: { target: 'es2022', sourcemap: false },
});
