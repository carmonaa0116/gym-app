-- =====================================================================
-- Vuelta atrás de 0001 y 0002: deja la base VACÍA para restaurar encima la copia.
--
--   ¡Borra todo lo guardado después de hacer la copia! Solo si la migración ha salido mal.
--
--   1. npx wrangler d1 execute gym-db --remote --file=db/vuelta-atras.sql
--   2. npx wrangler d1 execute gym-db --remote --file=copia-antes.sql
--   3. npx wrangler rollback
-- =====================================================================

DROP VIEW IF EXISTS v_set_metrics;
DROP VIEW IF EXISTS v_completed_sets;
DROP VIEW IF EXISTS v_exercise_muscles;
DROP VIEW IF EXISTS v_muscle_groups;

-- De hijas a padres
DROP TABLE IF EXISTS sets;
DROP TABLE IF EXISTS workout_exercises;
DROP TABLE IF EXISTS workouts;
DROP TABLE IF EXISTS routine_exercises;
DROP TABLE IF EXISTS routines;
DROP TABLE IF EXISTS exercise_secondary_muscles;
DROP TABLE IF EXISTS exercises;
DROP TABLE IF EXISTS muscle_targets;
DROP TABLE IF EXISTS muscle_groups;
DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS profile_cache;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS invites;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS users;
