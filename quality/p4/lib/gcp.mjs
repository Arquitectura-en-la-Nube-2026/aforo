// Operator-side GCP helpers (Julián's machine): read-only gcloud describe/list and Cloud Monitoring
// reads through REST with the operator's access token. Nothing here creates or changes a resource.
import { execFileSync } from 'node:child_process';

export const PROJECT = process.env.PROJECT || 'aforo-teamf';
export const REGION = process.env.REGION || 'southamerica-east1';

export function gcloudJson(args, { regional = true } = {}) {
  const out = execFileSync('gcloud', [...args, '--project', PROJECT, ...(regional ? ['--region', REGION] : []), '--format=json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(out || 'null');
}

export function tryGcloudJson(args, opts) {
  try {
    return gcloudJson(args, opts);
  } catch {
    return null;
  }
}

let token = null;
let tokenAt = 0;
// Re-fetched every 4 min: a token cached for the whole run expired mid-run (c3-base-base-r1 monitoring 401, DEVIATIONS 11.8).
export function accessToken() {
  if (!token || Date.now() - tokenAt > 240_000) {
    token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    tokenAt = Date.now();
  }
  return token;
}

/** Cloud Monitoring timeSeries.list (all pages). */
export async function timeSeries({ filter, startMs, endMs, aggregation = {} }) {
  const out = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({
      filter,
      'interval.startTime': new Date(startMs).toISOString(),
      'interval.endTime': new Date(endMs).toISOString(),
      ...aggregation,
      ...(pageToken ? { pageToken } : {}),
    });
    const res = await fetch(`https://monitoring.googleapis.com/v3/projects/${PROJECT}/timeSeries?${p}`, {
      headers: { Authorization: `Bearer ${accessToken()}` },
    });
    if (!res.ok) throw new Error(`monitoring ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = await res.json();
    out.push(...(body.timeSeries ?? []));
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

const pointValue = (p) => {
  const v = p.value ?? {};
  return Number(v.int64Value ?? v.doubleValue ?? v.distributionValue?.mean ?? 0);
};

/** Max over [startMs, endMs] of the per-service instance count (summed over state), by service. */
export async function instanceCounts(startMs, endMs) {
  const ts = await timeSeries({
    filter: 'metric.type="run.googleapis.com/container/instance_count" AND resource.type="cloud_run_revision"',
    startMs,
    endMs,
    aggregation: {
      'aggregation.alignmentPeriod': '60s',
      'aggregation.perSeriesAligner': 'ALIGN_MAX',
      'aggregation.crossSeriesReducer': 'REDUCE_SUM',
      'aggregation.groupByFields': 'resource.labels.service_name',
    },
  });
  const out = {};
  for (const s of ts) {
    const svc = s.resource?.labels?.service_name;
    const points = (s.points ?? []).map(pointValue);
    out[svc] = { max: points.length ? Math.max(...points) : 0, latest: points.length ? points[0] : 0 };
  }
  return out;
}

export { pointValue };
