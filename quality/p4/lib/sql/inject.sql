-- Fixed statements of the injectors (lib/inject.mjs), run as p4_injector on the inventory DB.

-- name: lock.begin
BEGIN;

-- name: lock.sector_for_update
SELECT sector_id FROM sector_availability WHERE sector_id = $1 FOR UPDATE;

-- name: lock.sector_for_update_nowait
SELECT sector_id FROM sector_availability WHERE sector_id = $1 FOR UPDATE NOWAIT;

-- name: lock.any_sector
SELECT sector_id FROM sector_availability ORDER BY event_id, sector_id LIMIT 1;

-- name: lock.rollback
ROLLBACK;

-- name: terminate.backends
SELECT pid, usename, pg_terminate_backend(pid) AS terminated FROM pg_stat_activity
WHERE usename = ANY($1::text[]) AND backend_type = 'client backend' AND pid <> pg_backend_pid();

-- name: terminate.one_pid
SELECT pg_terminate_backend($1::int) AS terminated;
