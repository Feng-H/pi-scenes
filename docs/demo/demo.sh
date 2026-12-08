#!/usr/bin/env bash
# pi-scenes demo — prepare a fully isolated, seeded recording environment.
# Safe by design: the real ~/.pi/agent is never touched (fresh PI_CODING_AGENT_DIR +
# seeded PI_SCENES_DIR / PI_SCENES_PROJECT_DIR). Why the seed is needed:
# docs/demo/RECORDING.md and Feng-H/pi-scenes#43.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

DEMO_DIR="$(mktemp -d)"
AGENT_DIR="$(mktemp -d)"
SEED_GLOBAL="$(mktemp -d)"
SEED_PROJ="$(mktemp -d)"

git init -q "$DEMO_DIR" 2>/dev/null || true
echo "# demo project" > "$DEMO_DIR/README.md"
cp ~/.pi/agent/auth.json "$AGENT_DIR/" 2>/dev/null || true
cp ~/.pi/agent/models.json "$AGENT_DIR/" 2>/dev/null || true

node "$REPO/docs/demo/seed-demo.mjs" "$SEED_GLOBAL" "$SEED_PROJ" "$AGENT_DIR" "$REPO"

echo "── recording environment ready ──────────────────────"
echo
echo "  cd $DEMO_DIR"
echo "  PI_CODING_AGENT_DIR=$AGENT_DIR PI_SCENES_DIR=$SEED_GLOBAL PI_SCENES_PROJECT_DIR=$SEED_PROJ pi"
echo
echo "── session script (type inside pi) ──────────────────"
cat <<'SCRIPT'
/scene init --minimal
/scene status
/scene diff office
/scene measure office
/scene office
/scene history
/scene stats
/scene off
SCRIPT
