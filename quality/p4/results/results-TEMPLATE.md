# Results C<n> — <scenario name> · <owner>

> Copy to `results-C<n>.md` (Fri 15:00). English. Every number traceable to a run id of
> `evidence/INDEX.md`, the git SHA and the `thresholds.json` SHA. Expected values only from `thresholds.json`.

## 1. Scenario (as frozen)
Source · stimulus · artifact · environment · response · response measures (ids and thresholds exactly as in `thresholds.json`, with sources).

## 2. Commands and runs
`make p4-run SCENARIO=c<n> VARIANT=<v> PHASE=<phase> REP=<k>` …

| run id | phase | rep | verdict | key measures | INCONCLUSIVE cause | notes |
|---|---|---|---|---|---|---|

## 3. Aggregate verdict
`node quality/p4/lib/verdict.mjs --aggregate C<n> --variant <v> --phase <phase>` output (median of valid counted reps; integrity measures on every rep).

## 4. Analysis
What the evidence shows (series, activity, logs, monitoring), diagnosis, known validity threats.

## 5. Tactic and re-verification (only on a measured FAIL)
Tactic (category + pattern), PR, flag, control run, re-verification runs, trade-off runs, verdict after.

## 6. Findings (DEF-nn) and limitations
