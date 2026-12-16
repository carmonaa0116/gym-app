-- =====================================================================
-- App de entrenamiento de fuerza · Esquema Cloudflare D1 (SQLite)
--
-- Aplicar:  npx wrangler d1 execute gym-db --remote --file=db/schema.sql
--
-- Convenciones
--   · id            UUID generado en el MÓVIL: se puede crear todo sin cobertura.
--   · *_at          Milisegundos epoch (INTEGER).
--   · updated_at    Reloj del móvil. Decide qué versión gana al sincronizar.
--   · synced_at     Reloj del Worker. Cursor para bajar cambios.
--   · deleted_at    Borrado lógico: un borrado hecho sin red también se sincroniza.
--   · local_date    Día local 'YYYY-MM-DD'. Evita que un entreno de noche
--                   caiga en otro día o semana por culpa de UTC.
--
-- IMPORTANTE: para escribir usar INSERT ... ON CONFLICT DO UPDATE.
-- Nunca INSERT OR REPLACE: borra la fila padre y arrastra sus series (CASCADE).
-- =====================================================================


-- ---------- 1. Catálogo ----------------------------------------------

CREATE TABLE muscle_groups (
  id               TEXT PRIMARY KEY,               -- 'chest', 'back'...
  name             TEXT    NOT NULL,
  sort_order       INTEGER NOT NULL,
  -- Umbrales de series efectivas por semana, editables desde la app
  sets_maintenance INTEGER NOT NULL DEFAULT 6,     -- por debajo: insuficiente
  sets_optimal_min INTEGER NOT NULL DEFAULT 10,
  sets_optimal_max INTEGER NOT NULL DEFAULT 20,    -- por encima: excesivo
  updated_at       INTEGER NOT NULL DEFAULT 0,
  synced_at        INTEGER NOT NULL DEFAULT 0,
  CHECK (sets_maintenance <= sets_optimal_min AND sets_optimal_min <= sets_optimal_max)
) STRICT, WITHOUT ROWID;

CREATE TABLE exercises (
  id               TEXT PRIMARY KEY,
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
  deleted_at       INTEGER
) STRICT, WITHOUT ROWID;

-- Se reescribe entera junto con su ejercicio; por eso no lleva columnas de sync.
CREATE TABLE exercise_secondary_muscles (
  exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  muscle_id   TEXT NOT NULL REFERENCES muscle_groups(id),
  factor      REAL NOT NULL DEFAULT 0.5 CHECK (factor > 0 AND factor <= 1),
  PRIMARY KEY (exercise_id, muscle_id)
) STRICT, WITHOUT ROWID;


-- ---------- 2. Rutinas (lo planificado) ------------------------------

