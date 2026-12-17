# P4 — C6 integrability trial (new OrderPaid consumer) · Juan José (Medina)

**Branch:** `quality/p4-c6-trial` (from the tag `v1.0.0-p4-base`, which contains `infra/envs/dev/p4.tf`; never from an
older `main`) — **never merged to `main`** (outside `acceptance.md`). Infra for the trial is applied by Julián from this
branch and reverted the same evening; the apply is allowed only if `terraform plan` shows **0 to destroy** (a branch
without `p4.tf` would destroy the runner jobs, the evidence bucket and the QA users).
Measurement notes: `quality/p4-juan-jose` (from `quality/p4`) → PR to `quality/p4`. Julián reviews. **Conventions:** [`../README.md`](../README.md).

## Assignment — Thu 17 Dec

This section is your assignment. Runs, extractors and `results/results-C6.md` are **not** yours (Claude Code for
Julián).

**Your contribution** (non-blocking): the **C6 integrability trial** — `functions/ticket-issuance-stub/` + unit tests
+ Terraform diff on **`quality/p4-c6-trial` from tag `v1.0.0-p4-base`** (scenario spec: [C6 — scenario](#2-c6--scenario)), and your own time log `quality/p4/c6/time-log.md` on `quality/p4-juan-jose` (→ PR to `quality/p4`).
- **Checkpoint Thu 17 Dec 12:00 (Bogotá):** function compiles, unit tests green, Terraform diff pushed.
- If the checkpoint is not reached, **we finish it from Julián's side**.
- For information (not a duty): Julián operates the dev window on Thu 17 Dec 20:15 (Bogotá).

Julián reviews your contribution (PR to `quality/p4`).
Timeline: [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership"; review model:
[`../DEVIATIONS.md`](../DEVIATIONS.md).

---

## Reference plan (Wed 16 Dec) — superseded by the Assignment above; deliverables, owners and deadlines below do NOT apply

> Kept for context only. The scenario specs (elements, response measures, stimulus/fault/attack/change models)
> remain the specification of each scenario; thresholds are those of `../thresholds.json`. Everything below
> about who delivers what, branches, tactics, backups, online windows, checkpoints and deadlines is superseded.

Former header (Wed 16 Dec):

**Backup:** Cristian. **Checkpoint: Thu 12:00.** **Conventions:** [`../README.md`](../README.md).

### 1. Scope and why
`OrderPaid` is the declared extension point of the slice ("published but nobody consumes it"; ticket issuance and
notifications are the next foreseeable change). If integrating a consumer forces changes in existing units, "data
crosses boundaries via events" does not hold in practice. You probably know `@aforo/common` well — that is exactly the
object under test. C6 is one of the **two** design-time scenarios: if it is missing, PD4 §3.1 is not met.

### 2. C6 — scenario

| Element | Content |
|---|---|
| Source | A team developer |
| Stimulus (change model) | *Perfective / integration of a new element* (PD4 §3.2): add a Cloud Run function `ticket-issuance-stub` (no NestJS) subscribed to `aforo.orders.order-paid` that validates the envelope, **deduplicates by `messageId` durably** and logs `event=ticket_issuance_requested` |
| Artifact | The code, contracts, infrastructure and tests of the system |
| Environment | Development time; `main` green; dev on for the end-to-end check (Thu 19:30–20:15) |
| Response | The consumer is integrated, deployed and receives the event after a payment, without touching existing units or breaking tests |
| Response measure | **I1** lines changed **outside** `functions/ticket-issuance-stub/` needed for the consumer to meet **all** consumer obligations of `contracts/events/README.md` (envelope validation 400 → DLQ; deduplication by `messageId` durable across instances and redeliveries, **not in memory**; authenticated push) **= 0** · **I2** existing tests changed **= 0** [L4 §8] · **I3** event arrives end-to-end after a real payment and latency APPROVED → consumer log, 3 payments, p100 **≤ 90 s** [ASSUMPTION, ADR-0002] · **I4** effort (person-hours) and deployment steps (report) · **I5** rejects an invalid envelope (400 → DLQ) and deduplicates a repeated `messageId`, also after a redelivery to a restarted instance (yes/yes) |

**Counting rule for I1 (frozen in `thresholds.json`):** NOT counted — one new `module` block and one new entry in the
subscription map of the topic. COUNTED — any line in `services/`, `packages/common`, `contracts/`, existing workflows,
existing tests, existing functions. **Precedent acknowledged:** `functions/prewarmer` already consumes a push event
with its own `parsePush` and imports `@aforo/common` without Nest — so a stub that only logs would pass by
construction. That is why the measure requires the full consumer obligations: the open question is **durable
deduplication without a database** (Firestore like the mock? Cloud Tasks like the prewarmer? does the inbox of
`@aforo/common` presuppose Postgres?). PASS with 0 lines is a legitimate PASS; every line you had to touch is the
measure, not a mistake.

**Approach:** change-based trial of integration (U5 §4.6) + artifact analysis as contrast (what importing
`@aforo/common` drags into a function; does envelope/inbox need a DB?). **Mapping:** generator = you; point = repo +
infra; reset = trial branch from `main@v1.0.0-p4-base`, Terraform reverted at the end; instruments =
`git diff --stat v1.0.0-p4-base...quality/p4-c6-trial` per folder, time log, P3 suite + unit tests of all units, consumer logs,
`make poison` targeted at the new subscription (**FLT-06**, I5). **Verdict rule:** PASS ⇔ I1 = 0 ∧ I2 = 0 ∧ I3 ∧ I5.

**Re-verification (only if C6 fails and the tactic is applied):** a second new consumer of
`aforo.inventory.reservation-expired` (`expiry-audit-stub`), measured with the same table. Tactic if it fails:
*Reduce coupling: use an intermediary / restrict dependencies* → a light `@aforo/common/envelope` subpath without Nest
or Postgres, pluggable inbox. Trade-off: a `common` change means redeploying the units (C5 re-run ×1).

### 3. Deliverables
| Path | What |
|---|---|
| `functions/ticket-issuance-stub/` (trial branch) | handler, envelope validation, durable dedupe, unit tests, README, following the `prewarmer` pattern (esbuild bundle, `_function.yml`) |
| Terraform diff (trial branch) | new module block + subscription entry with DLQ, OIDC push, IAM; listed line by line |
| `quality/p4/c6/time-log.md` | start/stop per activity (I4) |
| `quality/p4/c6/diff-stat.md` | `git diff --stat` per folder + classification counted / not counted (I1, I2) |
| `quality/p4/c6/e2e.md` | the 3 payments (order id, APPROVED time, consumer log time, latency) and the I5 checks |
| `quality/p4/results/results-C6.md` | I1–I5 table, verdict, ≤ 5 lines of analysis. **Fri 15:00** |

Report input (Spanish) for §5 (how the trial was run, commands) and §6/§7 (tactic or recommendation; limitation: trial
outside `main`).

### 4. Interfaces to the shared base
None at run time except Julián's window (Thu 19:30–20:15): he checks `terraform plan` (0 to destroy), applies your Terraform diff from the trial branch,
deploys the function, makes 3 real payments, runs `make poison` to your subscription, then reverts. You measure from
the logs he shares and from the branch. Local validation: the Pub/Sub emulator harness from D2 (`quality/p2/harness`,
branch `quality/p2`) or plain unit tests with recorded push bodies.

### 5. Assumptions while blocked
| Missing | Assume | Verified |
|---|---|---|
| Public exports of `@aforo/common` usable in a function | use only public exports; if Nest/Postgres is required, make the **minimal** change and list it in I1 | Thu 12:00 |
| Dedupe store | the least-invasive durable option you find (Firestore already used by the mock); justify it | Thu 12:00 |
| Push auth | same pattern as existing subscriptions (`aforo-pubsub-push` OIDC) | Thu 12:00 |

### 6. Checkpoints
**Thu 12:00** (hard): function compiles, unit tests green, Terraform diff ready following `prewarmer` → message Julián.
If not reached, Cristian takes over and authorship is recorded. Thu 19:30–20:15 be online for the window.
**Fri 15:00** results.

### 7. Acceptance criteria
- Every line touched outside the new element listed with file and reason.
- I3 measured on 3 real payments; I5 both checks with log evidence; I4 time log complete.
- Nothing from the trial branch merged to `main`; the infra reverted (Julián confirms).

### 8. Using Claude Code safely
- Do not hide coupling: do not copy code out of `@aforo/common` into the function to avoid "touching" common — record
  what you would have needed; copying is itself a coupling finding.
- Do not weaken the consumer obligations (in-memory dedupe is not durable).
- No `make`, `terraform apply`, `gcloud` against dev (Julián operates).

```text
Repo aforo. Branch quality/p4-c6-trial from the tag v1.0.0-p4-base (never from an older main). Read
quality/p4/tasks/juan-jose.md (on branch quality/p4), contracts/events/README.md, functions/prewarmer/ (pattern),
packages/common/src (envelope/inbox), infra/envs/dev/messaging.tf and functions.tf.
Create functions/ticket-issuance-stub/ (Cloud Run function, no NestJS) subscribed to aforo.orders.order-paid:
validate the envelope (400 on invalid), deduplicate by messageId durably (not in memory), log
event=ticket_issuance_requested; unit tests; and the Terraform wiring following prewarmer. Do NOT modify existing
units unless strictly required; list every line outside functions/ticket-issuance-stub/ with the reason.
Do not run make, terraform apply or gcloud. English, Conventional Commits. Do not open a PR to main.
```
