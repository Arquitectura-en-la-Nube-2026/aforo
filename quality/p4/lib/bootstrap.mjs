#!/usr/bin/env node
// make p4-bootstrap -> run.sh --bootstrap (job aforo-p4-runner only). The ONLY step that reads the
// owner DATABASE_URLs (/secrets/owner/<db>/url). It:
//   1. applies lib/sql/grants.sql statement by statement, each as the owner of its DB, reporting the
//      exact error of any refused statement (and continuing);
//   2. runs the privilege check: (a) qa_reader sees non-null wait_event_type of an `inventory`
//      backend; (b) p4_injector runs SELECT ... FOR UPDATE NOWAIT on a sector row inside a rolled-back
//      transaction; (c) p4_injector terminates one idle `inventory` backend (a connection opened
//      here for that purpose, never a service's); (d) EVAL of a 10 ms busy-loop on Redis;
//   3. records the role memberships of the QA users (cloudsqlsuperuser?).
// Writes /mnt/p4/_bootstrap/<timestamp>.json and prints a one-line summary per check. Exit 1 if a
// check fails. URLs and passwords are never printed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoUtc } from './common.mjs';
import { connect, grantStatements, q } from './db.mjs';
import { BUSY_LOOP_LUA } from './inject.mjs';

const SECRET_DIR = process.env.OWNER_SECRET_DIR || '/secrets/owner';
const ownerUrl = (db) => readFileSync(path.join(SECRET_DIR, db, 'url'), 'utf8').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function step(report, name, fn) {
  try {
    const detail = await fn();
    report.checks[name] = { ok: detail?.ok !== false, ...detail };
  } catch (error) {
    report.checks[name] = { ok: false, error: String(error.message), code: error.code };
  }
  const c = report.checks[name];
  console.log(`p4-bootstrap: ${name}: ${c.ok ? 'OK' : 'FAIL'}${c.error ? ` (${c.error})` : ''}`);
}

async function main() {
  const report = { t: isoUtc(), grants: [], checks: {}, memberships: [] };

  // 1. grants, as each DB owner
  const owners = {};
  for (const db of ['inventory', 'orders']) owners[db] = await connect({ url: ownerUrl(db), appName: 'aforo-p4-bootstrap' });
  for (const { db, sql } of grantStatements()) {
    try {
      await owners[db].query(sql);
      report.grants.push({ db, sql, ok: true });
    } catch (error) {
      report.grants.push({ db, sql, ok: false, error: String(error.message), code: error.code });
    }
  }
  for (const g of report.grants) console.log(`p4-bootstrap: grant [${g.db}] ${g.sql}: ${g.ok ? 'OK' : `REFUSED (${g.code}: ${g.error})`}`);

  // 2a. qa_reader sees another user's wait_event_type (the idle owner connection waits on ClientRead)
  await step(report, 'qa_reader_sees_wait_event', async () => {
    const c = await connect({ user: 'qa_reader', database: 'inventory', appName: 'aforo-p4-bootstrap' });
    try {
      const rows = await q(c, 'bootstrap-check.sql', 'check.qa_reader_sees_inventory');
      const nonNull = rows.filter((r) => r.wait_event_type != null).length;
      report.memberships = await q(c, 'bootstrap-check.sql', 'check.role_memberships');
      return { ok: nonNull > 0, inventoryBackends: rows.length, withWaitEventType: nonNull };
    } finally {
      await c.end();
    }
  });

  // 2b. p4_injector: FOR UPDATE NOWAIT on a sector row, rolled back
  await step(report, 'p4_injector_for_update_nowait', async () => {
    const c = await connect({ user: 'p4_injector', database: 'inventory', appName: 'aforo-p4-bootstrap' });
    try {
      const [row] = await q(c, 'inject.sql', 'lock.any_sector');
      if (!row) return { ok: false, error: 'no sector_availability row (run make seed first)' };
      await q(c, 'inject.sql', 'lock.begin');
      const locked = await q(c, 'inject.sql', 'lock.sector_for_update_nowait', [row.sector_id]);
      await q(c, 'inject.sql', 'lock.rollback');
      return { ok: locked.length === 1 };
    } finally {
      await c.end();
    }
  });

  // 2c. p4_injector terminates one idle inventory backend: a sacrificial owner connection
  await step(report, 'p4_injector_terminate_backend', async () => {
    const victim = await connect({ url: ownerUrl('inventory'), appName: 'aforo-p4-bootstrap-victim' });
    victim.on('error', () => {});
    const [{ pid }] = await q(victim, 'bootstrap-check.sql', 'check.own_pid');
    const c = await connect({ user: 'p4_injector', database: 'inventory', appName: 'aforo-p4-bootstrap' });
    try {
      const [{ terminated }] = await q(c, 'inject.sql', 'terminate.one_pid', [pid]);
      await sleep(500);
      return { ok: terminated === true };
    } finally {
      await c.end();
      await victim.end().catch(() => {});
    }
  });

  // 2d. Redis EVAL busy-loop of 10 ms
  await step(report, 'redis_eval_busy_loop', async () => {
    if (!process.env.REDIS_URL) return { ok: false, error: 'REDIS_URL empty (Memorystore off)' };
    const { default: Redis } = await import('ioredis');
    const r = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
    try {
      const t0 = Date.now();
      await r.eval(BUSY_LOOP_LUA, 0, '10');
      return { ok: true, elapsedMs: Date.now() - t0 };
    } finally {
      r.disconnect();
    }
  });

  for (const c of Object.values(owners)) await c.end().catch(() => {});

  report.cloudsqlsuperuser = report.memberships.filter((m) => m.role === 'cloudsqlsuperuser').map((m) => m.member);
  console.log(`p4-bootstrap: memberships ${JSON.stringify(report.memberships)}`);
  const dir = path.join(process.env.EVIDENCE_MOUNT || '/mnt/p4', '_bootstrap');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${report.t.replace(/[:.]/g, '-')}.json`), JSON.stringify(report, null, 2));
  const ok = Object.values(report.checks).every((c) => c.ok);
  console.log(`p4-bootstrap: privilege check ${ok ? 'PASSED' : 'FAILED'}`);
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'p4 bootstrap failed', error: String(error.message) }));
  process.exit(1);
});
