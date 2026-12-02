# AI guidance for `quality/p2/`

Applies to any assistant (Claude Code, Copilot, Codex, ...) working in this folder.

1. Before proposing or writing code here, read `README.md`, `DECISIONS.md`, your unit's guide in `tasks/` and
   `report-style.md`.
2. Strict minimum: implement only the cases in the unit's guide. Anything extra → one line in Findings, no extra test.
3. The expected result comes from the contract or an assumption (A#), never from the code. If the code does not
   comply today, wrap the case in strict `xfail` and report it.
4. The oracle looks at the connector or the other side (own pg connection, WireMock journal, the other DB, inbox),
   never only at the caller's response.
5. Do not change product code (`src/`, migrations). Introduced defects are patch files in `defects/`, applied in CI.
6. All evidence is a GitHub Actions run; local runs never count.
7. If a decision looks wrong, do not change it silently: explain it in the PR, citing its number in `DECISIONS.md`.
