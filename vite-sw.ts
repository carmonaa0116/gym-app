import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

const SW = `const CACHE = 'gym-__VERSION__';
const FILES = __FILES__;

// Instalar: guardar toda la app para abrirla sin red
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

// Activar: borrar versiones antiguas
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gym-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// La API nunca se guarda en caché; la app, siempre desde el móvil
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.match('/').then((hit) => hit || fetch(request)));
    return;
  }
  event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
`;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Genera dist/sw.js con la lista exacta de ficheros de esta versión. */
export function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'gym-service-worker',
    apply: 'build',
    configResolved: (config) => { outDir = config.build.outDir; },
    writeBundle() {
      const files = walk(outDir)
        .map((f) => '/' + relative(outDir, f).replaceAll('\\', '/'))
        .filter((f) => f !== '/sw.js' && !f.endsWith('.map'))
        .sort();
      // Cloudflare redirige /index.html a /, y el navegador se niega a abrir una página redirigida
      // que salga de la caché: se guarda y se busca como '/'
      const cached = files.map((f) => (f === '/index.html' ? '/' : f));
      const version = createHash('sha256')
        .update(SW).update(files.map((f) => f + createHash('sha256').update(readFileSync(join(outDir, f))).digest('hex')).join())
        .digest('hex').slice(0, 10);
      writeFileSync(join(outDir, 'sw.js'), SW.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(cached)));
    },
  };
}
