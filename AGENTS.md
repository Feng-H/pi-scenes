# AGENTS.md

Repo-specific instructions for pi-scenes. The parent `pidev/AGENTS.md` still applies, except its npm publishing rules: releases here go through GitHub Actions trusted publishing (OIDC).

## Design core (non-negotiable)

- **Hot switching** — one `/scene` command swaps the entire workspace (packages, skills, prompt templates, MCP servers) and hot-reloads in the same session; no pi restart, no lost context.
- **A pure pi-agent to come back to** — scenes are additions on top of the user's own pi baseline, never its replacement. `/scene:off` (v0.21 default) returns to a **pristine** pi-agent: the active scene *and* the common layer are fully unloaded; only the pi-scenes kernel entry itself stays (plus whatever the user configured by hand, which scenes never owns), so `/scene` remains available to switch back in. `/scene:off --common` keeps the legacy common-only mode.
- **Nothing scene-scoped loads by default** — a scene's skills, prompt templates and MCP servers are in context only while that scene is active; common resources ride along with any *active scene*, never with pristine. Installed on disk ≠ loaded. Startup loads the last applied settings set; `scenes.json` edits take effect at the next switch (which recomputes the target, installs missing packages with confirmation, applies, then hot-reloads) — prompt templates are the exception, recomputed live at every startup.
- **The user's baseline is sacred** — hand-configured (borrowed) entries are never touched by a switch; pristine means "exactly the pi-agent the user had before scenes", not an empty settings file.

## Agent skills

### Issue tracker

GitHub issues in `Feng-H/pi-scenes`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles map 1:1 to GitHub labels; category uses `bug` / `enhancement`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: optional `GLOSSARY.md` at the root plus `docs/adr/`. See `docs/agents/domain.md`.

## Working agreements

- **Tests are the runtime authority**: `node --test "test/*.test.mjs"` (Node 24+ for TypeScript type-stripping). Tests isolate via `PI_SCENES_DIR` / `PI_SCENES_PROJECT_DIR`; never touch the real `~/.pi/agent`.
- **Scene changes are package changes**: keep `src/` (and the `extensions/scenes.ts` facade), tests, `README.md` (EN), `README.zh-CN.md` (ZH), `CHANGELOG.md`, and `ROADMAP.md` in sync; bump the version in the same change. Internal product strategy lives in `docs/PRODUCT-ROADMAP.md`.
- **Stay on 0.x**: do not jump to 1.0. Product milestones use 0.16–0.21.
- **One payload per surface**: `/scene:registry:search` text, the TUI panel and `--json` all read `searchPayload()`; add fields there, never in one consumer.
- **Never `spawnSync` `pi` / `npm` directly**: on Windows they are `.cmd` shims that `CreateProcess` cannot resolve. Use `spawnSafe` from `src/util.ts` (it routes shims through `cmd.exe`; `git` stays direct).
- **npm releases are published by GitHub Actions, never from a dev machine**: trusted publishing (OIDC) is registered on npmjs.com for `Feng-H/pi-scenes` + `.github/workflows/publish.yml`. To release: bump the version, sync docs, commit, tag `vX.Y.Z` matching `package.json`, push, then watch the Publish run. Never run `npm login` / `npm publish` locally (no TTY for WebAuthn, and no token should exist on dev machines).
- **Never amend a pushed commit**. Add a new commit instead.
