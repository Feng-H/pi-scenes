# Roadmap

Public roadmap for pi-scenes. Shipped milestones first, then candidate directions.

- **Current release:** v0.21.5 — see [CHANGELOG.md](CHANGELOG.md)
- **Cadence:** 0.x semver — minor bumps may change behavior, patches do not
- **Proposing work:** open a [feature request](https://github.com/Feng-H/pi-scenes/issues/new?template=feature_request.md); preset submissions use the [preset template](https://github.com/Feng-H/pi-scenes/issues/new?template=preset_submission.md)

## Shipped

### v0.16 — Trustworthy

Correctness before surface: package identity by domain (git `host/owner/repo`, npm `scope/name`, local absolute path), transactional settings/state writes with rollback + error log, `/scene doctor`, `/scene diff`, runtime tool attribution, CI (Node 22/24) with an offline + online preset health check.

### v0.17 — Portable

Scenes as code: project-level `scenes.json` overlay (relative paths resolve against `.pi`), `/scene export` (json / dir / claude) and `/scene import` (file / dir / URL), `scenes.lock` with doctor drift detection, `/scene presets` safe merge, `/scene init --minimal|--project`, and a `scenes.schema.json` for editors.

### v0.18 — Visible

Approximate token budget per scene (skills / prompts / tools + package weight), `/scene measure`, switch receipts with token/tool deltas, `/scene history` + `/scene undo`, and `/scene stats` as a scrollable TUI panel.

### v0.19.0 — Team-ready

English-first runtime with `PI_SCENES_LANG=zh`, MCP `${ENV}` placeholders + plaintext-secret warnings, CONTRIBUTING + issue/PR templates + preset submission spec, static docs site on GitHub Pages, npm `engines`/`funding`/`homepage`.

### v0.19.1 — Ecosystem

`/scene search` over community registries, `/scene add owner/repo` (shallow clone → full import pipeline), experimental `install: "project"` per-scene local extension install, demo kit (`docs/demo/`), and the [`pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) registry repository.

### v0.19.2 — Grouped commands

Level-1 `/scene` stays short: `<scene>`, `off`, `status`, `undo`, `help`; the rest move into `info` / `config` / `registry` / `share` namespaces. Old flat names keep working as hidden aliases; Tab completion guides them to their new location; scene names win over group names.

### v0.19.3 — Migration guard

The session-start preset migration is now a no-op on fresh installs (no user `scenes.json`): it used to write a fake `scenes.json` (only `code-poteto`, no `common`) that pre-empted the first-run scaffold and broke `/scene init --minimal` → `/scene office` ([#43](https://github.com/Feng-H/pi-scenes/issues/43)). Upgrade behavior for existing users is unchanged.

### v0.19.4 — Language command

`/scene config lang [en|zh]` switches the UI language at runtime and persists it in `scenes.json`; built-in preset descriptions render in the active language at display time (custom descriptions untouched).

### v0.19.5 — Scope-flag fix

`-g` / `--global` are now parsed as whole tokens only — the old unanchored regex stripped `-g` anywhere in the arguments, silently corrupting paths that contained it (surfaced by a CI `mkdtemp` flake). Leading `-g` and leading/trailing `--global` keep working.

### v0.19.6 — Budget accuracy

Budget estimates now count the `SKILL.md` files matched by git-bundle `skills` globs (the curated presets' main skill source previously estimated as zero), and tool attribution resolves through symlinked stores. The hero demo was re-recorded with honest numbers.

### v0.19.7 — Budget 2.0

CJK-aware token estimation (Chinese descriptions were underestimated ~5×), context-window share and per-turn cost from the active model, and `--json` output for `/scene status` and `/scene measure`.

### v0.20.0 — Architecture split

`extensions/scenes.ts` was 5,662 lines and one 2,800-line closure. It is now a thin pi entry that re-exports `src/`: types, i18n, util, scenes-config, evolve, presets, core and the command layer. Pure refactor — public API, behavior and all 142 tests unchanged.

### v0.20.1 — Windows-safe spawns

`pi` / `npm` install flows now resolve the Windows `.cmd` shims through `cmd.exe`, so `/scene add` and project-local installs work on Windows. CI covers `ubuntu-latest` + `windows-latest` on Node 22/24. Termux remains untested (Linux/ARM, no platform branch).

### v0.20.2 — Discovery

`/scene search` is now an interactive two-pane picker in TUI mode (filter, preview, installed state, install in place) with the text and `--json` paths preserved. One `searchPayload()` feeds all three surfaces. `/scene registry validate` adds offline schema checks and opt-in `--remote` reachability, so a broken community index is caught before install. Registry CI in the companion repo ([`validate.yml`](https://github.com/Feng-H/pi-scenes-presets/blob/main/.github/workflows/validate.yml)) runs the same rules on every PR.

### v0.20.3 — Trusted publishing

Releases now publish to npm from GitHub Actions via Trusted Publishing (OIDC): pushing a `vX.Y.Z` tag that matches `package.json` runs `.github/workflows/publish.yml`, which tests first and then publishes with provenance — no stored npm token, no interactive WebAuthn login. No runtime or scene behavior changes; the published tarball differs from v0.20.2 only in version metadata.

### v0.21.0 — Pure pi-agent

`/scene off` now returns to a pristine pi-agent: the active scene and the common layer are both fully unloaded (only the pi-scenes kernel entry remains, so `/scene` stays available to switch back in), instead of stopping at the common layer. `/scene off --common` preserves the legacy common-only behavior. Status payloads report `mode: scene | common | pristine`, the picker lists both off states, and undo understands pristine landings.

### v0.21.1 — Pristine hold

Fix: applying evolution proposals (confirm-first or auto) while pristine no longer writes the common layer back or clears the pristine flag; proposals still persist to `scenes.json`.

### v0.21.2 — Zero-prompt first run

First `/scene` run with no `scenes.json` now auto-scaffolds the template and continues with the typed command instead of intercepting it behind a confirm dialog: install, then switch, in one step.

### v0.21.3 — Colon command set

Public syntax is unified on hierarchical colon commands (`/scene:info:doctor`, `/scene:<scene>`): subcommands and scene names are registered as real commands, so RPC hosts (T3 Code) complete after `/scene:` from the command list alone. Space-argument completion is removed; bare `/scene` still opens the picker. (Implements #77.)

### v0.21.4 — One off command

Removed the duplicate `/scene:pristine` alias (#79): `/scene:off` is the single way back to a pristine pi-agent (with `--common` for the legacy mode).

### v0.21.5 — Streamlined commands

Removed duplicate/overlapping commands (#80): group-entry list commands, the `none` alias, `info:history` (covered by stats), and `config:update-assets` (folded into `config:presets`).

## Current focus

- Adoption: docs site content, community presets in the registry, spreading the word.

## Candidates (not committed)

Ranked by interest; nothing here is scheduled. Open or +1 an issue to influence order.

| Candidate | Why | Risk |
|---|---|---|
| Exact token counting | Replace chars ÷ 4 with a real tokenizer; per-model pricing view | Low |
| Registry popularity | Usage/download signals in `/scene search` ranking | Medium |
| Graduate project install | Promote `install: "project"` from experimental; lockfile integration for local installs | Medium-High |

## Not planned

- 1.0 (staying on 0.x for the foreseeable future)
- A hosted/centralized service, accounts, or telemetry
- General package management (pi already has one)
