# gym-app

PWA personal de entrenamiento de fuerza. React + Vite + Tailwind en el móvil, Cloudflare Worker + D1 como copia en la nube.
Fases 1 a 3 hechas; falta el despliegue (Fase 4).

## Probar en local

Necesitas Node 22 o superior. Dos terminales:

```bash
npm install
echo "API_KEY=clave-local" > .dev.vars
npm run db:local        # solo la primera vez
npm run dev:api         # terminal 1: API en http://localhost:8787
npm run dev             # terminal 2: app en http://localhost:5173 (reenvía /api al Worker)
```

Abre `http://localhost:5173`, pulsa el engranaje (arriba a la derecha) y pega `clave-local` en **Ajustes → Clave de acceso**.
Sin clave la app funciona igual: guarda todo en el móvil y sincroniza cuando la pongas.

```bash
npm test                # 68 pruebas del Worker contra el motor real de D1
npm run test:web        # 51 pruebas: datos locales, sincronización y paridad con el Worker
npm run test:e2e        # entreno completo en Chrome real (compila antes; usa /usr/bin/google-chrome o CHROME_PATH)
npm run typecheck
npm run build           # genera dist/ con la app y el service worker
```

`npm run db:local` solo se ejecuta una vez. Para empezar de cero, borra la carpeta `.wrangler`.
Los iconos se regeneran con `npm run icons` (necesita Python con Pillow).

## Cómo está montado el frontend

- **Local primero**: la app lee y escribe en IndexedDB (Dexie); la sincronización con el Worker va en segundo plano
  (al abrir, 1,5 s después de cada cambio, al recuperar red, al volver a la app y cada minuto).
- `src/data/` datos y sincronización · `src/lib/` utilidades (descanso, formato, progresión) · `src/features/` pantallas
  (`train`, `routines`, `history`, `analytics`, `settings`) · `shared/metrics.ts` cálculos de análisis compartidos con el Worker.
- Las métricas del móvil y las del Worker salen de las mismas reglas; `src/lib/parity.test.ts` comprueba que dan los mismos números.
- iPhone: Safari no permite vibrar, así que el fin del descanso suena y parpadea toda la pantalla. El descanso guarda su hora de fin,
  de modo que sigue bien si bloqueas el móvil.

## API

Todas las rutas exigen la cabecera `X-API-KEY`. Errores: `{ "error": { "code", "message" } }`.

| Método y ruta | Qué hace |
|---|---|
| `GET /api/health` | Comprueba la clave |
| `POST /api/sync` | Sube cambios y baja los nuevos. Es lo que usa el móvil |
| `GET /api/exercises` · `?archived=1` | Lista de ejercicios |
| `GET /api/exercises/:id/last?exclude=:workout` | "Última vez" |
| `GET /api/routines` · `?archived=1` | Rutinas con sus ejercicios |
| `POST /api/routines/:id/duplicate` | Duplica una rutina |
| `GET /api/workouts?limit=20&before=` | Historial paginado con resumen |
| `GET /api/muscle-groups` · `PATCH /:id` | Músculos y umbrales semanales |
| `GET /api/analytics/overview?range=7d\|30d\|90d\|all&today=` | Volumen semanal, tonelaje, distribución y estado por músculo |
| `GET /api/analytics/exercises/:id?range=` | Peso máximo y 1RM estimado por sesión |
| `GET /api/export?format=json\|csv` | Descarga de los datos |

`exercises`, `routines` y `workouts` admiten además:
`POST /`, `GET /:id`, `PUT /:id` (documento entero), `PATCH /:id` (campos sueltos; archivar = `archived_at`) y `DELETE /:id`.

### Sincronización

```jsonc
// POST /api/sync
{ "cursor": {},                          // {} = todo desde el principio
  "changes": { "sets": [ { "id": "…", "workout_exercise_id": "…", "position": 0,
                           "weight_kg": 80, "reps": 8, "completed_at": 1765900000000,
                           "updated_at": 1765900000000 } ] } }
// Respuesta
{ "cursor": { "sets": [1765900000123, "…"] }, "changes": { … }, "has_more": false }
```

- Se envían filas **completas**, no solo los campos cambiados.
- Guardar el `cursor` tal cual llega y repetir mientras `has_more` sea `true`.
- El lote entra entero o no entra. Máximo 1 MB por envío.
- Gana el `updated_at` más reciente; reenviar un lote no duplica nada.
- 400 y 422 indican datos incorrectos: no reintentar sin corregir. Con 5xx o sin red, reintentar.

### Nota sobre la exportación

El plan gratuito da 10 ms de CPU por petición. Con varios años de datos el JSON completo puede superarlos,
así que el botón de la app exportará la copia guardada en el móvil. Desde un PC, la alternativa sin límite es
`npx wrangler d1 export gym-db --remote --output=copia.sql`.
