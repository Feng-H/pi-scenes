# Recording the hero demo

Goal: a 10–15 second GIF showing `/scene` switching, the status-bar badge and the switch receipt. This is the one step that needs a human at a real terminal — everything else (script, sizes, export) is prepared in-repo.

## 0. Prepare

```bash
PI_SCENES_DIR=$(mktemp -d) docs/demo/demo.sh   # prints the session script into a throwaway dir
```

Open `pi` in that directory. The scenes.json only has `common` + `office` (minimal scaffold).

## 1. Record with vhs (recommended, produces the GIF directly)

Install: `brew install vhs` (needs `ttyd` and `ffmpeg`, brew pulls them).

Create `docs/demo/hero.tape`:

```tape
Output docs/demo/hero.gif
Require pi
Set FontSize 20
Set Width 1100
Set Height 620
Set Theme "Catppuccin Mocha"
Set Padding 18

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
```

Run:

```bash
vhs docs/demo/hero.tape
```

`hero.gif` lands next to the tape. Optimize it:

```bash
gifsicle -O3 --lossy=80 --colors 128 -o docs/demo/hero.opt.gif docs/demo/hero.gif
```

## 2. Record with asciinema (alternative)

```bash
asciinema rec docs/demo/hero.cast   # run the same session
agg docs/demo/hero.cast docs/demo/hero.gif --theme monokai --font-size 20
```

(`agg` = [asciinema/gif](https://github.com/asciinema/agg), `brew install asciinema/tap/agg`.)

## 3. Ship it

1. Name the final file `docs/demo/hero.gif`.
2. Reference it at the top of `README.md` (both language sections) and in `site/index.html`:
   `<img src="https://feng-h.github.io/pi-scenes/hero.gif" …>` or commit it under `site/`.
3. Delete nothing else in `docs/demo/` — the tape is the source of truth for re-recording.

## Checklist before publishing

- [ ] Font size ≥ 18 (readable on phones)
- [ ] Width ≤ 1100 px
- [ ] Real status-bar badge visible (`📄 office` → `◆` after off)
- [ ] Switch receipt line visible (est. tokens)
- [ ] Final size < 4 MB after gifsicle
