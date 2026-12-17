-- One-off grants for the QA users (make p4-bootstrap -> run.sh --bootstrap). Idempotent: GRANT of
-- an existing privilege is a no-op. Each block runs connected as the owner of its database (the
-- tables belong to the service user that ran the migrations). Statements run one by one; a refused
-- statement is reported with its exact error and the rest continue.

-- db: inventory
GRANT CONNECT ON DATABASE inventory TO qa_reader, p4_injector;
-- db: inventory
GRANT SELECT ON reservation, sector_availability, event_projection, buyer_event_total, outbox, inbox TO qa_reader;
-- db: inventory
GRANT SELECT, UPDATE ON sector_availability TO p4_injector;
-- db: inventory
GRANT pg_read_all_stats TO qa_reader;
-- db: inventory
GRANT pg_signal_backend TO p4_injector;

-- db: orders
GRANT CONNECT ON DATABASE orders TO qa_reader;
-- db: orders
GRANT SELECT ON "order", payment, outbox, inbox TO qa_reader;
