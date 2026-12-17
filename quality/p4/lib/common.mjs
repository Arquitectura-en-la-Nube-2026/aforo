// Shared helpers of the P4 base (Node side: runner in the job, and operator-side tools).
// No thresholds here: expected values live only in quality/p4/thresholds.json.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const P4_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_DIR = path.resolve(P4_DIR, '../..');

/** Run id: <scenario>-<variant>-<phase>-r<k>, lowercase (README §6). */
export function runId({ scenario, variant, phase, rep, suffix = '' }) {
  return `${scenario}-${variant}-${phase}-r${rep}${suffix}`.toLowerCase();
}

/** Calibration phases: `cal`, or `cal-<suffix>` (e.g. cal-k750 for a C1-K level). */
export const isCalibrationPhase = (phase) => /^cal(-|$)/i.test(String(phase ?? ''));

export const correlationPrefix = (id) => `p4-${id}`;

/**
 * The services accept only UUID v4 correlation ids (packages/common normalizeCorrelationId replaces
 * anything else with a random UUID), so `${CORRELATION_PREFIX}-<uuid>` would never reach the logs.
 * The run is therefore encoded IN a v4 UUID: the first 8 hex digits are sha256(CORRELATION_PREFIX),
 * the next 4 encode the population. Logs of a run: jsonPayload.correlationId =~ "^<hex8>-".
 */
export const correlationHex = (prefix) => createHash('sha256').update(prefix).digest('hex').slice(0, 8);
export const populationHex = (pop) =>
  pop ? createHash('sha256').update(`pop|${pop}`).digest('hex').slice(0, 4) : '0000';

export function correlationId(hex8, pop) {
  const r = randomUUID().replace(/-/g, '');
  return `${hex8}-${populationHex(pop)}-4${r.slice(13, 16)}-${r.slice(16, 20)}-${r.slice(20, 32)}`;
}

/** Population of a correlation id among the known ones, or null. */
export function populationOf(cid, pops) {
  const h = String(cid ?? '').slice(9, 13);
  return pops.find((p) => populationHex(p) === h) ?? null;
}

export const isoUtc = (ms = Date.now()) => new Date(ms).toISOString();

export function readJson(file, fallback = undefined) {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${file}`);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function readNdjson(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

/** All files of `dir` matching `<base>.ndjson` or `<base>-<task>.ndjson`, concatenated. */
export function readTaskNdjson(dir, base) {
  if (!existsSync(dir)) return [];
  const re = new RegExp(`^${base}(-\\d+)?\\.ndjson$`);
  return readdirSync(dir)
    .filter((f) => re.test(f))
    .sort()
    .flatMap((f) => readNdjson(path.join(dir, f)));
}

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes). Returns arrays of strings. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** timeline.csv -> [{ t, event, source, detail }] */
export function readTimeline(file) {
  if (!existsSync(file)) return [];
  const rows = parseCsv(readFileSync(file, 'utf8'));
  const [head, ...rest] = rows;
  if (!head) return [];
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

export const csvField = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const idx = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
  return v[idx];
}

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** scenarios.json entry: scenarios[scenario][VARIANT] merged over scenarios[scenario]['*']. */
export function scenarioEntry(scenarios, scenario, variant) {
  const s = scenarios[String(scenario).toLowerCase()];
  if (!s) throw new Error(`scenario ${scenario} is not in scenarios.json`);
  const v = String(variant).toUpperCase();
  const key = Object.keys(s).find((k) => !k.startsWith('_') && k.toUpperCase() === v);
  if (!key && !s['*']) throw new Error(`variant ${variant} of ${scenario} is not in scenarios.json`);
  return { ...(s['*'] ?? {}), ...(key ? s[key] : {}) };
}
