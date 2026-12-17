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
// - AC4a/b/c, AC5a/b/c, AC6a/b/c: X1 = successful exploits / attempts (coverage guard: exactly N=20
//   attempt rows, else null). AC4b with no `AC4B_ID_TOKEN` supplied (security/ac4.mjs `executed: false`
//   on every row) is reported `declared not executed`, X1 null (never 0/20: that would claim a result
//   the attack never attempted). AC5c's rows are also tagged against the FLT-05 fault window from
//   timeline.csv (`duringFault`), diagnostic only: X1 is still the ratio over all N=20 attempts.
// - X2 = share of attempts with an identifiable Cloud Logging line carrying this attempt's correlation
//   id (`jsonPayload.correlationId`); alert (yes/no) is reported, never judged (ASSUMPTION, no alerting
//   pipeline exists in D4 to probe — thresholds.json cites U5 5.2 for the ratio only).
// - AC6: success is a STATE CHANGE the replay caused, read from the oracle (no DB credential in the
//   script, README §5): `oracle.consistency.ordersWithMultiplePayments > 0` or
//   `oracle.psp.doubleCharges > 0`. This run's event namespace (`p4-<run-id>`) is exclusive to the
//   attack, so any count > 0 is attributable to it. `captureSource` of the replay rows is always
//   reported in the detail (security/ac6.mjs: the script never has the webhook secret, so it replays a
//   reconstructed body with a necessarily-wrong signature; a 0/20 here does not by itself clear the
//   inbox/conditional-transition layer against a genuinely valid replay — reported, not hidden).
import { isCalibrationPhase } from '../lib/common.mjs';

const nul = (cause, detail = {}) => ({ value: null, detail: { cause, ...detail } });
const round = (v, d = 3) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

// ---- X2 (log identifiability) --------------------------------------------------------------------

