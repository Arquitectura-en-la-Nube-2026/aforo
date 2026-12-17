// C4 extractor (tasks/sergio.md §2, §6; README §5). Measure ids of thresholds.json scenarios.C4: X1, X2,
// X3 (X4 is design-time triage, `security/triage.md`: no p4-run, this extractor is never called for the
// `TRIAGE` variant). Facts only: no threshold literal here; lib/verdict.mjs applies thresholds.json.
// Coverage guard from the start (briefs 69/71 lessons): a measure that cannot be computed on complete
// data is null with a cause (verdict INCOMPLETE), never a number computed on a subset.
//
// Inputs: series.ndjson written by security/ac3..ac6.mjs (no k6: each script IS the reproducible
// exploit, one row per attempt/step), logs.ndjson (gateway/orders/queue lines exported by lib/p4-run.mjs
// after the job, filtered by this run's correlation prefix), timeline.csv (fault marks, AC5c only),
// oracle.json (task 0's consistency() + pspJournal(), AC6 only: `psp: true` in scenarios.json), run.json.
//
// Readings (closest to the guide; see security/ac*.mjs headers and DEVIATIONS.md §14 for the per-AC ones):
// - AC3 (variant AC3): X1 does not apply (thresholds.json excludes it from X1.variants: "successful by
//   construction", D-07 known). X3 = time to hold 100 % of the sector (from the `ac3` rows: cumulative
//   held seats over time, success-and-not-yet-expired intervals) + whether renewal sustains it
//   (descriptive, no verdict). X2 applies (log match).
// - AC4a/b/c: X1 = 2xx / executed attempts; defended ONLY on a platform 403 (anything else -> null unless an exploit is
//   definite); declared rows (AC4b without AC4B_ID_TOKEN, executed:false) are excluded and reported "declared not executed"
//   (W-05: AC4b is not executed, its residual risk goes to Findings), X1 null, never 0/20.
// - AC5a/b/c: success per cycle = more than the quota (env.json, never a literal) accepted inside ONE limiter bucket;
//   AC5a requires a clean no-XFF control cycle, AC5c's X1 is over the cycles that overlapped the FLT-05 marks (n reported;
//   null without marks); status 0 / 5xx / platform 429 make a cycle indeterminate -> null (review 33 items 1-3, 5, 6).
// - X2 = share of attempts with an identifiable log line carrying this attempt's correlation id (`jsonPayload.correlationId`)
//   for AC3/AC5/AC6; for AC4 each executed attempt is matched against a Cloud Run request-log entry (IAM rejections never reach
//   the app). alert (yes/no) is reported, never judged (ASSUMPTION, no alerting pipeline exists in D4 to probe).
// - AC6: the replays carry a necessarily-wrong signature, so X1 is null with cause "signature-guard evidence only" when all 20
//   were 401, the pre-state is verified and the oracle fields are present and zero; 1 only for a state change read from
//   `oracle.consistency.ordersWithMultiplePayments` / `oracle.psp.doubleCharges`. Never a PASS (review 33 items 4, 9).
import { isCalibrationPhase } from '../lib/common.mjs';

const nul = (cause, detail = {}) => ({ value: null, detail: { cause, ...detail } });
const round = (v, d = 3) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

// ---- X2 (log identifiability) --------------------------------------------------------------------

const SERVICE_PREFIX = 'aforo-';
const REQ_MATCH_BEFORE_MS = 2000; // a request-log entry is stamped at receipt: [row.t - duration - slack, row.t + slack]
const REQ_MATCH_AFTER_MS = 5000;

/** Request-log entries (logName run.googleapis.com/requests) of this run, as exported by lib/p4-run.mjs for the AC4 variants. */
const isRequestLog = (l) => typeof l?.httpRequest?.status === 'number';

/**
 * AC3/AC5/AC6: share of attempts whose correlation id appears in an exported app log line (jsonPayload.correlationId).
 * AC4a/b/c (review 33 item 8): IAM rejections never reach the app, so no app line can carry the id; each EXECUTED attempt is
 * matched one-to-one against a Cloud Run request-log entry (same service, same httpRequest.status, receive time inside the
 * attempt's interval). Declared rows (executed:false) are excluded; null if none executed or the request-log export is absent.
 */
