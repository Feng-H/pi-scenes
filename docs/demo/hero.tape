Output docs/demo/hero.gif
Require pi
Set FontSize 20
Set Width 1100
Set Height 620
Set Theme "Catppuccin Mocha"
Set Padding 18

# Boot pi inside an isolated throwaway dir (PI_SCENES_DIR keeps the real
# ~/.pi/agent untouched); hidden so the GIF opens on the pi prompt itself.
Hide
Type "export PI_SCENES_DIR=$(mktemp -d) PI_SCENES_PROJECT_DIR=$(mktemp -d); DEMO=$(mktemp -d); cd $DEMO && git init -q . && echo '# demo project' > README.md && pi"
Enter
Sleep 2500ms
Show
Sleep 500ms

Type "/scene init --minimal"
Enter
Sleep 800ms

Type "/scene office"
Enter
Sleep 1200ms

Type "/scene status"
Enter
Sleep 1600ms

Type "/scene measure code-matt-pocock"
Enter
Sleep 1400ms

Type "/scene off"
Enter
Sleep 900ms
