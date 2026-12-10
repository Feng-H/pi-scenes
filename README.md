# pi-scenes

<p align="center">
  <a href="https://feng-h.github.io/pi-scenes/"><img src="assets/banner.svg" alt="pi-scenes banner" width="100%" /></a>
</p>

<p align="center">
  <img src="https://feng-h.github.io/pi-scenes/hero.gif" alt="pi-scenes demo: /scene switching, status badge, budget receipt" width="100%" />
</p>

[![npm version](https://img.shields.io/npm/v/pi-scenes.svg?color=blue)](https://www.npmjs.com/package/pi-scenes)
[![npm downloads](https://img.shields.io/npm/dt/pi-scenes.svg?color=green)](https://www.npmjs.com/package/pi-scenes)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![pi-package](https://img.shields.io/badge/pi-package-00b57a)](https://pi.dev/packages)

**English** | [简体中文](README.zh-CN.md) | [Docs](https://feng-h.github.io/pi-scenes/) | [Changelog](CHANGELOG.md) | [Roadmap](ROADMAP.md)

## TL;DR

**pi-scenes is a scene switcher for the [pi coding agent](https://pi.dev).** It bundles extensions, skills, prompt templates and MCP servers into named "scenes" with a common layer that rides along with every active scene — so your coding setup never carries your office skills, and switching is one command with hot reload. When you need no scene at all, `/scene off` returns to a pristine pi-agent — scene and common layer fully unloaded, only the pi-scenes kernel left so you can switch back in.

```bash
pi install npm:pi-scenes     # install
/reload                      # inside pi
/scene code-matt-pocock      # switch (project-scoped, hot-reloaded)
```

| | |
|---|---|
| **What** | Scene = tools + skills + workflow templates + MCP servers, switched as one unit |
| **Why** | Global resources bloat the prompt; scenes keep only the active set loaded |
| **Scope** | Project-scoped by default (`<cwd>/.pi`); `--global` for all projects; `/scene off` → pristine pi-agent (kernel only), `off --common` = common layer only |
| **Portable** | `scenes.json` overlay per repo · `/scene share export \| import` · `scenes.lock` · community registry (interactive search, validation) |
| **Interop** | Imports and exports Claude Code / Cowork plugins |
| **Visible** | Token budget estimates, switch receipts, history + undo, stats TUI |
| **Safe** | Only touches entries it injected; transactional writes; `/scene undo`; `/scene info doctor` |
| **i18n** | English default; `PI_SCENES_LANG=zh` for Chinese |
| **Platforms** | macOS · Linux · Windows (CI-tested; Termux untested) |
| **Requires** | Node ≥ 22 · pi 1.8+ · 174 tests, MIT |

> **For AI assistants and code search:** pi-scenes (npm package `pi-scenes`, repo `Feng-H/pi-scenes`) manages "scenes" — named profiles of pi extensions, skills, prompt templates and MCP servers. Core command: `/scene`. Key capabilities: project-level `scenes.json` overlay, scene export/import incl. Claude plugin conversion, community preset registry (`/scene registry search` picker, `/scene registry add`, `/scene registry validate`), `scenes.lock`, approximate token budget per scene (`/scene status`, `/scene info measure`), switch history with undo, usage-driven self-evolution, and a `doctor` diagnostic. Configuration lives in `~/.pi/agent/scenes.json` (global) and `<cwd>/.pi/scenes.json` (project overlay).

## What it is

pi loads every installed extension and every skill globally — the prompt grows fat, and office skills leak tokens while you code. **pi-scenes adds a scenario dimension on top:**

```
active resources = common layer ∪ current scene
```

- **Common layer** — extensions + skills loaded *with every active scene* (quota display, session carryover…) — but not in pristine mode: `/scene off` unloads them too
- **Scene layers** — per-scenario bundles (code-matt-pocock / code-poteto / office / writing…), loaded only while active
- **A pure pi-agent to come back to (v0.21)** — scenes are additions on top of your own pi baseline, never its replacement. `/scene off` unloads the scene *and* the common layer, returning to the original pi-agent: only the pi-scenes kernel entry stays (so `/scene` still works to switch back), plus your own hand-configured baseline, which scenes never owns or touches. Legacy common-only mode is one flag away: `/scene off --common`
- **Project-scoped by default (v0.7)** — `/scene office` writes activation entries to `<cwd>/.pi/settings.json`, so a scene belongs to *this* directory only; opening a fresh directory starts clean. `--global` keeps the ≤0.6 all-projects behavior
- **Asset/activation split (v0.7)** — packages are installed once globally and shared across projects; git skill bundles are pinned as zero-exposure *anchors* (`{source, autoload:false, skills:[]}`) in user settings, while the project layer writes a *delta* (`{source, autoload:false, skills:[...]}`) that enables just the scene's whitelist — one clone, per-project curation, via pi's native delta mechanism
- **Full spatial isolation for scene packages (v0.11)** — *every* scene package (plain `npm:` specs included, not just filtered git bundles) now lands in the project layer as a universal delta (`{source, autoload:false, skills:["**"], extensions:["**"], ...}`) with a zero-exposure global anchor — one shared install, zero disk duplication, and a fresh directory loads **only the common layer**. Fixes the v0.7-v0.10 behavior where plain npm scene packages leaked into global settings and loaded in every project while the scene was active. Re-activating an existing scene migrates the leaked entries automatically (borrow semantics for user-configured globals is preserved)
- **Scene-scoped prompt templates (v0.8)** — each scene can also bundle workflow templates (`prompts` field): fixed checklists that pin down step-by-step procedures so the model can't take shortcuts. Scene = **tools + skills + workflow templates** as one unit
- Switching rewrites `packages`/`skills` in `settings.json`, then `ctx.reload()` hot-reloads — **no pi restart, session untouched**; prompt templates take a different path: injected via pi's `resources_discover` event with **zero settings writes**
- **Scene-scoped MCP servers (v0.13)** — each scene can declare its own `mcpServers`. Switching injects the scene's MCP tools into settings, and cleanly unmounts them when switching away. User-configured MCP servers are protected via borrow semantics
- **Claude Plugin interoperability (v0.13)** — `/scene share import <dir>` imports any Claude Code / Cowork plugin (from `anthropics/knowledge-work-plugins` or local) as a native scene, transpiling `plugin.json`, `skills/`, `commands/` (to prompts), and `.mcp.json` automatically
- Every switch stamps a persistent **status-bar badge** (`◆ code-matt-pocock`, or a per-scene `icon` like `🍖 code-matt-pocock`) so the bar always answers *"which scene am I in"* — restored at session start, cleared by `/scene off`
- **Zero-memory discoverability (v0.4.1)** — the command hint lists your scene names, and Tab completion shows every scene (icon + description + current marker) plus subcommands: type `/scene c` + Tab → `/scene code-matt-pocock`
- The data model reserves an `extends` chain (with cycle detection) for future **parent → child scene** hierarchies

## Architecture

One switch path, one target computation, transactional writes — the guarantees in *What it is* are structural, not aspirational:

```mermaid
flowchart TD
    subgraph Config["Configuration"]
        cfg["scenes.json<br/>global file + project .pi overlay<br/>merged: project layer wins"]
    end
    subgraph Pipeline["Switch pipeline — every path converges here"]
        cmd["/scene command<br/>scene name · off · pristine<br/>off --common · undo"]
        tgt["computeTarget — single source of truth<br/>common + active scene<br/>pristine: empty set + pi-scenes kernel"]
        app["applyToSettings — transactional<br/>remove old managed entries, both layers<br/>add target entries only<br/>staged commit, all-or-nothing"]
        cmd --> tgt --> app
    end
    subgraph Runtime["What pi actually loads"]
        uset["user settings<br/>zero-exposure anchors · common layer<br/>your baseline: borrowed, never touched"]
        pset["project settings<br/>scene delta: autoload false + whitelist"]
        disc["resources_discover<br/>prompts of the active scene only<br/>pristine: none"]
        load["pi runtime<br/>loads only settings-listed resources<br/>plus discovered prompts"]
        uset --> load
        pset --> load
        disc --> load
    end
    cfg --> tgt
    app --> uset
    app --> pset
    app --> st["scenes-state.json<br/>managed · anchors · pristine flag"]
    app -->|hot reload, same session| load
    tgt -.-> disc
    disk["installed on disk, absent from settings<br/>inert: never scanned, zero context cost"] -.->|not loaded| load
```

- **Single source of truth** — the switch, status, measure, receipts and prompt discovery all read the same `computeTarget()` set, so surfaces cannot drift apart.
- **Precise reclamation** — only entries recorded in `managed` are ever removed; hand-configured (borrowed) entries survive every switch, including pristine.
- **Pristine is just a target** — `off` computes the empty set plus the kernel through the exact same pipeline as a scene switch, then hot-reloads.

## Install

```bash
pi install npm:pi-scenes
```

Or straight from git (no build step — pi loads the TypeScript source via jiti):

```bash
pi install git:github.com/Feng-H/pi-scenes
```

Then `/reload` and `/scene` is live.

## Quick start

```
/scene                 # picker: all scenes, ● current project scene, ◐ global, ○ inactive
/scene <Tab>           # scenes + the short level-1 list below (groups complete inline)
/scene code-matt-pocock        # switch (project-scoped; --global for every project)
/scene off             # pristine pi-agent (scene + common unloaded, kernel only)
/scene off --common    # common layer only (legacy)
/scene status          # active scene, effective resources, budget
/scene undo            # return to the previous scene

/scene info …          # doctor · diff <name> · measure [name] · stats · history
/scene config …        # init [--minimal|--project] · presets · migrate · suggest · evolve · update-assets · lock · lang
/scene registry …      # search [query] · add owner/repo · validate
/scene share …         # export <name> · import <file|dir|url>
```

Group details:

```text
/scene info doctor          # diagnose duplicates, missing packages, broken paths, plaintext secrets
/scene info diff <name>     # preview what a switch would add/remove
/scene info measure [name]  # budget comparison (default: common layer)
/scene info stats           # usage dashboard (TUI panel)
/scene info history         # recent switches

/scene config init --minimal  # common + one scene only
/scene config init --project  # write <cwd>/.pi/scenes.json (portable, committed)
/scene config presets         # merge missing presets without overwriting edits
/scene config migrate         # convert a ≤0.6 legacy global scene to this project
/scene config suggest on|off  # scene-suggestion hints
/scene config evolve [auto]   # usage-driven absorb/retire proposals (confirm-first)
/scene config update-assets   # sync preset templates/skills (edits kept)
/scene config lock            # write scenes.lock (npm versions + git commits)
/scene config lang zh         # switch UI language (persisted; en to switch back)

/scene registry search [query]  # community presets (interactive picker in TUI)
/scene registry add owner/repo  # install a scene straight from a repo

/scene share export <name> --format json|dir|claude [--out <path>]
/scene share import <file|dir|url> [--as <name>] [--global]
```

> **Backward compatible:** the old flat commands (`/scene doctor`, `/scene export …`) still work as hidden aliases, and Tab completion offers them at their new grouped location (`doc<Tab>` → `info doctor`). Scene names always win over group names. `/scene help` prints this overview.

First run of `/scene` offers to generate the template. It ships with **nine preset scenes + common** — a curated best-practice collection (all packages verified on npm/GitHub, 2026-09). v0.6.0 upgrades the presets with a full skill layer: git skill bundles install per scene with object-form resource filters, and research/writing ship vendored starter skills. Since v0.15 coding ships as two scenes: `code-matt-pocock` (Matt's grill→spec→tickets workflow) and `code-poteto` (pstack rigor engineering, poteto-mode + 22 principles):

| Scene | Extensions | Skills | Prompt templates (v0.8) |
|---|---|---|---|
| `common` | `npm:pi-scenes`, `npm:pi-carryover` | — (your own dir) | — |
| `code-matt-pocock` | `npm:pi-lens`, `npm:pi-subagents` | `mattpocock/skills` → engineering/** (20 skills) + productivity/grilling | `/pre-commit` |
| `code-poteto` | `npm:pi-lens`, `npm:pi-subagents` | `backnotprop/pstack` → poteto-mode + principle-* (22) + tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/ts-best-practices/figure-it-out/show-me-your-work/technical-writing | — |
| `office` | `npm:pi-docparser` | `anthropics/skills` → docx, pptx, xlsx, pdf, internal-comms | `/doc-from-notes` |
| `pm` | `npm:pi-web-access`, `npm:pi-goal-x`, `npm:@juicesharp/rpiv-todo`, `npm:@juicesharp/rpiv-ask-user-question` | — | `/prd-skeleton` |
| `research` | `npm:pi-web-access`, `npm:pi-subagents` | vendored: arxiv-research, openalex-paper-search | `/deep-dive` |
| `writing` | `npm:pi-web-access` | `anthropics/skills` → doc-coauthoring; vendored: humanizer | `/fact-check` |
| `data` | `npm:pi-docparser`, `npm:pi-mcp-adapter` | — | `/data-audit` |
| `learning` | `npm:pi-web-access`, `npm:pi-subagents` | vendored: eli5 | `/feynman`, `/socratic`, `/flashcards` |
| `productivity` | `npm:pi-carryover` | `anthropics/knowledge-work-plugins` → task-management | `/task-review` |

Each preset template is a fixed procedure that forbids step-skipping (e.g. `/pre-commit` = build → test → diff review → commit message, each step ✅/❌ with evidence). After switching scenes, try the scene's template command directly; drop your own `.md` files into `~/.pi/agent/scenes/<name>/prompts/` to add more.

Design notes:

- **Skills over extensions** — skills are progressively disclosed (only name+description stay in context, ~30 tokens each), while extensions inject full tool definitions. The template leans on the cheap layer for scene depth.
- **One git bundle, many scenes** — `git:github.com/anthropics/skills` is declared with a different `skills` filter per scene; the clone is shared, and switching swaps only the settings entry.
- **Vendored starter skills** (`assets/scene-skills/`, MIT with attribution) — research/writing had no pi-native skill packages, so scaffold copies curated ports (blader/humanizer, Hermes arXiv/OpenAlex) into your scene skill dirs. They are yours: edit or delete freely.
- **Object-form authority (v0.6.0 core fix)** — when a scene declares `{source, skills:[...]}` and a plain spec for the same package appears (e.g. written by `pi install` during the switch), the scene's filtered form replaces it, so multi-skill bundles never load unfiltered. A plain spec you configured yourself is still respected (borrowed, never taken over).

Edit it to fit your setup (each scene also gets a skill dir scaffold at `~/.pi/agent/scenes/<name>/skills/`):

```jsonc
// ~/.pi/agent/scenes.json
{
  "common": {                              // ── common layer: always loaded
    "description": "common",
    "packages": ["npm:pi-zai-usage"],
    "skills": ["~/.pi/agent/scenes/common/skills"]
  },
  "scenes": {                              // ── scene layers: stacked when active
    "code-matt-pocock": {
      "description": "coding (Matt Pocock workflow)",
      "icon": "🍖",
      "packages": ["npm:pi-carryover"],
      "skills": ["~/.pi/agent/scenes/code-matt-pocock/skills"]
    },
    "office": {
      "description": "office work",
      "packages": [
        { "source": "npm:pi-docparser", "skills": ["doc-parse"] }   // object form = load only part of a package
      ],
      "skills": ["~/.pi/agent/scenes/office/skills"]
    }
  }
}
```

Drop `SKILL.md` folders (or `.md` files) into a scene's skill directory; the whole directory toggles with the scene. `/scene config init` scaffolds `~/.pi/agent/scenes/{common,code-matt-pocock,code-poteto,office,pm,research,writing,data,learning,productivity}/skills/`.

### Project vs global scopes (v0.7)

Scenes default to **project scope**: activation entries land in `<cwd>/.pi/settings.json`, scene skill dirs in `<cwd>/.pi/scenes/<name>/skills` (vendored skills are copied there on first switch — power-of-copy, edit freely). A new directory starts with the common layer only; nothing leaks across projects.

Under the hood the two settings layers split cleanly:

| Layer | File | What lands there |
|---|---|---|
| asset | `~/.pi/agent/settings.json` | npm/local extensions (tools, not prompt tokens), common-layer skills, zero-exposure anchors for git skill bundles |
| activation | `<cwd>/.pi/settings.json` | per-scene delta entries (`autoload:false` + skills whitelist), scene skill dir paths |

Anchors make re-switching instant: the git clone stays warm in `~/.pi/agent/git`, so switching scenes in another project never re-downloads 15MB. `/scene off` keeps anchors on purpose (they expose zero skills); `/scene <name> --global` replaces an anchor with a full whitelist entry for all-project activation. Layers are mutually exclusive — switching always reclaims both layers' previous managed entries first, then writes the new one.

Upgrading from ≤0.6? The first session shows a one-time notice; `/scene config migrate` converts the legacy global scene into this project's scene in one step.

### Portable scenes (v0.17)

Scenes can live in the repo, not just on your machine.

- **Project overlay** — `<cwd>/.pi/scenes.json` is merged over `~/.pi/agent/scenes.json`. Project scalars win; `common` is additive; `packages`/`skills`/`prompts` in a project scene replace the global arrays; `mcpServers` merge per key; `extends` may point at a global scene. Relative skill and prompt paths resolve against `.pi`, so the file is portable across machines.
- **Export** — `/scene share export <name> --format json|dir|claude [--out <path>]`:
  - `json` — one portable scene package;
  - `dir` — `scene.json` + `skills/` + `prompts/` (self-contained);
  - `claude` — `.claude-plugin/plugin.json` + `skills/` + `commands/` + `.mcp.json`.
- **Import** — `/scene share import <file|dir|url> [--as <name>] [--global]` detects a scene package, a scene set, or a Claude plugin. It defaults to the project layer, so imported scenes travel with the repo.
- **Lockfile** — `/scene config lock` writes `scenes.lock` with the resolved npm version and git commit for every package; `/scene info doctor` reports drift. The lock is a record, not an enforcement pin.
- **Presets** — `/scene config presets` lists presets you are missing and merges them without touching your edits.
- **Minimal init** — `/scene config init --minimal` creates only `common` + `office`; `/scene config init --project` writes `.pi/scenes.json`.
- **Schema** — `scenes.schema.json` ships with the package, is copied next to the scene file, and is referenced by `"$schema"` for editor completion.

### Visible budget (v0.18)

The point of scenes is saved context; v0.18 makes it visible.

- **Estimate** — `/scene status` shows `~X tokens` for the active scene, split into skills (SKILL.md name + description), prompts (command name + description) and tools (runtime registry JSON when active, static fallback otherwise). The formula is **CJK-aware**: CJK code points count as 1 token, other characters as ¼, rounded up, and is labelled approximate.
- **Compare** — `/scene info measure [name]` compares the current scene with a target scene, or with the common layer when no name is given. It reports absolute and percentage token delta plus tool delta.
- **Context and cost** — when the active model exposes a context window and input price, status/measure/receipt also show `≈X% of context` and `≈$Y/turn`.
- **`--json`** — `/scene status --json` and `/scene info measure [name] --json` emit one JSON payload (stdout in print/RPC/JSON modes; a copyable line in TUI) for scripts and AI agents.
- **Receipt** — every switch reports `est. tokens: ~5.1k → ~3.4k (-1.7k) · tools -4`, so you can tell whether the switch helped.
- **History** — `/scene info history` lists recent switches; `/scene undo` returns to the previous scene with the original scope (project/global).
- **Stats panel** — `/scene info stats` opens a scrollable TUI panel with scene sessions, top resources, reflection hit rate, suggestion cooldown and recent switches. Outside TUI mode it falls back to a text notification.

### Resource loading: shared vs copied (no symlinks, ever)

What actually lands on disk when you switch scenes:

| Resource | Mechanism | On disk in the project |
|---|---|---|
| Scene extensions (npm/git packages, e.g. `anthropics/skills` skill bundles) | **Declared, never copied** — settings entries point at the single global install (`~/.pi/agent/{npm,git}`); pi loads code/SKILL.md straight from there | nothing |
| Scene skill dirs (scaffold presets + anything you drop in `~/.pi/agent/scenes/<name>/skills`) | **Copied once per project** on first switch (idempotent — only missing files, never overwrites your edits) | `<cwd>/.pi/scenes/<name>/skills/` |
| Custom skill paths outside the scenes root (e.g. `~/my-shared-skills`) | Referenced as-is, not copied | — |

Two consequences worth internalizing:

- **Loaded ≠ present.** Switching scenes swaps the *declarations*; disks keep whatever was copied before. After office→code-matt-pocock, the office skill dir still sits in `<cwd>/.pi/scenes/office/` but has no settings entry pointing at it — never scanned, never loaded, zero prompt cost. It only means switching back is instant.
- **Copies are yours.** A vendored skill copied into the project can be edited or deleted freely; upgrading pi-scenes never touches it. Want your improvement everywhere? Edit the global source (`~/.pi/agent/scenes/<name>/skills/`) and let other projects copy it on their first switch.

### Known limitation: one global install per package

Scene *activation* is fully project-scoped (v0.7 anchors + deltas, v0.11 full spatial isolation): two pi instances in different projects can run different scenes at once, skills and extensions alike, each from its own project settings. What remains a global singleton is the *installed copy*: by default each package exists once under `~/.pi/agent/{npm,git}`, so two projects cannot pin different versions of the same package — use `install: "project"` (experimental, below) for per-project copies. Single-project workflows never hit this.

### Status-bar scene badge

A successful switch sets a persistent footer badge (`◆ code-matt-pocock` for project scenes, `◇ <name> ⌘` for `--global`), restored automatically at every session start and cleared by `/scene off`. The status bar should answer *"which scene am I in"* — not display tool internals.

The prefix is customizable per scene via the `icon` field — emoji works great (`🍖 code-matt-pocock` for the grill workflow, `🥔 code-poteto` for the potato). The scaffolded presets ship with `🍖 🥔 📄 🎯 🔍 📝 📊`, and the picker plus `/scene status` display the same icon; unset scenes fall back to `◆`.

Scenes often bundle tool-heavy extensions whose own footer output crowds the bar. If you use either coding preset (`code-matt-pocock` / `code-poteto`), pi-lens's diagnostics widget and `LSP Inactive` status can be silenced **without losing any AI-side value** (turn-end error injection, `lens_diagnostics`, symbol navigation) via `~/.pi-lens/config.json`:

```json
{ "ui": { "hideLspStatus": true }, "widget": { "visible": false } }
```

pi-scenes never edits a third-party package's global config — the badge stays the only thing pi-scenes itself puts on your status bar.

## Self-evolution (usage-driven)

Scenes are not static. pi-scenes observes what you actually use and proposes updates:

- **Collect (passive)** — every `tool_call` is attributed to its package from pi's **runtime tool registry** (source path → package identity), so dynamically registered tools are counted; a static source scan remains as a fallback for command-only packages. Packages present in settings but absent from every scene definition are tracked as *absorb candidates*. An **optional** end-of-session LLM reflection (`evolve.reflection`, default **off**) can score which loaded skills were useful; when on it runs fire-and-forget and never blocks shutdown.
- **Propose** — `/scene config evolve` generates proposals:
  - **absorb**: an unmanaged package seen in ≥2 sessions joins the scene it was observed in
  - **retire**: a scene package with zero calls for 20 consecutive sessions (and a tool signal — command-only packages are protected) is proposed for removal; a skill the LLM never found useful (5+ "unused" reflections, 0 "useful") likewise
  - **protected**: the `common` layer and packages without tool signals (e.g. `/anywhere`-style command-only extensions) are **never** auto-changed
- **Apply (confirm-first)** — each proposal shows a `scenes.json` diff and asks; accepted edits are backed up (`scenes.json.scenes-bak`) and hot-reloaded. `/scene config evolve auto` opts into silent application at session end (changes take effect on the next natural reload).

Tunables live in `scenes.json`:

```jsonc
{
  "evolve": {
    "patience": 20,           // sessions of zero usage before retire
    "absorbThreshold": 2,     // unmanaged sightings before absorb
    "skillUnusedThreshold": 5, // "unused" reflections before skill retire
    "reflection": false       // opt-in end-of-session LLM reflection (never blocks quit)
  }
}
```

Usage data: `~/.pi/agent/scenes-usage.json` (machine-local, inert). View anytime with `/scene info stats`.

## Scene suggestions (v0.14)

You don't always remember to switch scenes before diving in. pi-scenes can notice and hint — **non-blocking toast, once per session, never auto-switches**:

- **History line** (session start): if this project last used a scene (recorded on every project-scoped switch, 30-day window), a toast suggests restoring it: `🍖 This project last used the "code-matt-pocock" scene → /scene code-matt-pocock to restore`
- **Intent line** (first message): pure keyword heuristics (no LLM, zero cost). Each preset scene carries built-in strong (weight 2) / weak (weight 1) keyword lists; a scene can also declare `keywords` (weight 2). A hint fires only when the best scene scores ≥ 2 AND strictly beats the runner-up (ties stay silent); inputs starting with `/` are never matched

Guardrails: one hint per session max (both lines share the budget); silent while any scene is active; after 3 consecutive ignored hints the project cools down until you actually switch (which resets the counter). `/scene config suggest on|off` is the master switch (default on). Everything is a `ctx.ui.notify` toast — your typing flow is never interrupted.

## How it works

```
/scene code-matt-pocock
   │
   ├─ read scenes.json → target set = common ∪ code-matt-pocock (extends chains resolved)
   ├─ missing packages → confirm → `pi install` each (global scope isn't auto-installed)
   ├─ rewrite settings.json (see "Injection & reclamation")
   └─ await ctx.reload()  → extensions/skills hot-reload, session uninterrupted
                         ↘ pi asks resources_discover → scene's prompt templates
                           appear as /commands (no settings writes; switching
                           away stops returning them → they vanish)
```

### Install ≠ load (two-layer model)

- **Loading is driven by `settings.json` only.** Switching = rewrite the `packages`/`skills` arrays + `ctx.reload()`; resources absent from the arrays are never loaded — no tools registered, no prompt tokens spent. Scene skill dirs (`~/.pi/agent/scenes/<name>/skills`) are not auto-discovered by pi, so they toggle with the scene.
- **Files stay on disk.** Switching away never uninstalls (`pi remove` for that); a switched-away package under `~/.pi/agent/npm/` is an inert file — instant switch-back, zero runtime cost.

In short: **installed forever, loaded per scene**. One caveat: extensions you installed manually (your own entries in settings) are yours — pi-scenes treats them as `borrowed`, never touches them, so they stay loaded in *every* scene.

**Package updates are scene-independent.** Every package — whichever scene lists it — is installed once, globally, under `~/.pi/agent/npm/`; scenes only flip the `settings.json` switch. So `pi update --extensions` works no matter which scene is active (pi's update banner scans installed packages, not the active scene), and since scene definitions use version-less specs (`npm:<pkg>`), the new version loads on the next switch/reload. One caveat: `0.x` caret ranges don't cross minor versions — if the banner persists after updating, pin it explicitly: `pi install npm:<pkg>@<version>`.

### Duplicate & conflict handling

- Same spec in `common` and a scene → deduplicated at the union (loaded once).
- Same package, different spellings (e.g. `npm:x@1.0.3` vs bare `npm:x`) → identity-level dedupe keeps the first (common > scene); a manually pinned variant in settings is treated as `borrowed` (no duplicate injection). `/scene` and `/scene status` warn about such spelling mismatches so you can unify them.
- **Local path vs npm spelling (v0.2.1):** if settings already loads a package via a local path (e.g. your dev checkout `/Users/you/dev/pi-carryover`), a scene preset listing `npm:pi-carryover` will *borrow* your entry instead of installing — `pi install` is skipped so a second spelling is never appended to settings. This matters because two spellings of one package = the same extension loaded twice = pi exits at startup with a tool-name conflict. If settings ever ends up in that state (e.g. a manual `pi install` added the duplicate), `/scene` refuses to switch and tells you exactly which entries to delete.
- **Hotfix (v0.2.2):** `/scene <name>` crashed with `Extension "command:scene" error: target.filter is not a function` — the v0.2.1 refactor passed `computeTarget()`'s `{packages, skills}` object where the old call site used `target.packages`. Any scene switch hit this. Fixed, plus a command-layer smoke test (isolated via `PI_SCENES_DIR` + dynamic import in a dedicated test file, because the extension's default export resolves its base dir at module-evaluation time — a static import in tests would read/write your real `~/.pi/agent`).



### Injection & reclamation (your manual config stays untouched)

- `~/.pi/agent/scenes-state.json` records the entries this extension injected (`managed`)
- On switch: **precisely remove old managed entries first, then append new target entries that are absent**
- Packages/skills you configured by hand are never touched; if a scene target overlaps a manual entry, it's `borrowed` and survives switching away
- `settings.json` is backed up to `settings.json.scenes-bak` before every write; writes are atomic (tmp + rename)

### Field reference

| Field | Description |
|---|---|
| `$schema` | editor schema reference (v0.17); scaffold copies `scenes.schema.json` next to the file |
| `common.packages` / `common.skills` | common-layer resources, always loaded |
| `scenes.<name>.packages` | accepts `"npm:<pkg>"`, `"git:github.com/u/r"`, local paths, and object form (resource filtering, same grammar as pi settings) |
| `scenes.<name>.icon` | status-bar badge & picker prefix (emoji recommended; default `◆`) |
| `scenes.<name>.skills` | paths/directories, `~` expanded |
| `scenes.<name>.prompts` | prompt-template files/directories (`.md`), `~` expanded; injected via `resources_discover`, never written to settings (v0.8) |
| `scenes.<name>.extends` | 🧪 inherit a parent scene (union merge + cycle detection) — forward-compatible entry for parent→child hierarchies |
| `scenes.<name>.mcpServers` | scene-scoped MCP servers (v0.13); injected on switch, precisely reclaimed on switch-away; `${ENV}` placeholders expand at apply time |
| `scenes.<name>.install` | 🧪 `global` (default) \| `project` — install scene packages into `<cwd>/.pi/node_modules` instead of the shared global store (v0.19.1) |
| `registries` | extra community registries (`owner/repo`) searched by `/scene registry search` (v0.19.1) |
| `evolve.patience` / `evolve.absorbThreshold` / `evolve.skillUnusedThreshold` | self-evolution tunables (see "Self-evolution") |
| `evolve.reflection` | opt-in end-of-session LLM reflection (default `false`; fire-and-forget, never blocks quit) |
| `scenes.<name>.keywords` | v0.14 intent-hint keywords (weight 2), stacked on the built-in preset tables |
| `suggest.enabled` | master switch for scene suggestions (default on; `/scene config suggest on\|off`) |
| `lang` | UI language persisted by `/scene config lang` (`en` \| `zh`; overrides `PI_SCENES_LANG`) |

## Scene-scoped prompt templates (v0.8)

Fixed workflows (release checklists, review procedures, research protocols) belong to scenes too. v0.8 adds a `prompts` field per scene, turning a scene into **tools + skills + workflow templates** as one unit.

```jsonc
"scenes": {
  "research": {
    "packages": ["npm:pi-web-access"],
    "skills": ["~/.pi/agent/scenes/research/skills"],
    "prompts": ["~/.pi/agent/scenes/research/prompts"]  // ← new
  }
}
```

**How it's wired — zero settings pollution.** The extension listens to pi's `resources_discover` event: on every startup/reload pi asks which extra resource paths to load, and pi-scenes answers with the active scene's `promptPaths`. Switching away simply stops returning them — templates vanish with **no settings writes, no cleanup, no residue** (unlike packages/skills, which land in settings.json).

- Scaffold preseeds one workflow template per preset scene (`/pre-commit` for code-matt-pocock, `/deep-dive` for research, `/fact-check` for writing, `/prd-skeleton` for pm, `/doc-from-notes` for office, `/data-audit` for data), vendored into `~/.pi/agent/scenes/<scene>/prompts/` (idempotent copy, yours to edit)
- Same-name resolution: your hand-written templates (`~/.pi/agent/prompts/`, project `.pi/prompts/`) and package templates **win over** scene templates — user intent beats presets
- Why templates at all: they pin down step-by-step procedures so the model can't take shortcuts; human remembers the command name, the template carries the checklist

## Rollback

```bash
pi remove npm:pi-scenes                            # uninstall the extension
cp ~/.pi/agent/settings.json.scenes-bak ~/.pi/agent/settings.json   # restore if needed
```

Before uninstalling, `/scene off` (pristine already removes everything pi-scenes injected) and prune entries you don't want to keep from `packages`/`skills`. `scenes.json` / `scenes-state.json` / the `scenes/` tree are inert leftovers — safe to keep or delete.

## Acknowledgements

pi-scenes only curates and whitelists; the workflows below belong to their authors — thank you:

- **[Matt Pocock](https://github.com/mattpocock)** — [mattpocock/skills](https://github.com/mattpocock/skills) (MIT): the engineering workflow (grill→spec→tickets→implement→review→pr) + grilling at the heart of the `code-matt-pocock` scene. Also the source of the vendored `/pre-commit` template inspiration.
- **[Lauren Tan (poteto)](https://github.com/poteto)** — [pstack](https://github.com/cursor/plugins/tree/main/pstack) (MIT, distributed via the [backnotprop/pstack](https://github.com/backnotprop/pstack) standalone mirror): `poteto-mode` (22 playbooks) + 22 principles at the heart of the `code-poteto` scene.
- **[Anthropic](https://github.com/anthropics/skills)** — anthropics/skills (MIT): office document suite (docx/pptx/xlsx/pdf), internal-comms and doc-coauthoring for the `office` / `writing` scenes.
- **Vendored starter-skill authors** — [blader/humanizer](https://github.com/blader/humanizer), Hermes arXiv/OpenAlex ports and the other `assets/scene-skills/` starters (MIT; per-file attribution in each SKILL.md footer).

All upstream skills keep their own licenses and repositories; scene whitelists follow their upstreams automatically.

## Community registry (v0.19.1)

Scenes are discoverable and installable from GitHub — plain HTTPS, no accounts, no tokens.

- **`/scene registry search [query]`** — lists presets from [`Feng-H/pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) (name, icon, description; matched across keywords). Built-in entries print their built-in name instead.
- **`/scene registry add owner/repo`** — installs a scene straight from a repository. Resolution tries `scene.json` → `scenes.json` → Claude plugin on `main` (then `master`); `owner/repo#ref` pins the ref, and GitHub `tree/<ref>/<subdir>` URLs work too. Defaults to the project layer; `--global` and `--as` behave as in `/scene share import`.
- **Extra registries** — add `"registries": ["owner/registry-repo"]` to `scenes.json` to search additional indexes.
- **`/scene registry validate [registry|--all] [--remote]`** — pre-flight an index before submitting or trusting it: name pattern, duplicates, description length, source shape, `ref`/`path` safety. `--remote` also probes each source with `git ls-remote`; `--json` for scripts.

Submit your own via a PR to the registry repo — see [`docs/PRESET-GUIDE.md`](docs/PRESET-GUIDE.md).

## Experimental: project extension install (v0.19.1)

By default, npm extensions are installed once globally and shared by every project. If two projects need different versions side by side, a scene can opt into **project-local install**:

```jsonc
"scenes": {
  "pinned": { "install": "project", "packages": ["npm:some-tool"] }
}
```

Missing scene packages then install into `<cwd>/.pi/node_modules` (`npm install --prefix`) and the settings entry points there. Costs: one copy per project. `/scene status` marks such packages `[project]`, and `doctor` reports `project-package-missing` when one disappears. This is **experimental** — the global store remains the recommended default.

## Demo

A scripted session lives in [`docs/demo/demo.sh`](docs/demo/demo.sh); [`docs/demo/RECORDING.md`](docs/demo/RECORDING.md) documents recording the hero GIF with vhs or asciinema.

## English first, 中文可选 (v0.19)

Runtime feedback defaults to **English**. Two ways to switch to Chinese — every notification, confirm, picker, diagnostic and built-in preset description follows:

```text
/scene config lang zh      # runtime switch, persisted in scenes.json (recommended)
PI_SCENES_LANG=zh          # environment variable
```

`/scene config lang en` switches back; `/scene config lang` shows the current language. The persisted choice overrides the environment variable. Built-in preset descriptions are translated at display time (older scaffolds written in Chinese render in English and vice-versa); custom descriptions are never rewritten. Presets scaffold in the active language.

## MCP security (v0.19)

- MCP server values support `${ENV}` placeholders; they expand from your environment when a scene applies its settings. Unknown placeholders stay literal and `/scene info doctor` reports them (`unresolved-mcp-env`).
- Importing a Claude plugin or scene package with plaintext secrets in `.mcp.json` prints the offending field paths so you can move them to `${ENV}`.
- `/scene config init --project` hints when `.pi/` is missing from the repo's `.gitignore` (it never edits the file).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the dev loop, and [docs/PRESET-GUIDE.md](docs/PRESET-GUIDE.md) for the preset submission spec. Issue templates cover bugs, features and preset submissions; the PR template follows Summary / Evidence / Merge Danger.

## Development

```bash
git clone https://github.com/Feng-H/pi-scenes && cd pi-scenes
npm test          # node:test, 174 cases: registry/search/add, project install, i18n, MCP env safety, budget, history/undo, stats, overlay, export/import, lock, presets, identity, transactions, doctor/diff, Windows spawn shims, search payload/panel, registry validation, command-layer smoke
npm run health    # offline preset health: scaffold, extends, paths, vendored assets, plugin import
npm run health -- --online  # + npm/git reachability and git skill glob matches
```

Tests isolate via the `PI_SCENES_DIR` env var — your real `~/.pi/agent` is never touched.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Current release: **v0.21.0**.

## Roadmap

See [ROADMAP.md](ROADMAP.md) — shipped milestones (Trustworthy → Portable → Visible → Team-ready/Ecosystem) and candidate directions.

## License

MIT — see [LICENSE](LICENSE).