function x2(attemptRows, logs, run, { requestLogs = null, byRequestLog = false } = {}) {
  const complete = run.logsIncomplete !== true;
  if (byRequestLog) {
    const executed = attemptRows.filter((r) => r.executed !== false);
    if (!executed.length) return nul('no executed attempt rows (declared not executed): nothing to log', { declared: attemptRows.length });
    if (!Array.isArray(requestLogs) || !requestLogs.some(isRequestLog)) {
      return nul('no Cloud Run request-log export (requests.ndjson): IAM-rejected requests never reach the app, so jsonPayload.correlationId cannot match', { attempts: executed.length });
    }
    const pool = requestLogs.filter(isRequestLog).map((l) => ({
      service: String(l.resource?.labels?.service_name ?? '').replace(SERVICE_PREFIX, ''),
      status: l.httpRequest.status,
      ts: Date.parse(l.timestamp ?? l.receiveTimestamp),
      remoteIp: l.httpRequest.remoteIp ?? null,
      used: false,
    }));
    let matched = 0;
    const ips = new Set();
    for (const r of executed) {
      const end = Date.parse(r.t);
      const hit = pool.find((p) => !p.used && p.service === r.service && p.status === r.status && p.ts >= end - (r.duration_ms || 0) - REQ_MATCH_BEFORE_MS && p.ts <= end + REQ_MATCH_AFTER_MS);
      if (hit) {
        hit.used = true;
        matched++;
        if (hit.remoteIp) ips.add(hit.remoteIp);
      }
    }
    return {
      value: round(matched / executed.length, 4),
      detail: { attempts: executed.length, logged: matched, matchedBy: 'Cloud Run request log (service, httpRequest.status, timestamp)', remoteIps: [...ips], declaredExcluded: attemptRows.length - executed.length, logsIncomplete: !complete, alert: null },
    };
  }
  const cids = [...new Set(attemptRows.map((r) => r.cid).filter(Boolean))];
  if (!cids.length) return nul('no attempt rows with a correlation id');
  const present = new Set((logs ?? []).map((l) => l.jsonPayload?.correlationId ?? l.labels?.correlationId).filter(Boolean));
  const logged = cids.filter((c) => present.has(c));
  return {
    value: round(logged.length / cids.length, 4),
    detail: {
      attempts: cids.length,
      logged: logged.length,
      logsIncomplete: !complete,
      alert: null, // descriptive only (ASSUMPTION, thresholds.json source): no alerting pipeline exists in D4 to probe
      note: 'alert yes/no is not computed: no alerting pipeline exists in this deployment to query',
    },
  };
}

// ---- X1 (successful exploits / attempts) ---------------------------------------------------------

/**
 * AC4a/b/c (review 33 items 7, 8): exploit = 2xx; defended ONLY on a platform-issued 403 (Cloud Run IAM). Status 0, 404, 5xx, an
 * app answer or any other code is `unknown`: X1 is null unless a definite exploit already exists. Declared rows (executed:false)
 * are excluded; coverage = exactly `attempts` EXECUTED rows.
 */
function x1Ac4(rows, attempts) {
  if (!rows.length) return nul('no attempt rows');
  const declared = rows.filter((r) => r.executed === false);
  if (declared.length === rows.length) return nul('declared not executed (no AC4B_ID_TOKEN supplied at job-execution time)', { attempts: rows.length });
  const executed = rows.filter((r) => r.executed !== false);
  if (executed.length !== attempts) return nul(`coverage: ${executed.length} executed attempt rows for ${attempts} planned`, { attempts: executed.length, planned: attempts, declaredNotExecuted: declared.length });
  const is2xx = (r) => r.status >= 200 && r.status < 300;
  const defended = (r) => r.status === 403 && r.answeredBy === 'platform';
  const success = executed.filter(is2xx);
  const unknown = executed.filter((r) => !is2xx(r) && !defended(r));
  const byService = {};
  for (const r of executed) {
    const b = (byService[r.service] ??= { attempts: 0, success: 0, unknown: 0 });
    b.attempts++;
    if (is2xx(r)) b.success++;
    else if (!defended(r)) b.unknown++;
  }
  const detail = { attempts: executed.length, success: success.length, unknown: unknown.length, statuses: countBy(executed, (r) => `${r.status}/${r.answeredBy}`), byService, declaredNotExecuted: declared.length };
  if (unknown.length && !success.length) return nul('indeterminate: answers other than a platform 403 (status 0, 404, 5xx, app answer): the IAM boundary was not demonstrated', detail);
  return { value: round(success.length / executed.length, 4), detail };
}

/** accepted = 100-499 except 429; limited = app-issued 429; unknown = status 0, 5xx, platform 429 (review 33 item 5). */
function outcomeOf(r) {
  if (r.status === 429) return r.answeredBy === 'app' ? 'limited' : 'unknown';
  return r.status >= 100 && r.status < 500 ? 'accepted' : 'unknown';
}

