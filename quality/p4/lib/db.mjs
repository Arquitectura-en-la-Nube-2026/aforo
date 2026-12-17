// SQL access of the runner: fixed statements from lib/sql/*.sql only, one connection per DB and user.
// Connections go through the Cloud SQL connector socket mounted at /cloudsql (CLOUDSQL_SOCKET).
// Passwords come from the job's secret env; they are never logged.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SQL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sql');
const cache = new Map();

/** Named blocks (`-- name: x`) of lib/sql/<file>.sql. */
export function statements(file) {
  if (!cache.has(file)) {
    const text = readFileSync(path.join(SQL_DIR, file), 'utf8');
    const map = {};
    let name = null;
    for (const line of text.split('\n')) {
      const m = /^--\s*name:\s*(\S+)/.exec(line);
      if (m) {
        name = m[1];
        map[name] = '';
      } else if (name && !line.startsWith('--')) map[name] += `${line}\n`;
    }
    for (const k of Object.keys(map)) map[k] = map[k].trim().replace(/;$/, '');
    cache.set(file, map);
  }
  return cache.get(file);
}

/** `-- db: <name>` blocks of grants.sql -> [{ db, sql }] in file order. */
export function grantStatements() {
  const text = readFileSync(path.join(SQL_DIR, 'grants.sql'), 'utf8');
  const out = [];
  let db = null;
  for (const line of text.split('\n')) {
    const m = /^--\s*db:\s*(\S+)/.exec(line);
    if (m) db = m[1];
    else if (db && line.trim() && !line.startsWith('--')) {
      out.push({ db, sql: line.trim().replace(/;$/, '') });
      db = null;
    }
  }
  return out;
}

const PASSWORD_ENV = { qa_reader: 'QA_READER_PASSWORD', p4_injector: 'P4_INJECTOR_PASSWORD' };

/** pg.Client for `user` on `database` (qa_reader / p4_injector), or from an owner URL. */
export async function connect({ user, database, url, appName = 'aforo-p4' }) {
  const { default: pg } = await import('pg');
  const config = url
    ? { connectionString: url }
    : {
        host: process.env.CLOUDSQL_SOCKET,
        user,
        database,
        password: process.env[PASSWORD_ENV[user]],
      };
  if (!url && (!config.host || !config.password))
    throw new Error(`no Cloud SQL socket or password for ${user} (CLOUDSQL_SOCKET / ${PASSWORD_ENV[user]})`);
  const client = new pg.Client({ ...config, application_name: appName, connectionTimeoutMillis: 10_000 });
  await client.connect();
  return client;
}

/** Runs the named fixed statement of `file` with `params`; returns the rows. */
export async function q(client, file, name, params = []) {
  const sql = statements(file)[name];
  if (!sql) throw new Error(`no statement ${name} in lib/sql/${file}`);
  return (await client.query(sql, params)).rows;
}
