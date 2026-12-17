-- Fixed statements of the privilege check (lib/bootstrap.mjs).

-- name: check.qa_reader_sees_inventory
SELECT usename, wait_event_type, wait_event, state FROM pg_stat_activity WHERE usename = 'inventory';

-- name: check.role_memberships
SELECT u.rolname AS member, r.rolname AS role FROM pg_auth_members m
JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member
WHERE u.rolname IN ('qa_reader', 'p4_injector') ORDER BY 1, 2;

-- name: check.own_pid
SELECT pg_backend_pid() AS pid;
