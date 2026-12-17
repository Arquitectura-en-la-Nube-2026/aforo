# P4 — Shared base, operator, C5 execution, report integration · Julián (David Julián Guzmán)

**Branches:** `quality/p4` (shared, from `origin/main` + reused P3 tooling); infra and `deploy-all` PRs to `main`
(`julian/p4-runner`, `julian/deploy-all`) reviewed by **Huertas**. **Conventions:** [`../README.md`](../README.md).
Base build brief for Claude Code: `.handoff/65-brief-p4-base.md` (local, git-excluded).

## Assignment — Thu 17 Dec

For Thu 17–Fri 18 this section is the assignment; where the plan below differs, this section applies. Claude Code (for
Julián) produces every critical-path artifact: scripts, extractors, runs, diagnosis, T1/T2 PRs, `c3/cooldown.md`, the C3
gate recommendation, `security/triage.md`, `security/finding-ci-wif.md`, `c6/*` if needed, every `results/results-C<n>.md`.
- **Review model:** independent challenger review of each scenario's oracle by the lead's side before its first
  measured run; if the result is not in at the slot time, runs are labelled `pre-review` (`../DEVIATIONS.md` §1, §7).
  Member contributions are non-blocking input, never a gate.
- **C5 reps 2–3:** rerun `make deploy SERVICE=orders` on the same `main` commit (new revision, same digest, same
  single 0 → 100 % shift); record `<prev>` before rep 1; **freeze merges to `main` from rep 1 until rep 3's rollback**;
  fallback and INCONCLUSIVE rule in `../DEVIATIONS.md` §9.
