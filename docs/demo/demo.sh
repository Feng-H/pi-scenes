#!/usr/bin/env bash
# pi-scenes demo — prepare a fully isolated, seeded recording environment.
# Safe by design: the real ~/.pi/agent is never touched.
#
# Usage:
#   docs/demo/demo.sh            print the launch line + session script
#   docs/demo/demo.sh boot       seed + pre-warm + launch pi (for vhs tapes)
#
# v0.19.2+ layout: PI_SCENES_DIR === PI_CODING_AGENT_DIR (the real-world default),
# so the npm/git stores pi loads from are the same ones pi-scenes probes — no
# dual-store mismatch, no on-camera install prompts. Why the seed is needed:
# docs/demo/RECORDING.md and Feng-H/pi-scenes#43.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [ "${1:-}" = "boot" ]; then
	DEMO_DIR="$(mktemp -d)"
	AGENT_DIR="$(mktemp -d)" # PI_CODING_AGENT_DIR == PI_SCENES_DIR
	SEED_PROJ="$(mktemp -d)"

	git init -q "$DEMO_DIR" 2>/dev/null || true
	echo "# demo project" > "$DEMO_DIR/README.md"
	cp ~/.pi/agent/auth.json "$AGENT_DIR/" 2>/dev/null || true
	cp ~/.pi/agent/models.json "$AGENT_DIR/" 2>/dev/null || true

	node "$REPO/docs/demo/seed-demo.mjs" "$AGENT_DIR" "$SEED_PROJ" "$AGENT_DIR" "$REPO"

	# pre-warm: symlink the local npm/git stores (instant, fully offline)
	mkdir -p "$AGENT_DIR/npm"
	ln -s "$HOME/.pi/agent/npm/node_modules" "$AGENT_DIR/npm/node_modules"
	ln -s "$HOME/.pi/agent/git" "$AGENT_DIR/git"

	cd "$DEMO_DIR"
	# 离线录制：关掉启动更新检查（避免 Update Available 横幅上镜），模型列表只留录制用的那一个
	# （种子 settings 的 defaultModel 本就是它；reload 时的启动头也不会被整列模型刷屏）。
	export PI_OFFLINE=1 PI_CODING_AGENT_DIR="$AGENT_DIR" PI_SCENES_DIR="$AGENT_DIR" PI_SCENES_PROJECT_DIR="$SEED_PROJ"
	exec pi --models "zai/glm-5.3-flash"
fi

DEMO_DIR="$(mktemp -d)"
AGENT_DIR="$(mktemp -d)" # PI_CODING_AGENT_DIR == PI_SCENES_DIR
SEED_PROJ="$(mktemp -d)"

git init -q "$DEMO_DIR" 2>/dev/null || true
echo "# demo project" > "$DEMO_DIR/README.md"
cp ~/.pi/agent/auth.json "$AGENT_DIR/" 2>/dev/null || true
cp ~/.pi/agent/models.json "$AGENT_DIR/" 2>/dev/null || true

node "$REPO/docs/demo/seed-demo.mjs" "$AGENT_DIR" "$SEED_PROJ" "$AGENT_DIR" "$REPO"

echo "── recording environment ready ──────────────────────"
echo
echo "  cd $DEMO_DIR"
echo "  PI_OFFLINE=1 PI_CODING_AGENT_DIR=$AGENT_DIR PI_SCENES_DIR=$AGENT_DIR PI_SCENES_PROJECT_DIR=$SEED_PROJ pi --models \"zai/glm-5.3-flash\""
echo
echo "  # or, one shot:  docs/demo/demo.sh boot"
echo
echo "── session script (see docs/demo/RECORDING.md → Storyboard) ──"
cat <<'SCRIPT'
/scene:status                      # shot 1: baseline (common layer only)
/scene:code-matt-pocock            # shot 2: the whole coding workspace arrives
/pre                               # shot 3: PROOF — /pre-commit template in context (Escape, don't run)
/scene:info:measure office         # shot 4: the contrast (matt → office delta)
/scene:office                      # shot 5: right tools for a different job
/scene:off                         # shot 6: zero residue
SCRIPT
echo
echo "── hidden pre-warm (run BEFORE launching pi, once) ──"
cat <<'WARM'
mkdir -p $PI_SCENES_DIR/npm
ln -s "$HOME/.pi/agent/npm/node_modules" $PI_SCENES_DIR/npm/node_modules
ln -s "$HOME/.pi/agent/git" $PI_SCENES_DIR/git
WARM
