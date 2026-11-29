'use strict';
// Quality P2 harness: one require for every suite.
//   const h = require('../harness/index.cjs');
// See quality/p2/README.md ("Harness") for the signatures.
const { startPostgres } = require('./postgres.cjs');
const { startService } = require('./service.cjs');
const { startWireMock } = require('./wiremock.cjs');
const { seed } = require('./seed.cjs');
const { baseEnv, WEBHOOK_SECRET, AUTH_SECRET, AUTH_ISSUER, FRONTEND_ORIGIN, GCP_PROJECT_ID } = require('./env.cjs');
const { loginDev, signWebhook } = require('./auth.cjs');
const { waitUntil, xfail, ids, freePort, CLOSED_URL, ROOT } = require('./util.cjs');

module.exports = {
  startPostgres,
  startService,
  startWireMock,
  waitUntil,
  xfail,
  ids,
  seed,
  baseEnv,
  loginDev,
  signWebhook,
  freePort,
  WEBHOOK_SECRET,
  AUTH_SECRET,
  AUTH_ISSUER,
  FRONTEND_ORIGIN,
  GCP_PROJECT_ID,
  CLOSED_URL,
  ROOT,
};
