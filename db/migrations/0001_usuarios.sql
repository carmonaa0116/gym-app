-- =====================================================================
-- 0001 · De un solo usuario a varios
--
--   1. Copia:    npx wrangler d1 export gym-db --remote --output=copia.sql
--   2. Aplicar:  npx wrangler d1 execute gym-db --remote --file=db/migrations/0001_usuarios.sql
--
-- Las tablas actuales se apartan como old_*, se crean las nuevas, se copia todo a la
-- cuenta 'admin' y se comprueba. Solo si cuadra se borran las antiguas, de hijas a
-- padres, para que ningún ON DELETE CASCADE arrastre nada.
-- Si una comprobación falla, el CHECK de _migration_check detiene la migración ahí.
-- Aplicarla dos veces falla antes de tocar ningún dato.
-- =====================================================================

CREATE TABLE _migration_check (que TEXT NOT NULL, ok INTEGER NOT NULL CHECK (ok = 1)) STRICT;

-- Solo arranca sobre la base de un usuario
INSERT INTO _migration_check SELECT 'base sin migrar', NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'users');


-- ---------- Apartar lo actual ----------------------------------------

DROP VIEW v_set_metrics;
DROP VIEW v_completed_sets;
DROP VIEW v_exercise_muscles;
DROP INDEX idx_routine_ex_routine;
DROP INDEX idx_workout_ex_workout;
DROP INDEX idx_sets_workout_ex;
DROP INDEX idx_workout_ex_exercise;
DROP INDEX idx_workouts_date;
DROP INDEX idx_workouts_synced;
DROP INDEX idx_workout_ex_synced;
DROP INDEX idx_sets_synced;

ALTER TABLE muscle_groups RENAME TO old_muscle_groups;
ALTER TABLE exercises RENAME TO old_exercises;
ALTER TABLE exercise_secondary_muscles RENAME TO old_exercise_secondary_muscles;
ALTER TABLE routines RENAME TO old_routines;
ALTER TABLE routine_exercises RENAME TO old_routine_exercises;
ALTER TABLE workouts RENAME TO old_workouts;
ALTER TABLE workout_exercises RENAME TO old_workout_exercises;
ALTER TABLE sets RENAME TO old_sets;
ALTER TABLE settings RENAME TO old_settings;


-- ---------- 1. Cuentas -----------------------------------------------

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT UNIQUE CHECK (length(username) BETWEEN 3 AND 20 AND username NOT GLOB '*[^a-z0-9_.]*'),
  name          TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  color         TEXT    NOT NULL DEFAULT 'yellow' CHECK (color IN ('yellow', 'blue', 'red', 'green')),
  password_hash TEXT,                              -- NULL = cuenta sin reclamar: no se puede entrar
  recovery_hash TEXT,
  is_admin      INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  is_private    INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  created_at    INTEGER NOT NULL,
  CHECK (password_hash IS NULL OR (username IS NOT NULL AND recovery_hash IS NOT NULL))
) STRICT, WITHOUT ROWID;