CREATE TABLE routines (
  id          TEXT PRIMARY KEY,
  name        TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  notes       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  synced_at   INTEGER NOT NULL DEFAULT 0,
  deleted_at  INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE routine_exercises (
  id             TEXT PRIMARY KEY,
  routine_id     TEXT    NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  exercise_id    TEXT    NOT NULL REFERENCES exercises(id),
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
  CHECK (rep_min IS NULL OR rep_max IS NULL OR rep_min <= rep_max)
) STRICT, WITHOUT ROWID;


-- ---------- 3. Entrenamientos (lo realizado) -------------------------
-- Independiente de la rutina: editarla o borrarla no altera el historial.

CREATE TABLE workouts (
  id            TEXT PRIMARY KEY,
  routine_id    TEXT REFERENCES routines(id) ON DELETE SET NULL, -- NULL = entreno libre
  name          TEXT    NOT NULL,                  -- copia del nombre en ese momento
  local_date    TEXT    NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,                           -- NULL = en curso
  bodyweight_kg REAL    CHECK (bodyweight_kg BETWEEN 20 AND 400),
  notes         TEXT,
  updated_at    INTEGER NOT NULL,
  synced_at     INTEGER NOT NULL DEFAULT 0,
  deleted_at    INTEGER,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
) STRICT, WITHOUT ROWID;

CREATE TABLE workout_exercises (
  id             TEXT PRIMARY KEY,
  workout_id     TEXT    NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id    TEXT    NOT NULL REFERENCES exercises(id),
  position       INTEGER NOT NULL,
  superset_group INTEGER,
  rest_sec       INTEGER CHECK (rest_sec BETWEEN 0 AND 1800),
  notes          TEXT,
  updated_at     INTEGER NOT NULL,
  synced_at      INTEGER NOT NULL DEFAULT 0,
  deleted_at     INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE sets (
  id                  TEXT PRIMARY KEY,
  workout_exercise_id TEXT    NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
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
  deleted_at          INTEGER
) STRICT, WITHOUT ROWID;


-- ---------- 4. Ajustes -----------------------------------------------

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,                     -- 'plates', 'week_start'...
  value      TEXT    NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL,
  synced_at  INTEGER NOT NULL DEFAULT 0
) STRICT, WITHOUT ROWID;


-- ---------- 5. Índices -----------------------------------------------
-- Cada índice añade una fila escrita por inserción: solo los que se usan.
-- exercises, routines y muscle_groups tienen decenas de filas: no lo necesitan.

-- Abrir rutina / entreno / ejercicio en orden
CREATE INDEX idx_routine_ex_routine ON routine_exercises (routine_id, position);
CREATE INDEX idx_workout_ex_workout ON workout_exercises (workout_id, position);
CREATE INDEX idx_sets_workout_ex    ON sets (workout_exercise_id, position);

-- "Última vez" y progresión de un ejercicio
CREATE INDEX idx_workout_ex_exercise ON workout_exercises (exercise_id, workout_id);

-- Historial y filtros de 7 / 30 / 90 días
CREATE INDEX idx_workouts_date ON workouts (local_date, started_at) WHERE deleted_at IS NULL;

-- Bajar solo lo nuevo desde la última sincronización (tablas que crecen)
CREATE INDEX idx_workouts_synced   ON workouts (synced_at);
CREATE INDEX idx_workout_ex_synced ON workout_exercises (synced_at);
CREATE INDEX idx_sets_synced       ON sets (synced_at);


-- ---------- 6. Vistas: una sola definición de cada métrica -----------

-- Músculos de cada ejercicio con su peso: principal 1, secundario 0.5
CREATE VIEW v_exercise_muscles AS
  SELECT id AS exercise_id, primary_muscle AS muscle_id, 1.0 AS factor, 1 AS is_primary
    FROM exercises
  UNION ALL
  SELECT s.exercise_id, s.muscle_id, s.factor, 0
    FROM exercise_secondary_muscles s
    JOIN exercises e ON e.id = s.exercise_id AND e.primary_muscle <> s.muscle_id;

-- Series completadas con su carga real
CREATE VIEW v_completed_sets AS
  SELECT s.id, s.position, s.set_type, s.weight_kg, s.reps, s.duration_sec, s.rir, s.completed_at,
         we.id AS workout_exercise_id, we.exercise_id,
         w.id AS workout_id, w.local_date, w.started_at,
         e.tracking_type,
         -- Efectiva y Al fallo cuentan 1. El drop-set es extensión de la anterior.
         CASE WHEN s.set_type IN ('working', 'failure') THEN 1 ELSE 0 END AS is_effective,
         -- Carga = peso/lastre + parte del peso corporal
         MAX(0, COALESCE(s.weight_kg, 0) + e.bodyweight_pct * COALESCE(w.bodyweight_kg, 0)) AS load_kg
    FROM workouts w
    JOIN workout_exercises we ON we.workout_id = w.id AND we.deleted_at IS NULL
    -- CROSS JOIN obliga a llegar a sets por índice; sin él, SQLite la recorre entera
    CROSS JOIN sets s ON s.workout_exercise_id = we.id AND s.deleted_at IS NULL
    JOIN exercises e ON e.id = we.exercise_id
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


-- ---------- 7. Datos iniciales ---------------------------------------

INSERT INTO muscle_groups (id, name, sort_order) VALUES
  ('chest',      'Pecho',       1),
  ('back',       'Espalda',     2),
  ('shoulders',  'Hombro',      3),
  ('biceps',     'Bíceps',      4),
  ('triceps',    'Tríceps',     5),
  ('quads',      'Cuádriceps',  6),
  ('hamstrings', 'Isquios',     7),
  ('glutes',     'Glúteo',      8),
  ('calves',     'Gemelo',      9),
  ('core',       'Core',       10);

INSERT INTO settings (key, value, updated_at) VALUES
  ('plates',     '[25,20,15,10,5,2.5,1.25]', 0),
  ('week_start', '"monday"', 0);
