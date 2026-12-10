# Changelog

All notable changes to pi-scenes are documented here. English is canonical.
Versions follow 0.x semver: breaking changes bump the minor, fixes/features bump the patch.

> Full release history before v0.8.0: see the [git tag list](https://github.com/Feng-H/pi-scenes/tags).

### v0.21.5 (2026-12-10)

- **Streamlined colon command set (#80).** Removed the group-entry commands (`/scene:info`, `/scene:config`, `/scene:registry`, `/scene:share` — they only printed a list now covered by completion and `/scene:help`), the duplicate `none` off-alias, `/scene:info:history` (recent switches are in `/scene:info:stats`), and `/scene:config:update-assets` (folded into `/scene:config:presets`, which now also syncs vendored preset assets and reports conflicts). `migrate` and hidden space-form parsing are unchanged.
- 176 tests.

### v0.21.4 (2026-12-10)

- **Removed the duplicate `/scene:pristine` command (#79).** It was an exact alias of `/scene:off` (both land on pristine; `--common` even resolved the same on both). `/scene:off` is now the single command for leaving scenes — pristine by default, `--common` for the legacy common-only mode. "Pristine" remains the mode name in status output.
- 176 tests.

### v0.21.3 (2026-12-10)

- **One colon command set (closes #77).** Every subcommand and scene name is now registered as a hierarchical colon command (`/scene:info:doctor`, `/scene:config:init`, `/scene:registry:search`, `/scene:share:export`, `/scene:<scene>`), so RPC hosts such as T3 Code — which expose only the command list (`get_commands`) and cannot forward pi TUI argument completion — complete everything after typing `/scene:`. The space-argument completion menu on bare `/scene` is removed (bare `/scene` still opens the picker; colon commands appear in the native slash menu). Help text and docs present only colon syntax; the parser still accepts the previous space forms as hidden compatibility.
- 176 tests.

### v0.21.2 (2026-12-10)

- **First run no longer asks.** With no `scenes.json` anywhere, `/scene` auto-scaffolds the template (missing files only, never overwrites) and then continues executing the command you typed — `pi install npm:pi-scenes` followed by `/scene code-matt-pocock` is now a one-step switch (with the usual install confirmation for missing packages). Previously a confirm dialog intercepted the first run and discarded the typed command.
- 176 tests.

### v0.21.1 (2026-12-10)

- **Fix: evolve no longer silently exits pristine mode.** Both the confirm-first `/scene config evolve` apply and session-end auto-evolve recomputed their target as common-only when no scene was active, writing the common layer back into settings and clearing the pristine flag — the next startup quietly loaded common again despite `/scene off`. Both paths now preserve pristine (empty target + kernel) exactly like a switch does; proposals still land in `scenes.json`.
- 175 tests.

### v0.21.0 (2026-12-10)

- **Pristine `/scene off` — a pure pi-agent to come back to (behavior change).** `off` now unloads the active scene *and* the common layer: only the pi-scenes kernel entry stays in settings (so `/scene` remains available to switch back in), plus your own hand-configured baseline, which scenes never touch. Common prompt templates are likewise no longer returned in pristine mode. `/scene off --common` (alias form: `/scene pristine` for the default) keeps the previous common-only behavior. `/scene status` reports `mode: scene | common | pristine` (also in `--json`), the picker lists pristine and common-only as separate entries, and undo restores pristine when the undone switch landed there.
- 174 tests.

### v0.20.3 (2026-12-10)

- **Trusted publishing for releases** — new `.github/workflows/publish.yml`: pushing a `vX.Y.Z` tag matching `package.json` runs the test suite, then publishes to npmjs.com with `--provenance` via OIDC trusted publishing (no stored `NPM_TOKEN`, no interactive login). This validates the trusted-publisher registration for `Feng-H/pi-scenes`. Manually triggerable via `workflow_dispatch`.
- No runtime, scene or CLI behavior changes; the published tarball differs from v0.20.2 only in version metadata.
- 172 tests.

### v0.20.2 (2026-12-09)

- **Interactive `/scene search`** — in TUI mode the command opens a two-pane picker: a filterable list on the left, a preview on the right (description, keywords, source, registry, installed state). `↑`/`↓` move, typing filters, `Enter` twice installs through the existing `addFromRepo` pipeline (the panel stays open and marks the row installed), `Esc` cancels/closes. Non-TUI keeps the previous text output; `--json` emits the payload.
- **One search payload** — `searchPayload()` feeds the text output, the panel and `--json`, so they cannot drift. Rows carry `installed`, `builtin`, `registry` and the resolved source spec.
- **`/scene registry validate`** — offline schema checks for one registry or `--all`: name pattern, duplicates (within and across registries), description length, source shape, `ref`/`path` safety, keyword types, unknown keys. `--remote` adds `git ls-remote` reachability through `spawnSafe`; `--json` for scripts.
- **Registry CI (companion repo)** — `Feng-H/pi-scenes-presets` now validates `index.json` on every PR and on `main` with the same rule set; failures annotate the offending entry.
- **CI** — actions moved to Node 24 (`checkout` v5, `setup-node` v5, `configure-pages` v6), removing the Node 20 deprecation annotations.
- 172 tests.

### v0.20.1 (2026-12-09)

- **Windows install flows fixed** — `pi install` and project-local `npm install --prefix` used `spawnSync("pi"/"npm")`; on Windows those are `.cmd` shims and `CreateProcess` does not resolve `PATHEXT`, so both failed with `ENOENT`. New `resolveSpawn()` / `spawnSafe()` in `src/util.ts` route known shims through `cmd.exe /d /s /c` with per-argument quoting; `git` and absolute `.exe` paths keep the direct spawn. POSIX invocations are byte-identical.
- **Windows CI** — the test matrix now covers `ubuntu-latest` and `windows-latest` on Node 22/24; the test command is the quoted glob `node --test "test/*.test.mjs"`, which Node expands itself, so no shell globbing is involved. The offline preset-health check runs on every OS; the online upstream check stays on Linux. `scripts/preset-health.mjs` uses the same `spawnSafe` helper.
- **Scope** — Termux is not separately supported or tested: it is Linux/ARM and the code has no platform branch.
- 11 `spawn` tests, including real `.cmd` execution on Windows (153 total).

### v0.20.0 (2026-12-09)

- **Architecture split — zero behavior change.** `extensions/scenes.ts` went from 5,662 lines to a thin entry that re-exports `src/`; the implementation now lives in focused modules:
  - `src/types.ts` — public types and payload shapes
  - `src/i18n.ts` — runtime language state, preset descriptions
  - `src/util.ts` — path/identity/glob/env helpers, staged fs writes
  - `src/scenes-config.ts` — merge / normalize / denormalize
  - `src/evolve.ts` — proposals and application
  - `src/presets.ts` — curated presets + intent keywords
  - `src/core.ts` — `makeCore` (paths, settings, state, import/export, lock, diagnose, budget)
  - `src/extension.ts` — the `/scene` command layer and default export
- The pi entry point (`extensions/scenes.ts`) and every previously exported name are still reachable, so existing imports and presets keep working (the facade also re-exports a few internal helpers). All 142 tests pass unchanged (default + zh); CI stays Node 22/24.

### v0.19.7 (2026-12-09)

- **Budget 2.0 — honest numbers**:
  - **CJK-aware estimation** — CJK code points (Han, kana, Hangul, CJK punctuation/fullwidth forms) count as 1 token each, everything else as 1/4. Chinese descriptions were underestimated ~5× by the old `characters ÷ 4` formula; Latin results are unchanged.
  - **Context share and per-turn cost** — status, measure and the switch receipt read `ctx.model.contextWindow` and `ctx.model.cost.input` and show `≈X% of context` and `≈$Y/turn` when available.
  - **`--json`** — `/scene status --json` and `/scene measure [name] --json` emit one JSON payload (stdout in print/RPC/JSON modes, a copyable one-line notification in TUI). Human and JSON output derive from the same payload.
  - **Stale state is safe** — status/measure no longer crash when the active scene was removed from `scenes.json`; they fall back to the common layer and warn.
  - Docs: release version and test count corrected, roadmap ordered, budget section updated.

### v0.19.6 (2026-12-09)

- **Fix: budget estimates now count git-bundle skills** — object-form entries with `skills` globs (the curated presets' main skill source) contributed `~0` to `/scene status` estimates because the estimator only counted scene skill *directories*. It now enumerates `SKILL.md` files matched by the globs inside the cloned bundle, so a 20-skill coding scene no longer estimates as zero.
- **Fix: tool attribution through symlinked stores** — tool source paths resolve through `fs.realpathSync` on both sides, so demo/recorded environments that symlink the npm/git stores attribute correctly.
- **Demo**: storyboard re-record assets — `demo.sh boot` (seed + symlink pre-warm + launch pi in one command), glob semantics fixed for the new estimator.

### v0.19.5 (2026-12-09)

- **Fix: scope-flag parsing no longer corrupts paths containing `-g`** — the `-g` shorthand was stripped with an unanchored regex, so any argument containing `-g` (e.g. a directory named `cmd-gtk7mp`) was silently mangled. `-g` is now recognized only as a whole leading token and `--global` as a whole leading/trailing token; interior text is never touched ([#51](https://github.com/Feng-H/pi-scenes/issues/51)). Surfaced by a CI flake where `mkdtemp` produced a `-g…` suffix on one matrix leg only.

### v0.19.4 (2026-12-09)

- **UI language switch command + unified descriptions**:
  - **`/scene config lang [en|zh]`** — switches every notification, picker, completion and diagnostic at runtime and persists the choice in `scenes.json` (`"lang"`). Precedence: `scenes.json lang` > `PI_SCENES_LANG` > English.
  - **Built-in preset descriptions now render in the active language** — a translation table maps each preset scene's stored description (either language variant) to the active one, so the picker no longer mixes English group labels with Chinese scene descriptions. Custom (user-edited) descriptions are never rewritten.

### v0.19.3 (2026-12-09)

- **Fix: fresh installs no longer get a fake `scenes.json`** — the session-start preset migration now no-ops when no user `scenes.json` exists. Previously a fresh directory (new machine, fresh `PI_SCENES_DIR`, first-ever install) got a migration artifact containing only `code-poteto` written behind its back, which pre-empted the first-run scaffold and broke the minimal path (`/scene init --minimal` → `/scene office` errored with `Scene not found: office (available: code-poteto)`) ([#43](https://github.com/Feng-H/pi-scenes/issues/43)). Upgrade migration for existing users (`coding` → `code-matt-pocock` rename + `code-poteto` injection) is unchanged.

### v0.19.2 (2026-12-08)

- **Grouped `/scene` commands** — the 20 flat subcommands are organized into four namespaces so the first completion list stays short:
  - Level 1 keeps the hot path: `<scene>`, `off`, `status`, `undo`, `help`.
  - `info` → doctor · diff · measure · stats · history
  - `config` → init · presets · migrate · suggest · evolve · update-assets · lock
  - `registry` → search · add
  - `share` → export · import
  - Tab completion: groups complete inline (`info <Tab>` lists only that group; `doc<Tab>` completes to `info doctor`); old flat names keep working as hidden aliases; scene names win over group names.
  - `/scene help` prints the grouped overview.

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
## Earlier releases (v0.1 – v0.7)

Released between 2026-09 and 2026-11: core scene switching, hot reload, status-bar badge, presets with skill whitelists, project-scope switching (asset/activation split), vendored starter assets. See the [git tag list](https://github.com/Feng-H/pi-scenes/tags) for details.