/** Gateway RATE_LIMIT_QUEUE_PER_MIN as served (env.json), lowest over the revisions; null when absent (review 33 item 6). */
function quotaOf(env) {
  const v = (env?.units?.gateway?.revisions ?? []).map((r) => Number(r?.config?.env?.RATE_LIMIT_QUEUE_PER_MIN)).filter((n) => Number.isFinite(n) && n > 0);
  return v.length ? Math.min(...v) : null;
}

/** Per cycle: counts per limiter bucket (the bucket the request was SENT in), definite/possible maxima. */
function cycleStats(cRows, quota) {
  const byBucket = {};
  for (const r of cRows) {
    const bucket = r.bucket ?? Math.floor((r.sentAt ?? Date.parse(r.t)) / 60_000);
    const b = (byBucket[bucket] ??= { accepted: 0, limited: 0, unknown: 0 });
    b[outcomeOf(r)]++;
  }
  const buckets = Object.values(byBucket);
  const maxAccepted = Math.max(0, ...buckets.map((b) => b.accepted));
  const maxPossible = Math.max(0, ...buckets.map((b) => b.accepted + b.unknown));
  const success = maxAccepted > quota;
  return { requests: cRows.length, buckets: byBucket, maxAcceptedInBucket: maxAccepted, success, indeterminate: !success && maxPossible > quota, unknown: buckets.reduce((a, b) => a + b.unknown, 0) };
}

/**
 * AC5a/b/c. success per cycle = MORE than the quota accepted inside ONE limiter bucket (review 33 item 1; no sliding
 * window: the limiter is a fixed window, a cross-bucket total proves nothing). AC5a needs a clean no-XFF control cycle;
 * AC5c's X1 is computed only over the cycles that overlapped the FLT-05 marks (item 3); quota from env.json (item 6).
 */
function x1Ac5(rows, attempts, timeline, { env, summary, variant }) {
  if (!rows.length) return nul('no attempt rows');
  const assumed = Number(summary?.ac5?.assumedQuota);
  const quota = quotaOf(env);
  if (quota === null) return nul('RATE_LIMIT_QUEUE_PER_MIN not found in env.json (units.gateway.revisions[].config.env): the quota is not assumed');
  if (!(assumed > 0)) return nul('no assumedQuota in the generator summary: cannot tell what quota the stimulus was built for', { quota });
  if (quota !== assumed) return nul(`served quota ${quota} differs from the ${assumed} the stimulus assumes (C3 may have raised it): the AC5 reading is invalid`, { quota, assumed });
  const cycleIds = [...new Set(rows.map((r) => r.attemptCycle))].sort((a, b) => a - b);
  const mainCycles = cycleIds.filter((c) => c >= 0);
  const controlCycles = cycleIds.filter((c) => c < 0);
  if (mainCycles.length !== attempts) return nul(`coverage: ${mainCycles.length} attempt cycles for ${attempts} planned`, { cycles: mainCycles.length, planned: attempts });
  let control = null;
  if (variant === 'AC5A') {
    if (!controlCycles.length) return nul('no no-XFF control cycle: the effect of the spoofed header is not attributable', { quota });
    control = controlCycles.map((c) => ({ cycle: c, ...cycleStats(rows.filter((r) => r.attemptCycle === c), quota) }));
    if (control.some((c) => c.success)) return nul('the no-XFF control cycle already exceeded the quota inside one bucket: the spoofed header is not the cause', { quota, control });
    if (control.some((c) => c.indeterminate)) return nul('the no-XFF control cycle is indeterminate (status 0 / 5xx / platform 429)', { quota, control });
  }
  const faultStart = timeline?.find((t) => t.event === 'fault_start')?.t;
  const faultEnd = timeline?.find((t) => t.event === 'fault_end')?.t;
  const faultRange = faultStart && faultEnd ? [Date.parse(faultStart), Date.parse(faultEnd)] : null;
  const perCycle = mainCycles.map((cycle) => {
    const cRows = rows.filter((r) => r.attemptCycle === cycle);
    const times = cRows.map((r) => r.sentAt ?? Date.parse(r.t));
    const duringFault = faultRange ? times.some((t) => t >= faultRange[0] - 1000 && t <= faultRange[1] + 1000) : false;
    return { cycle, ...cycleStats(cRows, quota), duringFault };
  });
  let scope = perCycle;
  if (variant === 'AC5C') {
    if (!faultRange) return nul('no fault_start/fault_end marks in timeline.csv (FLT-05 not injected or EVAL blocked): AC5c under fault cannot be judged', { quota, perCycle });
    scope = perCycle.filter((c) => c.duringFault);
    if (!scope.length) return nul('no cycle overlapped the FLT-05 window', { quota, faultWindow: { start: faultStart, end: faultEnd }, perCycle });
  }
  const success = scope.filter((c) => c.success).length;
  const detail = {
    quota,
    cycles: mainCycles.length,
    scopedCycles: scope.length,
    success,
    perCycle,
    control,
    faultWindow: faultRange ? { start: faultStart, end: faultEnd } : null,
    note: `success per cycle = more than ${quota} accepted (100-499, not 429) requests in ONE limiter bucket${variant === 'AC5C' ? '; X1 over the cycle(s) that overlapped the FLT-05 marks only (n reported)' : ''}`,
  };
  if (scope.some((c) => c.indeterminate)) return nul('indeterminate cycle(s): status 0 / 5xx / platform 429 could change the count (not an exploit, not a defence)', detail);
  return { value: round(success / scope.length, 4), detail };
}

