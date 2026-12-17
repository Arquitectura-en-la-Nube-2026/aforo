#!/usr/bin/env node
// p4-run guard (no gcloud): thresholds.json must equal the tag p4-thresholds, except C1.M6.value,
// which may be set later ONLY in commits whose message contains "C1.M6" (thresholds.json $comment).
import { execFileSync } from 'node:child_process';
import { REPO_DIR } from './common.mjs';

const FILE = 'quality/p4/thresholds.json';
const git = (...a) => execFileSync('git', ['-C', REPO_DIR, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const fail = (m) => {
  console.error(`p4-run: thresholds guard: ${m}`);
  process.exit(1);
};

let tagged;
try {
  tagged = JSON.parse(git('show', `p4-thresholds:${FILE}`));
} catch {
  fail('tag p4-thresholds is missing (git fetch --tags) or does not contain quality/p4/thresholds.json');
}
const head = JSON.parse(git('show', `HEAD:${FILE}`));
const strip = (t) => {
  const c = structuredClone(t);
  delete c.scenarios.C1.M6.value;
  return JSON.stringify(c);
};
if (strip(tagged) !== strip(head)) fail('thresholds.json differs from the tag p4-thresholds beyond C1.M6.value: the runs would be invalid');
if (tagged.scenarios.C1.M6.value !== head.scenarios.C1.M6.value) {
  const commits = git('log', '--format=%H%x00%B%x01', 'p4-thresholds..HEAD', '--', FILE)
    .split('\x01')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.split('\x00'));
  const bad = commits.filter(([, msg]) => !/C1\.M6/.test(msg ?? ''));
  if (bad.length) fail(`commit(s) ${bad.map(([h]) => h.slice(0, 12)).join(', ')} change thresholds.json without "C1.M6" in the message`);
  console.log(`p4-run: thresholds guard OK (C1.M6.value = ${head.scenarios.C1.M6.value}, set in ${commits.length} C1.M6 commit(s))`);
} else console.log('p4-run: thresholds guard OK (identical to p4-thresholds)');
