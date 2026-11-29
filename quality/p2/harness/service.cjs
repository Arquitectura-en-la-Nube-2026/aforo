'use strict';
// Services under test run as child processes from their built dist/ (npm run build:p2 first),
// each on a free port, with an explicit environment (no inherited DATABASE_URL & co.).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ROOT, freePort, waitUntil, logFile } = require('./util.cjs');

/** Services with a database run `node dist/db/migrate.js` (the same Cloud Run job, infra/envs/dev/services.tf). */
const MIGRATES = { inventory: true, orders: true, gateway: false };

const READY_TIMEOUT_MS = 30000;

function childEnv(env) {
  // Only what Node needs from the parent; everything else is explicit.
  const keep = ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'LANG'];
  const base = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  return { ...base, ...env };
}

function tail(file, lines = 40) {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

function migrate(name, cwd, env, log) {
  return new Promise((resolve, reject) => {
    const out = fs.openSync(log, 'a');
    const child = spawn(process.execPath, ['dist/db/migrate.js'], { cwd, env, stdio: ['ignore', out, out] });
    child.on('error', reject);
    child.on('exit', (code) => {
      fs.closeSync(out);
      if (code === 0) resolve();
      else reject(new Error(`${name}: migration exited ${code}\n${tail(log)}`));
    });
  });
}

/**
 * startService('orders', env) → { name, url, port, logFile, logs(), stop() }
 * Migrates (inventory, orders), spawns services/<name>/dist/main.js on a free port (PORT), waits
 * for GET /health/ready = 200. Use baseEnv() for `env`. The child's stdout/stderr go to logFile.
 */
async function startService(name, env, { port } = {}) {
  if (!(name in MIGRATES)) throw new Error(`startService: unknown service ${name}`);
  const cwd = path.join(ROOT, 'services', name);
  const main = path.join(cwd, 'dist', 'main.js');
  if (!fs.existsSync(main)) throw new Error(`startService: ${main} not found; run "npm run build:p2" first`);

  const listenPort = port ?? (await freePort());
  const fullEnv = childEnv({ ...env, PORT: String(listenPort) });
  const log = logFile(name);
  fs.writeFileSync(log, '');

  if (MIGRATES[name]) await migrate(name, cwd, fullEnv, log);

  const out = fs.openSync(log, 'a');
  const child = spawn(process.execPath, ['dist/main.js'], { cwd, env: fullEnv, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  let exited = null;
  const exit = new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      exited = { code, signal };
      resolve(exited);
    }),
  );

  const url = `http://127.0.0.1:${listenPort}`;
  try {
    // Stops polling as soon as the child exits (a config error should not wait out the timeout).
    await waitUntil(async () => exited || (await fetch(`${url}/health/ready`)).status === 200, READY_TIMEOUT_MS, 200);
    if (exited) throw new Error(`process exited (${exited.code ?? exited.signal})`);
  } catch (error) {
    if (!exited) child.kill('SIGKILL');
    throw new Error(`${name} did not become ready on ${url}: ${error.message}\n--- ${log}\n${tail(log)}`);
  }

  const stop = async () => {
    if (exited) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    await exit;
    clearTimeout(timer);
  };

  return { name, url, port: listenPort, logFile: log, logs: () => fs.readFileSync(log, 'utf8'), stop };
}

module.exports = { startService };
