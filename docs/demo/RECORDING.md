# Recording the hero demo

Goal: a ~30 second GIF that tells **why pi-scenes exists** — not that commands exist,
but that one command swaps your entire AI workspace, with proof on camera and the
token economics visible.

> **Why the seeded setup below:** the session_start preset migration once wrote a fake
> `scenes.json` (only `code-poteto`, no `common`) into fresh directories, which broke
> `/scene:config:init --minimal` → `/scene:office` — an earlier hero GIF actually captured
> that red error on camera and had to be unwired and re-recorded
> ([#43](https://github.com/Feng-H/pi-scenes/issues/43), fixed in v0.19.3). The tape
> seeds a legal `scenes.json` (curated coding + office scenes) and boots pi from a
> **fresh agent dir loading the local repo code**, fully offline on camera. The real
> `~/.pi/agent` is never touched.

## Storyboard — what the GIF must show

The narrative is **swap workspaces, prove it, show the economics**. Every shot must
earn its place by demonstrating one of those three things.

| # | Shot | Command | What it proves | Must be visible |
|---|---|---|---|---|
| 1 | Baseline | `/scene:status` | Clean start: common layer only, small budget | `Effective scene: (none, common layer only)` + low `Estimated prompt tokens` |
| 2 | The switch | `/scene:code-matt-pocock` | One command brings the whole coding workspace | Receipt `+2 pkgs +21 skills · templates 1/1 · est. tokens +…` and the 🍖 badge |
| 3 | **Proof** | type `/pre` (don't run) | The scene's workflow template now exists in context — the AI's checklist arrived with the scene | Completion popup showing `/pre-commit` |
| 4 | The contrast | `/scene:info:measure office` | A different job wants a different (lighter) workspace | `Current: code-matt-pocock …` → `office …` with the token delta |
| 5 | Right tools | `/scene:office` | Switching again is instant; the workspace swaps | Receipt (skills/tools/token delta flips) and the 📄 badge |
| 6 | Zero residue | `/scene:off` | Back to baseline; nothing left behind | Baseline budget + badge cleared |

Anti-goals (what previous footage got wrong):

- **Setup on camera** (`/scene:config:init`) is mechanics, not value — the seed makes a real
  scaffold unnecessary, and what little remains is hidden.
- **A status tour without a story** — panels alone don't show workspaces changing.
- **Numbers without contrast** — `measure` only tells a story next to a real switch.

Shot 3 is the keystone: it proves the scene delivered *capabilities* (a workflow
template the editor completes against), not just settings entries. Never submit it —
`Escape` closes the popup, then clear the line. If the popup misbehaves on your
terminal, the fallback proof is `/scene:info:diff office` (lists the skills/templates
that arrive).

## 0. Prepare

```bash
docs/demo/demo.sh   # prepares the throwaway dirs, seeds + pre-warms, prints the launch line + session script
```

Paste the printed launch line (it exports `PI_CODING_AGENT_DIR`, `PI_SCENES_DIR`,
`PI_SCENES_PROJECT_DIR` and starts `pi` inside a throwaway demo git repo).
`PI_SCENES_DIR` equals `PI_CODING_AGENT_DIR` on purpose — the real-world default, so
the npm/git stores pi reads are the same ones pi-scenes probes. The seeded
`scenes.json` has the curated `code-matt-pocock` + `office` scenes (plus a
`code-poteto` placeholder that only keeps the boot migration silent). Everything the
switch needs is pre-warmed in the hidden setup (symlinked from your local stores) —
on camera it is instant and offline.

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
Set FontSize 18
Set Width 1100
Set Height 700
Set Theme "Catppuccin Mocha"
Set Padding 18

# Hidden setup (see Storyboard): seed + pre-warm npm/git stores, then boot.
Hide
Type "A=$(mktemp -d); P=$(mktemp -d); D=$(mktemp -d); cp ~/.pi/agent/auth.json ~/.pi/agent/models.json $A/ 2>/dev/null; node docs/demo/seed-demo.mjs $A $P $A $PWD && mkdir -p $A/npm && ln -s \"$HOME/.pi/agent/npm/node_modules\" $A/npm/node_modules && ln -s \"$HOME/.pi/agent/git\" $A/git && cd $D && git init -q . && echo '# demo project' > README.md && export PI_CODING_AGENT_DIR=$A PI_SCENES_DIR=$A PI_SCENES_PROJECT_DIR=$P && pi"
Enter
# pre-warm symlinks the local npm/git stores (instant, fully offline)
Sleep 20000ms
Show
Sleep 500ms

# Double-Enter on every command (see Pitfalls)
Type "/scene:status"
Enter
Sleep 200ms
Enter
Sleep 2400ms

Type "/scene:code-matt-pocock"
Enter
Sleep 200ms
Enter
Sleep 4500ms

Type "/pre"
Sleep 900ms
Escape
Sleep 300ms
Backspace
Backspace
Backspace
Backspace
Sleep 300ms

Type "/scene:info:measure office"
Enter
Sleep 200ms
Enter
Sleep 2400ms

Type "/scene:office"
Enter
Sleep 200ms
Enter
Sleep 4500ms

Type "/scene:off"
Enter
Sleep 200ms
Enter
Sleep 2600ms
```

Run from the repo root:

```bash
vhs docs/demo/hero.tape
```

`hero.gif` lands next to the tape. Optimize it:

```bash
gifsicle -O3 --lossy=80 --colors 128 -o docs/demo/hero.opt.gif docs/demo/hero.gif
```

Verify against the checklist **by extracting frames** (never trust your memory of the
run — the shot table above is the rubric):

```bash
ffprobe -v error -show_entries format=duration -of default=nw=1 docs/demo/hero.gif
mkdir -p /tmp/hero-frames && for t in 22 27 29.3 31.5 36 39; do
  ffmpeg -v error -ss $t -i docs/demo/hero.gif -frames:v 1 /tmp/hero-frames/f$t.png -y
done
# f22   → baseline status (common only, small budget)
# f27   → 🍖 badge + coding receipt (+skills, +tokens)
# f29.3 → /pre popup showing /pre-commit          ← the keystone frame
# f31.5 → measure receipt (matt → office delta)
# f36   → 📄 badge + office receipt (-skills, -tokens)
# f39   → badge cleared after off
# zero error lines anywhere
```

(The timestamps assume the 20 s hidden warm-up; slide them if your machine boots
slower — the shown section is ~23 s.)

## Pitfalls (each of these bit a real recording)

- **Double-Enter on every command.** An exact scene name keeps pi's
  argument-completion popup open, so a single Enter is intercepted as
  "accept completion" and the next command concatenates into the same input line
  (`office/scene:status`). The second Enter submits; with no popup open it is an
  empty submit — a harmless no-op.
- **Popup state after Shot 3.** `Escape` closes the `/pre` popup; the four
  `Backspace`s clear the line so `/pre` is never submitted (submitting would start an
  agent turn on camera).
- **Never type during the hidden warm-up.** Keystrokes land in the pty while the
  foreground command runs: the TTY echoes them immediately and buffers them for the
  shell — the first recording leaked every later command into plain `zsh` because
  the old warm-up (real npm installs + git clones) outran its 60 s budget. The
  pre-warm now symlinks the local stores (instant, offline) and `Show` starts after
  20 s — nothing typed until pi is on screen.
- **`PI_SCENES_DIR` must equal `PI_CODING_AGENT_DIR`.** Splitting them misaligns the
  npm/git stores pi loads from versus the stores pi-scenes probes, and you get
  on-camera install prompts.
- **Boot migration silence (issue #43).** The seed includes a `code-poteto`
  placeholder so `migratePresets()` is a no-op on boot — never record on an unseeded
  fresh directory.

Note: `measure` targets `office` **while `code-matt-pocock` is active** so the delta
is a real contrast between two curated workspaces (not the trivial switch-to-baseline).

## 2. Record with asciinema (alternative)

Run the demo.sh flow manually, then:

```bash
asciinema rec docs/demo/hero.cast
agg docs/demo/hero.cast docs/demo/hero.gif --theme monokai --font-size 20
```

(`agg` = [asciinema/gif](https://github.com/asciinema/agg), `brew install asciinema/tap/agg`.)

## 3. Ship it

1. Name the final file `docs/demo/hero.gif`, copy it to `site/hero.gif` (Pages serves it).
2. Keep the references at the top of `README.md` (both language sections) and in
   `site/index.html` pointing at `https://feng-h.github.io/pi-scenes/hero.gif`.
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

- [x] Font size ≥ 18 (readable on phones) — tape uses 18
- [x] Width ≤ 1100 px — tape uses 1100
- [x] Baseline shot shows "common layer only" + small budget (shot 1)
- [x] Coding receipt visible: `+skills · templates 1/1 · est. tokens +…` (shot 2)
- [x] **`/pre-commit` completion popup visible** (shot 3 — the keystone proof)
- [x] Measure receipt shows the matt→office contrast (shot 4)
- [x] Office badge 📄 + receipt with the delta flipping (shot 5)
- [x] Badge cleared after off (shot 6)
- [x] Zero error lines in any extracted frame
- [x] Final size < 4 MB after gifsicle
