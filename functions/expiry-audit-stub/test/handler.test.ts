import { test } from "node:test";
import assert from "node:assert/strict";
import { StructuredLogger, type LogFields, type Severity } from "@aforo/common";
import { onReservationExpired, type Deps } from "../src/handler.ts";
import { createFirestoreInbox, type DocRef, type FirestoreLike, type FirestoreTx } from "../src/inbox.ts";

const MESSAGE_ID = "11111111-1111-4111-8111-111111111111";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    messageId: MESSAGE_ID,
    type: "ReservationExpired",
    version: 1,
    occurredAt: "2026-12-17T20:00:00Z",
    correlationId: uuid(9),
    producer: "inventory",
    data: {
      reservationId: uuid(2), eventId: uuid(4), sectorId: uuid(5),
      buyerId: uuid(6), quantity: 2, expiredAt: "2026-12-17T20:00:00Z",
    },
    ...overrides,
  };
}
const push = (message: unknown) => ({ message: { data: Buffer.from(JSON.stringify(message)).toString("base64") } });

/** Fake Firestore: `docs` is the "database" and outlives any consumer built on it. */
function fakeFirestore(docs: Set<string>): FirestoreLike {
  return {
    collection: (name) => ({ doc: (id): DocRef => ({ id: `${name}/${id}` }) }),
    async runTransaction<T>(work: (tx: FirestoreTx) => Promise<T>): Promise<T> {
      const staged: string[] = [];
      const tx: FirestoreTx = {
        get: async (ref) => ({ exists: docs.has(ref.id) }),
        create: (ref) => void staged.push(ref.id),
      };
      const out = await work(tx); // an exception aborts: nothing is committed
      for (const id of staged) docs.add(id);
      return out;
    },
  };
}

function consumer(docs: Set<string>) {
  const lines: { severity: Severity; fields: LogFields }[] = [];
  const logger = new StructuredLogger("test");
  logger.write = (severity, _m, fields = {}) => void lines.push({ severity, fields });
  const deps: Deps = { logger, inbox: createFirestoreInbox(fakeFirestore(docs), "expiry_audit_inbox") };
  return { deps, events: () => lines.map((l) => l.fields.event) };
}

test("valid ReservationExpired is accepted and logs expiry_audited once", async () => {
  const c = consumer(new Set());
  assert.equal((await onReservationExpired(c.deps, push(envelope()))).status, 204);
  assert.deepEqual(c.events(), ["expiry_audited"]);
});

test("I5 invalid envelopes answer 400 and record nothing", async () => {
  const docs = new Set<string>();
  const c = consumer(docs);
  const bad = [
    {}, "x", { message: {} }, { message: { data: "%%%" } },
    push({ ...envelope(), messageId: "not-a-uuid" }),
    push({ ...envelope(), type: "OrderPaid" }),
    push({ ...envelope(), data: {} }),
    push({ ...envelope(), extra: 1 }),
  ];
  for (const body of bad) assert.equal((await onReservationExpired(c.deps, body)).status, 400);
  assert.equal(docs.size, 0);
  assert.ok(c.events().every((e) => e === "expiry_audit_invalid"));
});

test("I5 a repeated messageId is deduplicated", async () => {
  const c = consumer(new Set());
  await onReservationExpired(c.deps, push(envelope()));
  assert.equal((await onReservationExpired(c.deps, push(envelope()))).status, 204);
  assert.deepEqual(c.events(), ["expiry_audited", "expiry_audit_duplicate"]);
});

test("I5 dedup survives a restart and a second instance (state is in the store, not the consumer)", async () => {
  const docs = new Set<string>();
  await onReservationExpired(consumer(docs).deps, push(envelope()));
  const restarted = consumer(docs); // new deps, same durable store
  await onReservationExpired(restarted.deps, push(envelope()));
  assert.deepEqual(restarted.events(), ["expiry_audit_duplicate"]);
});

test("a different messageId is processed", async () => {
  const c = consumer(new Set());
  await onReservationExpired(c.deps, push(envelope()));
  await onReservationExpired(c.deps, push(envelope({ messageId: uuid(77) })));
  assert.deepEqual(c.events(), ["expiry_audited", "expiry_audited"]);
});

test("a store failure propagates (the route answers 500 and Pub/Sub retries)", async () => {
  const db = fakeFirestore(new Set());
  db.runTransaction = () => Promise.reject(new Error("unavailable"));
  const deps: Deps = { logger: new StructuredLogger("t"), inbox: createFirestoreInbox(db, "c") };
  await assert.rejects(onReservationExpired(deps, push(envelope())), /unavailable/);
});
