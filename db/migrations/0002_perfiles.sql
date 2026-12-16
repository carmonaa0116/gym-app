-- =====================================================================
-- 0002 · Perfiles del grupo. Se aplica después de 0001.
--
--   npx wrangler d1 execute gym-db --remote --file=db/migrations/0002_perfiles.sql
--
-- Solo añade una tabla: no toca ningún dato.
-- =====================================================================

-- Lo que ven los demás de cada perfil, ya calculado. Se puede vaciar sin perder nada.
CREATE TABLE profile_cache (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stamp   TEXT NOT NULL,                           -- día y última novedad con que se calculó
  data    TEXT NOT NULL CHECK (json_valid(data))
) STRICT, WITHOUT ROWID;
