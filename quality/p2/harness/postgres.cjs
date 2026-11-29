'use strict';
// One PostgreSQL 17 per suite, one database per service (no service reads another's database).
// Default: a Testcontainers postgres:17 that lives only for the suite. Fallback without Docker:
// P2_PG_URL=<admin URL of a throwaway PostgreSQL 17>; the harness then creates uniquely named
// databases there and drops them on stop().
const fs = require('node:fs');
const { Client } = require('pg');
const { logFile } = require('./util.cjs');

const IMAGE = 'postgres:17';
const NAME = /^[a-z][a-z0-9_]*$/;

function withDatabase(uri, db) {
  const url = new URL(uri);
  url.pathname = `/${db}`;
  return url.toString();
}

async function adminQuery(adminUri, sql) {
  const client = new Client({ connectionString: adminUri });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/**
 * startPostgres(['inventory', 'orders']) → { urlFor(db), query(db, sql, ...args), truncateAll(db), stop() }
 * `db` is the service name; query() opens an independent connection (the oracle side of K1/K2).
 */
async function startPostgres(dbs) {
  for (const db of dbs) if (!NAME.test(db)) throw new Error(`startPostgres: bad database name ${db}`);
  let adminUri;
  let container;
  let suffix = '_test';
  if (process.env.P2_PG_URL) {
    adminUri = process.env.P2_PG_URL;
    suffix = `_p2_${process.pid}_${Date.now().toString(36)}`;
  } else {
    const { PostgreSqlContainer } = require('@testcontainers/postgresql');
    const log = fs.createWriteStream(logFile('postgres'));
    container = await new PostgreSqlContainer(IMAGE)
      .withLogConsumer((stream) => stream.pipe(log))
      .start();
    adminUri = container.getConnectionUri();
  }

  const names = Object.fromEntries(dbs.map((db) => [db, `${db}${suffix}`]));
  for (const db of dbs) await adminQuery(adminUri, `CREATE DATABASE ${names[db]}`);

  const urlFor = (db) => {
    if (!names[db]) throw new Error(`startPostgres: no database for ${db} (started: ${dbs.join(', ')})`);
    return withDatabase(adminUri, names[db]);
  };

  /** Runs one statement on a fresh connection and returns its rows. */
  const query = async (db, sql, ...args) => {
    const client = new Client({ connectionString: urlFor(db) });
    await client.connect();
    try {
      return (await client.query(sql, args)).rows;
    } finally {
      await client.end();
    }
  };

  /** Empties every table of `db` except the migration ledger (schema_migration). */
  const truncateAll = (db) =>
    query(
      db,
      `DO $$ DECLARE t text; BEGIN
         FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migration'
         LOOP EXECUTE format('TRUNCATE %I CASCADE', t); END LOOP;
       END $$`,
    );

  const stop = async () => {
    if (container) {
      await container.stop();
      return;
    }
    for (const db of dbs) {
      await adminQuery(adminUri, `DROP DATABASE IF EXISTS ${names[db]} WITH (FORCE)`).catch(() => {});
    }
  };

  return { urlFor, query, truncateAll, stop };
}

module.exports = { startPostgres };
