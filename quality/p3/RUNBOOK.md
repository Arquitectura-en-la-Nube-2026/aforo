# P3 runbook (environment and protocol)

Only the project owner can change `dev` (the team has `roles/viewer`). Viewers can run `p3-check`
and the tests. All `p3-*` targets are test-only (Makefile, last block).

## Owner (David)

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
| `1 version` FAIL (SHA differs) | A unit serves a revision whose product code ≠ `6ed614e` | `git fetch` and re-check; if real, redeploy that unit from `main` (`make deploy SERVICE=…`) or declare the difference |
| `1 version` SKIPPED | No authenticated gcloud | Fine for viewers; the owner must see it OK once per gate |
| `2 data` API 404/5xx | Environment off, not deployed, or **Cloud Run services deleted** (Google's HTML 404 = no service behind the URL) | Owner: `gcloud billing projects describe aforo-dev-teamf` (billing on) and `gcloud run services list --region southamerica-east1`. If the `aforo-*` services exist → `make p3-up RUN=<ns>`. If they are missing → full rebuild, in order: `make plan` (only creates; stop on any destroy of Cloud SQL/secrets/topics) → `make redis-up` (recreates them with the placeholder image) → `make deploy SERVICE=<unit>` from `main` for `inventory catalog orders queue gateway web mock-payment-gateway prewarmer dlq-monitor` → `make p3-up RUN=<ns>`. If a function's underlying service was deleted: `make apply TF_APPLY_FLAGS='-replace=module.<fn>.google_cloudfunctions2_function.this'` before deploying it. Never recreate services in the console or with `gcloud run deploy` (ADR-0004) |
| `2 data` slot 404 | Namespace not seeded | `make p3-seed RUN=<ns>` (or use another namespace) |
| `2 data` unexpected `saleState` | Seeded too long ago or clock window passed | Seed a new namespace |
| `2 data` availability ≠ 200 | Inventory did not project yet | Wait ~1 min (housekeeping flushes the outbox); re-check |
| `3 queue` 5xx | Redis off or queue projection missing | `redis_enabled` must be true (`make p3-up` sets it); re-run `make seed` to re-emit to a fresh Memorystore |
| `4 warm-up` WARN | Mock or orders cold/unreachable | Re-run `p3-check`; it is not a gate, but P2 needs it OK |

## Protocol (plan-v3 §2.4) — frozen window Fri 13:30–15:00: nobody runs `@psp` against dev

| Phase | Who | What |
|---|---|---|
| P0 13:30 | any viewer | `make p3-check RUN=official` (+ warm-up) |
| P1 14:00 | anyone, by commit | `run.json {ns: official, grep: "not @F3-fault", fault: none, slow: true}` |
| P2 | David (Juan José present) | `MODE=timeout` → check → `@F3-timeout`; `MODE=error` → `@F3-error` (FR-16 series); `MODE=none` → check → `@F3-recover` (~10 min) |
| P3 | anyone | one re-run of the failures; a pass there is reported as *flaky* |
| P4 | David | `make p3-down CONFIRM=yes` → commit the smoke run → everything **INCONCLUSIVE** |

## Members (local, against dev)

`P3_NS=dev-<member> npm run test:p3 -- --grep @F2` (override `BASE_URL` / `API_BASE_URL` only to
point elsewhere). If your namespace is not seeded, `P3_NS=base` rehearses API main courses on the
product seed — **never pay there**. `node quality/p3/tools/p3-check.mjs --ns dev-<member>` tells you
whether your namespace is up.
