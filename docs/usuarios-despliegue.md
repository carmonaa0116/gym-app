# Usuarios · Paso a producción

Ensayado en local el 16/12/2026 con una copia de los datos reales: idénticos fila a fila antes y después.

## Antes
1. En el iPhone, abrir la app con red y comprobar en Ajustes que pone "Todo guardado". No entrenar hasta terminar.
2. En el PC, desde `C:\Dev\gym-app` y en la rama `usuarios-perfiles`:

```powershell
git status
npm run build
npx wrangler d1 export gym-db --remote --output=copia-antes.sql
```

## Migrar y publicar
Seguidos. Entre el primero y el último la app publicada no puede sincronizar, pero guarda todo en el móvil.

```powershell
npx wrangler d1 execute gym-db --remote --file=db/migrations/0001_usuarios.sql
npx wrangler d1 execute gym-db --remote --file=db/migrations/0002_perfiles.sql
npx wrangler deploy
```

Si `0001` da error, parar: la base queda como estaba y la app publicada sigue funcionando.

## Comprobar
```powershell
npx wrangler d1 execute gym-db --remote --command "SELECT (SELECT COUNT(*) FROM exercises) ejercicios, (SELECT COUNT(*) FROM workouts) entrenos, (SELECT COUNT(*) FROM sets) series, (SELECT COUNT(*) FROM users) usuarios"
```

En el iPhone: abrir la app, cerrarla del todo y volver a abrirla (la primera vez aún sale la versión anterior). Pulsar "Crea tu cuenta" y guardar el código de recuperación.

## Después, con la cuenta ya creada
```powershell
npx wrangler secret delete API_KEY
```

La clave deja de servir al crear la cuenta; borrarla es solo limpieza.

## Vuelta atrás
Deja todo como antes de migrar. **Se pierde lo guardado después de la copia.**

```powershell
npx wrangler d1 execute gym-db --remote --file=db/vuelta-atras.sql
npx wrangler d1 execute gym-db --remote --file=copia-antes.sql
npx wrangler rollback
```
