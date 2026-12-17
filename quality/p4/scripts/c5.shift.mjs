#!/usr/bin/env node
// C5 operator helper (review 32, DEVIATIONS section 15): `make deploy` is `gh workflow run --watch`, so the operator cannot mark
// the traffic shift (step "Shift traffic" of the deploy job) by hand. shift_start = the step's startedAt in
// `gh run view <run-id> --json jobs`; the operator marks it right after the deploy finishes, with the step timestamp:
//   node quality/p4/scripts/c5.shift.mjs <gh-run-id>           # prints the p4-mark command
//   node quality/p4/scripts/c5.shift.mjs <gh-run-id> --mark    # runs it (needs gcloud)
// The run id is printed by `make deploy` ("Deploying orders from main: <url>/actions/runs/<id>").
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SHIFT_STEP = 'Shift traffic'; // .github/workflows/_service.yml, deploy job, step 5

/** `gh run view --json jobs` -> { startedAt (UTC ISO, ms), completedAt, job } of the shift step, or throws. */
export function shiftStep(view, name = SHIFT_STEP) {
  const hits = [];
  for (const job of view?.jobs ?? [])
    for (const step of job.steps ?? []) if (String(step.name) === name && step.startedAt) hits.push({ job: job.name, startedAt: step.startedAt, completedAt: step.completedAt ?? null, conclusion: step.conclusion ?? null });
  if (hits.length !== 1) throw new Error(`expected exactly one "${name}" step with a start time in the run, found ${hits.length}`);
  const ms = Date.parse(hits[0].startedAt);
  if (!Number.isFinite(ms)) throw new Error(`bad startedAt ${hits[0].startedAt}`);
  return { ...hits[0], startedAt: new Date(ms).toISOString() };
}

export const markCommand = (iso) => `make p4-mark EVENT=shift_start T=${iso}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [runId, flag] = process.argv.slice(2);
  if (!/^\d+$/.test(runId ?? '')) {
    console.error('usage: c5.shift.mjs <gh-run-id> [--mark]');
    process.exit(2);
  }
  const view = JSON.parse(execFileSync('gh', ['run', 'view', runId, '--json', 'jobs'], { encoding: 'utf8' }));
  const s = shiftStep(view);
  console.log(`shift step "${SHIFT_STEP}" (${s.job}): started ${s.startedAt}, completed ${s.completedAt}, ${s.conclusion}`);
  console.log(markCommand(s.startedAt));
  if (flag === '--mark') execFileSync('make', ['p4-mark', 'EVENT=shift_start', `T=${s.startedAt}`], { stdio: 'inherit' });
}