-- Solo se guarda el hash del token: con una copia de la base no se puede entrar.
CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  id           TEXT    NOT NULL UNIQUE,            -- para listarla y cerrarla desde Ajustes
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device       TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- signup = alta nueva · reset = poner otra contraseña a una cuenta
CREATE TABLE invites (
  code_hash  TEXT PRIMARY KEY,
  id         TEXT    NOT NULL UNIQUE,
  kind       TEXT    NOT NULL CHECK (kind IN ('signup', 'reset')),
  user_id    TEXT    REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  used_by    TEXT,
  CHECK ((kind = 'reset') = (user_id IS NOT NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE login_attempts (
  key           TEXT PRIMARY KEY,                  -- 'user:ana' o 'ip:<hash>'
  failures      INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL
) STRICT, WITHOUT ROWID;


-- ---------- 2. Catálogo ----------------------------------------------

-- Común a todos y de solo lectura. Los umbrales de cada uno, en muscle_targets.
CREATE TABLE muscle_groups (
  id         TEXT PRIMARY KEY,                     -- 'chest', 'back'...
  name       TEXT    NOT NULL,
  sort_order INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Umbrales de series efectivas por semana, editables desde la app
CREATE TABLE muscle_targets (
  user_id          TEXT    NOT NULL REFERENCES users(id),
  muscle_id        TEXT    NOT NULL REFERENCES muscle_groups(id),
  sets_maintenance INTEGER NOT NULL DEFAULT 6,     -- por debajo: insuficiente
  sets_optimal_min INTEGER NOT NULL DEFAULT 10,
  sets_optimal_max INTEGER NOT NULL DEFAULT 20,    -- por encima: excesivo
  updated_at       INTEGER NOT NULL DEFAULT 0,
  synced_at        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, muscle_id),
  CHECK (sets_maintenance <= sets_optimal_min AND sets_optimal_min <= sets_optimal_max)
) STRICT, WITHOUT ROWID;

CREATE TABLE exercises (
  user_id          TEXT    NOT NULL REFERENCES users(id),
  id               TEXT    NOT NULL,
  name             TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  primary_muscle   TEXT    NOT NULL REFERENCES muscle_groups(id),
  tracking_type    TEXT    NOT NULL DEFAULT 'weight_reps'
                   CHECK (tracking_type IN ('weight_reps', 'bodyweight_reps', 'time')),
  weight_step      REAL    NOT NULL DEFAULT 2.5 CHECK (weight_step > 0), -- salto de +/-
  bar_weight       REAL,                           -- NULL = sin calculadora de discos
  default_rest_sec INTEGER NOT NULL DEFAULT 120 CHECK (default_rest_sec BETWEEN 0 AND 1800),
  -- Parte del peso corporal que se mueve: 0 = press banca, 1 = dominada, ~0.65 = flexión
  bodyweight_pct   REAL    NOT NULL DEFAULT 0 CHECK (bodyweight_pct BETWEEN 0 AND 1),
  notes            TEXT,                           -- ajustes de máquina, agarre...
  archived_at      INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  synced_at        INTEGER NOT NULL DEFAULT 0,
  deleted_at       INTEGER,
  PRIMARY KEY (user_id, id)
) STRICT, WITHOUT ROWID;

-- Se reescribe entera junto con su ejercicio; por eso no lleva columnas de sync.
CREATE TABLE exercise_secondary_muscles (
  user_id     TEXT NOT NULL,
  exercise_id TEXT NOT NULL,
  muscle_id   TEXT NOT NULL REFERENCES muscle_groups(id),
  factor      REAL NOT NULL DEFAULT 0.5 CHECK (factor > 0 AND factor <= 1),
  PRIMARY KEY (user_id, exercise_id, muscle_id),
  FOREIGN KEY (user_id, exercise_id) REFERENCES exercises(user_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;


-- ---------- 3. Rutinas (lo planificado) ------------------------------

CREATE TABLE routines (
  user_id     TEXT    NOT NULL REFERENCES users(id),
  id          TEXT    NOT NULL,
  name        TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  notes       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  synced_at   INTEGER NOT NULL DEFAULT 0,
  deleted_at  INTEGER,
  PRIMARY KEY (user_id, id)
) STRICT, WITHOUT ROWID;

CREATE TABLE routine_exercises (
  user_id        TEXT    NOT NULL,
  id             TEXT    NOT NULL,
  routine_id     TEXT    NOT NULL,
  exercise_id    TEXT    NOT NULL,
  position       INTEGER NOT NULL,
  superset_group INTEGER,                          -- mismo número = misma superserie
  target_sets    INTEGER NOT NULL DEFAULT 3 CHECK (target_sets BETWEEN 1 AND 20),
  rep_min        INTEGER CHECK (rep_min > 0),
  rep_max        INTEGER CHECK (rep_max > 0),
  target_rir     REAL    CHECK (target_rir BETWEEN 0 AND 10),
  rest_sec       INTEGER CHECK (rest_sec BETWEEN 0 AND 1800), -- NULL = el del ejercicio
  notes          TEXT,
  updated_at     INTEGER NOT NULL,
  synced_at      INTEGER NOT NULL DEFAULT 0,
  deleted_at     INTEGER,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id, routine_id) REFERENCES routines(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, exercise_id) REFERENCES exercises(user_id, id),
  CHECK (rep_min IS NULL OR rep_max IS NULL OR rep_min <= rep_max)
) STRICT, WITHOUT ROWID;


-- ---------- 4. Entrenamientos (lo realizado) -------------------------
-- Independiente de la rutina: editarla o borrarla no altera el historial.

CREATE TABLE workouts (
  user_id       TEXT    NOT NULL REFERENCES users(id),
  id            TEXT    NOT NULL,
  routine_id    TEXT,                              -- NULL = entreno libre
  name          TEXT    NOT NULL,                  -- copia del nombre en ese momento
  local_date    TEXT    NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,                           -- NULL = en curso
  bodyweight_kg REAL    CHECK (bodyweight_kg BETWEEN 20 AND 400),
  notes         TEXT,
  updated_at    INTEGER NOT NULL,
  synced_at     INTEGER NOT NULL DEFAULT 0,
  deleted_at    INTEGER,
  PRIMARY KEY (id, user_id),
  -- Sin ON DELETE SET NULL: con clave compuesta pondría a NULL también user_id.
  -- Las rutinas se borran con deleted_at, así que la fila sigue existiendo.
  FOREIGN KEY (user_id, routine_id) REFERENCES routines(user_id, id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
) STRICT, WITHOUT ROWID;

CREATE TABLE workout_exercises (
  user_id        TEXT    NOT NULL,
  id             TEXT    NOT NULL,
  workout_id     TEXT    NOT NULL,
  exercise_id    TEXT    NOT NULL,
  position       INTEGER NOT NULL,
  superset_group INTEGER,
  rest_sec       INTEGER CHECK (rest_sec BETWEEN 0 AND 1800),
  notes          TEXT,
  updated_at     INTEGER NOT NULL,
  synced_at      INTEGER NOT NULL DEFAULT 0,
  deleted_at     INTEGER,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id, workout_id) REFERENCES workouts(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, exercise_id) REFERENCES exercises(user_id, id)
) STRICT, WITHOUT ROWID;

CREATE TABLE sets (
  user_id             TEXT    NOT NULL,
  id                  TEXT    NOT NULL,
  workout_exercise_id TEXT    NOT NULL,
  position            INTEGER NOT NULL,
  set_type            TEXT    NOT NULL DEFAULT 'working'
                      CHECK (set_type IN ('warmup', 'working', 'drop', 'failure')),
  -- Con peso corporal es el lastre (+) o la ayuda de goma/máquina (-)
  weight_kg           REAL    CHECK (weight_kg BETWEEN -300 AND 1500),
  reps                INTEGER CHECK (reps BETWEEN 0 AND 1000),
  duration_sec        INTEGER CHECK (duration_sec BETWEEN 0 AND 86400),
  rir                 REAL    CHECK (rir BETWEEN 0 AND 10),  -- RPE = 10 - RIR, no se duplica
  completed_at        INTEGER,                     -- NULL = pendiente (checkbox sin marcar)
  updated_at          INTEGER NOT NULL,
  synced_at           INTEGER NOT NULL DEFAULT 0,
  deleted_at          INTEGER,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id, workout_exercise_id) REFERENCES workout_exercises(user_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;


-- ---------- 5. Ajustes -----------------------------------------------

CREATE TABLE settings (
  user_id    TEXT    NOT NULL REFERENCES users(id),
  key        TEXT    NOT NULL,                     -- 'plates', 'week_start'...
  value      TEXT    NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL,
  synced_at  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, key)
) STRICT, WITHOUT ROWID;


-- ---------- Copiar los datos a la cuenta del administrador ------------

INSERT INTO users (id, name, is_admin, created_at) VALUES ('admin', 'Administrador', 1, 0);

INSERT INTO muscle_groups (id, name, sort_order) SELECT id, name, sort_order FROM old_muscle_groups;
INSERT INTO muscle_targets (user_id, muscle_id, sets_maintenance, sets_optimal_min, sets_optimal_max, updated_at, synced_at)
  SELECT 'admin', id, sets_maintenance, sets_optimal_min, sets_optimal_max, updated_at, synced_at FROM old_muscle_groups;
INSERT INTO exercises (user_id, id, name, primary_muscle, tracking_type, weight_step, bar_weight, default_rest_sec, bodyweight_pct, notes, archived_at, created_at, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, name, primary_muscle, tracking_type, weight_step, bar_weight, default_rest_sec, bodyweight_pct, notes, archived_at, created_at, updated_at, synced_at, deleted_at FROM old_exercises;
INSERT INTO exercise_secondary_muscles (user_id, exercise_id, muscle_id, factor)
  SELECT 'admin', exercise_id, muscle_id, factor FROM old_exercise_secondary_muscles;
INSERT INTO routines (user_id, id, name, notes, sort_order, archived_at, created_at, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, name, notes, sort_order, archived_at, created_at, updated_at, synced_at, deleted_at FROM old_routines;
INSERT INTO routine_exercises (user_id, id, routine_id, exercise_id, position, superset_group, target_sets, rep_min, rep_max, target_rir, rest_sec, notes, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, routine_id, exercise_id, position, superset_group, target_sets, rep_min, rep_max, target_rir, rest_sec, notes, updated_at, synced_at, deleted_at FROM old_routine_exercises;
INSERT INTO workouts (user_id, id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, notes, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, notes, updated_at, synced_at, deleted_at FROM old_workouts;
INSERT INTO workout_exercises (user_id, id, workout_id, exercise_id, position, superset_group, rest_sec, notes, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, workout_id, exercise_id, position, superset_group, rest_sec, notes, updated_at, synced_at, deleted_at FROM old_workout_exercises;
INSERT INTO sets (user_id, id, workout_exercise_id, position, set_type, weight_kg, reps, duration_sec, rir, completed_at, updated_at, synced_at, deleted_at)
  SELECT 'admin', id, workout_exercise_id, position, set_type, weight_kg, reps, duration_sec, rir, completed_at, updated_at, synced_at, deleted_at FROM old_sets;
INSERT INTO settings (user_id, key, value, updated_at, synced_at)
  SELECT 'admin', key, value, updated_at, synced_at FROM old_settings;


-- ---------- Comprobar antes de borrar nada ---------------------------

INSERT INTO _migration_check SELECT 'muscle_targets', (SELECT COUNT(*) FROM muscle_targets) = (SELECT COUNT(*) FROM old_muscle_groups);
INSERT INTO _migration_check SELECT 'muscle_groups', (SELECT COUNT(*) FROM muscle_groups) = (SELECT COUNT(*) FROM old_muscle_groups);
INSERT INTO _migration_check SELECT 'exercises', (SELECT COUNT(*) FROM exercises) = (SELECT COUNT(*) FROM old_exercises);
INSERT INTO _migration_check SELECT 'exercise_secondary_muscles', (SELECT COUNT(*) FROM exercise_secondary_muscles) = (SELECT COUNT(*) FROM old_exercise_secondary_muscles);
INSERT INTO _migration_check SELECT 'routines', (SELECT COUNT(*) FROM routines) = (SELECT COUNT(*) FROM old_routines);
INSERT INTO _migration_check SELECT 'routine_exercises', (SELECT COUNT(*) FROM routine_exercises) = (SELECT COUNT(*) FROM old_routine_exercises);
INSERT INTO _migration_check SELECT 'workouts', (SELECT COUNT(*) FROM workouts) = (SELECT COUNT(*) FROM old_workouts);
INSERT INTO _migration_check SELECT 'workout_exercises', (SELECT COUNT(*) FROM workout_exercises) = (SELECT COUNT(*) FROM old_workout_exercises);
INSERT INTO _migration_check SELECT 'sets', (SELECT COUNT(*) FROM sets) = (SELECT COUNT(*) FROM old_sets);
INSERT INTO _migration_check SELECT 'settings', (SELECT COUNT(*) FROM settings) = (SELECT COUNT(*) FROM old_settings);
-- Y no solo el número de filas: también el contenido, columna a columna
INSERT INTO _migration_check SELECT 'exercises: contenido', NOT EXISTS (SELECT id, name, primary_muscle, tracking_type, weight_step, bar_weight, default_rest_sec, bodyweight_pct, notes, archived_at, created_at, updated_at, synced_at, deleted_at FROM old_exercises EXCEPT SELECT id, name, primary_muscle, tracking_type, weight_step, bar_weight, default_rest_sec, bodyweight_pct, notes, archived_at, created_at, updated_at, synced_at, deleted_at FROM exercises WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'exercise_secondary_muscles: contenido', NOT EXISTS (SELECT exercise_id, muscle_id, factor FROM old_exercise_secondary_muscles EXCEPT SELECT exercise_id, muscle_id, factor FROM exercise_secondary_muscles WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'routines: contenido', NOT EXISTS (SELECT id, name, notes, sort_order, archived_at, created_at, updated_at, synced_at, deleted_at FROM old_routines EXCEPT SELECT id, name, notes, sort_order, archived_at, created_at, updated_at, synced_at, deleted_at FROM routines WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'routine_exercises: contenido', NOT EXISTS (SELECT id, routine_id, exercise_id, position, superset_group, target_sets, rep_min, rep_max, target_rir, rest_sec, notes, updated_at, synced_at, deleted_at FROM old_routine_exercises EXCEPT SELECT id, routine_id, exercise_id, position, superset_group, target_sets, rep_min, rep_max, target_rir, rest_sec, notes, updated_at, synced_at, deleted_at FROM routine_exercises WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'workouts: contenido', NOT EXISTS (SELECT id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, notes, updated_at, synced_at, deleted_at FROM old_workouts EXCEPT SELECT id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, notes, updated_at, synced_at, deleted_at FROM workouts WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'workout_exercises: contenido', NOT EXISTS (SELECT id, workout_id, exercise_id, position, superset_group, rest_sec, notes, updated_at, synced_at, deleted_at FROM old_workout_exercises EXCEPT SELECT id, workout_id, exercise_id, position, superset_group, rest_sec, notes, updated_at, synced_at, deleted_at FROM workout_exercises WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'sets: contenido', NOT EXISTS (SELECT id, workout_exercise_id, position, set_type, weight_kg, reps, duration_sec, rir, completed_at, updated_at, synced_at, deleted_at FROM old_sets EXCEPT SELECT id, workout_exercise_id, position, set_type, weight_kg, reps, duration_sec, rir, completed_at, updated_at, synced_at, deleted_at FROM sets WHERE user_id = 'admin');
INSERT INTO _migration_check SELECT 'settings: contenido', NOT EXISTS (SELECT key, value, updated_at, synced_at FROM old_settings EXCEPT SELECT key, value, updated_at, synced_at FROM settings WHERE user_id = 'admin');


-- ---------- Retirar lo antiguo, de hijas a padres --------------------

DROP TABLE old_sets;
DROP TABLE old_workout_exercises;
DROP TABLE old_workouts;
DROP TABLE old_routine_exercises;
DROP TABLE old_routines;
DROP TABLE old_exercise_secondary_muscles;
DROP TABLE old_exercises;
DROP TABLE old_muscle_groups;
DROP TABLE old_settings;


-- ---------- 6. Índices -----------------------------------------------
-- Cada índice añade una fila escrita por inserción: solo los que se usan.
-- exercises, routines y muscle_targets tienen decenas de filas por usuario y la
-- clave ya las agrupa por user_id: no necesitan más.

CREATE INDEX idx_sessions_user ON sessions (user_id);

-- Abrir rutina / entreno / ejercicio en orden
CREATE INDEX idx_routine_ex_routine ON routine_exercises (user_id, routine_id, position);
CREATE INDEX idx_workout_ex_workout ON workout_exercises (user_id, workout_id, position);
CREATE INDEX idx_sets_workout_ex    ON sets (user_id, workout_exercise_id, position);

-- "Última vez" y progresión de un ejercicio
CREATE INDEX idx_workout_ex_exercise ON workout_exercises (user_id, exercise_id, workout_id);

-- Historial y filtros de 7 / 30 / 90 días
CREATE INDEX idx_workouts_date ON workouts (user_id, local_date, started_at) WHERE deleted_at IS NULL;

-- Bajar solo lo nuevo desde la última sincronización (tablas que crecen)
CREATE INDEX idx_workouts_synced   ON workouts (user_id, synced_at);
CREATE INDEX idx_workout_ex_synced ON workout_exercises (user_id, synced_at);
CREATE INDEX idx_sets_synced       ON sets (user_id, synced_at);


-- ---------- 7. Vistas: una sola definición de cada métrica -----------
-- Todas llevan user_id: hay que filtrar siempre por él.

-- Catálogo con los umbrales de cada usuario, con la forma que espera el móvil
CREATE VIEW v_muscle_groups AS
  SELECT t.user_id, g.id, g.name, g.sort_order, t.sets_maintenance, t.sets_optimal_min, t.sets_optimal_max,
         t.updated_at, t.synced_at
    FROM muscle_targets t JOIN muscle_groups g ON g.id = t.muscle_id;

-- Músculos de cada ejercicio con su peso: principal 1, secundario 0.5
CREATE VIEW v_exercise_muscles AS
  SELECT user_id, id AS exercise_id, primary_muscle AS muscle_id, 1.0 AS factor, 1 AS is_primary
    FROM exercises
  UNION ALL
  SELECT s.user_id, s.exercise_id, s.muscle_id, s.factor, 0
    FROM exercise_secondary_muscles s
    JOIN exercises e ON e.user_id = s.user_id AND e.id = s.exercise_id AND e.primary_muscle <> s.muscle_id;

-- Series completadas con su carga real
CREATE VIEW v_completed_sets AS
  SELECT w.user_id, s.id, s.position, s.set_type, s.weight_kg, s.reps, s.duration_sec, s.rir, s.completed_at,
         we.id AS workout_exercise_id, we.exercise_id,
         w.id AS workout_id, w.local_date, w.started_at,
         e.tracking_type,
         -- Efectiva y Al fallo cuentan 1. El drop-set es extensión de la anterior.
         CASE WHEN s.set_type IN ('working', 'failure') THEN 1 ELSE 0 END AS is_effective,
         -- Carga = peso/lastre + parte del peso corporal
         MAX(0, COALESCE(s.weight_kg, 0) + e.bodyweight_pct * COALESCE(w.bodyweight_kg, 0)) AS load_kg
    FROM workouts w
    JOIN workout_exercises we ON we.user_id = w.user_id AND we.workout_id = w.id AND we.deleted_at IS NULL
    -- CROSS JOIN obliga a llegar a sets por índice; sin él, SQLite la recorre entera
    CROSS JOIN sets s ON s.user_id = we.user_id AND s.workout_exercise_id = we.id AND s.deleted_at IS NULL
    JOIN exercises e ON e.user_id = we.user_id AND e.id = we.exercise_id
   WHERE w.deleted_at IS NULL
     AND s.completed_at IS NOT NULL;

-- Tonelaje y 1RM estimado (Epley). El 1RM solo usa series efectivas de
-- 1 a 12 reps: con más repeticiones la estimación deja de ser fiable.
CREATE VIEW v_set_metrics AS
  SELECT *,
         CASE WHEN set_type <> 'warmup' AND tracking_type <> 'time'
              THEN load_kg * COALESCE(reps, 0) ELSE 0 END AS tonnage_kg,
         CASE WHEN is_effective = 1 AND tracking_type <> 'time' AND load_kg > 0
              THEN CASE WHEN reps = 1 THEN load_kg
                        WHEN reps BETWEEN 2 AND 12 THEN load_kg * (1 + reps / 30.0)
                   END
         END AS e1rm_kg
    FROM v_completed_sets;


DROP TABLE _migration_check;
