# Preset guide

A preset is a curated scene definition shipped in `src/presets.ts` and scaffolded into `~/.pi/agent/scenes.json`. Presets are the product's opinionated catalog: keep them small, verified, and explainable.

## Scene definition

```jsonc
{
  "description": "One sentence: who this scene is for and what it does.",
  "icon": "🍖",
  "packages": [
    "npm:pi-lens",
    { "source": "git:github.com/owner/repo", "skills": ["skills/engineering/**"] }
  ],
  "skills": ["~/.pi/agent/scenes/<name>/skills"],
  "prompts": ["~/.pi/agent/scenes/<name>/prompts"],
  "mcpServers": {},
  "keywords": ["optional", "intent", "words"]
}
```

| Field | Required | Notes |
|---|---|---|
| `description` | yes | English by default; use the `t(en, zh)` helper for the Chinese variant. |
| `icon` | yes | One emoji; shown in the picker and status badge. |
| `packages` | no | `npm:`, `git:`, or a local path. Prefer npm; use object form for git skill bundles. |
| `skills` | no | Directories or `.md` files. Vendored starters live in `assets/scene-skills/`. |
| `prompts` | no | Workflow templates; vendored starters live in `assets/scene-prompts/`. |
| `mcpServers` | no | Scene-scoped MCP servers. Use `${ENV}` for secrets; never commit plaintext. |
| `keywords` | no | Intent-hint words (weight 2). Keep them specific to this scene. |

## Curation rules

- **Verify existence and positioning.** A package that exists is not automatically a good fit. Check what it actually does and whether it is maintained.
- **Prefer skills over extensions.** Skills are progressively disclosed; extensions inject full tool definitions.
- **Keep the bundle coherent.** A scene should answer one kind of work, not "everything I like".
- **Whitelist git bundles.** Use object-form `skills` globs so the package does not load unfiltered.
- **No plaintext secrets.** MCP values use `${ENV}` placeholders.
- **One icon, one sentence.** The picker is a menu, not documentation.

## Verification checklist

Before opening a preset issue or PR:

- [ ] Every package exists (`npm view <pkg>` or `git ls-remote <url>`).
- [ ] Every git skill glob matches at least one path (`npm run health -- --online`).
- [ ] Vendored skills have `SKILL.md` with `name` and `description` frontmatter.
- [ ] Vendored prompt templates are non-empty and have a description.
- [ ] The scene resolves (`/scene:info:doctor` is clean).
- [ ] Description is English by default and has a Chinese variant.
- [ ] No plaintext secrets in `mcpServers`.

## Validate before you open a PR

Run the same rules locally before opening a PR:

```bash
/scene:registry:validate --remote          # every configured registry
/scene:registry:validate owner/repo#main   # one index
/scene:registry:validate --all --json      # machine-readable
```

Offline rules (always on): `name` matches `^[a-z0-9][a-z0-9-]*$` and is unique, `description` is required (error above 160 chars, warning above 100), `source` is `owner/repo` or `https://…` with no whitespace, `ref`/`path` stay relative and inside the repo, `keywords` is a string array, unknown keys warn. `--remote` additionally runs `git ls-remote --exit-code <source> HEAD` for each unique source.

The companion registry repo runs the same rule set on every PR ([`validate.yml`](https://github.com/Feng-H/pi-scenes-presets/blob/main/.github/workflows/validate.yml)); a failing entry gets a per-issue annotation instead of landing on `main`.

## Submitting

Open a **Preset submission** issue with:

1. Scene name and icon.
2. One-sentence description (English + Chinese).
3. The JSON definition.
4. Why these packages/skills belong together.
5. Verification output (`npm run health -- --online`, `/scene:info:doctor`).

Maintainers may ask you to split, trim, or vendor a starter skill. Presets are curated, not aggregated.
