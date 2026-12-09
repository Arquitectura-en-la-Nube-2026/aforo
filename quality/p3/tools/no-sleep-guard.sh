#!/usr/bin/env bash
# CI guard: P3 system tests wait only on observable conditions (expect.poll, toPass, waitForResponse,
# waitForURL, web-first assertions), never on fixed times. page.clock is banned too: it would
# desynchronize the UI from the server, so a pass-expiry oracle (FR-05) would be false.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../system-tests" && pwd)"
if matches=$(grep -rnE 'waitForTimeout|setTimeout|sleep\(|page\.clock' "$ROOT" --exclude-dir=node_modules); then
  echo "no-sleep-guard: fixed waits are not allowed in quality/p3/system-tests:" >&2
  echo "$matches" >&2
  exit 1
fi
echo "no-sleep-guard: OK (no fixed waits in quality/p3/system-tests)"
