# Introduced defects (DEF-n)

Each owner writes their own patch here; the base ships none.

| File | Owner | Defect | Guide |
|---|---|---|---|
| `def-1.patch` | Juan Esteban (S3) | inventory answers `total` instead of `totalCents` | `../tasks/s3-juan-esteban.md` |
| `def-2.patch` | Juan José (S2) | orders sends `amountCents` as a string | `../tasks/s2-juan-jose.md` |
| `def-3.patch` | Cristian (S1) | `reservation.quantity` narrowed to `smallint` in the inventory migration | `../tasks/s1-cristian.md` |

## Format

- A plain `git diff` against the repo root (paths `a/services/...` / `b/services/...`), produced on a clean tree:
  edit the product file, `git diff services/<x> > quality/p2/defects/def-<n>.patch`, then `git checkout services/<x>`
  to restore it. **Never commit the product change**, only the patch file.
- Keep it minimal: one defect, the fewest lines that introduce it.
- It must still compile: `run.sh` rebuilds with `tsc` and stops if the build fails (e.g. renaming a field in a returned
  object also needs the matching interface change).
- It may touch `src/` and `migrations/` of `services/*` (and `packages/*`); each touched workspace is rebuilt.

## Running (in GitHub Actions)

Actions → **p2-integration-tests** → **Run workflow**: branch = your branch, `unit` = your unit, `def` = your number.
The job runs `DEF=<n> npm run test:p2 -- <unit>`; its summary starts with an "Introduced-defect run" banner and lists
the cases that went red. That run's URL is the DEF evidence (a local `DEF=<n>` run is optional and does not count).

`run.sh` checks that the touched files have no uncommitted changes, runs `git apply --check`, applies the patch,
rebuilds the touched workspace(s), runs the unit, and **always** reverts the patch and rebuilds again (shell trap, also
on Ctrl-C). Verdicts and JUnit go to `quality/reports/p2/<unit>.def-<n>.verdicts.txt` / `.xml`, so the normal run is
not overwritten. If a revert ever fails, `git diff` shows the leftover; restore it with `git checkout <file>`.

Report in §7 which tests went red with the defect and which stayed green (and why).
