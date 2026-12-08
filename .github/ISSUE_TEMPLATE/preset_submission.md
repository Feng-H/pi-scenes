---
name: Preset submission
about: Propose a curated scene for the preset catalog
title: "[preset] "
labels: enhancement, needs-triage
---

## Scene

- **Name:**
- **Icon:**
- **Description (English):**
- **Description (Chinese):**

## Definition

```jsonc
{
  "description": "...",
  "icon": "🍖",
  "packages": [],
  "skills": [],
  "prompts": [],
  "mcpServers": {},
  "keywords": []
}
```

## Why these belong together

One paragraph: the kind of work this scene serves and why each package/skill is included.

## Verification

- [ ] Packages exist (`npm view` / `git ls-remote`)
- [ ] Git skill globs match (`npm run health -- --online`)
- [ ] Vendored skills have `SKILL.md` frontmatter
- [ ] Prompt templates are non-empty
- [ ] `/scene doctor` is clean
- [ ] No plaintext secrets in `mcpServers`

Paste the health output.
