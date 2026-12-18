#!/usr/bin/env node
// Model behind quality/p4/c3/prediction.md. No I/O, no GCP: `node quality/p4/c3/prediction-model.mjs`.
// It is a prediction tool, not an oracle: nothing here is read by p4-run, the extractors or the verdict.
//
// One buyer = one join (short request) + one SSE stream that holds a gateway slot until the buyer is
// admitted AND the stream's next 1 s poll sees it. Example: joins at t = 3.2 s, tick at 5.0 s, stream
// polls at 4.3, 5.3 s -> the slot is held from 3.2 s to 5.3 s.
const DT = 0.01; // s, time step
const BATCH = 500; // ADMISSION_BATCH_SIZE
const TICK_S = 5; // ADMISSION_INTERVAL_SECONDS
const POLL_S = 1; // STREAM_POLL_MS
const JOIN_S = 0.05; // assumed service time of a join once it has a slot
const SNAPSHOT_S = 0.02; // a stream opened after the admission: first snapshot says admitted, then it closes
const BUYERS = 3000;

function arrivals(shape) {
  if (shape === 'base') return Array.from({ length: BUYERS }, (_, i) => i / 50); // 50/s x 60 s
  // flash: 60 % in the first 10 s (180/s), then 24/s
  return Array.from({ length: BUYERS }, (_, i) => (i < 1800 ? i / 180 : 10 + (i - 1800) / 24));
}

// phi: seconds from the first arrival to the first admission tick (unknown before the run, 0..5).
// slotsAt(t): gateway slots (instances x 80). pendMaxS: how long the platform keeps a request pending.
function run({ shape, phi, slotsAt, pendMaxS }) {
  const buyers = arrivals(shape).map((a) => ({ a, st: 'new' }));
  const pending = []; // platform queue, FIFO: { b, kind: 'join' | 'stream', since }
  const waiting = []; // joined, not admitted yet, in join order (the Redis sorted set)
  let busy = 0;
  let next = 0;
  let ticks = 0;
  let peakStreams = 0;
  let streamSeconds = 0;
  let maxPendingS = 0;
  for (let t = 0; t < 90; t += DT) {
    for (; next < BUYERS && buyers[next].a <= t; next++) pending.push({ b: buyers[next], kind: 'join', since: t });
    if (t >= phi + ticks * TICK_S) {
      for (const b of waiting.splice(0, BATCH)) b.admittedAt = t;
      ticks++;
    }
    for (const b of buyers) {
      if (b.st === 'joining' && t >= b.until) {
        busy--;
        b.st = 'joined';
        b.joinMs = (t - b.a) * 1000;
        waiting.push(b);
        pending.push({ b, kind: 'stream', since: t });
      } else if (b.st === 'snapshot' && t >= b.until) {
        busy--;
        b.st = 'done';
        b.doneAt = t;
      } else if (b.st === 'streaming' && b.admittedAt !== undefined) {
        const polls = Math.max(1, Math.ceil((b.admittedAt - b.openAt) / POLL_S - 1e-9));
        if (t >= b.openAt + polls * POLL_S) {
          busy--;
          b.st = 'done';
          b.doneAt = t;
        }
      }
    }
    while (pending.length && t - pending[0].since > pendMaxS) {
      const r = pending.shift(); // the platform gives up: 429 "no available instance"
      r.b.st = r.kind === 'join' ? 'refused-join' : 'refused-stream';
    }
    while (pending.length && busy < slotsAt(t)) {
      const r = pending.shift();
      maxPendingS = Math.max(maxPendingS, t - r.since);
      busy++;
      if (r.kind === 'join') Object.assign(r.b, { st: 'joining', until: t + JOIN_S });
      else if (r.b.admittedAt !== undefined) Object.assign(r.b, { st: 'snapshot', until: t + SNAPSHOT_S });
      else Object.assign(r.b, { st: 'streaming', openAt: t });
    }
    const streams = buyers.reduce((n, b) => n + (b.st === 'streaming' ? 1 : 0), 0);
    peakStreams = Math.max(peakStreams, streams);
    if (t < 60) streamSeconds += streams * DT;
  }
  const joins = buyers.filter((b) => b.joinMs !== undefined).map((b) => b.joinMs).sort((x, y) => x - y);
  const count = (st) => buyers.filter((b) => b.st === st).length;
  return {
    shape,
    phi,
    peakStreams,
    meanStreams: Math.round(streamSeconds / 60),
    joinP95Ms: Math.round(joins[Math.ceil(joins.length * 0.95) - 1]),
    joinsOver2s: joins.filter((x) => x > 2000).length,
    refusedJoin: count('refused-join'),
    refusedStream: count('refused-stream'),
    notAdmittedPct: +(((count('refused-join') + count('refused-stream')) / BUYERS) * 100).toFixed(1),
    maxPendingS: +maxPendingS.toFixed(1),
    lastDoneS: +Math.max(...buyers.filter((b) => b.st === 'done').map((b) => b.doneAt)).toFixed(1),
  };
}

const PHIS = [0.01, 1, 2, 2.5, 3, 4, 4.99];
const CASES = [
  { label: 'demand only: no slot limit', slotsAt: () => Infinity, pendMaxS: Infinity },
  { label: '80 slots, 240 from t = 5 s; pending up to 10 s', slotsAt: (t) => (t < 5 ? 80 : 240), pendMaxS: 10 },
  { label: '80 slots, 240 from t = 10 s; pending up to 10 s', slotsAt: (t) => (t < 10 ? 80 : 240), pendMaxS: 10 },
  { label: '80 slots, 240 from t = 5 s; pending up to 14 s', slotsAt: (t) => (t < 5 ? 80 : 240), pendMaxS: 14 },
];
for (const { label, ...limits } of CASES) {
  console.log(`\n== ${label}`);
  console.table(['base', 'flash'].flatMap((shape) => PHIS.map((phi) => run({ shape, phi, ...limits }))));
}
