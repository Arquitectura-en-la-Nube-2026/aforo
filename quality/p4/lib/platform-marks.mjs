// C2-C / C2-D fault marks from PLATFORM timestamps, not the operator's laptop clock (brief 71 item 6).
// The operator marks (make p4-mark, 1 s resolution, laptop clock) stay in timeline.csv as operator_fault_start /
// operator_fault_end (diagnostic); fault_start / fault_end (source: platform, millisecond resolution) are the marks
// the extractor reads. Pure functions (no gcloud here): p4-run feeds them the exported logs and the revision list.
//   C (FLT-03): fault_start = the new orders revision's Ready lastTransitionTime AND the time traffic reached 100 % on
//               it (the later of the two); fault_end = the same for the restored revision. Traffic on a revision is
//               100 % once no later request is served by another one: the last orders log line of another revision
//               before the next revision's first line.
//   D (FLT-04): fault_start = first payment_retry / payment-timeout orders log line after the `make fault
//               MODE=timeout` mark; fault_end = last such line.
import { isoUtc } from './common.mjs';

const ORDERS = 'aforo-orders';
const PI_ROUTE = /\/api\/v1\/orders\/[^/]+\/payment-intents/;

/** logs.ndjson entries -> orders lines [{ ts, rev, p }] (ts in ms, rev = Cloud Run revision name). */
export function ordersLines(logs) {
  return logs
    .filter((e) => e?.resource?.labels?.service_name === ORDERS)
    .map((e) => ({
      ts: Date.parse(e.timestamp ?? e.jsonPayload?.time ?? ''),
      rev: e.resource?.labels?.revision_name ?? null,
      p: e.jsonPayload ?? {},
    }))
    .filter((l) => Number.isFinite(l.ts))
    .sort((a, b) => a.ts - b.ts);
}

/** `gcloud run revisions list --format=json` -> [{ name, createdMs, readyMs }] created at/after `sinceMs`, oldest first. */
export function revisionsSince(list, sinceMs) {
  return (list ?? [])
    .map((r) => ({
      name: r.metadata?.name,
      createdMs: Date.parse(r.metadata?.creationTimestamp ?? ''),
      readyMs: Date.parse((r.status?.conditions ?? []).find((c) => c.type === 'Ready' && c.status === 'True')?.lastTransitionTime ?? ''),
    }))
    .filter((r) => r.name && Number.isFinite(r.createdMs) && r.createdMs >= sinceMs)
    .sort((a, b) => a.createdMs - b.createdMs);
}

/** Time traffic reached 100 % on `rev`: last line served by another revision before `successorFirstMs`, else null. */
export function trafficFullAt(lines, rev, successorFirstMs = Infinity) {
  const others = lines.filter((l) => l.rev && l.rev !== rev && l.ts < successorFirstMs);
  return others.length ? Math.max(...others.map((l) => l.ts)) : null;
}

const firstTs = (lines, rev) => {
  const ts = lines.filter((l) => l.rev === rev).map((l) => l.ts);
  return ts.length ? Math.min(...ts) : null;
};

/**
 * C: revisions created since the run start: [0] = the fault revision, [1] = the restored one.
 * Returns { start, end, detail } with ms epoch values (or null) and a `cause` when a mark cannot be derived.
 */
export function derivePlatformMarksC({ revisions, lines }) {
  const detail = { source: 'platform', fault: 'FLT-03', revisions: revisions.map((r) => r.name) };
  const mark = (idx, successor) => {
    const r = revisions[idx];
    if (!r) return { ms: null, cause: `no ${idx === 0 ? 'new' : 'restored'} orders revision created during the run` };
    if (!Number.isFinite(r.readyMs)) return { ms: null, cause: `revision ${r.name} has no Ready=True condition` };
    const full = trafficFullAt(lines, r.name, successor ? firstTs(lines, successor.name) ?? Infinity : Infinity);
    return { ms: Math.max(r.readyMs, full ?? r.readyMs), readyMs: r.readyMs, trafficFullMs: full, revision: r.name };
  };
  const s = mark(0, revisions[1]);
  const e = mark(1, null);
  return {
    start: s.ms,
    end: e.ms,
    detail: { ...detail, start: s, end: e },
    cause: s.ms === null ? s.cause : e.ms === null ? e.cause : null,
  };
}

/** A payment_retry line, or an orders line of the payment-intents route that reports a timeout. */
export function isPaymentTimeoutLine(l) {
  if (l.p.event === 'payment_retry') return true;
  const text = [l.p.message, l.p.error, l.p.detail, l.p.code, l.p.title].filter(Boolean).join(' ');
  return PI_ROUTE.test(String(l.p.route ?? '')) && /time.?out/i.test(text);
}

/** D: first / last payment retry or timeout line at/after the operator's `make fault MODE=timeout` mark. */
export function derivePlatformMarksD({ lines, operatorStartMs, clockOffsetMs = 0 }) {
  const after = Number.isFinite(operatorStartMs) ? operatorStartMs - clockOffsetMs : -Infinity;
  const hits = lines.filter((l) => l.ts >= after && isPaymentTimeoutLine(l));
  const detail = { source: 'platform', fault: 'FLT-04', matchingLines: hits.length, clockOffsetMsApplied: clockOffsetMs };
  if (!hits.length) return { start: null, end: null, detail, cause: 'no payment_retry / payment timeout log line in orders after the operator fault mark' };
  return { start: hits[0].ts, end: hits.at(-1).ts, detail, cause: null };
}

/**
 * timeline rows + derived marks -> rows: the operator's fault_start / fault_end are renamed operator_*, the platform
 * marks (source: platform) take the names fault_start / fault_end. Underivable marks are left out (the extractor then
 * has no verified fault: R2 = R3 = null, rep INCOMPLETE).
 */
export function applyPlatformMarks(rows, derived) {
  const renamed = rows.map((r) => (r.event === 'fault_start' || r.event === 'fault_end' ? { ...r, event: `operator_${r.event}` } : r));
  const add = (event, ms) => (Number.isFinite(ms) ? [{ t: isoUtc(ms), event, source: 'platform', detail: JSON.stringify(derived.detail) }] : []);
  return [...renamed, ...add('fault_start', derived.start), ...add('fault_end', derived.end)].sort((a, b) => String(a.t).localeCompare(String(b.t)));
}

/** clock_probe entry of the p4-marks log -> laptop clock minus Cloud Logging receive time (ms); includes the write latency. */
export function clockOffsetMs(entries) {
  const probe = entries.find((e) => e.jsonPayload?.event === 'clock_probe');
  if (!probe) return null;
  const laptop = Date.parse(probe.jsonPayload?.t ?? '');
  const received = Date.parse(probe.receiveTimestamp ?? probe.timestamp ?? '');
  return Number.isFinite(laptop) && Number.isFinite(received) ? laptop - received : null;
}
