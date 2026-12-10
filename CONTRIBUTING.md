# Contributing to pi-scenes

Thanks for helping. This repo is maintainer-led and follows a small, explicit loop: **issue → ticket → test-first change → two-axis review → PR → merge → tag**.

## Development

Requirements: Node 24+ (tests import TypeScript directly; Node 22 works with `NODE_OPTIONS=--experimental-strip-types`).

```bash
git clone https://github.com/Feng-H/pi-scenes
cd pi-scenes

node --test "test/*.test.mjs" # unit + command-layer tests
npm run health                  # offline preset health
npm run health -- --online      # + npm/git reachability and git skill globs
```

Tests isolate through `PI_SCENES_DIR` and `PI_SCENES_PROJECT_DIR`; they never touch your real `~/.pi/agent`.

### Repository layout

```text
extensions/scenes.ts     pi entry: re-exports src/ and the default extension
src/core.ts              makeCore — paths, settings, state, import/export, lock, diagnose, budget
src/extension.ts         /scene command layer + default export
src/search-tui.ts        interactive /scene:registry:search panel
src/types.ts             public types and payload shapes
src/i18n.ts              runtime language state, preset descriptions
src/util.ts              path/identity/glob/env helpers, staged fs writes
src/scenes-config.ts     merge / normalize / denormalize
src/evolve.ts            proposals and application
src/presets.ts           curated presets + intent keywords
assets/                  vendored starter skills, prompt templates, scenes.schema.json
scripts/preset-health.mjs
test/                    node:test suites
site/                    static landing page (GitHub Pages)
docs/                    roadmap, agent config, preset guide
```

## Rules

- **Scenes are package changes.** A scene change updates `src/` (the `extensions/scenes.ts` facade only re-exports), tests, `README.md` (EN) + `README.zh-CN.md` (ZH), `CHANGELOG.md`, and `ROADMAP.md` together, and bumps the version in the same change.
- **Stay on 0.x.** Do not jump to 1.0. Milestones use 0.20, 0.21, and so on.
- **Tests are the runtime authority.** `node --test "test/*.test.mjs"` must pass before a PR is ready.
- **Never amend a pushed commit.** Add a new commit instead.
- **Releases publish via trusted publishing, never locally.** npmjs.com trusts `.github/workflows/publish.yml` (OIDC); no npm token or interactive login exists on any dev machine.

## Issues

Use the templates in `.github/ISSUE_TEMPLATE/`:

- **Bug report** — reproduction, expected/actual, version, environment.
- **Feature request** — problem, proposed behavior, alternatives.
- **Preset submission** — the scene definition and verification checklist.

Maintainers triage with `bug` / `enhancement` plus one of `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.

## Pull requests

Use `.github/PULL_REQUEST_TEMPLATE.md`:

- **Summary** — the smallest visual that makes the change clear.
- **Evidence** — before/after test output or a failing→passing test.
- **Merge Danger** — one-way or two-way door, and blast radius.

Link the issue with `Closes #N`. Keep the diff focused; split unrelated changes.

## Releasing

1. Merge the PR; confirm CI is green on Linux and Windows, Node 22 and 24, with no unexplained failed runs.
2. Bump the version and sync the docs in the same change; commit.
3. Tag `vX.Y.Z` on the release commit (must match `package.json`) and push the tag.
4. GitHub Actions ("Publish to npm") tests first, then publishes to npmjs.com with provenance via trusted publishing (OIDC, no stored token). Watch the run until it is green, then verify `npm view pi-scenes version`.

## Presets

See [`docs/PRESET-GUIDE.md`](docs/PRESET-GUIDE.md) for the scene definition format, curation rules, and the submission checklist.
