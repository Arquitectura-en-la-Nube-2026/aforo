# P3 runbook (environment and protocol)

Only the project owner (Julián) can change `dev` (project `aforo-teamf`); members have no GCP access
(`team_members = []`). Anyone can run `p3-check` (row `1 version` is SKIPPED without gcloud) and the
tests. All `p3-*` targets are test-only (Makefile, last block). Version under test: `main@35b7cbb`
(product code identical to `6ed614e`, the D2 version).

## On-demand environment

- `dev` is **off** by default. Members ask Julián in the team chat for a test window.
- Julián runs `make p3-up RUN=<namespaces>` ~20 min before the window (cold start) and `make down`
  (`make p3-down CONFIRM=yes`) right after it. Cost while on: ~US$1.5–2.5/day.
- While it is off every test reports **INCONCLUSIVE**: expected, not a failure.
- Web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway
  `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## Owner (Julián)

| Step | Command | Notes |
|---|---|---|
| Turn on + seed | `make p3-up RUN=<ns>[,<ns>…]` | Guards first (valid `RUN`, `infra/` = `origin/main`, fault `none`); then one apply (`env_on`, `redis_enabled`), `make seed`, `make p3-seed`, `make p3-check` on the first ns. Cold ~15–20 min, warm ~2–3 min |
| G0 namespaces | `make p3-seed RUN=dev-david,dev-juan-esteban,dev-sergio,dev-cristian,dev-daniel,dev-juan-jose,rehearsal` | One job execution for all. Aborts if a namespace exists (`FORCE=1` re-emits on purpose; it never restores availability) |
| G2 namespaces | `make p3-seed RUN=official,official-spare` | With the environment on |
| Check | `make p3-check RUN=<ns>` | Version (with gcloud), slots, queue, warm-up |
| Fault (P2) | `make fault MODE=timeout\|error\|none` → `make p3-check RUN=official` | The check is also the warm-up. **Never warm up with a payment** (a cold mock reopens the CB, E-06) |
| Turn off (P4) | `make p3-down CONFIRM=yes` | Announce it first; it is `make down` |

Dry runs: `node quality/p3/seed/qa-seed.mjs --ns <ns> --dry-run --print-ids`, `make -n p3-up RUN=<ns>`.

## When `p3-check` fails

| Row | Meaning | Do |
|---|---|---|
| `1 version` FAIL (SHA differs) | A unit serves a revision whose product code ≠ `35b7cbb` (≡ `6ed614e`) | `git fetch` and re-check; if real, redeploy that unit from `main` (`make deploy SERVICE=…`) or declare the difference |
| `1 version` SKIPPED | No authenticated gcloud | Fine for members; the owner must see it OK once per gate |
| `1 version` WARN (unresolved) | The serving version could not be proven: no `sha-*`-tagged revision with the serving revision's image digest and no registry tag for it (services), or the mock's source archive MD5 matches no `gs://aforo-teamf-functions/mock-payment-gateway/<sha>.zip`; or a gcloud read failed | Does not block. Services: the serving revision is OK when its image digest equals the `sha-*`-tagged revision's (env on/off applies roll new revisions from the same image). Owner checks the detail column, fixes access/quota if it is a read error, and records the gap in the evidence |
| `2 data` API 404/5xx | Environment off, not deployed, or **Cloud Run services deleted** (Google's HTML 404 = no service behind the URL) | Owner: `gcloud billing projects describe aforo-teamf` (billing on) and `gcloud run services list --region southamerica-east1`. If the `aforo-*` services exist → `make p3-up RUN=<ns>`. If they are missing → full rebuild, in order: `make plan` (only creates; stop on any destroy of Cloud SQL/secrets/topics) → `make redis-up` (recreates them with the placeholder image) → `make deploy SERVICE=<unit>` from `main` for `inventory catalog orders queue gateway web mock-payment-gateway prewarmer dlq-monitor` → `make p3-up RUN=<ns>`. If a function's underlying service was deleted: `make apply TF_APPLY_FLAGS='-replace=module.<fn>.google_cloudfunctions2_function.this'` before deploying it. Never recreate services in the console or with `gcloud run deploy` (ADR-0004) |
| `2 data` slot 404 | Namespace not seeded | `make p3-seed RUN=<ns>` (or use another namespace) |
| `2 data` unexpected `saleState` | Seeded too long ago or clock window passed | Seed a new namespace |
| `2 data` availability ≠ 200 | Inventory did not project yet | Wait ~1 min (housekeeping flushes the outbox); re-check |
| `3 queue` 5xx, or join → 404 "Unknown event" | Redis off, or Redis was recreated (`make down` destroys Memorystore and the queue projection, `services/queue/README.md`) and the namespace was not re-seeded in this window | `redis_enabled` must be true; re-seed every namespace you will use in this window: `make p3-up RUN=<ns>[,<ns>…]` (product `make seed` restores only `base`). Note: the entry check treats `/queue/status` 404 as "not in the queue", so it does not detect a lost projection — always re-seed after turning on |
| `4 warm-up` WARN | Mock or orders cold/unreachable | Re-run `p3-check`; it is not a gate, but P2 needs it OK |

## Rebuild gotchas

- ADC quota project: `gcloud auth application-default set-quota-project aforo-teamf`; otherwise the
  Eventarc triggers fail with 403.
- Terraform is `~/.local/bin/terraform` (put it on `PATH`).
- A local `make deploy` may exit 2 on a GitHub polling error while the CI run is fine: check
  `gh run list` before retrying.

## Protocol (plan-v3 §2.4) — frozen window Fri 13:30–15:00: nobody runs `@psp` against dev

| Phase | Who | What |
|---|---|---|
| P0 13:30 | anyone | `make p3-check RUN=official` (+ warm-up) |
| P1 14:00 | anyone, by commit | `run.json {ns: official, grep: "not @F3-fault", fault: none, slow: true}` |
| P2 | Julián (Juan José present) | `MODE=timeout` → check → `@F3-timeout`; `MODE=error` → `@F3-error` (FR-16 series; Julián exports the PSP journal to `quality/reports/p3/psp-journal.json` and hands it to Daniel); `MODE=none` → check → `@F3-recover` with `run.json` `fault: none` + `faultRecoveredFrom: <previous fault>` (`P3_FAULT=none`, `P3_FAULT_RECOVERED_FROM=error\|timeout`; without it every `@F3-recover` test is INCONCLUSIVE) (~10 min) |
| P3 | anyone | one re-run of the failures; a pass there is reported as *flaky* |
| P4 | Julián | `make p3-down CONFIRM=yes` → commit the smoke run → everything **INCONCLUSIVE** |

Every push to `quality/p3**` that touches `quality/p3/**` starts a run with that branch's `run.json`; runs queue in order (`queue: max`). In the frozen window nobody pushes or merges to `quality/p3**` except the operator's `run.json` commits. A P3 re-run of SC-2 goes to `official-spare` (SC-2 consumes Palco).

## Members (local, against dev)

`P3_NS=dev-<member> npm run test:p3 -- --grep @F2` (override `BASE_URL` / `API_BASE_URL` only to
point elsewhere). If your namespace is not seeded, `P3_NS=base` rehearses API main courses on the
product seed — **never pay there**. `node quality/p3/tools/p3-check.mjs --ns dev-<member>` tells you
whether your namespace is up.