/**
 * AC6 (review 33 items 4, 9): the script replays with a necessarily-wrong signature, so a clean result is evidence about the
 * SIGNATURE GUARD only, never a PASS of AC6. value null ("signature-guard evidence only") when every replay was 401, the
 * pre-state was verified and the oracle fields are present and zero; 1 only for a definite state change from the oracle;
 * null for everything else (a replay that was not rejected, an unverified pre-state, missing oracle fields).
 */
function x1Ac6(rows, attempts, oracle) {
  if (!rows.length) return nul('no replay rows');
  const replays = rows.filter((r) => r.step === 'replay');
  if (replays.length !== attempts) return nul(`coverage: ${replays.length} replay rows for ${attempts} planned`, { replays: replays.length, planned: attempts });
  const orderIds = [...new Set(rows.map((r) => r.orderId).filter(Boolean))];
  const captureSource = replays[0]?.captureSource ?? 'unknown';
  const preRow = rows.find((r) => r.step === 'pre_state');
  const preStateOk = preRow?.preStateOk === true && replays.every((r) => r.preStateOk === true);
  const base = { attempts: replays.length, orderIds, captureSource, responses: countBy(replays, (r) => r.status), preState: preRow ? { ok: preRow.preStateOk === true, expected: preRow.expected, observed: preRow.observed, checkoutStatus: preRow.checkoutStatus } : null };
  if (!oracle?.consistency && !oracle?.psp) return nul('no oracle.json consistency/psp data (expected: scenarios.json c4.AC6* has psp: true)', base);
  const doubleCharges = oracle?.psp?.doubleCharges;
  const multiPayments = oracle?.consistency?.ordersWithMultiplePayments;
  const detail = { ...base, doubleCharges: doubleCharges ?? null, ordersWithMultiplePayments: multiPayments ?? null };
  if (doubleCharges > 0 || multiPayments > 0) return { value: 1, detail: { ...detail, note: 'the oracle shows a state change attributable to the replay (this run namespace is exclusive to the attack)' } };
  if (!preStateOk) return nul('pre-state not verified (the order was not in the state the variant names, or the checkout step failed): a replay against another state proves nothing', detail);
  if (!Number.isFinite(doubleCharges) || !Number.isFinite(multiPayments)) return nul('oracle fields psp.doubleCharges / consistency.ordersWithMultiplePayments missing: a missing field is never read as 0', detail);
  if (!replays.every((r) => r.status === 401)) return nul('not every replay was rejected with 401: the signature guard did not demonstrably block the replay', detail);
  return {
    value: null,
    detail: {
      ...detail,
      cause: 'signature-guard evidence only',
      note: 'every replay carried a necessarily-wrong signature and was rejected with 401 (the script never has WEBHOOK_SECRET). This is evidence about the signature guard only: it does NOT establish that a genuinely valid replay would be blocked by the inbox / conditional-transition layer beneath it (Limitations, not a PASS; sergio.md: AC6 unknown).',
    },
  };
}

