'use strict';
// Small helpers shared by every P2 suite: free ports, polling, strict expected-fail, fresh ids,
// per-run log files.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = path.resolve(__dirname, '../../..');

/** A port nobody listens on: connections to it are refused at once (used to switch off Pub/Sub). */
const CLOSED_PORT = 1;
const CLOSED_URL = `http://127.0.0.1:${CLOSED_PORT}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Polls fn() until it returns a truthy value and returns that value. Exceptions thrown by fn count
 * as "not yet". On timeout the last exception (if any) is included in the error.
 */
async function waitUntil(fn, ms = 10000, every = 100) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) {
      throw new Error(`waitUntil: timed out after ${ms} ms${last ? ` (last error: ${last.message})` : ''}`);
    }
    await new Promise((r) => setTimeout(r, every));
  }
}

/**
 * Strict expected-fail. Use as the test body: test('TC-S1-02 ...', xfail('TC-S1-02', 'D-17 ...', async (t) => {...})).
 * The test passes only while fn fails (the known defect is still there); if fn starts passing, the
 * test turns red so the case is reviewed. The verdict reporter prints XFAIL for it.
 */
function xfail(id, defect, fn) {
  return async (t) => {
    let failure;
    try {
      await fn(t);
    } catch (error) {
      failure = error;
    }
    if (!failure) throw new Error(`${id} expected to fail (${defect}) but passed: review the case and the finding`);
    if (t && typeof t.diagnostic === 'function') {
      t.diagnostic(`xfail: ${defect} :: ${String(failure.message).split('\n')[0]}`);
    }
  };
}

const ids = { v4: () => randomUUID() };

/** Where service and container logs of this run go (run.sh sets P2_LOG_DIR per unit). */
function logDir() {
  const dir = process.env.P2_LOG_DIR || path.join(ROOT, 'quality', 'reports', 'p2', 'logs', 'adhoc');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function logFile(name) {
  return path.join(logDir(), `${name}-${process.pid}-${Date.now()}.log`);
}

module.exports = { ROOT, CLOSED_PORT, CLOSED_URL, freePort, waitUntil, xfail, ids, logDir, logFile };
