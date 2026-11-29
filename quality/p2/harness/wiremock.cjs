'use strict';
// The payment provider (PSP) virtualized with WireMock 3.9.1 (assumption A0), driven through its
// admin API with fetch. Fallback without Docker: P2_WIREMOCK_URL=<a running WireMock 3.9.1>.
const fs = require('node:fs');
const { logFile } = require('./util.cjs');

const IMAGE = 'wiremock/wiremock:3.9.1';

async function admin(url, path, init) {
  const response = await fetch(`${url}/__admin${path}`, init);
  const text = await response.text();
  if (!response.ok) throw new Error(`WireMock admin ${init?.method ?? 'GET'} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/** startWireMock() → { url, stub(mapping), journal(), unmatched(), reset(), stop() } */
async function startWireMock() {
  let container;
  let url = process.env.P2_WIREMOCK_URL?.replace(/\/+$/, '');
  if (!url) {
    const { GenericContainer, Wait } = require('testcontainers');
    const log = fs.createWriteStream(logFile('wiremock'));
    container = await new GenericContainer(IMAGE)
      .withExposedPorts(8080)
      .withCommand(['--disable-banner'])
      .withWaitStrategy(Wait.forHttp('/__admin/health', 8080).forStatusCode(200))
      .withLogConsumer((stream) => stream.pipe(log))
      .start();
    url = `http://${container.getHost()}:${container.getMappedPort(8080)}`;
  }
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const wm = {
    url,
    /** Adds one stub mapping (WireMock JSON format); returns the stored mapping. */
    stub: (mapping) => admin(url, '/mappings', json('POST', mapping)),
    /** Every request WireMock received since the last reset, oldest first. */
    journal: async () => ((await admin(url, '/requests')).requests ?? []).slice().reverse(),
    /** Requests that matched no stub (e.g. a body that failed matchesJsonSchema). */
    unmatched: async () => (await admin(url, '/requests/unmatched')).requests ?? [],
    /** Removes stubs, the journal and scenario states. */
    reset: () => admin(url, '/reset', { method: 'POST' }),
    stop: async () => {
      if (container) await container.stop();
      else await wm.reset();
    },
  };
  await wm.reset();
  return wm;
}

module.exports = { startWireMock };
