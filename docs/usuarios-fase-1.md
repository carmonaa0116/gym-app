# Usuarios · Plan de la fase 1

**Objetivo:** esquema multiusuario, migración sin pérdidas y autenticación en el Worker.
**Diseño:** `claude/usuarios-diseno.md` (documentos del proyecto). Todo se hace en local; no se despliega nada hasta la fase 5.

## Decisiones técnicas

- La cuenta del administrador es la fila fija `users.id = 'admin'`. Nace sin contraseña ("sin reclamar").
- `X-API-KEY` solo funciona **mientras esa cuenta esté sin reclamar**. Así la app instalada sigue sincronizando hasta el último momento y la clave muere sola al crear la cuenta. También permite que las pruebas actuales pasen sin tocarlas en esta fase.
- Claves compuestas `(user_id, id)` y relaciones con `user_id` en las tablas con datos.
- El móvil sigue recibiendo `muscle_groups` como hasta ahora: la vista `v_muscle_groups` une catálogo y umbrales del usuario, y las escrituras van a `muscle_targets`.
- El móvil envía `PBKDF2-SHA256(contraseña, sal = 'gym-app:' + usuario, 600.000)` en hexadecimal. D1 guarda el SHA-256 de ese valor.
- Las peticiones que cambian datos exigen `Sec-Fetch-Site: same-origin` u `Origin` igual cuando el navegador los envía.
- El intento se apunta como fallido **antes** de comprobar la contraseña y se deshace si acierta. Así, lanzar muchos a la vez no esquiva el límite.

## Archivos

| Archivo | Para qué |
|---|---|
| `db/schema.sql` | Base nueva, ya multiusuario |
| `db/migrations/0001_usuarios.sql` | Convierte la base actual. Se detiene sola si no cuadran las filas |
| `shared/account.ts` | Reglas de usuario y contraseña y cálculo de la clave (móvil, Worker y pruebas) |
| `worker/lib/crypto.ts` | Hash, tokens y códigos |
| `worker/lib/auth.ts` | Sesión, cookie, administrador, origen |
| `worker/lib/throttle.ts` | Espera creciente tras fallos |
| `worker/routes/auth.ts` | Cuenta y sesiones |
| `worker/routes/invites.ts` | Invitaciones y códigos (solo administrador) |
| `worker/lib/tables.ts`, `worker/routes/*` | Todas las consultas reciben el usuario |
| `scripts/admin-reset.mjs` | Recuperar la cuenta del administrador desde el PC |

## Tareas

1. **Esquema y migración.** `test/migration.test.ts`: conserva filas y valores, queda idéntica a `schema.sql`, aborta si algo no cuadra, no se puede aplicar dos veces.
2. **Cuentas.** `test/auth.test.ts`: alta, entrada, contraseña olvidada, sesiones, invitaciones, límites de intentos, origen y clave antigua.
3. **Rutas con usuario.** Las 68 pruebas actuales pasan sin modificarse; `test/isolation.test.ts` empieza con lo básico (mismo id en dos cuentas). El ataque exhaustivo es la fase 2.
4. **Script del administrador**, README y medición de CPU.

## Casos que conviene vigilar

- Usuario ya cogido al registrarse: la invitación no se gasta.
- Dos personas usan la misma invitación a la vez: solo entra una.
- Código escrito en minúsculas, sin guiones o con `O`/`0` e `I`/`1` confundidos: se acepta.
- Usuario con mayúsculas o espacios al entrar: se acepta.
- Código de recuperación de un usuario usado con el nombre de otro: se rechaza.
