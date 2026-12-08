Output docs/demo/hero.gif
Require pi
Set FontSize 18
Set Width 1100
Set Height 700
Set Theme "Catppuccin Mocha"
Set Padding 18

# ── Story (docs/demo/RECORDING.md → Storyboard) ──────────────────────────────
# 1. Baseline: common layer only — tiny context          /scene status
# 2. One command brings the whole coding workspace       /scene code-matt-pocock
#    (+21 skills · templates · receipt shows the delta; 🍖 badge)
# 3. PROOF the workspace changed: the scene's workflow
#    template exists in context (popup, never executed)  /pre
# 4. The contrast: office is lighter for other jobs      /scene info measure office
# 5. Right tools for a different job                     /scene office
# 6. Zero residue: back to baseline, badge cleared       /scene off

# ── Hidden setup (never on camera) ───────────────────────────────────────────
# Isolated agent dir where PI_SCENES_DIR === PI_CODING_AGENT_DIR (the real-world
# default — keeps npm|git stores aligned for both pi and pi-scenes probes).
# seed-demo.mjs seeds a legal scenes.json (curated coding + office intact;
# code-poteto placeholder keeps the boot migration silent — issue #43).
# Pre-warm (network, once, hidden): npm packages + shallow git clones, so every
# switch on camera is instant and offline. Never touches the real ~/.pi/agent.
Hide
Type "A=$(mktemp -d); P=$(mktemp -d); D=$(mktemp -d); cp ~/.pi/agent/auth.json ~/.pi/agent/models.json $A/ 2>/dev/null; node docs/demo/seed-demo.mjs $A $P $A $PWD && npm install --prefix $A/npm --no-audit --no-fund pi-lens pi-subagents pi-docparser >/dev/null 2>&1; mkdir -p $A/git/github.com && git clone -q --depth 1 https://github.com/mattpocock/skills $A/git/github.com/mattpocock/skills 2>/dev/null; git clone -q --depth 1 https://github.com/anthropics/skills $A/git/github.com/anthropics/skills 2>/dev/null; cd $D && git init -q . && echo '# demo project' > README.md && export PI_CODING_AGENT_DIR=$A PI_SCENES_DIR=$A PI_SCENES_PROJECT_DIR=$P && pi"
Enter
# warm-up downloads run off camera — keep ≥60s so Show never cuts into setup
Sleep 60000ms
Show
Sleep 500ms

# ── Double-Enter on every command (see RECORDING.md → Pitfalls): an exact
# scene name keeps the argument-completion popup open, so the first Enter is
# intercepted as "accept completion"; the second submits. With no popup open
# it is an empty submit — a harmless no-op.

# Shot 1 — baseline: common layer only, small estimated budget
Type "/scene status"
Enter
Sleep 200ms
Enter
Sleep 2400ms

# Shot 2 — one command brings the whole coding workspace
Type "/scene code-matt-pocock"
Enter
Sleep 200ms
Enter
Sleep 4500ms

# Shot 3 — PROOF: the scene's workflow template now exists (do not run it)
Type "/pre"
Sleep 900ms
Escape
Sleep 300ms
Backspace
Backspace
Backspace
Backspace
Sleep 300ms

# Shot 4 — the contrast: office is the lighter workspace
Type "/scene info measure office"
Enter
Sleep 200ms
Enter
Sleep 2400ms

# Shot 5 — right tools for a different job
Type "/scene office"
Enter
Sleep 200ms
Enter
Sleep 4500ms

# Shot 6 — zero residue
Type "/scene off"
Enter
Sleep 200ms
Enter
Sleep 2600ms
