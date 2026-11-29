-- P2 fixture: one published event with sales rules and one sector, in the INVENTORY database
-- (services/inventory/migrations/001_init.sql). It is what Catalog's EventPublished +
-- SalesRulesConfigured would have projected; inventory answers 404 NOT_FOUND unless both
-- published_at and rules_at are set. Orders keeps no projection: it only needs this in inventory.
-- One statement (a data-modifying CTE) so it can take bind parameters:
--   $1 event_id  $2 sector_id  $3 capacity  $4 available  $5 price_cents
--   $6 max_tickets_per_person  $7 reservation_ttl_seconds (>= 30)  $8 event name  $9 sector name
WITH event AS (
  INSERT INTO event_projection (
    event_id, name, sales_opens_at, sales_closes_at, published_at,
    max_tickets_per_person, reservation_ttl_seconds, rules_at
  ) VALUES (
    $1, $8, now() - interval '1 day', now() + interval '30 days', now(),
    $6, $7, now()
  )
  RETURNING event_id
)
INSERT INTO sector_availability (event_id, sector_id, name, capacity, available, price_cents, currency)
SELECT event_id, $2, $9, $3, $4, $5, 'COP' FROM event
RETURNING event_id, sector_id, capacity, available, price_cents;
