# gym-app

PWA de entrenamiento de fuerza para un grupo cerrado de amigos. React + Vite + Tailwind en el móvil, Cloudflare Worker + D1 como copia en la nube.
Cada persona tiene su cuenta y sus datos. El paso a producción está en `docs/usuarios-despliegue.md`.

## Probar en local

Necesitas Node 22 o superior. Dos terminales:

```bash
npm install
echo "API_KEY=clave-local" > .dev.vars
npm run db:local        # solo la primera vez
npm run dev:api         # terminal 1: API en http://localhost:8787
npm run dev             # terminal 2: app en http://localhost:5173 (reenvía /api al Worker)
```

Abre `http://localhost:5173` y pulsa **Crear cuenta**. La primera cuenta es la del administrador: en el campo del código
pega la `API_KEY` (`clave-local`). Las demás se crean con las invitaciones que genera él en **Ajustes → tu cuenta**.

```bash
npm test                # pruebas del Worker contra el motor real de D1
npm run test:web        # datos locales, cuentas, sincronización y paridad con el Worker
npm run test:e2e        # entreno completo y cuentas en Chrome real (compila antes; usa /usr/bin/google-chrome o CHROME_PATH)
npm run typecheck
npm run build           # genera dist/ con la app y el service worker
```

`npm run db:local` solo se ejecuta una vez. Para empezar de cero, borra la carpeta `.wrangler`.
Los iconos se regeneran con `npm run icons` (necesita Python con Pillow).

## Cómo está montado el frontend

- **Local primero**: la app lee y escribe en IndexedDB (Dexie); la sincronización con el Worker va en segundo plano
  (al abrir, 1,5 s después de cada cambio, al recuperar red, al volver a la app y cada minuto).
- **Una base por usuario** (`gym-<id>`): al cambiar de cuenta nunca se mezclan. Con la sesión caducada o sin red se entrena igual, y
  cerrar sesión solo borra los datos del móvil cuando todo está subido (`src/data/account.ts`).
- `src/data/` datos, cuentas y sincronización · `src/lib/` utilidades (descanso, formato, progresión) · `src/features/` pantallas
  (`account`, `train`, `routines`, `history`, `analytics`, `group`, `settings`) · `shared/metrics.ts` cálculos de análisis compartidos con el Worker.
- Las métricas del móvil y las del Worker salen de las mismas reglas; `src/lib/parity.test.ts` comprueba que dan los mismos números.
- iPhone: Safari no permite vibrar, así que el fin del descanso suena y parpadea toda la pantalla. El descanso guarda su hora de fin,
  de modo que sigue bien si bloqueas el móvil.

## API

Todas las rutas, menos las de entrar, exigen la cookie de sesión, y solo ven los datos de ese usuario.
La cabecera `X-API-KEY` solo funciona hasta que el administrador crea su cuenta. Errores: `{ "error": { "code", "message" } }`.

| Método y ruta | Qué hace |
|---|---|
| `GET /api/health` | Comprueba el acceso |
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

### Cuentas

| Método y ruta | Qué hace |
|---|---|
| `POST /api/auth/claim` | El administrador crea su cuenta con la `API_KEY`. Una sola vez |
| `POST /api/auth/register` | Alta con invitación. Devuelve el código de recuperación |
| `POST /api/auth/login` · `logout` | Entrar y salir |
| `POST /api/auth/reset` | Contraseña olvidada: usuario, código y contraseña nueva |
| `GET`, `PATCH`, `DELETE /api/auth/me` | Mi cuenta: verla, cambiar nombre y color, borrarla |
| `GET /api/auth/sessions` · `DELETE /:id` | Mis dispositivos |
| `POST /api/auth/password` · `recovery` | Cambiar la contraseña o el código de recuperación, con la contraseña actual |
| `GET`, `POST /api/invites` · `DELETE /:id` | Invitaciones (7 días) y códigos de contraseña (24 h). Solo administrador |

- La contraseña no sale del móvil: viaja `derivePassword()` (`shared/account.ts`) y D1 guarda su SHA-256.
- De sesiones y códigos, D1 solo guarda el hash.
- 5 fallos seguidos (20 por red) obligan a esperar 1 minuto, y el doble con cada fallo más, hasta 1 hora.
- Si el administrador pierde la contraseña y su código: `npm run admin:reset`.

### Grupo

| Método y ruta | Qué hace |
|---|---|
| `GET /api/group` | Miembros. De los privados, solo nombre y avatar |
| `GET /api/group/:usuario` | Perfil, récords, últimos 10 entrenos y rutinas, en solo lectura. Privado o inexistente: 404 |

- Es el único sitio donde se leen datos de otra persona (`worker/routes/group.ts`). Nunca salen el peso corporal, las cargas que lo
  incluyen ni las notas.
- El resultado se guarda en `profile_cache` y solo se recalcula si hay novedades o cambia el día.
- Copiar una rutina ocurre en el móvil (`copySharedRoutine`): usa los ejercicios que ya tienes y crea los que falten.

### Base de datos

`db/schema.sql` crea una base nueva. La que ya está en uso se actualiza con `db/migrations/`, en orden; una prueba comprueba que las
dos vías acaban en el mismo esquema. Antes de migrar, siempre: `npx wrangler d1 export gym-db --remote --output=copia.sql`.

### Datos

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
