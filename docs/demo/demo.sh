#!/usr/bin/env bash
# pi-scenes demo — replays a fixed session for recording.
# Safe by design: everything happens inside a throwaway PI_SCENES_DIR.
#
#   PI_SCENES_DIR=$(mktemp -d) docs/demo/demo.sh
#
# Record with asciinema or vhs — see docs/demo/RECORDING.md.
set -euo pipefail

export PI_SCENES_DIR="${PI_SCENES_DIR:-$(mktemp -d)}"
export PI_SCENES_PROJECT_DIR="${PI_SCENES_PROJECT_DIR:-$(mktemp -d)}"

DEMO_DIR="$(mktemp -d)"
cd "$DEMO_DIR"
git init -q . 2>/dev/null || true
echo "# demo project" > README.md

pi() { echo "› /scene $*"; }

echo "── session script ────────────────────────────────"
pi "init --minimal"

cat <<'SCRIPT'
# Run the following inside `pi` in this directory:
/scene init --minimal
/scene status
/scene diff office
/scene office
/scene measure code-matt-pocock
/scene history
/scene stats
SCRIPT
