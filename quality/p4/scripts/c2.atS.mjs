#!/usr/bin/env node
// C2-A/B fault time from a c2 r0 (brief 71 item 1): atS = ceil(1.3 * loginsS) + 45.
//   node quality/p4/scripts/c2.atS.mjs quality/p4/evidence/c2-a-base-r0     (reads c2-plan.json; or --logins-s <n>)
// Prints loginsS, atS, the predicted measureToFaultS (atS - loginsS - 30 s warm-up; the extractor's gate wants it in
// [12, 35] s) and the scenarios.json edit to make (atS, drop atSProvisional) before r1. Writes nothing.
import path from 'node:path';
import { readJson } from '../lib/common.mjs';
import { MTF_MAX_S, MTF_MIN_S } from './c2.metrics.mjs';

const WARMUP_S = 30;
export const atSFor = (loginsS) => Math.ceil(1.3 * loginsS) + 45;

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  const i = process.argv.indexOf('--logins-s');
  const loginsS = i > 0 ? Number(process.argv[i + 1]) : readJson(path.join(process.argv[2] ?? '', 'c2-plan.json')).loginsS;
  if (!Number.isFinite(loginsS) || loginsS <= 0) {
    console.error('usage: c2.atS.mjs <evidence dir of a c2 r0> | --logins-s <seconds>');
    process.exit(2);
  }
  const atS = atSFor(loginsS);
  const mtf = atS - loginsS - WARMUP_S;
  console.log(`loginsS=${loginsS} atS=${atS} predicted measureToFaultS=${mtf.toFixed(1)} s (gate [${MTF_MIN_S}, ${MTF_MAX_S}])${mtf >= MTF_MIN_S && mtf <= MTF_MAX_S ? '' : ' OUT OF GATE: do not use, record a DECISION'}`);
  console.log(`scenarios.json c2.A and c2.B: fault.atS = ${atS}; remove fault.atSProvisional; record the r0 id, loginsS and atS in DEVIATIONS section 10 before r1`);
}
