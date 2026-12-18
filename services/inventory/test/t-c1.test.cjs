const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const https = require("node:https");
const { test } = require("node:test");
const { loadInventoryConfig } = require("../dist/config/inventory-config");
const { CloudTasksExpiryScheduler } = require("../dist/reservations/expiry-scheduler");

const base = {
  DATABASE_URL: "postgres://x",
  GCP_PROJECT_ID: "p",
  SELF_URL: "https://self.example",
  TASKS_INVOKER_SERVICE_ACCOUNT: "sa@p.iam.gserviceaccount.com",
};

test("config: T_C1 defaults to off, accepts on, rejects other values", () => {
  const off = loadInventoryConfig(base);
  assert.equal(off.tC1, false);
  assert.equal(off.tC1TasksMaxSockets, 16);
  const on = loadInventoryConfig({ ...base, T_C1: "on", T_C1_TASKS_MAX_SOCKETS: "4" });
  assert.equal(on.tC1, true);
  assert.equal(on.tC1TasksMaxSockets, 4);
  assert.throws(() => loadInventoryConfig({ ...base, T_C1: "yes" }), /T_C1/);
  assert.throws(
    () => loadInventoryConfig({ ...base, T_C1: "on", T_C1_TASKS_MAX_SOCKETS: "0" }),
    /T_C1_TASKS_MAX_SOCKETS/,
  );
});

function fakeHttps(status, calls) {
  return (url, options, onResponse) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = (payload) => {
      calls.push({ url: String(url), options, payload: JSON.parse(payload.toString()) });
      const res = new EventEmitter();
      res.statusCode = status;
      onResponse(res);
      res.emit("end");
    };
    return req;
  };
}
const metadata = { accessToken: async () => "tok" };

test("T_C1=off keeps the shared HttpClient and creates no agent", () => {
  const scheduler = new CloudTasksExpiryScheduler(loadInventoryConfig(base), { metadata });
  assert.equal(scheduler.agent, undefined);
});

test("T_C1=on sends createTask through the keep-alive agent", async () => {
  const calls = [];
  const config = loadInventoryConfig({ ...base, T_C1: "on", T_C1_TASKS_MAX_SOCKETS: "8" });
  const scheduler = new CloudTasksExpiryScheduler(config, { metadata, httpsRequest: fakeHttps(200, calls) });
  assert.ok(scheduler.agent instanceof https.Agent);
  assert.equal(scheduler.agent.keepAlive, true);
  assert.equal(scheduler.agent.maxSockets, 8);
  await scheduler.schedule("r1", new Date("2026-01-01T00:00:00Z"), "c1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.agent, scheduler.agent);
  assert.equal(calls[0].options.headers.Authorization, "Bearer tok");
  assert.match(calls[0].url, /cloudtasks\.googleapis\.com\/v2\/projects\/p\/locations\/.*\/tasks$/);
  assert.match(calls[0].payload.task.name, /\/tasks\/r1$/);
});

test("T_C1=on treats 409 as already scheduled and other non-2xx as an error", async () => {
  const config = loadInventoryConfig({ ...base, T_C1: "on" });
  const ok409 = new CloudTasksExpiryScheduler(config, { metadata, httpsRequest: fakeHttps(409, []) });
  await ok409.schedule("r1", new Date(), "c1");
  const bad = new CloudTasksExpiryScheduler(config, { metadata, httpsRequest: fakeHttps(503, []) });
  await assert.rejects(bad.schedule("r1", new Date(), "c1"), /answered 503/);
});

test("warm() fetches the token once, never throws, and does nothing when off", async () => {
  let n = 0;
  const config = loadInventoryConfig({ ...base, T_C1: "on" });
  await new CloudTasksExpiryScheduler(config, { metadata: { accessToken: async () => void n++ } }).warm();
  assert.equal(n, 1);
  await new CloudTasksExpiryScheduler(config, {
    metadata: { accessToken: async () => Promise.reject(new Error("down")) },
  }).warm();
  await new CloudTasksExpiryScheduler(loadInventoryConfig(base), {
    metadata: { accessToken: async () => void n++ },
  }).warm();
  assert.equal(n, 1);
});
