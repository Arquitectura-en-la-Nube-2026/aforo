# P3 official run — evidence

Small text evidence of the P3 official run, published so the report can link to it. The full
reports (HTML, traces, blobs) are git-ignored and stay local under `quality/reports/p3/official/`.

- Run date: 2026-12-11 (Bogotá, UTC-5)
- Namespace: `official`
- Product under test (deployed on dev): `35b7cbb` (all services and the mock, checked by `p3-check` with gcloud)
- Test code: tag `v1.0.0-p3` = `0505e0f` (`quality/p3`)
- P1 (GitHub Actions, fault none, main + slow): https://github.com/Arquitectura-en-la-Nube-2026/aforo/actions/runs/48853710239

| File | What it is |
|---|---|
| `p3-check-gate.txt` | P0 gate: `p3-check --ns official` with gcloud (version, data, queue, warm-up), exit 0 |
| `traceability-official.md` | P3 consolidated traceability: FR → TC matrix, compact table, per-TC verdicts, FAIL/XFAIL classification |
| `p2-summary.md` | P2 driver (payment faults): per-step table and the FR-16 PSP-journal verdict |
| `p4-entry-criterion.md` | P4 entry criterion (Lab 3 E1.1): with the environment off every test is INCONCLUSIVE |

Totals (P1 + P2): 50 tests — 46 pass, 2 fail, 2 xfail, 0 inconclusive, 0 not run.
FRs (24): 20 verified, 2 failed (FR-07, FR-20), 2 xfail (FR-05, FR-13), 0 unverified.
