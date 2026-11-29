#!/usr/bin/env bash
# Quality P2 single command per unit: `npm run test:p2 -- <unit>` (root), unit = s1|s2|s3|s4|s5|selftest.
# Without a unit it runs every unit in order. Needs `npm run build:p2` first. Valid runs happen in CI
# (p2-integration-tests); locally it needs Docker or the P2_PG_URL / P2_WIREMOCK_URL fallbacks (README).
#   - runs node --test --test-concurrency=1 over quality/p2/<unit>/*.test.cjs
#   - prints one `TC-ID | verdict` line per case (also in quality/reports/p2/<unit>.verdicts.txt)
#   - writes JUnit to quality/reports/p2/<unit>.xml, service/container logs to quality/reports/p2/logs/<unit>/
#   - DEF=<n>: applies quality/p2/defects/def-<n>.patch, rebuilds the workspace(s) it touches, runs,
#     and always reverts the patch and rebuilds again (trap). Reports get a `.def-<n>` suffix.
# Exit status: non-zero if any unit failed.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
P2="$ROOT/quality/p2"
REPORTS="$ROOT/quality/reports/p2"
ALL=(selftest s1 s2 s3 s4 s5)
cd "$ROOT"

usage() { echo "usage: $0 [selftest|s1|s2|s3|s4|s5]   (env DEF=<n> to run with defects/def-<n>.patch)" >&2; exit 2; }

units=("$@")
[ ${#units[@]} -eq 0 ] && units=("${ALL[@]}")
for u in "${units[@]}"; do
  case " ${ALL[*]} " in *" $u "*) ;; *) usage ;; esac
done

# ---- introduced defect (DEF=<n>) ------------------------------------------------------------------
suffix=""
patch=""
workspaces=()
rebuild() {
  for ws in ${workspaces[@]+"${workspaces[@]}"}; do
    echo "== building $ws"
    npm run build --workspace="$ws" --silent || return 1
  done
}
revert_defect() {
  [ -n "$patch" ] || return 0
  echo "== reverting $(basename "$patch")"
  git apply -R "$patch" || echo "!! could not revert $patch: restore the files by hand (git diff)" >&2
  rebuild || echo "!! rebuild after revert failed" >&2
  patch=""
}
if [ -n "${DEF:-}" ]; then
  patch="$P2/defects/def-${DEF}.patch"
  [ -f "$patch" ] || { echo "no such defect patch: $patch" >&2; exit 2; }
  files=$(git apply --numstat "$patch" | awk '{print $3}')
  # Never mix a defect with uncommitted work in the same files.
  if ! git diff --quiet HEAD -- $files; then
    echo "files touched by $(basename "$patch") have uncommitted changes; commit or stash them first" >&2
    exit 2
  fi
  for f in $files; do
    case "$f" in
      services/*|packages/*|functions/*) dir=$(echo "$f" | cut -d/ -f1-2) ;;
      *) continue ;;
    esac
    ws=$(node -p "require('./$dir/package.json').name")
    case " ${workspaces[*]-} " in *" $ws "*) ;; *) workspaces+=("$ws") ;; esac
  done
  git apply --check "$patch" || { echo "$(basename "$patch") does not apply to this tree" >&2; exit 2; }
  trap revert_defect EXIT
  trap 'revert_defect; exit 130' INT TERM
  echo "== applying $(basename "$patch") (workspaces: ${workspaces[*]-none})"
  git apply "$patch" || exit 2
  rebuild || { echo "build with the defect failed" >&2; exit 1; }
  suffix=".def-${DEF}"
fi

# ---- run --------------------------------------------------------------------------------------------
mkdir -p "$REPORTS"
declare -a NAMES=() RESULTS=()
for unit in "${units[@]}"; do
  echo
  echo "================ P2 $unit${DEF:+ (DEF-$DEF)}"
  shopt -s nullglob
  tests=("$P2/$unit"/*.test.cjs)
  shopt -u nullglob
  verdicts="$REPORTS/$unit$suffix.verdicts.txt"
  junit="$REPORTS/$unit$suffix.xml"
  rm -f "$verdicts" "$junit"
  if [ ${#tests[@]} -eq 0 ]; then
    echo "no tests yet" | tee "$verdicts"
    NAMES+=("$unit"); RESULTS+=("NO TESTS")
    continue
  fi
  logs="$REPORTS/logs/$unit$suffix"
  rm -rf "$logs" && mkdir -p "$logs"
  P2_LOG_DIR="$logs" P2_UNIT="$unit" node --test --test-concurrency=1 --test-timeout=900000 \
    --test-reporter="$P2/harness/verdict-reporter.cjs" --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    "${tests[@]}" | tee "$verdicts"
  status=${PIPESTATUS[0]}
  NAMES+=("$unit")
  if [ "$status" -eq 0 ]; then RESULTS+=("PASS"); else RESULTS+=("FAIL"); fi
done

# ---- summary ----------------------------------------------------------------------------------------
echo
echo "================ P2 summary${DEF:+ (DEF-$DEF)}"
exit_status=0
for i in "${!NAMES[@]}"; do
  printf '  %-9s %s\n' "${NAMES[$i]}" "${RESULTS[$i]}"
  [ "${RESULTS[$i]}" = "FAIL" ] && exit_status=1
done

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    for unit in "${NAMES[@]}"; do
      echo "### P2 $unit${DEF:+ (DEF-$DEF)}"
      echo
      echo "| Case | Verdict | Note |"
      echo "|---|---|---|"
      while IFS= read -r line; do
        case "$line" in
          *" | "*)
            id=${line%% | *}; rest=${line#* | }; verdict=${rest%% | *}; note=""
            [ "$rest" != "$verdict" ] && note=${rest#* | }
            echo "| ${id//|/\\|} | $verdict | ${note//|/\\|} |" ;;
          *) echo "| — | ${line} | |" ;;
        esac
      done < "$REPORTS/$unit$suffix.verdicts.txt"
      echo
    done
  } >> "$GITHUB_STEP_SUMMARY"
fi
exit $exit_status
