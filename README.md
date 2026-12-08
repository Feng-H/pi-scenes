# pi-scenes

<p align="center">
  <a href="https://feng-h.github.io/pi-scenes/"><img src="assets/banner.svg" alt="pi-scenes banner" width="100%" /></a>
</p>

[![npm version](https://img.shields.io/npm/v/pi-scenes.svg?color=blue)](https://www.npmjs.com/package/pi-scenes)
[![npm downloads](https://img.shields.io/npm/dt/pi-scenes.svg?color=green)](https://www.npmjs.com/package/pi-scenes)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![pi-package](https://img.shields.io/badge/pi-package-00b57a)](https://pi.dev/packages)

**[English](#what-it-is) | [简体中文](#中文说明)** · [Docs site](https://feng-h.github.io/pi-scenes/)

> Scenario switcher for [pi](https://pi.dev): bundle extensions & skills into a **common layer + per-scene layers**, switch with one command, hot-reloaded.

## What it is

pi loads every installed extension and every skill globally — the prompt grows fat, and office skills leak tokens while you code. **pi-scenes adds a scenario dimension on top:**

```
active resources = common layer ∪ current scene
```

- **Common layer** — extensions + skills that stay loaded in *every* scenario (quota display, session carryover…)
- **Scene layers** — per-scenario bundles (code-matt-pocock / code-poteto / office / writing…), loaded only while active
- **Project-scoped by default (v0.7)** — `/scene office` writes activation entries to `<cwd>/.pi/settings.json`, so a scene belongs to *this* directory only; opening a fresh directory starts clean. `--global` keeps the ≤0.6 all-projects behavior
- **Asset/activation split (v0.7)** — packages are installed once globally and shared across projects; git skill bundles are pinned as zero-exposure *anchors* (`{source, autoload:false, skills:[]}`) in user settings, while the project layer writes a *delta* (`{source, autoload:false, skills:[...]}`) that enables just the scene's whitelist — one clone, per-project curation, via pi's native delta mechanism
- **Full spatial isolation for scene packages (v0.11)** — *every* scene package (plain `npm:` specs included, not just filtered git bundles) now lands in the project layer as a universal delta (`{source, autoload:false, skills:["**"], extensions:["**"], ...}`) with a zero-exposure global anchor — one shared install, zero disk duplication, and a fresh directory loads **only the common layer**. Fixes the v0.7-v0.10 behavior where plain npm scene packages leaked into global settings and loaded in every project while the scene was active. Re-activating an existing scene migrates the leaked entries automatically (borrow semantics for user-configured globals is preserved)
- **Scene-scoped prompt templates (v0.8)** — each scene can also bundle workflow templates (`prompts` field): fixed checklists that pin down step-by-step procedures so the model can't take shortcuts. Scene = **tools + skills + workflow templates** as one unit
- Switching rewrites `packages`/`skills` in `settings.json`, then `ctx.reload()` hot-reloads — **no pi restart, session untouched**; prompt templates take a different path: injected via pi's `resources_discover` event with **zero settings writes**
- **Scene-scoped MCP servers (v0.13)** — each scene can declare its own `mcpServers`. Switching injects the scene's MCP tools into settings, and cleanly unmounts them when switching away. User-configured MCP servers are protected via borrow semantics
- **Claude Plugin interoperability (v0.13)** — `/scene import <dir>` imports any Claude Code / Cowork plugin (from `anthropics/knowledge-work-plugins` or local) as a native scene, transpiling `plugin.json`, `skills/`, `commands/` (to prompts), and `.mcp.json` automatically
- Every switch stamps a persistent **status-bar badge** (`◆ code-matt-pocock`, or a per-scene `icon` like `🍖 code-matt-pocock`) so the bar always answers *"which scene am I in"* — restored at session start, cleared by `/scene off`
- **Zero-memory discoverability (v0.4.1)** — the command hint lists your scene names, and Tab completion shows every scene (icon + description + current marker) plus subcommands: type `/scene c` + Tab → `/scene code-matt-pocock`
- The data model reserves an `extends` chain (with cycle detection) for future **parent → child scene** hierarchies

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
/scene            # picker: all scenes, ● current project scene, ◐ global, ○ inactive
/scene <Tab>      # tab-complete: lists all scenes (icon + description) and subcommands
/scene c<Tab>     # completes to /scene code-matt-pocock — no scene names to memorize
/scene code-matt-pocock     # switch to the Matt-Pocock coding scene (project-scoped: <cwd>/.pi only)
/scene code-matt-pocock --global  # switch as a global scene (every project, ≤0.6 behavior)
/scene office     # switch to the office scene
/scene off        # common layer only (clears both layers; anchors kept)
/scene status     # show project/global scenes + effective packages/skills
/scene migrate    # convert a ≤0.6 legacy global scene into this project's scene
/scene init       # scaffold scenes.json template + scene skill dirs
/scene init --minimal   # common + one scene only
/scene init --project   # write <cwd>/.pi/scenes.json (portable, committed)
/scene presets    # list & merge missing presets without overwriting edits
/scene export <name> --format json|dir|claude [--out <path>]
/scene import <file|dir|url> [--as <name>] [--global]   # defaults to project layer
/scene search [query]  # community presets (github.com/Feng-H/pi-scenes-presets)
/scene add owner/repo  # install a scene straight from a repo
/scene lock       # write scenes.lock (npm versions + git commits)
/scene measure [name]  # budget comparison (default: common layer)
/scene history    # recent switches
/scene undo       # return to the previous scene
/scene stats      # usage dashboard: sessions, tool calls, reflections (TUI panel)
/scene update-assets # sync preset templates/skills from the package (edits kept, rest updated)
/scene doctor     # diagnose config & state (duplicates, missing packages, broken paths, plaintext MCP secrets)
/scene diff <name> # preview what a switch would add/remove (shared global extensions marked)
/scene evolve     # generate & apply evolution proposals (confirm-first)
/scene evolve auto # toggle auto-apply at session end (opt-in)
/scene suggest    # scene-suggestion hints on/off (non-blocking; fires only when no scene is active)
```

First run of `/scene` offers to generate the template. It ships with **nine preset scenes + common** — a curated best-practice collection (all packages verified on npm/GitHub, 2026-09). v0.6.0 upgrades the presets with a full skill layer: git skill bundles install per scene with object-form resource filters, and research/writing ship vendored starter skills. Since v0.15 coding ships as two scenes: `code-matt-pocock` (Matt's grill→spec→tickets workflow) and `code-poteto` (pstack rigor engineering, poteto-mode + 22 principles):

| Scene | Extensions | Skills | Prompt templates (v0.8) |
|---|---|---|---|
| `common` | `npm:pi-scenes`, `npm:pi-carryover` | — (your own dir) | — |
| `code-matt-pocock` | `npm:pi-lens`, `npm:pi-subagents` | `mattpocock/skills` → engineering/** (20 skills) + productivity/grilling | `/pre-commit` |
| `code-poteto` | `npm:pi-lens`, `npm:pi-subagents` | `backnotprop/pstack` → poteto-mode + principle-* (22) + tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/ts-best-practices/figure-it-out/show-me-your-work/technical-writing | — |
| `office` | `npm:pi-docparser` | `anthropics/skills` → docx, pptx, xlsx, pdf, internal-comms | `/doc-from-notes` |
| `pm` | `npm:pi-web-access`, `npm:pi-goal-x`, `npm:@juicesharp/rpiv-todo`, `npm:@juicesharp/rpiv-ask-user-question` | — | `/prd-skeleton` |
| `research` | `npm:pi-web-access`, `npm:pi-subagents` | 预置：arxiv-research, openalex-paper-search | `/deep-dive` |
| `writing` | `npm:pi-web-access` | `anthropics/skills` → doc-coauthoring；预置：humanizer | `/fact-check` |
| `data` | `npm:pi-docparser`, `npm:pi-mcp-adapter` | — | `/data-audit` |
| `learning` | `npm:pi-web-access`, `npm:pi-subagents` | 预置：eli5 | `/feynman`, `/socratic`, `/flashcards` |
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

Drop `SKILL.md` folders (or `.md` files) into a scene's skill directory; the whole directory toggles with the scene. `/scene init` scaffolds `~/.pi/agent/scenes/{common,code-matt-pocock,code-poteto,office,pm,research,writing,data}/skills/`.

### Project vs global scopes (v0.7)

Scenes default to **project scope**: activation entries land in `<cwd>/.pi/settings.json`, scene skill dirs in `<cwd>/.pi/scenes/<name>/skills` (vendored skills are copied there on first switch — power-of-copy, edit freely). A new directory starts with the common layer only; nothing leaks across projects.

Under the hood the two settings layers split cleanly:

| Layer | File | What lands there |
|---|---|---|
| asset | `~/.pi/agent/settings.json` | npm/local extensions (tools, not prompt tokens), common-layer skills, zero-exposure anchors for git skill bundles |
| activation | `<cwd>/.pi/settings.json` | per-scene delta entries (`autoload:false` + skills whitelist), scene skill dir paths |

Anchors make re-switching instant: the git clone stays warm in `~/.pi/agent/git`, so switching scenes in another project never re-downloads 15MB. `/scene off` keeps anchors on purpose (they expose zero skills); `/scene <name> --global` replaces an anchor with a full whitelist entry for all-project activation. Layers are mutually exclusive — switching always reclaims both layers' previous managed entries first, then writes the new one.

Upgrading from ≤0.6? The first session shows a one-time notice; `/scene migrate` converts the legacy global scene into this project's scene in one step.

### Portable scenes (v0.17)

Scenes can live in the repo, not just on your machine.

- **Project overlay** — `<cwd>/.pi/scenes.json` is merged over `~/.pi/agent/scenes.json`. Project scalars win; `common` is additive; `packages`/`skills`/`prompts` in a project scene replace the global arrays; `mcpServers` merge per key; `extends` may point at a global scene. Relative skill and prompt paths resolve against `.pi`, so the file is portable across machines.
- **Export** — `/scene export <name> --format json|dir|claude [--out <path>]`:
  - `json` — one portable scene package;
  - `dir` — `scene.json` + `skills/` + `prompts/` (self-contained);
  - `claude` — `.claude-plugin/plugin.json` + `skills/` + `commands/` + `.mcp.json`.
- **Import** — `/scene import <file|dir|url> [--as <name>] [--global]` detects a scene package, a scene set, or a Claude plugin. It defaults to the project layer, so imported scenes travel with the repo.
- **Lockfile** — `/scene lock` writes `scenes.lock` with the resolved npm version and git commit for every package; `/scene doctor` reports drift. The lock is a record, not an enforcement pin.
- **Presets** — `/scene presets` lists presets you are missing and merges them without touching your edits.
- **Minimal init** — `/scene init --minimal` creates only `common` + `office`; `/scene init --project` writes `.pi/scenes.json`.
- **Schema** — `scenes.schema.json` ships with the package, is copied next to the scene file, and is referenced by `"$schema"` for editor completion.

### Visible budget (v0.18)

The point of scenes is saved context; v0.18 makes it visible.

- **Estimate** — `/scene status` shows `~X tokens` for the active scene, split into skills (SKILL.md name + description), prompts (command name + description) and tools (runtime registry JSON when active, static fallback otherwise). The formula is characters ÷ 4, rounded up, and is labelled approximate.
- **Compare** — `/scene measure [name]` compares the current scene with a target scene, or with the common layer when no name is given. It reports absolute and percentage token delta plus tool delta.
- **Receipt** — every switch reports `估算 tokens: 5.1k → 3.4k (-1.7k) · tools -4`, so you can tell whether the switch helped.
- **History** — `/scene history` lists recent switches; `/scene undo` returns to the previous scene with the original scope (project/global).
- **Stats panel** — `/scene stats` opens a scrollable TUI panel with scene sessions, top resources, reflection hit rate, suggestion cooldown and recent switches. Outside TUI mode it falls back to a text notification.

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

### Known limitation: cross-scene npm extensions are a global singleton

Skill exposure (the main point of scenes) is fully project-scoped via deltas. npm *extensions*, however, register their activation entries in the global layer — one slot per package. Running two pi instances in different projects with different scenes (A on `code-matt-pocock`, B on `office`): whichever switches last removes the other's npm entries from global settings on its next reload (skills stay fine; extensions like pi-lens/pi-docparser swap). Single-project workflows never hit this. If you need concurrent per-project extension sets, tell me — a future version can project-scope npm extensions at the cost of per-project `node_modules`.

### Status-bar scene badge

A successful switch sets a persistent footer badge (`◆ code-matt-pocock`), restored automatically at every session start and cleared by `/scene off`. The status bar should answer *"which scene am I in"* — not display tool internals.

The prefix is customizable per scene via the `icon` field — emoji works great (`🍖 code-matt-pocock` for the grill workflow, `🥔 code-poteto` for the potato). The scaffolded presets ship with `🍖 🥔 📄 🎯 🔍 📝 📊`, and the picker plus `/scene status` display the same icon; unset scenes fall back to `◆`.

Scenes often bundle tool-heavy extensions whose own footer output crowds the bar. If you use either coding preset (`code-matt-pocock` / `code-poteto`), pi-lens's diagnostics widget and `LSP Inactive` status can be silenced **without losing any AI-side value** (turn-end error injection, `lens_diagnostics`, symbol navigation) via `~/.pi-lens/config.json`:

```json
{ "ui": { "hideLspStatus": true }, "widget": { "visible": false } }
```

pi-scenes never edits a third-party package's global config — the badge stays the only thing pi-scenes itself puts on your status bar.

## Self-evolution (usage-driven)

Scenes are not static. pi-scenes observes what you actually use and proposes updates:

- **Collect (passive)** — every `tool_call` is attributed to its package from pi's **runtime tool registry** (source path → package identity), so dynamically registered tools are counted; a static source scan remains as a fallback for command-only packages. Packages present in settings but absent from every scene definition are tracked as *absorb candidates*. An **optional** end-of-session LLM reflection (`evolve.reflection`, default **off**) can score which loaded skills were useful; when on it runs fire-and-forget and never blocks shutdown.
- **Propose** — `/scene evolve` generates proposals:
  - **absorb**: an unmanaged package seen in ≥2 sessions joins the scene it was observed in
  - **retire**: a scene package with zero calls for 20 consecutive sessions (and a tool signal — command-only packages are protected) is proposed for removal; a skill the LLM never found useful (5+ "unused" reflections, 0 "useful") likewise
  - **protected**: the `common` layer and packages without tool signals (e.g. `/anywhere`-style command-only extensions) are **never** auto-changed
- **Apply (confirm-first)** — each proposal shows a `scenes.json` diff and asks; accepted edits are backed up (`scenes.json.scenes-bak`) and hot-reloaded. `/scene evolve auto` opts into silent application at session end (changes take effect on the next natural reload).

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

Usage data: `~/.pi/agent/scenes-usage.json` (machine-local, inert). View anytime with `/scene stats`.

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

## Scene suggestions (v0.14)

You don't always remember to switch scenes before diving in. pi-scenes can notice and hint — **non-blocking toast, once per session, never auto-switches**:

- **History line** (session start): if this project last used a scene (recorded on every project-scoped switch, 30-day window), a toast suggests restoring it: `🍖 上次此项目用的是「code-matt-pocock」场景 → /scene code-matt-pocock`
- **Intent line** (first message): pure keyword heuristics (no LLM, zero cost). Each preset scene carries built-in strong (weight 2) / weak (weight 1) keyword lists; a scene can also declare `keywords` (weight 2). A hint fires only when the best scene scores ≥ 2 AND strictly beats the runner-up (ties stay silent); inputs starting with `/` are never matched

Guardrails: one hint per session max (both lines share the budget); silent while any scene is active; after 3 consecutive ignored hints the project cools down until you actually switch (which resets the counter). `/scene suggest on|off` is the master switch (default on). Everything is a `ctx.ui.notify` toast — your typing flow is never interrupted.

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
| `evolve.patience` / `evolve.absorbThreshold` / `evolve.skillUnusedThreshold` | self-evolution tunables (see "Self-evolution") |
| `evolve.reflection` | opt-in end-of-session LLM reflection (default `false`; fire-and-forget, never blocks quit) |
| `scenes.<name>.keywords` | v0.14 intent-hint keywords (weight 2), stacked on the built-in preset tables |
| `suggest.enabled` | master switch for scene suggestions (default on; `/scene suggest on\|off`) |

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

Before uninstalling, `/scene off` and prune entries you don't want to keep from `packages`/`skills`. `scenes.json` / `scenes-state.json` / the `scenes/` tree are inert leftovers — safe to keep or delete.

## Acknowledgements

pi-scenes only curates and whitelists; the workflows below belong to their authors — thank you:

- **[Matt Pocock](https://github.com/mattpocock)** — [mattpocock/skills](https://github.com/mattpocock/skills) (MIT): the engineering workflow (grill→spec→tickets→implement→review→pr) + grilling at the heart of the `code-matt-pocock` scene. Also the source of the vendored `/pre-commit` template inspiration.
- **[Lauren Tan (poteto)](https://github.com/poteto)** — [pstack](https://github.com/cursor/plugins/tree/main/pstack) (MIT, distributed via the [backnotprop/pstack](https://github.com/backnotprop/pstack) standalone mirror): `poteto-mode` (22 playbooks) + 22 principles at the heart of the `code-poteto` scene.
- **[Anthropic](https://github.com/anthropics/skills)** — anthropics/skills (MIT): office document suite (docx/pptx/xlsx/pdf), internal-comms and doc-coauthoring for the `office` / `writing` scenes.
- **Vendored starter-skill authors** — [blader/humanizer](https://github.com/blader/humanizer), Hermes arXiv/OpenAlex ports and the other `assets/scene-skills/` starters (MIT; per-file attribution in each SKILL.md footer).

All upstream skills keep their own licenses and repositories; scene whitelists follow their upstreams automatically.

## Changelog

### v0.19.1 (2026-12-08)

- **Ecosystem**:
  - **`/scene search [query]`** — lists presets from the community registry ([`pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets)); extra registries via `scenes.json` `registries`.
  - **`/scene add owner/repo`** — installs a scene straight from GitHub (`scene.json` → `scenes.json` → Claude plugin; `main`→`master` fallback; `#ref` and `tree/<ref>/<subdir>` URLs supported).
  - **Experimental project extension install** — `install: "project"` per scene installs scene packages into `<cwd>/.pi/node_modules`; `[project]` markers in status, `project-package-missing` in doctor.
  - **Demo kit** — `docs/demo/demo.sh`, `docs/demo/RECORDING.md` (vhs/asciinema), and an SVG banner wired into the site and README.
  - **Registry repo** — [`pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) seeded with the nine built-ins; GitHub topics set on both repos.

### v0.19.0 (2026-12-08)

- **Team-ready**:
  - **English-first runtime with i18n** — every notification, confirm, picker, diagnostic and preset description is English by default; `PI_SCENES_LANG=zh` restores Chinese.
  - **MCP `${ENV}` safety** — placeholders expand at apply time, unknown ones are reported by doctor, and imports surface plaintext secrets.
  - **`.gitignore` hint** — `/scene init --project` reminds you when `.pi/` is not ignored.
  - **Contribution system** — CONTRIBUTING.md, bug/feature/preset issue templates, PR template, and a preset submission spec.
  - **Docs site** — static landing page deployed to GitHub Pages (quickstart, commands, portable scenes, budget).
  - **npm metadata** — `engines`, `funding`, `homepage`.

### v0.18.0 (2026-12-08)

- **Visible budget** — make the context value measurable:
  - `/scene status` shows an approximate token budget for the active scene, split into skills, prompts and tools, plus package install state, version and on-disk size.
  - `/scene measure [name]` compares the current scene with a target scene or the common layer, with absolute/percentage token delta and tool delta.
  - Every switch reports the estimated token delta and tool delta.
  - `/scene history` lists recent switches; `/scene undo` returns to the previous scene with the original project/global scope (last 20 per layer).
  - `/scene stats` is now a scrollable TUI panel (sessions, top resources, reflection hit rate, cooldown, recent switches); non-TUI modes fall back to text.
  - Estimates use characters ÷ 4 and are labelled approximate; tools prefer the runtime registry.

### v0.17.0 (2026-12-08)

- **Portable scenes** — scenes as code:
  - **Project overlay** — `<cwd>/.pi/scenes.json` merges over the global file. Project scalars win, `common` is additive, project `packages`/`skills`/`prompts` replace, `mcpServers` merge per key, and relative skill/prompt paths resolve against `.pi`. Project writes stay in the project layer.
  - **Export/import** — `/scene export <name> --format json|dir|claude` produces a scene package, a self-contained directory, or a Claude Plugin. `/scene import <file|dir|url>` detects scene packages, scene sets and Claude plugins; it defaults to the project layer. Export→import round-trips the scene definition.
  - **Lockfile** — `/scene lock` writes `scenes.lock` with the resolved npm version and git commit per package; `/scene doctor` reports drift. The lock is a record, not an enforcement pin.
  - **Presets** — `/scene presets` lists missing presets and merges them without overwriting user definitions. `/scene init --minimal` creates only `common` + `office`; `/scene init --project` writes the project file.
  - **Schema** — `scenes.schema.json` ships with the package, is copied next to the scene file, and is referenced by `"$schema"` for editor completion.

### v0.16.0 (2026-12-08)

- **Trustworthy release** — correctness and safety before new surface:
  - **Package identity is domain identity** — git `host/owner/repo`, npm `scope/name`, local absolute path. Two repositories named `skills` (`anthropics/skills` vs `mattpocock/skills`) are no longer conflated, and a scoped npm spec with a version pin is recognised as installed instead of triggering a redundant install.
  - **State survives** — `/scene off` keeps the project's last-used scene; state writes merge instead of replacing, so migration notices and suggestion cooldowns are not reset.
  - **Transactional switches** — both settings layers and both state layers are staged and committed together. Any failure rolls every file back, appends to `~/.pi/agent/scenes-errors.log`, and surfaces the failing stage instead of failing silently.
  - **`/scene doctor`** — duplicates (same and cross layer), spec collisions, missing packages, invalid inheritance, missing skill/prompt paths, orphan managed entries, plaintext MCP secrets.
  - **`/scene diff <name>`** — added/removed packages, skills, prompts and MCP servers, with shared global extensions marked.
  - **Runtime attribution** — tool usage comes from pi's tool registry, so dynamically registered tools (pi-lens) produce signal. The LLM reflection is now opt-in via `evolve.reflection` and never blocks shutdown.
  - **CI** — Node 22/24 test matrix plus an offline preset health check (`npm run health`).

### v0.15.3 (2026-12-02)

- **writing: humanizer refreshed 2.5.1 → 4.0.0** — the vendored starter skill now tracks blader/humanizer directly (previously a 2.5.1 port via the Hermes Agent adaptation). Upstream 4.0.0 is a ground-up rewrite: 26 patterns graded strongest-first (§1–§5 justify an edit on one sighting, others marked *weak alone*), a new **Voice** section (writing samples override the patterns; informal text is protected from over-editing), file/pasted/embedded return modes, and new tells (§26 re-explaining to the wrong reader, §25 self-describing text, §24 heading repeated in the first sentence). The upstream body is tool-agnostic, so it ships verbatim with only an Attribution footer added; `syncVendoredAssets` updates copies you haven't modified on the next upgrade

### v0.15.2 (2026-11-28)

- **Auto-migration on upgrade** — the `scenes.json` you already have is never overwritten by scaffold, so new scene names used to require manual editing. Now every `session_start` runs an idempotent preset migration: old `coding` is renamed to `code-matt-pocock` (🍖, your custom packages/description kept), missing `code-poteto` (🥔) is seeded, and on-disk artifacts follow along (scene dirs, assets manifest keys, both state files' active/lastScene/managed paths, both settings' `scenes/coding/` references). Your active coding scene keeps working across the rename — one `/reload` and everything is live. Backs up `scenes.json` first; silent when there's nothing to migrate

### v0.15.1 (2026-11-28)

- **Scene icons** — `code-matt-pocock` 🍖 (grill → barbecue pun) and `code-poteto` 🥔 (potato pun); upstream crown icon replaced with something more approachable
- **Acknowledgements section** added (Matt Pocock, Lauren Tan/poteto, Anthropic, vendored starter-skill authors)

### v0.15.0 (2026-11-28)

- **Coding ships as two scenes** — `coding` renamed to `code-matt-pocock` (Matt Pocock's grill→spec→tickets→implement→review→pr workflow, unchanged bundle), and a new **`code-poteto`** preset: pstack by Lauren Tan (poteto, React core team; MIT, via the `backnotprop/pstack` standalone mirror that officially supports pi). Whitelist groups skills by dependency: `poteto-mode` (22 playbooks: bug-fix/feature/refactoring/perf/shipping/overnight…) + all 22 `principle-*` (its hard dependencies) + the rigor core (tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/typescript-best-practices/figure-it-out/show-me-your-work/technical-writing). Excluded on purpose: setup-pstack (Cursor model picker), ketchup-video/make-bot-ui/bro (non-coding), automate-me & verification-skill authoring (meta; re-add per taste)
- Vendored prompt dir `assets/scene-prompts/coding` → `code-matt-pocock`; users upgrading keep their on-disk copies (manifest reports the old key as removed, new key re-seeded on next `/scene init` or `/scene update-assets`)
- Intent-suggestion tables follow the rename: `code-matt-pocock` keeps the former coding keyword table; `code-poteto` gets a differentiated table (playbook/poteto/pstack/swarm/hillclimb/autopilot…). Overlapping hits tie → no toast (conservative by design); declare your own `keywords` in scenes.json to steer

### v0.14.0 (2026-11-28)

- **Scene suggestions** — when no scene is active, pi-scenes hints (non-blocking toast, once per session, never auto-switches): a **history line** at session start suggests restoring the scene this project last used (30-day window), and an **intent line** matches your first message against per-scene keyword tables (pure heuristics, no LLM; fires only when the best scene scores ≥ 2 and strictly beats the runner-up). Guardrails: silent while a scene is active, 3 consecutive ignores cool the project down (reset on switch), `/scene suggest on|off` master switch. Scenes accept a new `keywords` field (weight 2) to extend/override the built-in tables

### v0.13.1 (2026-11-28)

- **Coding preset refresh** — the `coding` scaffold preset now ships `npm:pi-lens` (LSP/ast-grep live code feedback) + `npm:pi-subagents` + `git:github.com/mattpocock/skills` via glob whitelists (`skills/engineering/**` + `skills/productivity/grilling/**`; 20 engineering skills follow upstream automatically). Removed `npm:pi-git-worktree`, `npm:pi-simplify` (duties covered by Matt's `code-review`), and the anthropics trio (frontend-design/webapp-testing/mcp-builder) — re-add per taste if you do web UI / MCP work

### v0.12.0 (2026-09-30)

* **学习场景 (learning) 重磅升级**：
  * **内置 `course-book` v2.5 出版级书稿工厂技能**：
    * 支持从学习对话中增量沉淀 HTML 出版物，自动提取【模块 ➔ 章节 ➔ 小节】三级树状大纲并生成点导线（Dots Leader）目录；
    * 内置**真·A4 物理拆页装订引擎**与**代码块防跨页撕裂保护**（上一页优雅留白，代码块完整推入新页顶部）；
    * 内置**沉浸式纸质书单页键盘翻阅系统 (`paging.js`)**，支持键盘 `←` / `→` / `Space` / `PageUp/Down` 秒级翻书；
    * 经典动物版画排印风格，配备真双面印刷页眉（`模块 • 章节` 单行防折行）与连续真实流水页脚（`— 第 N 页 —`）。
  * **升级 `eli5` 教学技能**：注入实战淬炼的「比喻三分法（直觉建立 ➔ 理性归位 ➔ 平实直说）」终版铁律与「诚实教学六诫」；
  * **预置 `/notes` 交互提示词模板**：打通浏览器内画线批注到 AI 针对性审校修改的双向闭环。

### v0.11.1 (2026-09-24)

- **Anchor-form fix for borrowed detection** — a pre-existing zero-exposure anchor entry (`{source, autoload:false, skills:[]}`) in user settings (e.g. written by ≤v0.10 without being recorded in the anchors ledger) is no longer misjudged as a user-configured global: re-activation now normalizes it back into the anchor ledger and lands the project delta instead of skipping it as borrowed

### v0.11.0 (2026-09-24)

- **Full spatial isolation for scene packages** — plain `npm:` scene packages now land in the *project* layer as a universal delta (`{source, autoload:false, skills:["**"], extensions:["**"], prompts:["**"], themes:["**"]}`) with a zero-exposure global anchor, exactly like filtered git bundles since v0.7. One shared install (no per-project node_modules), and a fresh directory now loads **only the common layer**. Fixes the v0.7–v0.10 leak where scene npm packages sat in global settings and loaded in *every* project while the scene was active somewhere. Re-activating an existing scene migrates leaked entries automatically; user-configured global packages keep borrowed semantics

### v0.10.0 (2026-09-23)

- **Vendored asset fingerprints + safe updates** — preset templates/skills copied to `~/.pi/agent/scenes/` now record a content-hash baseline (`.assets-manifest.json`). New `/scene update-assets` command syncs package assets to your disk: **untouched files follow new package versions; files you edited are kept yours** (listed as conflicts); presets removed from the package are reported but never auto-deleted. Closes the "npm updates don't update vendored assets" gap — ownership transfer no longer means losing updates
- Scaffold now runs the same safe sync internally (fills missing + records baselines)

### v0.9.0 (2026-09-23)

- **New preset scene: `learning` 📚** (8th preset) — knowledge internalization, verification, and spaced review. Ships `pi-web-access` (learning materials) + `pi-subagents` (parallel multi-perspective study), three workflow templates (`/feynman` four-step internalization, `/socratic` question-only verification, `/flashcards` Q&A+cloze cards with a spaced-repetition schedule), and a vendored `eli5` skill (analogy-first, zero-jargon first pass, 5yo/12yo/adult three-tier explanations)
- **Preset fix: removed `openclaw/agent-skills` from coding** — verified as an OpenClaw-project-internal workflow library rather than general-purpose coding skills (autoreview hard-codes an OpenAI/Codex preference; handoff is a clipboard-prompt workflow). Its duties were already covered by `pi-simplify` / `pi-subagents`. Lesson recorded: existence verification ≠ positioning verification
- Full preset audit: 10 npm extensions, 9 anthropics/skills subsets, 3 vendored skills — all verified real and accurately described

### v0.8.0 (2026-09-23)

- **Scene-scoped prompt templates** — `prompts` field per scene: scene = tools + skills + workflow templates as one unit. Injected via pi's `resources_discover` event: **zero settings writes, templates vanish when you switch away** (unlike packages/skills which land in settings.json)
- Same-name resolution: your hand-written templates and package templates win over scene presets — user intent beats presets
- Six preset workflow templates (`/pre-commit`, `/deep-dive`, `/fact-check`, `/prd-skeleton`, `/doc-from-notes`, `/data-audit`), each an explicit step-by-step checklist the model cannot skip
- Scaffold creates `prompts/` directory skeletons and vendors preset templates idempotently (never overwrites your edits); `/scene status` shows effective templates; switch notification counts template dirs
- Backward compatible: existing scenes.json without `prompts` behaves exactly as v0.7

## Community registry (v0.19.1)

Scenes are discoverable and installable from GitHub — plain HTTPS, no accounts, no tokens.

- **`/scene search [query]`** — lists presets from [`Feng-H/pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) (name, icon, description; matched across keywords). Built-in entries print their built-in name instead.
- **`/scene add owner/repo`** — installs a scene straight from a repository. Resolution tries `scene.json` → `scenes.json` → Claude plugin on `main` (then `master`); `owner/repo#ref` pins the ref, and GitHub `tree/<ref>/<subdir>` URLs work too. Defaults to the project layer; `--global` and `--as` behave as in `/scene import`.
- **Extra registries** — add `"registries": ["owner/registry-repo"]` to `scenes.json` to search additional indexes.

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

Runtime feedback defaults to **English**. Set `PI_SCENES_LANG=zh` (or `zh-CN`) to switch every notification, confirm, picker, diagnostic and preset description to Chinese. Presets scaffold in the active language.

## MCP security (v0.19)

- MCP server values support `${ENV}` placeholders; they expand from your environment when a scene applies its settings. Unknown placeholders stay literal and `/scene doctor` reports them (`unresolved-mcp-env`).
- Importing a Claude plugin or scene package with plaintext secrets in `.mcp.json` prints the offending field paths so you can move them to `${ENV}`.
- `/scene init --project` hints when `.pi/` is missing from the repo's `.gitignore` (it never edits the file).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the dev loop, and [docs/PRESET-GUIDE.md](docs/PRESET-GUIDE.md) for the preset submission spec. Issue templates cover bugs, features and preset submissions; the PR template follows Summary / Evidence / Merge Danger.

## Development

```bash
git clone https://github.com/Feng-H/pi-scenes && cd pi-scenes
npm test          # node:test, 124 cases: registry/search/add, project install, i18n, MCP env safety, budget, history/undo, stats, overlay, export/import, lock, presets, identity, transactions, doctor/diff, command-layer smoke
npm run health    # offline preset health: scaffold, extends, paths, vendored assets, plugin import
npm run health -- --online  # + npm/git reachability and git skill glob matches
```

Tests isolate via the `PI_SCENES_DIR` env var — your real `~/.pi/agent` is never touched.

## License

MIT

---

# 中文说明

> [pi](https://pi.dev) 场景切换器：**通用层 + 分场景层**的 extension / skill / prompt 模板打包切换。
> 写代码时 `/scene code-matt-pocock`（Matt 工程流）或 `/scene code-poteto`（pstack 严谨流），办公时 `/scene office`——一键换装，热重载生效；v0.8 起场景还携带流程模板（`/pre-commit`、`/deep-dive`…），步骤清单固化、AI 无法跳步。

## 这是什么

pi 的 `packages` / `skills` 是全局平铺的：所有已安装扩展、所有 skill 同时生效。
于是上下文越来越肥——写代码时被办公 skill 占 token，办公时被代码 skill 干扰。

**pi-scenes 给资源加了「场景」维度**：

```
生效资源 = 通用层(common) ∪ 当前场景(scene)
```

- **通用层**：任何场景下恒加载的 extension + skill（如配额显示、会话延续）
- **场景层**：每个场景自己的一组 extension + skill，激活才加载
- **默认项目级（v0.7）**——`/scene office` 把激活条目写进 `<cwd>/.pi/settings.json`，场景只属于当前目录；新建目录零残留、干净启动。`--global` 保留 ≤0.6 的全目录生效语义
- **资产/激活分离（v0.7）**——包只全局装一份、所有项目共享；git 技能包在全局层钉为零暴露**锚点**（`{source, autoload:false, skills:[]}`），项目层写 **delta**（`{source, autoload:false, skills:[白名单]}`）按场景启用——借 pi 原生 delta 机制做到「一份克隆、每项目各自的精选」
- **场景包全面空间隔离（v0.11）**——所有场景包（含裸 `npm:` 串，不再限于带白名单的 git 包）统一落项目层通用 delta（`{source, autoload:false, skills:["**"], extensions:["**"], ...}`）+ 全局零暴露锚点——共享一份安装、零磁盘复制，新目录只加载通用层。修复 v0.7~v0.10 裸 npm 场景包泄漏到全局 settings、场景激活期间所有项目都加载的问题；存量泄漏在重新激活场景时自动迁移修复（用户手配的全局同包仍保持借用语义）
- **场景化 prompt 模板（v0.8）**——每个场景可携带流程模板（`prompts` 字段）：把固定流程的步骤清单固化成 `/命令`，模型无法挑最快路径跳步。场景成为**工具 + 技能 + 流程模板**三位一体
- **场景级 MCP 动态调度（v0.13）**——每个场景可声明专属 `mcpServers`。切换时动态挂载对应工具，切走时精确卸载；用户预配的 MCP 走借用保护不篡改
- **Claude Plugin 原生协议互通（v0.13）**——`/scene import <dir>` 一键将 Claude Code / Cowork 插件（如 Anthropic 官方知识工作流插件或社区生态）转换为原生场景，自动转译 `plugin.json`、`skills/`、`commands/`（转为 prompt 模板）及 `.mcp.json`
- 切换 = 改写 `settings.json` 的 `packages`/`skills` → `ctx.reload()` 热重载，**无需重启 pi**；prompt 模板走另一条路：经 pi 的 `resources_discover` 事件动态注入，**零 settings 写入**
- 每次切换成功后状态栏常驻**场景徽标**（`◆ code-matt-pocock`，或每场景自定义 `icon` 如 `🍖 code-matt-pocock`），状态栏随时回答「我现在在哪个场景」——会话启动自动恢复，`/scene off` 清除
- **零记忆可发现性（v0.4.1）**——命令提示行直接拼入场景名清单；Tab 补全列出全部场景（icon + 描述 + 当前标记）与子命令：`/scene c` + Tab → `/scene code-matt-pocock`
- 数据模型预留 `extends` 继承链（带环检测），为将来「主场景 → 子场景」层级铺路

## 安装

```bash
pi install npm:pi-scenes
```

或从 git 直装（无需构建，直接加载 TS 源码）：

```bash
pi install git:github.com/Feng-H/pi-scenes
```

然后 `/reload`，`/scene` 生效。

## 快速开始

```
/scene            # 弹出选择器：● 当前项目场景，◐ 当前全局场景，○ 可切
/scene <Tab>      # Tab 补全：列出全部场景（icon + 描述）与子命令
/scene c<Tab>     # 补齐为 /scene code-matt-pocock —— 无需记忆任何场景名
/scene code-matt-pocock     # 切到 code-matt-pocock 场景（项目级：只写入 <cwd>/.pi）
/scene code-matt-pocock --global  # 切为全局场景（所有目录生效，≤0.6 语义）
/scene office     # 切到办公场景
/scene off        # 仅保留通用层（摘两层；资产锚点保留）
/scene status     # 查看项目/全局两级场景 + 生效 packages/skills
/scene migrate    # 把 ≤0.6 遗留的全局场景转为当前项目场景
/scene init       # 生成模板 scenes.json + 场景 skill 目录骨架
/scene init --minimal   # 只建 common + office
/scene init --project   # 写 <cwd>/.pi/scenes.json（可提交、可携带）
/scene presets    # 列出并合入缺失预置（不覆盖已有）
/scene export <名> --format json|dir|claude [--out <路径>]
/scene import <文件|目录|URL> [--as <名>] [--global]   # 默认项目层
/scene search [关键词]  # 社区预置（github.com/Feng-H/pi-scenes-presets）
/scene add owner/repo  # 从仓库直接安装场景
/scene lock       # 写 scenes.lock（npm 版本 + git commit）
/scene measure [名]  # 预算对比（默认对比仅通用层）
/scene history    # 最近切换历史
/scene undo       # 撤销上一次切换
/scene stats      # 用量仪表盘：会话/工具调用/反思（TUI 面板）
/scene update-assets # 同步包内预置模板/skill（未修改跟随新版，改过的保留）
/scene doctor     # 体检配置与状态（双写法/缺失包/失效路径/明文密钥）
/scene diff <名>  # 切换预览：增删资源与共享扩展
/scene evolve     # 生成并应用进化提案（逐条确认）
/scene evolve auto # 开关：会话结束自动应用（opt-in）
/scene suggest    # 场景意图提示开关（无场景激活时非阻塞建议切换）
```

首次运行 `/scene` 会询问是否生成模板，生成后编辑场景定义。模板内置 **九个预设场景 + 通用层**（包均在 npm 核验存在，2026-09；v0.15 起编码拆为双场景 `code-matt-pocock` / `code-poteto`）：

| 层 | 预设 packages | 理由 |
|---|---|---|
| `common` | `npm:pi-scenes`、`npm:pi-carryover` | 切换器自身 + 跨会话承接，恒需 |
| `code-matt-pocock` | `npm:pi-lens`、`npm:pi-subagents`、`mattpocock/skills`（engineering/** + grilling） | LSP/lint 实时反馈、子代理委派、Matt Pocock 工程流（grill→spec→tickets→implement→review→pr） |
| `code-poteto` | `npm:pi-lens`、`npm:pi-subagents`、`backnotprop/pstack`（poteto-mode + principle-*×22 + tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/ts-best-practices/figure-it-out/show-me-your-work/technical-writing） | LSP/lint 实时反馈、子代理委派、pstack 严谨工程流（poteto-mode 22 playbook 路由：bug 修复/特性/重构/性能/过夜跑…+ 22 条 principle 原则） |
| `office` | `npm:pi-docparser` | PDF/Office 文档解析 |
| `pm` | `npm:pi-web-access`、`npm:pi-goal-x`、`npm:@juicesharp/rpiv-todo` | 竞品/市场调研、目标规划与完成度审计、需求/任务清单 overlay |
| `research` | `npm:pi-web-access`、`npm:pi-subagents` | 多源搜索/抓取/PDF/视频，并行多角度深挖 |
| `writing` | `npm:pi-web-access` | 素材检索与事实核查（引用溯源） |
| `data` | `npm:pi-docparser`、`npm:pi-mcp-adapter` | 表格结构化抽取、接任意 MCP server（预置 SQL 编写与数据校验技能） |
| `learning` | `npm:pi-web-access`、`npm:pi-subagents` | 学习材料获取、并行多视角学习；预置 skill：eli5（大白话解释） |
| `productivity` | `npm:pi-carryover` | 个人生产力：任务清单驱动工作流与重要上下文沉淀（基于 Anthropic 知识插件规范） |

v0.8 起每个预设场景还携带流程模板（code-matt-pocock→`/pre-commit`、office→`/doc-from-notes`、pm→`/prd-skeleton`、research→`/deep-dive`、writing→`/fact-check`、data→`/data-audit`；v0.9 learning 场景→`/feynman` 费曼内化 + `/socratic` 苏格拉底检验 + `/flashcards` 闪卡复习，三件套），切换后直接可用；自己加模板只需往 `~/.pi/agent/scenes/<名>/prompts/` 丢 `.md` 文件。

每个场景同时生成 skill / prompts 目录骨架 `~/.pi/agent/scenes/<名>/{skills,prompts}/`，按需编辑：

```jsonc
// ~/.pi/agent/scenes.json
{
  "common": {                              // ── 通用层：所有场景恒加载
    "description": "通用层",
    "packages": ["npm:pi-zai-usage"],
    "skills": ["~/.pi/agent/scenes/common/skills"]
  },
  "scenes": {                              // ── 场景层：激活才叠加
    "code-matt-pocock": {
      "description": "写代码",
      "icon": "🍖",
      "packages": ["npm:pi-carryover"],
      "skills": ["~/.pi/agent/scenes/code-matt-pocock/skills"]
    },
    "office": {
      "description": "办公",
      "packages": [
        { "source": "npm:pi-docparser", "skills": ["doc-parse"] }   // object form = 只加载该包部分资源
      ],
      "skills": ["~/.pi/agent/scenes/office/skills"]
    }
  }
}
```

场景 skill 目录里放 `SKILL.md` 文件夹（或 `.md` 文件）即可，切换场景时整目录启停。
`/scene init` 会创建 `~/.pi/agent/scenes/{common,code-matt-pocock,code-poteto,office,pm,research,writing,data}/skills/` 骨架。

### 资源加载方式：大件共享、小件复制、全程无软链接

切换场景时各资源到底怎么落到磁盘：

| 资源 | 机制 | 项目磁盘上 |
|---|---|---|
| 场景扩展（npm/git 包，如 anthropics/skills 技能包） | **声明式引用，永不复制**——settings 条目指向全局唯一安装（`~/.pi/agent/{npm,git}`），pi 直接从那里加载代码/SKILL.md | 什么都没有 |
| 场景技能目录（脚手架预置 + 你投进 `~/.pi/agent/scenes/<名>/skills` 的一切） | **每项目首次切换时复制一次**（幂等——只补缺失文件，绝不覆盖你的修改） | `<cwd>/.pi/scenes/<名>/skills/` |
| scenesRoot 之外的自定义技能路径（如 `~/my-shared-skills`） | 原样引用，不复制 | — |

两个值得记住的推论：

- **「存在」≠「加载」。** 切换换的是声明，磁盘留着切过的所有副本。office→code-matt-pocock 后，office 技能目录仍在 `<cwd>/.pi/scenes/office/`，但没有任何 settings 条目指向它——不被扫描、不被加载、零提示成本；意义仅是切回时秒级。
- **复制即所有。** 复制进项目的技能随意改删，升级 pi-scenes 永远不会碰它；想让改进全局生效，改全局源（`~/.pi/agent/scenes/<名>/skills/`），其他项目首切时自然复制到。

### 已知限制：跨场景 npm 扩展是全局单例

技能暴露（场景的核心差异）已通过 delta 完全项目级隔离；但 npm 扩展的激活条目在全局层——每包一个坑位。两个 pi 实例在不同项目跑不同场景（A 用 code-matt-pocock、B 用 office）时，后切换的一方会把先切换方的 npm 条目从全局 settings 摘掉（技能不受影响；pi-lens/pi-docparser 这类扩展会互换）。单项目工作流永远碰不到这个问题；确实需要多项目并行各自扩展集的，可以做到（代价：每项目重复装 node_modules），需要请在 issue 里说一声。

### 状态栏场景徽标

切换成功后状态栏常驻徽标（项目场景 `◆ code-matt-pocock`，全局场景 `◇ code-matt-pocock ⌘`），每次会话启动自动恢复，`/scene off` 清除。状态栏应该回答「我现在在哪个场景、哪一层」——而不是展示工具的内部状态。

徽标前缀可按场景用 `icon` 字段定制——emoji 完全可用（`🍖 code-matt-pocock` 对应 grill 烤架工程流、`🥔 code-poteto` 对应土豆）。脚手架预设自带 `🍖 🥔 📄 🎯 🔍 📝 📊`，选择器与 `/scene status` 同步显示同一 icon；未配置的场景回退 `◆`。

场景常打包工具型扩展，它们自己的 footer 输出会把状态栏拼得很吵。若使用任一编码预设（`code-matt-pocock` / `code-poteto`），pi-lens 的诊断 widget 与 `LSP Inactive` 状态可在**不损失任何 AI 侧价值**（turn-end 错误注入、`lens_diagnostics`、符号导航）的前提下静音，写入 `~/.pi-lens/config.json`：

```json
{ "ui": { "hideLspStatus": true }, "widget": { "visible": false } }
```

pi-scenes 绝不改第三方包的全局配置——徽标是它放到状态栏上的唯一东西。

### 项目级 vs 全局（v0.7）

场景默认**项目级**：激活条目写入 `<cwd>/.pi/settings.json`，场景技能目录在 `<cwd>/.pi/scenes/<名>/skills`（预置技能首次切换时复制过去，复制即所有，随意改删）。新建目录只有通用层，项目间零泄漏。

两层 settings 各司其职：

| 层 | 文件 | 落点内容 |
|---|---|---|
| 资产层 | `~/.pi/agent/settings.json` | npm/本地扩展（工具不占提示 token）、通用层 skills、git 技能包零暴露锚点 |
| 激活层 | `<cwd>/.pi/settings.json` | 场景 delta 条目（`autoload:false` + skills 白名单）、场景技能目录路径 |

锚点让重切秒级：git 克隆常驻 `~/.pi/agent/git`，换个项目再切同一场景不会重新下载 15M。`/scene off` 有意保留锚点（零技能暴露、零成本）；`/scene <名> --global` 会把锚点替换为完整白名单条目（全目录生效）。两层互斥：任何切换都先摘净两层旧 managed 再写新层。

从 ≤0.6 升级？首个会话会提示一次；`/scene migrate` 一步把遗留全局场景转为当前项目场景。

### 可移植场景（v0.17）

场景可以跟着仓库走，不再只属于某台机器。

- **项目 overlay**——`<cwd>/.pi/scenes.json` 覆盖 `~/.pi/agent/scenes.json`：项目标量优先；`common` 加法合并；项目场景的 `packages`/`skills`/`prompts` 有则替换全局；`mcpServers` 按 key 合并；`extends` 可指向全局场景。相对 skill/prompt 路径按 `.pi` 解析，跨机器可移植。
- **导出**——`/scene export <名> --format json|dir|claude [--out <路径>]`：
  - `json`：单文件场景包；
  - `dir`：`scene.json` + `skills/` + `prompts/`（自包含）；
  - `claude`：`.claude-plugin/plugin.json` + `skills/` + `commands/` + `.mcp.json`。
- **导入**——`/scene import <文件|目录|URL> [--as <名>] [--global]` 自动识别场景包、场景集、Claude Plugin；默认写项目层，导入的场景随仓库走。
- **锁文件**——`/scene lock` 写 `scenes.lock`，记录每个包的 npm 版本与 git commit；`/scene doctor` 报告漂移。锁是记录，不是强制 pin。
- **预置更新**——`/scene presets` 列出缺失预置并合入，绝不覆盖你的定义。
- **minimal 初始化**——`/scene init --minimal` 只建 `common` + `office`；`/scene init --project` 写 `.pi/scenes.json`。
- **Schema**——`scenes.schema.json` 随包提供，复制到场景文件旁，并通过 `"$schema"` 提供编辑器补全。

### 可见预算（v0.18）

场景的价值是省上下文；v0.18 把它变成看得见的数字。

- **估算**——`/scene status` 显示当前场景的 `~X tokens`，拆成 skills（SKILL.md 的 name + description）、prompts（命令名 + description）与 tools（激活时用运行时注册表 JSON，否则静态回退）。公式是字符数 ÷ 4 向上取整，明确标注为估算。
- **对比**——`/scene measure [名]` 对比当前场景与目标场景；不带参数时对比仅通用层。报告绝对/百分比 token 差值与 tool 差值。
- **切换回执**——每次切换显示 `估算 tokens：5.1k → 3.4k（-1.7k）· tools -4`，一眼看出切换是否更轻。
- **历史**——`/scene history` 列出最近切换；`/scene undo` 按原作用域（项目/全局）回到上一个场景。
- **统计面板**——`/scene stats` 打开可滚动 TUI 面板：场景会话、资源调用 Top、反思命中率、提示冷却与最近切换；非 TUI 模式自动降级为文本通知。

## 自进化（用量驱动）

场景不是静态的。pi-scenes 观察你的实际使用并提议更新：

- **采集（被动，零感知）**——每次 `tool_call` 从 pi 的**运行时工具注册表**归因到包（source 路径 → 包身份），动态注册的工具也能计数；静态源码扫描仅作纯命令包的降级兜底。settings 里存在但不在任何场景定义的包记为*吸收候选*。会话结束的 LLM 反思是**可选**的（`evolve.reflection`，默认**关**）；开启后 fire-and-forget，绝不阻塞退出。
- **提案**——`/scene evolve` 生成提案：
  - **吸收**：未纳管的包在 ≥2 个会话中出现 → 提议加入观察到的场景
  - **淘汰**：场景包连续 20 个会话零调用（且必须有过工具信号——纯命令包受保护）→ 提议移出；skill 反思 5 次以上「未用到」且 0 次「有用」→ 提议移出
  - **保护**：`common` 通用层与无工具信号的包（如只有 `/anywhere` 命令的扩展）**永不被自动变更**，只能用户手动改
- **应用（确认优先）**——每条提案展示 `scenes.json` diff 并逐条确认；接受后自动备份（`scenes.json.scenes-bak`）并热重载。`/scene evolve auto` 开启会话结束静默应用（下次自然重载生效）。

阈值在 `scenes.json` 可调：

```jsonc
{
  "evolve": {
    "patience": 20,           // 连续零调用会话数 → 淘汰
    "absorbThreshold": 2,     // 未纳管出现次数 → 吸收
    "skillUnusedThreshold": 5, // skill 反思未用到次数 → 淘汰
    "reflection": false       // 会话结束 LLM 反思（默认关；绝不阻塞退出）
  }
}
```

用量数据：`~/.pi/agent/scenes-usage.json`（本机局部、惰性）。随时 `/scene stats` 查看。

### 安装 ≠ 加载（两层模型）

- **加载只看 settings.json。** 切换 = 改写 packages/skills 数组 + `ctx.reload()`；不在数组里的资源不会被加载——不注册工具、不占 prompt token。场景 skill 目录（`~/.pi/agent/scenes/<名>/skills`）不是 pi 自动发现路径，天然随场景启停。
- **磁盘文件保留。** 切走不卸载（彻底清理用 `pi remove`）；不在 settings 里的包只是惰性文件——切回秒级，零运行时成本。

一句话：**永远安装，只按场景加载**。注意：你手工 `pi install` 的条目属于你自己——pi-scenes 视为 `borrowed`，永不触碰，因此在**所有**场景都保持加载。

**包更新与场景无关。** 无论包被哪个场景引用，都只在全局安装一份（`~/.pi/agent/npm/`），场景只是拨动 `settings.json` 里的开关。因此 `pi update --extensions` 与当前在哪个场景无关（pi 的更新提示扫的是已安装包，不是活跃场景），且场景定义写的是不带版本的 `npm:<pkg>`，更新后下次切换/重载自动加载新版。注意 `0.x` 的 caret 范围不跨 minor——若更新提示反复出现，显式装指定版本：`pi install npm:<pkg>@<版本>`。

### 重复与冲突处理

- 同一写法在 common 与场景重复 → 并集时去重，只加载一次。
- 同包异写法（如 `npm:x@1.0.3` 与裸名 `npm:x`）→ 身份级去重取首个（common 优先）；settings 里手动 pin 的异写法条目视为 `borrowed`，不重复注入。`/scene` 切换与 `/scene status` 会对异写法发出提醒，建议统一。
- **本地路径与 npm 写法并存（v0.2.1）：** 若 settings 已通过本地路径加载某包（如你的开发目录 `/Users/you/dev/pi-carryover`），场景预设里的 `npm:pi-carryover` 会*借用*你的条目而不安装——跳过 `pi install`，绝不向 settings 追加第二种写法。这一点很关键：同一包双写法 = 同一扩展被加载两份 = pi 启动时工具重名冲突退出。若 settings 已陷入该状态（如手动 `pi install` 造成的重复），`/scene` 会拒绝切换并明确告知需要删除哪个条目。
- **热修（v0.2.2）：** `/scene <name>` 曾报 `Extension "command:scene" error: target.filter is not a function`——v0.2.1 重构时把 `computeTarget()` 返回的 `{packages, skills}` 对象传给了旧调用点用 `target.packages` 的地方，任何场景切换必触发。已修复，并补 command 层冒烟测试（独立测试文件 + `PI_SCENES_DIR` 环境变量 + 动态 import 隔离：扩展 default export 在模块求值时解析 base 目录，测试里静态 import 会直接读写真实 `~/.pi/agent`）。

## 场景意图提示（v0.14）

不是每次都会记得先切场景再干活。pi-scenes 可以察觉并提示 —— **非阻塞 toast、每会话至多一次、永不自动切换**：

- **历史线**（会话启动）：本项目上次用过某场景（每次项目级切换都会记录，30 天有效），启动时提示恢复：`🍖 上次此项目用的是「code-matt-pocock」场景 → /scene code-matt-pocock`
- **意图线**（首条消息）：纯关键词启发式（无 LLM、零成本）。每个预置场景有内置词表（强词权重 2 / 弱词权重 1），场景还可用 `keywords` 字段自定义（权重 2）。best 得分 ≥ 2 且严格高于次名才出手（平手静默）；以 `/` 开头的命令输入永不参与匹配

防打扰：每会话最多提示一次（两线共享预算）；任何场景已激活时静默；连续忽略 3 次项目级冷却，直到你真正切换场景才重置。`/scene suggest on|off` 总开关（缺省开）。全程只是 `ctx.ui.notify` 一行提示，不打断输入流。

## 工作原理

```
/scene code-matt-pocock
   │
   ├─ 读 scenes.json → 生效集合 = common ∪ code-matt-pocock（extends 链自动展开）
   ├─ 缺失的包 → confirm 后逐个 `pi install`（全局 scope pi 不自动装）
   ├─ 改写 settings.json（见「注入与回收」）
   └─ await ctx.reload()  → 扩展/skill 热重载，会话不中断
                         ↘ pi 询问 resources_discover → 场景流程模板出现为
                           /命令（零 settings 写入；切走后不再返回 → 自动消失）
```

### 注入与回收（不动你的手工配置）

- `~/.pi/agent/scenes-state.json` 记录本扩展上次注入 `settings.json` 的条目（`managed`）
- 切换时：**先精确摘除 managed 旧条目，再追加新目标中缺失的条目**
- 你手工配置的 packages/skills **永不触碰**；若场景目标与你手配重合，该条目视为 `borrowed`，切走时保留
- 每次写 `settings.json` 前自动备份为 `settings.json.scenes-bak`，写入走 tmp+rename 原子替换

### 字段说明

| 字段 | 说明 |
|---|---|
| `$schema` | 编辑器 schema 引用（v0.17）；scaffold 会把 `scenes.schema.json` 复制到文件旁 |
| `common.packages` / `common.skills` | 通用层资源，恒加载 |
| `scenes.<name>.packages` | 支持 `"npm:<pkg>"`、`"git:github.com/u/r"`、本地路径字符串，及 object form（资源过滤，同 pi settings 规范） |
| `scenes.<name>.icon` | 状态栏徽标与选择器前缀（建议 emoji；缺省 `◆`） |
| `scenes.<name>.skills` | 路径/目录数组，支持 `~` 展开 |
| `scenes.<name>.prompts` | prompt 模板文件/目录（`.md`），支持 `~` 展开；经 `resources_discover` 动态注入，永不写 settings（v0.8） |
| `scenes.<name>.extends` | 🧪 继承父场景（union 合并，带环检测）——「主场景→子场景」层级的前向兼容入口 |
| `evolve.patience` / `evolve.absorbThreshold` / `evolve.skillUnusedThreshold` | 自进化阈值（见「自进化」节） |
| `evolve.reflection` | 会话结束 LLM 反思开关（默认 `false`；开启后 fire-and-forget，绝不阻塞退出） |
| `scenes.<name>.keywords` | v0.14 意图提示关键词（权重 2），叠加在预置内置词表之上 |
| `suggest.enabled` | 场景意图提示总开关（缺省开；`/scene suggest on\|off`） |

## 场景化 prompt 模板（v0.8）

固定流程（发版体检、审查步骤、调研套路）也属于场景。v0.8 为每个场景新增 `prompts` 字段，场景成为**工具 + 技能 + 流程模板**三位一体：

```jsonc
"scenes": {
  "research": {
    "packages": ["npm:pi-web-access"],
    "skills": ["~/.pi/agent/scenes/research/skills"],
    "prompts": ["~/.pi/agent/scenes/research/prompts"]  // ← 新增
  }
}
```

**接线方式——零 settings 污染。** 与 packages/skills 落 settings.json 不同，模板走 pi 的 `resources_discover` 事件：每次启动/重载 pi 会询问各扩展需要加载哪些额外资源，pi-scenes 按当前激活场景返回模板路径。切走场景后不再返回——模板自动消失，**不写 settings、无需清理、零残留**。

- scaffold 为每个预设场景预置一个流程模板（code-matt-pocock→`/pre-commit`、research→`/deep-dive`、writing→`/fact-check`、pm→`/prd-skeleton`、office→`/doc-from-notes`、data→`/data-audit`），vendored 复制到 `~/.pi/agent/scenes/<场景>/prompts/`（幂等，复制后归你所有，可改可删）
- 同名解析：你手写的模板（`~/.pi/agent/prompts/`、项目 `.pi/prompts/`）与包模板**优先于**场景模板——用户意图压过预设
- 为什么需要模板：把步骤清单固化成模板，模型就无法挑最快路径跳步；人只记命令名，清单由模板携带

## 回退方案

```bash
pi remove npm:pi-scenes          # 卸载扩展
cp ~/.pi/agent/settings.json.scenes-bak ~/.pi/agent/settings.json   # 如需恢复
```

managed 注入的条目在卸载前建议先 `/scene off` + 手工清理 `packages`/`skills` 里不想保留的条目；`scenes.json` / `scenes-state.json` / `scenes/` 目录留着不影响 pi 运行。

## 致谢

pi-scenes 只做策展与白名单裁剪；以下工作流属于各自的作者——感谢：

- **[Matt Pocock](https://github.com/mattpocock)** —— [mattpocock/skills](https://github.com/mattpocock/skills)（MIT）：`code-matt-pocock` 场景核心的工程流（grill→spec→tickets→implement→review→pr）与 grilling 拷问流。
- **[Lauren Tan (poteto)](https://github.com/poteto)** —— [pstack](https://github.com/cursor/plugins/tree/main/pstack)（MIT，经 [backnotprop/pstack](https://github.com/backnotprop/pstack) standalone 镜像分发）：`code-poteto` 场景核心的 poteto-mode（22 个 playbook）+ 22 条 principle 原则。
- **[Anthropic](https://github.com/anthropics/skills)** —— anthropics/skills（MIT）：`office` / `writing` 场景引用的办公四件套（docx/pptx/xlsx/pdf）、internal-comms 与 doc-coauthoring。
- **预置技能原作者** —— [blader/humanizer](https://github.com/blader/humanizer)、Hermes arXiv/OpenAlex 移植等 `assets/scene-skills/` 内的预置技能（MIT；逐文件归属声明见各 SKILL.md 尾部）。

所有上游技能保留各自的许可与仓库；场景白名单自动跟随上游更新。

## 版本历史

### v0.19.1（2026-12-08）

- **生态**：
  - **`/scene search [关键词]`**——搜索社区注册表（[`pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets)）；`scenes.json` 的 `registries` 可加更多索引。
  - **`/scene add owner/repo`**——从 GitHub 直接安装场景（`scene.json` → `scenes.json` → Claude 插件；`main`→`master` 回退；支持 `#ref` 与 `tree/<ref>/<子目录>`）。
  - **实验：项目级扩展安装**——场景声明 `install: "project"` 后，场景包装进 `<cwd>/.pi/node_modules`；status 标 `[project]`，doctor 报 `project-package-missing`。
  - **演示套件**——`docs/demo/demo.sh`、`docs/demo/RECORDING.md`（vhs/asciinema）、SVG 横幅接入站点与 README。
  - **注册表仓库**——[`pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) 已内置九个预置条目；两个仓库均已设置 GitHub topics。

### v0.19.0（2026-12-08）

- **Team-ready**：
  - **英文优先运行时 + i18n**——所有通知、确认、选择器、诊断与预置描述默认英文；`PI_SCENES_LANG=zh` 切回中文。
  - **MCP `${ENV}` 安全**——占位在应用时展开，未知占位由 doctor 报告，导入时透出明文密钥。
  - **`.gitignore` 提示**——`/scene init --project` 提醒忽略 `.pi/`。
  - **贡献体系**——CONTRIBUTING.md、bug/功能/预置 issue 模板、PR 模板、预置提交规范。
  - **文档站**——静态着陆页部署到 GitHub Pages（Quickstart、命令、可移植场景、预算）。
  - **npm 元数据**——`engines`、`funding`、`homepage`。

### v0.18.0（2026-12-08）

- **可见预算**——把上下文价值变成可度量的数字：
  - `/scene status` 显示当前场景的估算 token 预算，拆成 skills / prompts / tools，并显示包安装状态、版本与磁盘体积。
  - `/scene measure [名]` 对比当前场景与目标场景或仅通用层，报告绝对/百分比 token 差值与 tool 差值。
  - 每次切换回执包含估算 token 差值与 tool 差值。
  - `/scene history` 列出最近切换；`/scene undo` 按原项目/全局作用域回到上一个场景（每层保留最近 20 条）。
  - `/scene stats` 升级为可滚动 TUI 面板（会话、资源 Top、反思命中率、冷却、最近切换）；非 TUI 模式降级为文本。
  - 估算公式为字符数 ÷ 4 并标注为估算；tools 优先使用运行时注册表。

### v0.17.0（2026-12-08）

- **可移植场景**——场景即代码：
  - **项目 overlay**——`<cwd>/.pi/scenes.json` 覆盖全局文件：项目标量优先、`common` 加法合并、项目 `packages`/`skills`/`prompts` 有则替换、`mcpServers` 按 key 合并；相对 skill/prompt 路径按 `.pi` 解析。项目写入留在项目层。
  - **导出/导入**——`/scene export <名> --format json|dir|claude` 产出单文件场景包、自包含目录或 Claude Plugin；`/scene import <文件|目录|URL>` 自动识别场景包、场景集与 Claude Plugin，默认写项目层。导出→导入往返保真。
  - **锁文件**——`/scene lock` 写 `scenes.lock`，按包记录 npm 版本与 git commit；`/scene doctor` 报告漂移。锁是记录，不是强制 pin。
  - **预置更新**——`/scene presets` 列出缺失预置并合入，绝不覆盖用户定义；`/scene init --minimal` 只建 `common` + `office`，`--project` 写项目文件。
  - **Schema**——`scenes.schema.json` 随包提供、复制到场景文件旁，并通过 `"$schema"` 提供编辑器补全。

### v0.16.0（2026-12-08）

- **可信版本**——先让既有承诺 100% 成立：
  - **包身份 = 域身份**——git 用 `host/owner/repo`、npm 用 `scope/name`、本地用绝对路径。两个同名仓库（`anthropics/skills` 与 `mattpocock/skills`）不再被当成同一个包；带版本 pin 的 scoped npm 写法能正确识别已装，不再触发多余安装。
  - **状态不再丢失**——`/scene off` 保留项目上次使用的场景；state 写入改为合并，迁移提示与建议冷却计数不会被重置。
  - **事务性切换**——两层 settings + 两层 state 先全部 stage 再一起 commit；任一失败全量回滚、写入 `~/.pi/agent/scenes-errors.log`，并把失败阶段报给用户，不再静默半写。
  - **`/scene doctor`**——检出同层/跨层双写法、配置内同包异写法、缺失包、无效继承、skill/prompt 路径缺失、managed 孤儿、MCP 明文密钥。
  - **`/scene diff <名>`**——预览切换会增删的 packages / skills / prompts / MCP，并标记共享全局扩展。
  - **运行时归因**——工具用量改从 pi 工具注册表读取，动态注册的工具（如 pi-lens）也能产生信号；LLM 反思改为 `evolve.reflection` 显式开启，且绝不阻塞退出。
  - **CI**——Node 22/24 测试矩阵 + 离线预置体检（`npm run health`）。

### v0.15.3（2026-12-02）

- **writing：humanizer 预置技能 2.5.1 → 4.0.0**——vendored 副本改为直接跟踪 blader/humanizer 上游（此前是经 Hermes Agent 转手的 2.5.1 移植）。上游 4.0.0 为全新重写：26 个模式按强到弱分级（§1–§5 单次出现即可动手，其余标注 *weak alone* 需同段多证）、新增 **Voice** 章节（写作用户样例优先、保护非正式文本不被过度编辑）、粘贴/文件/内嵌三种返回模式，以及新话术（§26 对错误读者复述背景、§25 描述文档自身而非主题、§24 标题在首句复读）。上游正文已工具无关，逐字收录、仅追加 Attribution 尾注；`syncVendoredAssets` 会在下次升级时自动更新你未修改过的副本

### v0.15.2（2026-11-28）

- **升级自动迁移**——已有的 `scenes.json`（用户文件）scaffold 从不覆盖，旧版新场景命令需要手工改名才能出现。现在每次 `session_start` 幂等执行预设迁移：旧 `coding` 自动改名 `code-matt-pocock`（🍖，你自定义的 packages/描述原样保留）、缺失的 `code-poteto`（🥔）自动补种，落盘工件全部跟随（场景目录、assets manifest key、两层 state 的 active/lastScene/managed 路径、两层 settings 里的 `scenes/coding/` 引用）。激活中的编码场景无感切换，`/reload` 一次完全生效；迁移前自动备份 scenes.json，无需迁移时零动作零提示

### v0.15.1（2026-11-28）

- **场景 emoji 更换**——`code-matt-pocock` 🍖（grill 烤架→烤肉梗）、`code-poteto` 🥔（土豆梗；上游官方 crown 未采用，取亲民谐音）
- 新增**致谢章节**（Matt Pocock、Lauren Tan/poteto、Anthropic、预置技能原作者）

### v0.15.0（2026-11-28）

- **编码拆为双场景**——`coding` 更名 `code-matt-pocock`（Matt Pocock 工程流 grill→spec→tickets→implement→review→pr，组合不变），新增 **`code-poteto`** 预设：Lauren Tan（poteto，React 核心团队）的 pstack（MIT，经官方支持 pi 的 standalone 镜像 `backnotprop/pstack`）。白名单按技能依赖成组：`poteto-mode`（22 个 playbook：bug 修复/特性/重构/性能/发布/过夜跑…）+ 全部 22 条 `principle-*`（其硬依赖）+ 严谨核心（tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/typescript-best-practices/figure-it-out/show-me-your-work/technical-writing）。有意排除：setup-pstack（Cursor 模型选择器）、ketchup-video/make-bot-ui/bro（非编码）、automate-me 与验证技能创作类（meta；按需自加）
- vendored 模板目录 `assets/scene-prompts/coding` → `code-matt-pocock`；升级用户落盘副本保留（manifest 报告旧 key 为 removed，下次 `/scene init` 或 `/scene update-assets` 补种新 key）
- 意图提示词表随更名：`code-matt-pocock` 沿用原 coding 词表；`code-poteto` 用差异化词表（playbook/poteto/pstack/swarm/hillclimb/autopilot…）。重叠词双方命中 → 平手不出手（保守设计）；可在 scenes.json 用 `keywords` 自定义偏好

### v0.14.0（2026-11-28）

- **场景意图提示**——无激活场景时非阻塞提示（toast、每会话至多一次、永不自动切换）：**历史线**在会话启动时建议恢复本项目上次用的场景（30 天有效）；**意图线**把首条消息与各场景关键词表匹配（纯启发式、无 LLM；best ≥ 2 且严格高于次名才出手，平手静默）。防打扰：场景已激活即静默、连续忽略 3 次项目冷却（切换重置）、`/scene suggest on|off` 总开关。场景新增 `keywords` 字段（权重 2）可扩展/覆盖内置词表

### v0.13.1（2026-11-28）

- **coding 预设焕新**——scaffold 预置改为 `npm:pi-lens`（LSP/ast-grep 实时代码反馈）+ `npm:pi-subagents` + `git:github.com/mattpocock/skills`（glob 白名单 `skills/engineering/**` + `skills/productivity/grilling/**`；20 个工程技能随上游自动跟进）。移除 `npm:pi-git-worktree`、`npm:pi-simplify`（职责被 Matt 的 `code-review` 覆盖）与 anthropics 三技能（frontend-design/webapp-testing/mcp-builder）——有 Web UI / MCP 需求可按需加回

### v0.11.1（2026-09-24）

- **锚点形态借用误判修复**——全局层既有的零暴露锚点条目（`{source, autoload:false, skills:[]}`，≤v0.10 写入但 anchors 账本未记录）不再被误判为用户手配的全局配置：重新激活时归一化补入账本并正常落项目 delta，而非按借用跳过

### v0.11.0（2026-09-24）

- **场景包全面空间隔离**——裸 `npm:` 场景包与 v0.7 起的 git 白名单包同等待遇：统一落项目层通用 delta（`{source, autoload:false, skills:["**"], extensions:["**"], prompts:["**"], themes:["**"]}`）+ 全局零暴露锚点。共享一份全局安装（零磁盘复制），新目录只加载**通用层**。修复 v0.7~v0.10 期间裸 npm 场景包写入全局 settings、场景激活期间所有项目都加载的泄漏；重新激活场景即自动迁移修复，用户手配的全局同包保持借用语义

### v0.10.0（2026-09-23）

- **vendored 资产指纹 + 安全更新**——预置模板/skill 复制到 `~/.pi/agent/scenes/` 时记录内容指纹基线（`.assets-manifest.json`）。新增 `/scene update-assets` 命令同步包内资产到落盘：**你未修改的跟随包新版，你改过的保留你的版本**（列为冲突清单），包内已删除的预设仅提示不自动删。补上「npm 更新不更新 vendored 资产」的缺口——所有权移交不再等于更新断绝
- scaffold 内部改走同一套安全同步（补缺失 + 记基线）

### v0.9.0（2026-09-23）

- **新增预设场景 `learning` 📚**（第八个）——知识内化、检验、间隔复习。携带 `pi-web-access`（学习材料）+ `pi-subagents`（并行多视角学习）、三个流程模板（`/feynman` 费曼四步内化、`/socratic` 只问不讲的苏格拉底检验、`/flashcards` Q&A+填空双卡型配间隔复习排程）、vendored 技能 `eli5`（类比先行、零术语首过、5 岁/12 岁/成人三档递进）
- **预设修正：coding 场景移除 `openclaw/agent-skills`**（随本版发布）——核验其为 OpenClaw 项目内部工作流库而非通用编码技能（autoreview 硬编码 OpenAI/Codex 偏好；handoff 是剪贴板提示词流程），其职责已由 `pi-simplify` / `pi-subagents` 覆盖。教训：存在核验 ≠ 定位核验
- 全预设体检：npm 扩展×10、anthropics/skills 子集×9、vendored×3，全部真实存在且描述如述

### v0.8.0（2026-09-23）

- **场景化 prompt 模板**——场景新增 `prompts` 字段：场景成为工具+技能+流程模板三位一体。注入走 pi 的 `resources_discover` 事件：**零 settings 写入、切走模板自动消失**（与落 settings.json 的 packages/skills 不同路径）
- 同名解析：用户手写模板与包模板优先于场景预设——用户意图压过预设
- 六个预置流程模板（`/pre-commit` 提交自检、`/deep-dive` 深度调研、`/fact-check` 事实核查、`/prd-skeleton` 需求骨架、`/doc-from-notes` 笔记成文、`/data-audit` 数据审计），每个都是显式步骤清单、模型无法跳步
- scaffold 生成 `prompts/` 目录骨架 + 预置模板 vendored 幂等复制（不覆盖你的修改）；`/scene status` 显示生效模板；切换通知带模板目录计数
- 向后兼容：存量 scenes.json 无 `prompts` 字段时行为与 v0.7 完全一致

## 社区注册表（v0.19.1）

场景可以被发现和安装——纯 HTTPS，无账号、无 token。

- **`/scene search [关键词]`**——列出 [`Feng-H/pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) 里的预置（名称/图标/描述，含关键词匹配）；内置条目会提示直接用内置名字。
- **`/scene add owner/repo`**——从仓库直接安装场景。解析顺序 `scene.json` → `scenes.json` → Claude 插件，分支先 `main` 后 `master`；`owner/repo#ref` 可固定分支，GitHub 的 `tree/<ref>/<子目录>` URL 也支持。默认装到项目层；`--global` / `--as` 与 `/scene import` 一致。
- **额外注册表**——在 `scenes.json` 加 `"registries": ["owner/registry-repo"]` 即可搜索更多索引。

提交自己的预置：往注册表仓库提 PR——见 [`docs/PRESET-GUIDE.md`](docs/PRESET-GUIDE.md)。

## 实验：项目级扩展安装（v0.19.1）

默认 npm 扩展全局装一份、所有项目共享。若两个项目需要并排不同版本，场景可以声明**项目本地安装**：

```jsonc
"scenes": {
  "pinned": { "install": "project", "packages": ["npm:some-tool"] }
}
```

缺失的场景包会装进 `<cwd>/.pi/node_modules`（`npm install --prefix`），settings 条目指向项目本地路径。代价：每个项目一份拷贝。`/scene status` 会标 `[project]`，`doctor` 在缺失时报 `project-package-missing`。此特性为**实验性**——全局共享仍是推荐的默认行为。

## 演示

脚本化会话在 [`docs/demo/demo.sh`](docs/demo/demo.sh)；[`docs/demo/RECORDING.md`](docs/demo/RECORDING.md) 记录了用 vhs 或 asciinema 录制 Hero GIF 的完整步骤。

## 英文优先，中文可选（v0.19）

运行时输出默认**英文**。设置 `PI_SCENES_LANG=zh`（或 `zh-CN`）即可把所有通知、确认、选择器、诊断与预置描述切回中文；scaffold 会按当前语言写入预置描述。

## MCP 安全（v0.19）

- MCP server 配置支持 `${ENV}` 占位，场景应用时从环境变量展开；未知占位保持原样并由 `/scene doctor` 报告（`unresolved-mcp-env`）。
- 导入的 Claude 插件 / 场景包若在 `.mcp.json` 含明文密钥，会列出具体字段路径，提示改用 `${ENV}`。
- `/scene init --project` 会在仓库 `.gitignore` 缺少 `.pi/` 时提示（从不代改文件）。

## 参与贡献

开发流程见 [CONTRIBUTING.md](CONTRIBUTING.md)；预置场景提交规范见 [docs/PRESET-GUIDE.md](docs/PRESET-GUIDE.md)。Issue 模板覆盖 bug / 功能 / 预置提交；PR 模板遵循 Summary / Evidence / Merge Danger。

## 开发

```bash
git clone https://github.com/Feng-H/pi-scenes && cd pi-scenes
npm test          # node:test，124 用例：注册表/search/add + 项目级安装 + i18n + MCP 环境变量安全 + 预算 + 历史/undo + stats + overlay + 导出/导入 + 锁文件 + 预置合并 + 身份解析 + 事务写入 + doctor/diff + command 层冒烟
npm run health    # 离线预置体检：scaffold/继承/路径/vendored 资产/插件导入
npm run health -- --online  # 追加 npm/git 可达性与 git 技能 glob 命中
```

测试用 `PI_SCENES_DIR` 环境变量隔离基目录，不碰真实 `~/.pi/agent`。

## License

MIT
