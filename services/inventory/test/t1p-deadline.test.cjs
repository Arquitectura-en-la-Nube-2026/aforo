const assert = require("node:assert/strict");
const { test } = require("node:test");
const { loadInventoryConfig } = require("../dist/config/inventory-config");
const { parseRequestDeadline } = require("../dist/reservations/validation");
const { ReservationsService } = require("../dist/reservations/reservations.service");

const base = { DATABASE_URL: "postgres://x", GCP_PROJECT_ID: "p", EXPIRY_SCHEDULER: "local" };
const input = {
  eventId: "8f1b2c3d-0000-4000-8000-000000000001",
  sectorId: "a1a1a1a1-0000-4000-8000-000000000001",
  quantity: 2,
  buyerId: "11111111-1111-4111-8111-111111111111",
};

/** A fake DB that mimics BEGIN/COMMIT/ROLLBACK; the limit-check query can be slowed down. */
function build(env, { limitDelayMs = 0 } = {}) {
  const state = { began: 0, committed: 0, rolledBack: 0, scheduled: 0 };
  const q = {
    async query(text) {
      if (text.includes("FROM event_projection"))
        return { rowCount: 1, rows: [{ max_tickets_per_person: 4, reservation_ttl_seconds: 480 }] };
      if (text.includes("UPDATE sector_availability")) return { rowCount: 1, rows: [{ price_cents: "1000" }] };
      if (text.includes("INSERT INTO reservation")) return { rowCount: 1, rows: [{ expires_at: new Date() }] };
      if (text.includes("FROM buyer_event_total")) {
        if (limitDelayMs) await new Promise((r) => setTimeout(r, limitDelayMs));
        return { rowCount: 0, rows: [] };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
  const db = {
    async tx(work) {
      state.began += 1;
      try {
        const result = await work(q);
        state.committed += 1;
        return result;
      } catch (error) {
        state.rolledBack += 1;
        throw error;
      }
    },
  };
  const scheduler = { schedule: async () => void (state.scheduled += 1) };
  const service = new ReservationsService(db, {}, scheduler, loadInventoryConfig({ ...base, ...env }));
  const logs = [];
  service.logger = { write: (severity, message, fields) => logs.push({ severity, message, ...fields }) };
  return { service, state, logs };
}

test("config: DEADLINE_ROLLBACK defaults to off with a 200 ms margin; parses on; rejects garbage", () => {
  const c = loadInventoryConfig(base);
  assert.equal(c.deadlineRollback, false);
  assert.equal(c.deadlineRollbackMarginMs, 200);
  const on = loadInventoryConfig({ ...base, DEADLINE_ROLLBACK: "on", DEADLINE_ROLLBACK_MARGIN_MS: "50" });
  assert.equal(on.deadlineRollback, true);
  assert.equal(on.deadlineRollbackMarginMs, 50);
  assert.throws(() => loadInventoryConfig({ ...base, DEADLINE_ROLLBACK: "yes" }), /DEADLINE_ROLLBACK/);
  assert.throws(() => loadInventoryConfig({ ...base, DEADLINE_ROLLBACK_MARGIN_MS: "-1" }), /DEADLINE_ROLLBACK_MARGIN_MS/);
});

test("parseRequestDeadline accepts epoch ms digits only", () => {
  assert.equal(parseRequestDeadline("1766000000000"), 1766000000000);
  assert.equal(parseRequestDeadline([" 1766000000000 "]), 1766000000000);
  for (const bad of [undefined, "", "abc", "-5", "1.5", "2026-12-18T00:00:00Z", "0", "99999999999999999999"])
    assert.equal(parseRequestDeadline(bad), undefined, String(bad));
});

test("on: commits when the budget is fine", async () => {
  const { service, state, logs } = build({ DEADLINE_ROLLBACK: "on" });
  const result = await service.reserve(input, Date.now() + 5000);
  assert.equal(result.status, "ACTIVE");
  assert.deepEqual([state.committed, state.rolledBack, state.scheduled], [1, 0, 1]);
  assert.equal(logs.length, 0);
});

test("on: rolls back when the budget is exhausted before commit, and does not schedule expiry", async () => {
  const { service, state, logs } = build({ DEADLINE_ROLLBACK: "on", DEADLINE_ROLLBACK_MARGIN_MS: "20" }, { limitDelayMs: 100 });
  await assert.rejects(
    service.reserve(input, Date.now() + 80),
    (error) => error.code === "INTERNAL" && /rolled back/.test(error.detail ?? error.message),
  );
  assert.deepEqual([state.committed, state.rolledBack, state.scheduled], [0, 1, 0]);
  const log = logs.find((l) => l.event === "deadline_rollback");
  assert.equal(log.phase, "before_commit");
  assert.ok(log.remainingMs < 20);
});

test("on: rolls back when remaining is below the margin even if the deadline is not yet past", async () => {
  const { service, state } = build({ DEADLINE_ROLLBACK: "on", DEADLINE_ROLLBACK_MARGIN_MS: "500" });
  await assert.rejects(service.reserve(input, Date.now() + 300), (error) => error.code === "INTERNAL");
  assert.equal(state.rolledBack, 1);
});

test("on: a deadline already passed on arrival is rejected before the transaction opens", async () => {
  const { service, state, logs } = build({ DEADLINE_ROLLBACK: "on" });
  await assert.rejects(service.reserve(input, Date.now() - 1), (error) => error.code === "INTERNAL");
  assert.equal(state.began, 0);
  assert.equal(logs[0].phase, "on_arrival");
});

test("on: a missing deadline keeps the current behaviour", async () => {
  const { service, state } = build({ DEADLINE_ROLLBACK: "on", DEADLINE_ROLLBACK_MARGIN_MS: "20" }, { limitDelayMs: 50 });
  const result = await service.reserve(input, undefined);
  assert.equal(result.status, "ACTIVE");
  assert.deepEqual([state.committed, state.rolledBack], [1, 0]);
});

test("off: the header is ignored even when the budget is exhausted", async () => {
  const { service, state, logs } = build({}, { limitDelayMs: 50 });
  const result = await service.reserve(input, Date.now() - 1000);
  assert.equal(result.status, "ACTIVE");
  assert.deepEqual([state.began, state.committed, state.rolledBack, logs.length], [1, 1, 0, 0]);
});
