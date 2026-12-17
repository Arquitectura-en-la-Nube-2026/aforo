-- Fixed, read-only statements of the oracle (lib/oracle.mjs), run as qa_reader. One connection per DB.
-- Blocks are selected by name; parameters are positional ($1 ...). Nothing else is executed.

-- name: inventory.sector
SELECT event_id, sector_id, capacity, available FROM sector_availability WHERE event_id = $1;

-- name: inventory.active_reservations_count
SELECT count(*)::int AS n FROM reservation WHERE event_id = $1 AND status = 'ACTIVE';

-- name: inventory.active_expiring_soon_count
SELECT count(*)::int AS n FROM reservation WHERE status = 'ACTIVE' AND expires_at < now() + interval '10 min';

-- name: cluster.waiting_locks
SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted;

-- name: cluster.idle_in_transaction
SELECT count(*)::int AS n FROM pg_stat_activity
WHERE usename IN ('inventory', 'orders', 'catalog') AND state LIKE 'idle in transaction%';

-- name: cluster.connections
SELECT coalesce(usename, '') AS usename, coalesce(datname, '') AS datname, count(*)::int AS n
FROM pg_stat_activity WHERE backend_type = 'client backend' GROUP BY 1, 2 ORDER BY 1, 2;

-- name: cluster.activity_sample
SELECT coalesce(usename, '') AS usename, coalesce(state, '') AS state,
       coalesce(wait_event_type, '') AS wait_event_type, coalesce(wait_event, '') AS wait_event,
       count(*)::int AS count
FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()
GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4;

-- name: inventory.reservations
SELECT id, buyer_id, sector_id, quantity, status, expires_at, created_at, updated_at
FROM reservation WHERE event_id = $1;

-- name: orders.orders
SELECT id, buyer_id, sector_id, quantity, reservation_id, status, created_at, updated_at
FROM "order" WHERE event_id = $1;

-- name: orders.payments
SELECT p.id, p.order_id, p.status, p.created_at FROM payment p JOIN "order" o ON o.id = p.order_id
WHERE o.event_id = $1;

-- name: orders.order_paid_outbox
SELECT count(*)::int AS n FROM outbox
WHERE type = 'OrderPaid' AND payload -> 'data' ->> 'eventId' = $1;