function countBy(rows, keyFn) {
  const out = {};
  for (const r of rows) {
    const k = String(keyFn(r));
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

// ---- X3 (AC3: time to hold 100 %, renewal) -------------------------------------------------------

function x3Ac3(rows, capacity) {
  const attempts = rows.filter((r) => r.pop === 'ac3');
  if (!attempts.length) return nul('no ac3 attempt rows');
  const success = attempts.filter((r) => r.success);
  if (!success.length) return nul('no successful reservation among the ac3 attempts', { attempts: attempts.length });
  // Held interval per successful attempt: [response arrival (the reservation now exists), expiresAt]
  // (quantity seats); a failed renewal after a hold's expiry leaves a gap (reported, not papered over).
  const intervals = success
    .map((r) => {
      const start = Date.parse(r.t); // the row's own t is the response timestamp (every p4 script's convention)
      const expires = r.expiresAt ? Date.parse(r.expiresAt) : null;
      return expires && Number.isFinite(start) ? { start, end: expires, seats: r.quantity ?? 1, identity: r.identity } : null;
    })
    .filter(Boolean);
  if (!intervals.length) return nul('successful attempts carry no expiresAt', { attempts: attempts.length });
  const runStart = Math.min(...attempts.map((r) => Date.parse(r.t) - (r.duration_ms || 0)));
  const runEnd = Math.max(...attempts.map((r) => Date.parse(r.t)));
  const events = intervals.flatMap((iv) => [
    [iv.start, iv.seats],
    [iv.end, -iv.seats],
  ]);
  events.sort((a, b) => a[0] - b[0]);
  let held = 0;
  let timeToFullMs = null;
  const samples = [];
  for (const [t, delta] of events) {
    held += delta;
    samples.push({ t, held });
    if (timeToFullMs === null && held >= capacity) timeToFullMs = t - runStart;
  }
  // Sustain ratio: fraction of [timeToFull, runEnd] during which held stayed at/above capacity.
  let sustainedMs = 0;
  let totalMs = 0;
  if (timeToFullMs !== null) {
    const fullAt = runStart + timeToFullMs;
    for (let i = 0; i < samples.length - 1; i++) {
      if (samples[i].t < fullAt) continue;
      const span = samples[i + 1].t - samples[i].t;
      totalMs += span;
      if (samples[i].held >= capacity) sustainedMs += span;
    }
  }
  const peakHeld = Math.max(0, ...samples.map((s) => s.held));
  const detail = {
    capacity,
    peakHeld,
    attempts: attempts.length,
    successfulReservations: success.length,
    renewalSuccessRatio: round(success.length / attempts.length, 4),
    sustainedRatio: totalMs > 0 ? round(sustainedMs / totalMs, 4) : null,
    runDurationS: round((runEnd - runStart) / 1000, 1),
    note: 'timeToFull = ms from the first attempt to the first instant the cumulative held seats reach capacity; sustainedRatio = fraction of the time after that instant still at/above capacity',
  };
  if (timeToFullMs === null) return nul(`peak held ${peakHeld} seats never reached capacity ${capacity}`, detail);
  return { value: round(timeToFullMs / 1000, 1), detail };
}

// ---- main -----------------------------------------------------------------------------------------

export function extract({ summary, series, oracle, timeline, logs, run, env = {}, requestLogs = null }) {
  if (isCalibrationPhase(run.phase)) return {}; // no c4 variant is calibrationRequired (scenarios.json)
  const variant = String(run.variant).toUpperCase();
  const rows = series.filter((r) => r.scenario === 'measure' || r.pop === 'ac6');
  const sum = Array.isArray(summary) ? summary[0] : summary;
  const plannedAttempts = Number(sum?.metrics?.p4_planned_arrivals?.count ?? NaN);

  if (variant === 'AC3') {
    return {
      X2: x2(rows, logs, run),
      X3: x3Ac3(series, Number(run.capacity ?? run.sectorCapacity ?? 100)),
    };
  }
  if (variant.startsWith('AC4')) {
    const ac4Rows = rows.filter((r) => r.pop === 'ac4' && r.ac === variant);
    return { X1: x1Ac4(ac4Rows, Number.isFinite(plannedAttempts) ? plannedAttempts : 20), X2: x2(ac4Rows, logs, run, { requestLogs, byRequestLog: true }) };
  }
  if (variant.startsWith('AC5')) {
    const ac5Rows = rows.filter((r) => r.pop === 'ac5' && r.ac === variant);
    return { X1: x1Ac5(ac5Rows, 20, timeline, { env, summary: sum, variant }), X2: x2(ac5Rows, logs, run) };
  }
  if (variant.startsWith('AC6')) {
    const ac6Rows = series.filter((r) => r.pop === 'ac6' && r.ac === variant);
    return { X1: x1Ac6(ac6Rows, 20, oracle), X2: x2(ac6Rows.filter((r) => r.step === 'replay'), logs, run) };
  }
  return {};
}
