## Summary

The smallest visual that makes the change clear: a diff sketch, a call tree, a state flow, or a short file tree.

## Evidence

- **Before:** failing test / old output
- **After:** passing test / new output

```text
$ node --test "test/*.test.mjs"
ℹ tests N
ℹ pass N
ℹ fail 0
```

## Merge Danger

**Door:** one-way or two-way

**Blast Radius:** one word (e.g. low, medium, high) plus the potential ramifications.

## Checklist

- [ ] Tests added/updated (`node --test "test/*.test.mjs"`)
- [ ] `npm run health` passes
- [ ] README + `docs/PRODUCT-ROADMAP.md` updated if behavior changed
- [ ] Version bumped in the same change (0.x)
- [ ] `Closes #N` in this body
