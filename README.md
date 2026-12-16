# gym-app

PWA personal de entrenamiento de fuerza. Cloudflare Worker + D1 (Fase 2). El frontend llega en la Fase 3.

## Probar en local

Necesitas Node 22 o superior.

```bash
npm install
echo "API_KEY=clave-local" > .dev.vars
npm run db:local        # crea las tablas en una base local
npm run dev:api         # http://localhost:8787
```

```bash
curl -H "X-API-KEY: clave-local" http://localhost:8787/api/muscle-groups
npm test                # pruebas contra el motor real de D1
npm run typecheck
```

`npm run db:local` solo se ejecuta una vez. Para empezar de cero, borra la carpeta `.wrangler`.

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
