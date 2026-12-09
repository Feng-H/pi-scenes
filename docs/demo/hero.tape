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
# Pre-warm: symlink the local npm/git stores (instant, fully offline — no
# downloads). Never touches the real ~/.pi/agent.
Hide
Type "docs/demo/demo.sh boot"
Enter
# demo.sh boot: seed + symlink pre-warm + launch pi (instant, fully offline);
# 20s is ample for warm-up + boot; hidden frames never reach the GIF
Sleep 20000ms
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

# Shot 3 — PROOF: the workspace really changed. status now lists Skills (21)
# and the scene's prompt-templates dir (vs Skills (1)/common in shot 1).
# (pi's completion menu navigates on typed keys instead of filtering, so the
# /pre-commit popup shot is unreliable — see RECORDING.md → Pitfalls.)
Type "/scene status"
Enter
Sleep 200ms
Enter
Sleep 3600ms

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
