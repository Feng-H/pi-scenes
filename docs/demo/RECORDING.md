# Recording the hero demo

Goal: a 10–15 second GIF showing `/scene` switching, the status-bar badge and the switch receipt.

> **Why the seeded setup below:** the session_start preset migration once wrote a fake
> `scenes.json` (only `code-poteto`, no `common`) into fresh directories, which broke
> `/scene init --minimal` → `/scene office` — the hero GIF shipped in v0.19.2 actually
> captured that red error on camera and had to be unwired and re-recorded
> ([#43](https://github.com/Feng-H/pi-scenes/issues/43), fixed in v0.19.3). `demo.sh` /
> `hero.tape` seed a legal `scenes.json` (common + office + code-poteto) and boot pi
> from a **fresh agent dir loading the local repo code**, fully offline. The real
> `~/.pi/agent` is never touched.

## 0. Prepare

```bash
docs/demo/demo.sh   # prepares 4 throwaway dirs and prints the launch line + session script
```

Paste the printed launch line (it exports `PI_CODING_AGENT_DIR`, `PI_SCENES_DIR`,
`PI_SCENES_PROJECT_DIR` and starts `pi` inside a throwaway demo git repo). The seeded
`scenes.json` only has `common` + `office` (+ `code-poteto`, present only to keep the
boot migration silent); the scaffold receipt you see on camera is real.

## 1. Record with vhs (recommended, produces the GIF directly)

Install: `brew install vhs` (needs `ttyd` and `ffmpeg`, brew pulls them).

> If brew 404s on the `HOMEBREW_BOTTLE_DOMAIN` mirror (e.g. aliyun lagging behind on
> new formulas), the bottle tarball may already sit in
> `~/Library/Caches/Homebrew/downloads/` — extract the binary straight into
> `/opt/homebrew/bin` (that is how vhs 2.0.0 landed here).

`docs/demo/hero.tape` is the source of truth for re-recording:

```tape
Output docs/demo/hero.gif
Require pi
Set FontSize 20
Set Width 1100
Set Height 620
Set Theme "Catppuccin Mocha"
Set Padding 18

# Isolated boot (fresh agent dir + seeded scenes.json), hidden from the GIF
Hide
Type "A=$(mktemp -d); S=$(mktemp -d); P=$(mktemp -d); D=$(mktemp -d); cp ~/.pi/agent/auth.json ~/.pi/agent/models.json $A/ 2>/dev/null; node docs/demo/seed-demo.mjs $S $P $A $PWD && cd $D && git init -q . && echo '# demo project' > README.md && export PI_CODING_AGENT_DIR=$A PI_SCENES_DIR=$S PI_SCENES_PROJECT_DIR=$P && pi"
Enter
Sleep 3000ms
Show
Sleep 500ms

# Double-Enter on every command: an exact scene name (e.g. `office`) keeps the
# argument-completion popup open, so the first Enter is intercepted as
# "accept completion" and would silently be lost — the next command then
# concatenates into the same input line ("office/scene status"). The second
# Enter submits. With no popup open it is an empty submit — a harmless no-op.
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
```

Run from the repo root:

```bash
vhs docs/demo/hero.tape
```

`hero.gif` lands next to the tape. Optimize it:

```bash
gifsicle -O3 --lossy=80 --colors 128 -o docs/demo/hero.opt.gif docs/demo/hero.gif
```

Verify against the checklist without scrubbing by hand — extract frames and read them:

```bash
ffprobe -v error -show_entries format=duration -of default=nw=1 docs/demo/hero.gif
mkdir -p /tmp/hero-frames && for t in 0.8 2.0 4.8 7.5 10.5 13.0; do
  ffmpeg -v error -ss $t -i docs/demo/hero.gif -frames:v 1 /tmp/hero-frames/f$t.png -y
done
# then eyeball the PNGs: clean boot → scaffold receipt → measure receipt →
# 📄 office badge → status panel → badge cleared after off; zero error lines
```

Gotcha: every command presses **Enter twice** (see the comment inside the tape).
An exact scene name keeps pi's argument-completion popup open, so a single Enter
is intercepted as "accept completion" and the next command concatenates into the
same input line (`office/scene status`).

Note: `measure` targets `office` (not `code-matt-pocock`) because the minimal scaffold
only defines `common` + `office`, and it runs **before** the switch so the budget delta
is non-zero.

## 2. Record with asciinema (alternative)

Run the demo.sh flow manually, then:

```bash
asciinema rec docs/demo/hero.cast
agg docs/demo/hero.cast docs/demo/hero.gif --theme monokai --font-size 20
```

(`agg` = [asciinema/gif](https://github.com/asciinema/agg), `brew install asciinema/tap/agg`.)

## 3. Ship it

1. Name the final file `docs/demo/hero.gif`.
2. Reference it at the top of `README.md` (both language sections) and in `site/index.html`;
   commit it under `site/` so Pages serves `https://feng-h.github.io/pi-scenes/hero.gif`.
3. Delete nothing else in `docs/demo/` — the tape is the source of truth for re-recording.

Pages deploy failing with *"No artifacts / Multiple artifacts named github-pages"*?
`gh run rerun --failed` re-runs the whole deploy job, so `upload-pages-artifact`
uploads a second `github-pages` artifact and the deploy becomes ambiguous. Delete
the run's artifacts, then re-run the **whole** workflow:

```bash
gh api repos/Feng-H/pi-scenes/actions/runs/<run-id>/artifacts --jq '.artifacts[].id' \
  | xargs -I{} gh api --method DELETE repos/Feng-H/pi-scenes/actions/artifacts/{}
gh run rerun <run-id>
```

## Checklist before publishing

- [x] Font size ≥ 18 (readable on phones) — tape uses 20
- [x] Width ≤ 1100 px — tape uses 1100
- [x] Real status-bar badge visible (`📄 office` while active, cleared after off)
- [x] Switch receipt line visible (est. tokens) — `measure office` receipt (Current/Target/Delta) + the status panel's `Estimated prompt tokens`
- [x] Final size < 4 MB after gifsicle — ~1.6 MB (13 s)
