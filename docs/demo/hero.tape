Output docs/demo/hero.gif
Require pi
Set FontSize 20
Set Width 1100
Set Height 620
Set Theme "Catppuccin Mocha"
Set Padding 18

# Boot pi in a fully isolated, seeded environment (docs/demo/RECORDING.md, issue #43):
# fresh agent dir loads the local repo code; PI_SCENES_DIR / PI_SCENES_PROJECT_DIR are
# seeded by seed-demo.mjs so the boot preset migration is a silent no-op, and switching
# never touches the network. Hidden from the GIF — it opens on the ready prompt.
Hide
Type "A=$(mktemp -d); S=$(mktemp -d); P=$(mktemp -d); D=$(mktemp -d); cp ~/.pi/agent/auth.json ~/.pi/agent/models.json $A/ 2>/dev/null; node docs/demo/seed-demo.mjs $S $P $A $PWD && cd $D && git init -q . && echo '# demo project' > README.md && export PI_CODING_AGENT_DIR=$A PI_SCENES_DIR=$S PI_SCENES_PROJECT_DIR=$P && pi"
Enter
Sleep 3000ms
Show
Sleep 500ms

# Double-Enter on every command: an exact scene name (e.g. `office`) keeps the
# argument-completion popup open, so the first Enter is intercepted as
# "accept completion" and would silently be lost. The second Enter submits.
# With no popup open the second Enter is an empty submit — a harmless no-op.
Type "/scene init --minimal"
Enter
Sleep 200ms
Enter
Sleep 1000ms

Type "/scene measure office"
Enter
Sleep 200ms
Enter
Sleep 1200ms

Type "/scene office"
Enter
Sleep 200ms
Enter
Sleep 3000ms

Type "/scene status"
Enter
Sleep 200ms
Enter
Sleep 1800ms

Type "/scene off"
Enter
Sleep 200ms
Enter
Sleep 1200ms
