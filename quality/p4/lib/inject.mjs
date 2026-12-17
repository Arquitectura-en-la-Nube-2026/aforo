#!/usr/bin/env node
// Fault injectors (README §5), TASK 0 ONLY, launched by the runner as a child process at fault.atS:
//   FLT-01 holdRowLock({ sectorId, seconds: 5 })              p4_injector, SELECT ... FOR UPDATE, then ROLLBACK
//   FLT-02 terminateBackends({ users: ['inventory','orders'] }) p4_injector, pg_terminate_backend (instantaneous)
//   FLT-05 redisBusy({ ms: 2000 })                             EVAL busy-loop on Memorystore (Direct VPC egress)
// FLT-03/04/06 are operator actions marked with make p4-mark. Each injector writes fault_start /
// fault_end marks to timeline.csv in OUT_DIR. CLI: node lib/inject.mjs FLT-01 --sector <id> [--seconds 5]
import { pathToFileURL } from 'node:url';
import { connect, q } from './db.mjs';
import { mark } from './oracle.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const BUSY_LOOP_LUA = `
local t0 = redis.call('TIME')
local start = tonumber(t0[1]) * 1000000 + tonumber(t0[2])
local limit = tonumber(ARGV[1]) * 1000
while true do
  local t = redis.call('TIME')
  if (tonumber(t[1]) * 1000000 + tonumber(t[2])) - start >= limit then break end
end
return 1`;

// Brief 71 item 4: the fault must be VERIFIED. A no-op fault (0 rows locked, 0 backends terminated) throws, so the
// CLI writes fault_error and no fault_end (the extractor then has no fault: R2 = R3 = null, never a PASS).
// `deps` exists for the self-test (scripts/c2.metrics.selftest.mjs); production uses the real connection and marks.
const REAL = { connect, q, mark };

export async function holdRowLock({ sectorId, seconds = 5 }, deps = REAL) {
  const c = await deps.connect({ user: 'p4_injector', database: 'inventory', appName: 'aforo-p4-inject' });
  try {
    await deps.q(c, 'inject.sql', 'lock.begin');
    const rows = await deps.q(c, 'inject.sql', 'lock.sector_for_update', [sectorId]);
    if (rows.length !== 1) throw new Error(`FLT-01: SELECT ... FOR UPDATE locked ${rows.length} rows of sector ${sectorId} (expected exactly 1): the fault was not applied`);
    deps.mark('fault_start', { fault: 'FLT-01', sectorId, rows: rows.length });
    await sleep(seconds * 1000);
    await deps.q(c, 'inject.sql', 'lock.rollback');
    deps.mark('fault_end', { fault: 'FLT-01' });
  } finally {
    await c.end(); // also releases the lock when the injector crashes
  }
}

export async function terminateBackends({ users = ['inventory', 'orders'] }, deps = REAL) {
  const c = await deps.connect({ user: 'p4_injector', database: 'inventory', appName: 'aforo-p4-inject' });
  try {
    const t = deps.mark('fault_start', { fault: 'FLT-02', users });
    const rows = await deps.q(c, 'inject.sql', 'terminate.backends', [users]);
    const terminated = rows.filter((r) => r.terminated).length;
    if (terminated === 0) throw new Error(`FLT-02: pg_terminate_backend terminated 0 of ${rows.length} candidate backends of ${users.join(',')}: the fault was not applied`);
    deps.mark('fault_end', { fault: 'FLT-02', terminated, candidates: rows.length, instantaneous: true, startedAt: t });
    return { terminated, candidates: rows.length };
  } finally {
    await c.end();
  }
}

export async function redisBusy({ ms = 2000 }) {
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL is empty (Memorystore off): FLT-05 not executed');
  const { default: Redis } = await import('ioredis');
  const r = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
  try {
    mark('fault_start', { fault: 'FLT-05', ms });
    await r.eval(BUSY_LOOP_LUA, 0, String(ms));
    mark('fault_end', { fault: 'FLT-05' });
  } finally {
    r.disconnect();
  }
}

async function main(argv) {
  const [id, ...rest] = argv;
  const opt = {};
  for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, '')] = rest[i + 1];
  if (id === 'FLT-01') return holdRowLock({ sectorId: opt.sector, seconds: Number(opt.seconds ?? 5) });
  if (id === 'FLT-02') return terminateBackends({ users: (opt.users ?? 'inventory,orders').split(',') });
  if (id === 'FLT-05') return redisBusy({ ms: Number(opt.ms ?? 2000) });
  throw new Error(`unknown fault ${id} (FLT-01, FLT-02, FLT-05; the others are operator actions)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    () => process.exit(0),
    (error) => {
      mark('fault_error', { error: String(error.message) });
      console.error(JSON.stringify({ severity: 'ERROR', message: 'p4 injector failed', error: String(error.message) }));
      process.exit(1);
    },
  );
}
