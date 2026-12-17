#!/bin/sh
# Entry point of the P4 runner jobs (aforo-p4-runner, aforo-p4-runner-c3).
#   run.sh --bootstrap   one-off: SQL grants + privilege check (the only step that reads /secrets/owner)
#   run.sh               a run: extract gs://<bucket>/<RUN_ID>/bundle.tgz (mounted at /mnt/p4) and run lib/runner.mjs
set -eu
if [ "${1:-}" = "--bootstrap" ]; then
  exec node /app/lib/bootstrap.mjs
fi
: "${RUN_ID:?RUN_ID is required}"
MOUNT="${EVIDENCE_MOUNT:-/mnt/p4}"
BUNDLE="$MOUNT/$RUN_ID/bundle.tgz"
[ -f "$BUNDLE" ] || { echo "{\"severity\":\"ERROR\",\"message\":\"p4 bundle not found\",\"bundle\":\"$BUNDLE\"}"; exit 1; }
WORK="$(mktemp -d /tmp/p4-work.XXXXXX)"
tar -xzf "$BUNDLE" -C "$WORK"
# Libraries come from the bundle (same SHA as the scripts); dependencies are baked in the image.
ln -s /app/node_modules "$WORK/quality/p4/node_modules"
exec node "$WORK/quality/p4/lib/runner.mjs"