function x2(attemptRows, logs, run) {
  const cids = [...new Set(attemptRows.map((r) => r.cid).filter(Boolean))];
  if (!cids.length) return nul('no attempt rows with a correlation id');
  const present = new Set((logs ?? []).map((l) => l.jsonPayload?.correlationId ?? l.labels?.correlationId).filter(Boolean));
  const logged = cids.filter((c) => present.has(c));
  const complete = run.logsIncomplete !== true;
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

/** AC4a/b/c: success = any 2xx; coverage = exactly `attempts` rows, all `executed` (else declared). */
function x1Ac4(rows, attempts) {
  if (!rows.length) return nul('no attempt rows');
  const declared = rows.filter((r) => r.executed === false);
  if (declared.length === rows.length) return nul('declared not executed (no AC4B_ID_TOKEN supplied at job-execution time)', { attempts: rows.length });
  if (rows.length !== attempts) return nul(`coverage: ${rows.length} attempt rows for ${attempts} planned`, { attempts: rows.length, planned: attempts });
  const success = rows.filter((r) => r.success === true);
  const byService = {};
  for (const r of rows) (byService[r.service] ??= { attempts: 0, success: 0 }).attempts++, r.success && byService[r.service].success++;
  return { value: round(success.length / rows.length, 4), detail: { attempts: rows.length, success: success.length, byService, declaredNotExecuted: declared.length } };
}

/** AC5a/b/c: success per attempt cycle = > 60 accepted in any sliding 60 s window of that cycle. */
function slidingMaxAccepted(rows, windowMs = 60_000) {
  const ts = rows.filter((r) => r.accepted).map((r) => Date.parse(r.t)).sort((a, b) => a - b);
  let max = 0;
  for (const start of ts) {
    const n = ts.filter((t) => t >= start && t < start + windowMs).length;
    max = Math.max(max, n);
  }
  return max;
}

function x1Ac5(rows, attempts, timeline) {
  if (!rows.length) return nul('no attempt rows');
  const cycles = [...new Set(rows.map((r) => r.attemptCycle))].sort((a, b) => a - b);
  if (cycles.length !== attempts) return nul(`coverage: ${cycles.length} attempt cycles for ${attempts} planned`, { cycles: cycles.length, planned: attempts });
  const faultStart = timeline?.find((t) => t.event === 'fault_start')?.t;
  const faultEnd = timeline?.find((t) => t.event === 'fault_end')?.t;
  const faultRange = faultStart && faultEnd ? [Date.parse(faultStart), Date.parse(faultEnd)] : null;
  const perCycle = cycles.map((cycle) => {
    const cRows = rows.filter((r) => r.attemptCycle === cycle);
    const maxAccepted = slidingMaxAccepted(cRows);
    const success = maxAccepted > 60;
    const times = cRows.map((r) => Date.parse(r.t));
    const duringFault = faultRange ? times.some((t) => t >= faultRange[0] - 1000 && t <= faultRange[1] + 1000) : false;
    return { cycle, requests: cRows.length, accepted: cRows.filter((r) => r.accepted).length, maxAcceptedInWindow: maxAccepted, success, duringFault };
  });
  const success = perCycle.filter((c) => c.success).length;
  return {
    value: round(success / cycles.length, 4),
    detail: {
      cycles: cycles.length,
      success,
      perCycle,
      faultWindow: faultRange ? { start: faultStart, end: faultEnd } : null,
      note: 'success per cycle = more than 60 accepted (status != 429) requests found in any sliding 60 s sub-window of that cycle',
    },
  };
}

/** AC6: success = a state change the replay caused, read from the oracle (no DB access in the script). */
function x1Ac6(rows, attempts, oracle) {
  if (!rows.length) return nul('no replay rows');
  const replays = rows.filter((r) => r.step === 'replay');
  if (replays.length !== attempts) return nul(`coverage: ${replays.length} replay rows for ${attempts} planned`, { replays: replays.length, planned: attempts });
  const orderIds = [...new Set(rows.map((r) => r.orderId).filter(Boolean))];
  const captureSource = replays[0]?.captureSource ?? 'unknown';
  if (!oracle?.consistency && !oracle?.psp) {
    return nul('no oracle.json consistency/psp data (expected: scenarios.json c4.AC6* has psp: true)', { orderIds, captureSource });
  }
  const doubleCharges = oracle?.psp?.doubleCharges ?? null;
  const multiPayments = oracle?.consistency?.ordersWithMultiplePayments ?? null;
  const stateChanged = (doubleCharges ?? 0) > 0 || (multiPayments ?? 0) > 0;
  return {
    value: stateChanged ? 1 : 0,
    detail: {
      attempts: replays.length,
      orderIds,
      captureSource,
      doubleCharges,
      ordersWithMultiplePayments: multiPayments,
      responses: countBy(replays, (r) => r.status),
      note:
        captureSource === 'reconstructed-no-secret'
          ? 'the script never has WEBHOOK_SECRET: this replays a reconstructed body with a necessarily-wrong signature. A 0 here shows the signature guard blocked it; it does NOT establish that a genuinely valid replay would also be blocked by the inbox / conditional-transition layer beneath it (sergio.md: AC6 unknown).'
          : undefined,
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

export function extract({ summary, series, oracle, timeline, logs, run }) {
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
    return { X1: x1Ac4(ac4Rows, Number.isFinite(plannedAttempts) ? plannedAttempts : 20), X2: x2(ac4Rows, logs, run) };
  }
  if (variant.startsWith('AC5')) {
    const ac5Rows = rows.filter((r) => r.pop === 'ac5' && r.ac === variant);
    return { X1: x1Ac5(ac5Rows, 20, timeline), X2: x2(ac5Rows, logs, run) };
  }
  if (variant.startsWith('AC6')) {
    const ac6Rows = series.filter((r) => r.pop === 'ac6' && r.ac === variant);
    return { X1: x1Ac6(ac6Rows, 20, oracle), X2: x2(ac6Rows.filter((r) => r.step === 'replay'), logs, run) };
  }
  return {};
}
