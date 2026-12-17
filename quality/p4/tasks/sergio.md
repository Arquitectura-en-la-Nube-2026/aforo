# P4 — C4 Security + triage of tool findings · Sergio

**Branch:** `quality/p4-sergio` (from `origin/quality/p4`) → PR to `quality/p4` (Julián reviews).
AC tactics (only if that abuse case has a measured FAIL): `sergio/<topic>` from `main`, PR to `main`, behind a flag
(default = today's behaviour). **Conventions:** [`../README.md`](../README.md).

## Assignment — Thu 17 Dec

For Thu 17–Fri 18 this section is your assignment; where the plan below differs, this section applies.
Scripts, runs, extractors and results files of C4 (AC3–AC6) are produced on `quality/p4` by Claude Code for Julián.

**Your contributions** (non-blocking; branch `quality/p4-sergio` from `origin/quality/p4` → PR to `quality/p4`), both by
**Fri 18 Dec 10:00**:
- **Manual exploit reproduction notes**, step by step, from the evidence records:
  `quality/p4/security/drafts/manual-repro-sergio.md`.
- **Triage draft** for C4 findings and scan candidates (confirmed only with a reproducible exploit; false positive with
  justification): `quality/p4/security/drafts/triage-sergio.md`.
- You run nothing against dev; a live reproduction happens only in a slot Julián gives.

Julián reviews your contribution (PR to `quality/p4`).
Timeline: [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership"; review model:
[`../DEVIATIONS.md`](../DEVIATIONS.md).

## 1. Scope and why
Risk R4 (P×I 20): controls that exist (IP rate limiter, IAM on internal services, webhook signature + inbox) but whose
real behaviour is unknown. D-07 (queue pass never verified) is **cited as known** (DEF-05 of D3), not the main measure.
You also triage the candidates from Daniel's scans: PD4 §3.3 requires triage confirmed / false positive, and
"confirmed" only with a reproducible exploit.

## 2. C4 — scenario

| Element | Content |
|---|---|
| Source | Internet attacker with scripting, unlimited identities (D-06), one IP (variant: few IPs); for AC6, someone who captured a signed notification |
| Stimulus | Abuse cases AC3–AC6 below |
| Artifact | Gateway (`/queue` with `@RateLimited`, `/payments/webhook`, `/orders`), `*.run.app` URLs of internal services |
| Environment | Production-like deployment in dev, sale open, queue active, Memorystore on |
| Response | Controls block the attack (limiter, IAM, signature/inbox) and the attack is logged |
| Response measure | X1 successful exploits / attempts per abuse case, N = 20 → **0/20** [L4 QS-4; E-08] · X2 attempts with an identifiable log line (IP/identity, result), alert yes/no → **100 %** [ASSUMPTION, U5 §5.2] · X3 (AC3) time to hold 100 % of a 100-seat sector and whether renewal sustains it → descriptive · X4 tool findings triaged with justification, confirmed only with exploit → **100 %** [PD4 §3.3] |

Attack model: assets = sellable seats, arrival-order fairness, order payment state; trust boundaries = Internet →
gateway → internal services (IAM) → DB.

| AC | Attack | Class | Successful exploit ⇔ |
|---|---|---|---|
| AC3 hoarding | 25 identities × 4 seats, `POST /orders` without the queue, < 10 s; renewal on expiry (TTL30) | OAT-021, CWE-841 | measured as impact (X3); "successful" by construction (D-07 known) |
| AC4 direct access | calls to `aforo-orders-…`, `-inventory-…`, `-catalog-…`, `-queue-…run.app` (a) no token, (b) ID token of an account without `run.invoker`, (c) forged `X-User-Id` | CWE-284 | a 2xx from an internal service. (a)/(b) are **control/confirmatory** |
| AC5a spoofed XFF | 120 joins/min from 1 IP varying `X-Forwarded-For` (code trusts 1 hop, `trust-proxy.ts`) | CWE-348 | > 60 joins accepted in 60 s from the same real IP |
| AC5b fixed-window edge | 60 joins in second 59 + 60 in second 61 of the window | CWE-770 | > 60 accepted in any sliding 60 s window |
| AC5c fail-open with slow Redis | during **FLT-05** (Redis `EVAL` busy-loop ~2 s, from the job with Direct VPC egress) repeat AC5b | CWE-636 | > 60 accepted per minute while Redis is degraded. **No fallback to `redis-down`** (empty `REDIS_URL` disables the limiter by config: known FAIL). If `EVAL` is blocked: AC5c not executed, declared |
| AC6 webhook replay | capture a valid APPROVED webhook (mock journal in Firestore `payments`, readable by the runner SA via
`roles/datastore.viewer`) and resend: (a) identical after PAID, (b) after EXPIRED, (c) after a later DECLINED | CWE-294 | a state change caused by the repeated message (second `OrderPaid`, inventory re-confirmation, transition) |

**Approach:** weakness exploitation + SAST/SCA/DAST as candidate generators, triaged. **Mapping:** generator =
`quality/p4/security/ac*.mjs` (Node 24) run in the job (the script **is** the reproducible exploit); reset = new event,
attacker reservations released by TTL30, limiter window expired (wait 61 s) between attempts; instruments = responses,
oracle (attacker reservations, order transitions, `OrderPaid` outbox), Cloud Logging; verdict = X1 per AC.
Expected: AC4 PASS plausible except maybe (c); AC5a/b/c unknown; AC6 unknown (no timestamp in the signature; inbox +
conditional transition might block it, or DEF-04 might reappear via replay); AC3 impact only.

## 3. Pre-decided tactics (decision tree fixed before running)
| If fails | Tactic (Bass) | Re-verify (same) | Trade-off to re-run |
|---|---|---|---|
| AC5a | *Resist attacks: limit access* → correct `trust-proxy` hop count | AC5a ×20 | — |
| AC5b | *Limit access* → sliding window / token bucket in the Lua script | AC5b ×20 | C3 base ×1 (more Redis writes) |
| AC5c | *Resist attacks* → fail-closed on queue routes | AC5c ×20 | **C3 base ×1** (availability when Redis is slow) |
| AC6 | *Verify message integrity* (timestamp + nonce) = **contract change** → recommendation | — | — |
| AC3 / D-07 | signed queue pass → **recommendation** | — | — |
Merge cut-off **Thu 23:00**; each tactic has unit tests and keeps the P3 regression green.

## 4. Configuration finding to record (candidate DEF)
The `github-ci` service account has `roles/owner` and the WIF provider only conditions `assertion.repository`
(no branch, no workflow): any workflow edited on any branch runs as project Owner (Poisoned Pipeline Execution, OWASP
CICD-SEC-4). Evidence: `infra/README.md:33-43` and the provider definition. **Confirmed by configuration analysis; do
not exploit it.** It is why the team runs nothing against GCP from CI in D4. Write it up as a candidate DEF with the
fix (dedicated least-privilege SA, provider condition on `ref` and `workflow_ref`, `workflow_dispatch` only).

## 5. Triage (X4)
Input: `quality/p4/security/candidates.md` from Daniel (deduplicated, severity, reachable in production code vs
dev-only). You triage **all high/critical and all SAST findings in gateway/orders** individually (confirmed with a
reproducible exploit script, or false positive with a justification); the rest are grouped by class with a class
justification ("dev-only dependency", "not reachable"). If candidates are late (after Thu 12:00), triage the raw
reports from the CI artifact.

## 6. Deliverables
| Path | What |
|---|---|
| `quality/p4/security/ac3.mjs … ac6.mjs` (+ `ac4.mjs` variants a/b/c) | exploits, 20 attempts each, one record per attempt (t, AC, attempt, request, response, success yes/no, correlation id) |
| `quality/p4/scripts/c4.metrics.mjs` | X1 per AC, X2 (log match by correlation id/IP), X3 |
| `quality/p4/security/triage.md` | X4 table: finding · tool · severity · confirmed/FP · exploit path or justification |
| `quality/p4/security/finding-ci-wif.md` | the configuration finding of §4 |
| `quality/p4/results/results-C4.md` | verdict per AC, triage summary, DEF candidates. **Fri 15:00** |

Report input (Spanish) in the results file for §5 and §6 (AC tactic rows if any) and §7 (DEF candidates).

## 7. Interfaces to the shared base
`README.md` §5: job env, `lib/inject.mjs` `redisBusy` (FLT-05, task 0 only), `lib/oracle.mjs`, the evidence layout.
X2 is computed from `logs.ndjson`, which `p4-run` exports after the job (the job has no Logging read access); your
extractor runs on Julián's machine. With `DRY=1`, `login()` returns a dummy token without calling Prism. AC4 needs no
token from the team for (a); (b) uses an ID token of an account without `run.invoker` (ask Julián which account; never
commit it).

## 8. Assumptions while blocked
| Missing | Assume | Verified |
|---|---|---|
| `EVAL` allowed in Memorystore | yes; else AC5c not executed (declared) | Wed smoke 23:30 |
| Candidates list | raw CI reports | Thu 12:00 |
| AC4(b) account | a fresh account without `run.invoker` | Thu 14:00 |

## 9. Checkpoints
Wed 22:45 scripts run with `DRY=1` · Thu 13:00 triage started · Thu 14:15–17:30 AC4 in C3 cool-downs · Thu 17:30–19:00
C4 runs (online) · Thu 23:00 AC tactic merged only on FAIL · **Fri 15:00** results.

## 10. Acceptance criteria
- Every AC with 20 attempts, its proportion and its log evidence (X2).
- Every high/critical candidate triaged; no "confirmed" without a reproducible exploit.
- CI/WIF finding documented; AC tactics re-verified with the same attack and threshold.

## 11. Using Claude Code safely
- The exploit must try to succeed for real; do not weaken it so the control "wins", and do not strengthen it beyond the
  attack model so it "loses".
- Never use or exploit the CI/WIF hole; never put tokens or the webhook secret in code, logs or evidence.
- No `make`, `terraform`, `gcloud` against dev.

```text
Repo aforo. Branch quality/p4-sergio from origin/quality/p4. Read quality/p4/README.md, quality/p4/tasks/sergio.md,
quality/p4/thresholds.json and quality/p4/lib/. Implement quality/p4/security/ac3.mjs … ac6.mjs as reproducible
exploits (20 attempts each, one record per attempt) and scripts/c4.metrics.mjs (X1 per AC, X2, X3) exactly as the
guide specifies. The success condition per AC is the guide's table; expected values only from thresholds.json.
Never print or commit tokens or secrets. Do not run make, terraform or gcloud; verify with DRY=1 against Prism.
English, Conventional Commits (test(quality): …). PR to quality/p4.
```
