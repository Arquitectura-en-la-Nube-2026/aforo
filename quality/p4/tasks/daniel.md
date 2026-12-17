# P4 — CI security scans (no GCP credentials) + scan candidates · Daniel (Soracipa)

**Branch:** `quality/p4-daniel` (from `origin/quality/p4`) → PR to `quality/p4`. Julián reviews.
**Conventions:** [`../README.md`](../README.md).

## Assignment — Thu 17 Dec

This section is your assignment. Scripts, runs, extractors and results files of the scenarios are Claude Code's for
Julián. **Report sections 3–4 (transcription into the Google Doc) are NOT assigned to you.**

**Your contributions** (non-blocking; branch `quality/p4-daniel` from `origin/quality/p4` → PR to `quality/p4`), by
**Thu 17 Dec 12:00 (Bogotá)** (first push by **Thu 17 Dec 11:00 (Bogotá)**):
- **`.github/workflows/p4-security-scans.yml`** (Task A below): no `id-token`, no WIF, no secrets, pinned versions.
- **`quality/p4/security/candidates.md`** and its builder (Task B below): deduplicated candidates, no verdicts.
- If nothing is pushed by Thu 17 Dec 11:00 (Bogotá), these are written from Julián's side.

Julián reviews your contribution (PR to `quality/p4`).
Timeline: [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership"; review model:
[`../DEVIATIONS.md`](../DEVIATIONS.md).

---

## Reference plan (Wed 16 Dec) — superseded by the Assignment above; deliverables, owners and deadlines below do NOT apply

> Kept for context only. The scenario specs (elements, response measures, stimulus/fault/attack/change models)
> remain the specification of each scenario; thresholds are those of `../thresholds.json`. Everything below
> about who delivers what, branches, tactics, backups, online windows, checkpoints and deadlines is superseded.

### 1. Scope and why
C4 measure X4 (PD4 §3.3) needs SAST/SCA/DAST candidates triaged confirmed / false positive. You generate the
candidates and pre-triage them mechanically so Sergio only spends time on what matters. You also transcribe report
sections 3–4 (the six scenarios) into the Google Doc, which is mechanical, verifiable, and frees the owners.

### 2. Task A — job `p4-security-scans` (no GCP credentials)
`.github/workflows/p4-security-scans.yml`:
- Trigger: `push` to `quality/p4-daniel` and `quality/p4`, plus `workflow_dispatch` if available. **No `permissions:
  id-token: write`, no `google-github-actions/auth`, no WIF, no secrets.** (The `github-ci` service account is project
  Owner and WIF only checks the repository: a workflow with WIF on any branch would run as Owner. That is a C4 finding
  candidate — do not use it.)
- Tools, **pinned versions** (record them in the job summary):
  - Semgrep (`p/ci` + `p/nodejsscan` + `p/typescript`) over `services/`, `functions/`, `packages/`, `apps/`.
  - Trivy `fs` (vulnerabilities + secrets + misconfig) over the repo and `infra/`.
  - Trivy `image` of images **built in CI from the Dockerfiles of the same SHA** (gateway, orders at least) — no pull
    from Artifact Registry.
  - `npm audit --omit=dev --json` and the full `npm audit --json` (to separate dev-only).
  - OWASP ZAP baseline against the **public** URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`
    and gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app` (passive baseline only; it works with
    the environment on — coordinate the run with Julián's Thursday window; with it off, record "not reachable").
- Output: reports as artifacts (`sarif`/`json`/`html`) and a job summary with counts per tool and severity.

### 3. Task B — `quality/p4/security/candidates.md` (pre-triage, no verdicts)
One deduplicated table: `id | tool | rule/CVE | severity | file:line or package | production code or dev-only |
reachable from a public route? (yes/no/unknown, one line why) | suggested group`. Sort high/critical first and SAST in
gateway/orders first. **Do not mark confirmed / false positive** — that is Sergio's triage with exploits.

### 4. Task C — report sections 3–4 in the Google Doc
Doc **team-E-p4**: https://docs.google.com/document/d/1otci3LnJfhS8Sq-L0wcSfl4ilCPbo7yRru3wjBERv2E/edit
- Source: the scenario specs in the member guides (`quality/p4/tasks/*.md`, sections "scenario") and
  `quality/p4/thresholds.json` (thresholds and sources win over any older text).
- Format, same style as D1–D3, compact, Spanish: per scenario one page max — table of the six elements; table of
  measures `# | medida | umbral | fuente (REPO/MEDIDO/TEORÍA/CURSO/ASUNCIÓN)`; stimulus model (workload / fault /
  attack / change) as a table; approach in one line; mapping table (generador, punto de aplicación, reset, instrumento,
  regla de veredicto). Use the IDs exactly (C1.M1, FLT-01, AC5b…). Leave `[SHA thresholds.json]` as a placeholder.
- Work in **suggestion mode**; Julián reviews once.

### 5. Deliverables and acceptance criteria
| Deliverable | Deadline | Accepted when |
|---|---|---|
| `p4-security-scans.yml` green with artifacts | **Thu 12:00** | runs without any GCP credential; versions pinned; summary with counts |
| `security/candidates.md` | **Thu 12:00** (to Sergio) | deduplicated; production vs dev-only; no verdicts |
| Sections 3–4 in the Doc | **Thu 18:00** | every threshold and source equals `thresholds.json`; checkable by diff against the guides |

### 6. Assumptions while blocked
- Environment off when ZAP runs → record "not reachable" and re-run during the Thursday window (ask Julián for a slot).
- A tool fails to install in CI → pin the previous version; record it.

### 7. Using Claude Code safely
- Never add GCP auth, WIF or secrets to the workflow; never commit tokens.
- Do not mark findings confirmed/false positive; do not suppress findings to make the job green (a red job with
  findings is fine; the job must not fail for tool errors).

```text
Repo aforo. Branch quality/p4-daniel from origin/quality/p4. Read quality/p4/tasks/daniel.md and
.github/workflows/p3-system-tests.yml (style). Create .github/workflows/p4-security-scans.yml exactly as the guide's
Task A says: no id-token permission, no WIF, no secrets; Semgrep, Trivy fs, Trivy image of images built in CI from the
same SHA, npm audit (prod and full), ZAP baseline against the two public URLs; pinned versions; artifacts and a job
summary. Then a script that builds quality/p4/security/candidates.md (deduplicated table, no verdicts).
Do not run make, terraform or gcloud. English, Conventional Commits (ci(quality): …). PR to quality/p4.
```