- **HUMAN-ONLY:** authentication; PR approval (one human reviewer: Huertas if available, otherwise a teammate you
  arrange) and merge to `main` (#76 ≤ 14:00, #75, T1/T2 ≤ 23:00); quota; money (stop > ~US$8, cap ~US$10); force-push /
  tags / branch deletion; cloud deletions outside `p4-down`/`down`; messages to members; merging member PRs into
  `quality/p4`; Classroom submission; C3/C3' + limiter gate; AC4(b) account; C6 trial Terraform vs guard; Cloud Build
  fallback; merge cut-off exceptions; report §3–4 owner.
- **Timeline:** [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership".

## 1. Role
Only operator against GCP (`make p4-*`, `make fault`, `make deploy`, tactic flags, C3 rate-limit equivalence and
cool-down, C6 trial infra). Builder of the shared base. Executor of C5. Single reviewer of every PR and every change to
the report; single editorial voice; submitter.

## 2. Shared base (Wed 19:30 → 23:45)
| # | Item | Accepted when | Due |
|---|---|---|---|
| B0 | Branch `quality/p4` with README, guides, `thresholds.json`; message to the team with links | pushed | **Wed 20:30** |
| B1 | `thresholds.json` committed + tag `p4-thresholds` | values = plan §3; SHA noted | **Wed 22:30** |
| B2 | One image (Node 24 + k6 0.55.0 by digest + psql 17), Cloud Run jobs `aforo-p4-runner` (4 vCPU) and `aforo-p4-runner-c3` (1 vCPU × 30), evidence bucket, SQL users, `p4_flags_json` + `tf_apply` edit — Terraform in `infra/envs/dev/p4.tf`, image by digest | PR 2 to `main` reviewed by Huertas, CI green, merged; tag `v1.0.0-p4-base`; `origin/main` merged into `quality/p4` | Wed 22:45 |
| B3 | `make p4-up/p4-down/p4-check/p4-run/p4-mark/p4-image/p4-bootstrap/p4-flag/p4-commit-evidence` (on `quality/p4`) and `make deploy-all` (on `main`, PR 3) | `make -n` expansions; guards before any gcloud call | Wed 22:45 |
| B4 | `quality/p4/lib/` + `scenarios.json` + `RUNBOOK.md` | interfaces = README §5 | Wed 22:45 |
| B5 | SQL privileges | `qa_reader` sees non-null `wait_event_type` of `inventory`; `p4_injector` can `FOR UPDATE` and `pg_terminate_backend` | **Wed 23:30** |
| B6 | Smoke 30 s | CPU quota checked → `p4-up` (Redis) → `p4-image` → `p4-bootstrap` → `p4-run SCENARIO=smoke VARIANT=x PHASE=base REP=0` → evidence downloaded → `p4-down` verified | **Wed 23:45** |
| B7 | Doc template (D1–D3 cover, 7 sections of PD4 §4.1, empty tables) | ready for Daniel | Wed 23:59 |
Then **sleep 00:30–06:00**. If B2/B6 fail at 00:30, retry Thu 06:00; plan B trigger Thu 09:00.

## 3. Operator protocol (every window)
1. `make p4-up` (guard: `infra/` == `origin/main`, fault none; Redis always on) → `make p4-check`.
2. Per variant: calibration (first time per scenario) → `r0` conditioning → `r1..r3`:
   `make p4-run SCENARIO=<cN> VARIANT=<v> PHASE=<base|ctl|t1|…> REP=<k>`.
3. Operator faults: `make p4-mark EVENT=fault_start|fault_end|shift_start|revision_100` at the exact moment.
4. Flag toggle (`make p4-flag SERVICE=<svc> NAME= VALUE=`) = new revision: verify 100 % + warm-up + preflight
   (~10 min) before the next run. Commit evidence in batches with `make p4-commit-evidence`.
5. Post the verdict line to the team chat; the owner analyses the evidence folder.
6. `make p4-down CONFIRM=yes` and verify Cloud SQL `NEVER` and Memorystore gone. Never leave it on.
Never run `deploy-all` or a Terraform apply during a measured run (connections, revisions, state lock). Only declared
exception: FLT-03 (C2-C), which **is** the `make p4-flag SERVICE=orders NAME=P4_REV VALUE=<run-id>` apply, marked
with `p4-mark`. Declared exceptions to "CI owns traffic" (RUNBOOK): the C5 rollback with `update-traffic` and the C3
cool-down with `--min-instances=0`.

## 4. Thursday / Friday windows (summary; full timeline in README §2)
Thu 06:00 up · 06:30 calibration · 07:15 C1-F · 07:30 C1-N → commit C1.M6 · 08:30 C1-P/P100/K/R · **09:00 plan-B
check** · 11:00 C2-A/B · 12:00 C6 checkpoint · 12:30 **C5 ×3 → C2-C ×3** · 13:45 C3 gate (decide 14:00) · 14:15 C3 ·
17:30 C4 · 19:00 C2-D · 19:30 C6 trial · **20:15 `deploy-all` rehearsal** → down 20:45 · reviews until **23:00
merge cut-off** · sleep 23:30–05:45.
Fri 05:45 up + deploy tactics (`deploy-all` if the rehearsal was green, else `make deploy SERVICE=…`), tag
`v1.0.0-p4-tactics` · 06:45 control A · 07:15 T1 · 08:45 control B → T2 · 10:15 AC tactics · 11:15 T4 / C5 / C6
re-verification if applicable · 12:30 combined · 13:00 P3 regression · 13:30 down.

## 5. C5 execution (Cristian owns the probe `scripts/c5.js` and the analysis)
Change model: perfective — add `serviceVersion` to the `order_created` log of orders; deploy with the blue/green
pipeline (`make deploy SERVICE=orders`), then roll back (`gcloud run services update-traffic … --to-revisions
<prev>=100`, operator exception declared in the RUNBOOK). Load: open 10 it/s (70/20/10) after warm-up. Measures: D1 failed requests in [shift − 10 s, 100 % + 60 s]
= 0 (rollout and rollback separately) [D-19]; D2 p95 ratio ≤ 1.5 [ASSUMPTION]; D3 rollback ≤ 60 s [ASSUMPTION]; D4
`deploy-all` = 1 command (compliance). Reps 2–3: a new revision of the **same** change (same digest, new tag). Mark
`shift_start` and `revision_100` with `make p4-mark`. Before C2-C, never overlapping. If it fails: warm-before-shift +
gradual shift, re-verified with a perfective change in **inventory**.

## 6. Report (Google Doc team-E-p4, ≤ 15 pages, Spanish, single voice)
| Section | Yours | Inputs |
|---|---|---|
| 1. Equipo | team E and the 6 names | — |
| 2. Sistema | Aforo, repo URL, `v1.0.0-p4-base` / `v1.0.0-p4-tactics` + SHAs, `thresholds.json` SHA, relation with `6ed614e` | — |
| 3–4 | intro, risk table, summary table | transcription by Daniel (Thu 18:00) |
| 5. Implementación y ejecución (common) | environment, single image / two jobs, run protocol and validity rules, calibration, `deploy-all`, evidence format | owners' `results-C<n>.md` |
| 6. Tactics y re-verificación | table scenario / first verdict / diagnosis / tactic (category + pattern) / verdict after / cost; trade-offs; crossings not re-verified with the reason | Huertas, Sergio, Cristian |
| 7. Hallazgos y limitaciones | DEF-06…, CI/WIF finding, what does not hold in production (PSP test double, `db-f1-micro`, C3 rate-limit equivalence, no inter-service latency faults, no combined faults, C6 trial outside `main`, sharded counter not implemented, generator in the same cloud), real cost | everyone |
Friday: results files 15:00 → write 15:00–19:00 → review 19:00–20:00 → **test PDF 20:00** → **submit ≤ 22:00**.
The Saturday 9:00 presentation is prepared **after** submission (outline: 2–3 min D1→D3 recap, 30 s threats, AI
reflection, rest D4).

## 7. Acceptance criteria
- Smoke green Wed 23:45; every run with `run.json`, `env.json`, `verdict.txt` and an `INDEX.md` row.
- `deploy-all` rehearsed Thu with evidence; tactic PRs reviewed before 23:00; environment off after every window.
- PDF submitted by 22:00 with SHAs, run ids and thresholds SHA consistent across sections.

## 8. Using Claude Code safely (base and reviews)
- The base must not encode verdicts: `verdict.mjs` reads `thresholds.json`; no threshold literals in scripts.
- Guards stay in place (`thresholds.json` unchanged since the tag, clean tree, pushed SHA); never bypass them to save time.
- When reviewing members' scripts: reject oracles derived from current behaviour, permissive success conditions, and
  any change that disables the mechanism under test.
