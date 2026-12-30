# AI-Agent Docs (`llms.txt`)

`simple-compute-shaders` ships machine-readable documentation artifacts designed for LLMs, IDE coding assistants, and automated documentation crawlers alongside the interactive website.

## Machine-Readable Documentation Files

| Artifact | Location / URL | Purpose |
|---|---|---|
| Root `llms.txt` | Repository root & npm package (`simple-compute-shaders/llms.txt`) | Concise API overview, minimal compute quick-start snippet, WGSL prelude injection rules, and WGSL-Plus `#binding` syntax. |
| Root `readme.vibe.md` | Repository root & npm package (`simple-compute-shaders/readme.vibe.md`) | Compact, typed cheat sheet optimized for coding-agent context windows. |
| Website [`./llms.txt`](./llms.txt) | `https://jsideris.github.io/simple-compute-shaders/llms.txt` | Short site-level agent index generated from root `llms.txt` plus direct links to the website, `./documentation.html`, and `./llms-full.txt`. |
| Website [`./llms-full.txt`](./llms-full.txt) | `https://jsideris.github.io/simple-compute-shaders/llms-full.txt` | Complete single-file documentation corpus generated during `npm run site:build` by `scripts/generate-llms-txt.js`, concatenating `readme.md` followed by all 11 documentation pages listed in `docs/structure.md` in exact sidebar order. |

Both `llms.txt` and `readme.vibe.md` are listed in `package.json`'s `"files"` array so tools inspecting `node_modules/simple-compute-shaders/` can read them directly offline.

## HTML Discovery Tag

Both the homepage (`site/index.html`) and documentation shell (`site/documentation.html`) include a discovery `<link>` tag in `<head>` pointing to the short index:

```html
<link rel="llms" href="./llms.txt" />
```

Agents that crawl the site can follow `./llms.txt` for a quick summary or fetch `./llms-full.txt` when they need the complete multi-page reference in a single request.

## Keeping the Sidebar & `llms-full.txt` in Sync

`docs/structure.md` is the single source of truth for both:

1. **The documentation sidebar TOC** rendered by the website documentation shell.
2. **The full LLM corpus** emitted by `scripts/generate-llms-txt.js` during `npm run site:build` (`node scripts/generate-llms-txt.js && vite build`).

When `npm run site:build` runs, `scripts/generate-llms-txt.js` parses every `` - `<file>.md`: <Title> `` entry from `docs/structure.md`, verifies that every listed file exists under `docs/` (failing the build with a non-zero exit code if any page is missing), and writes fresh `site/public/llms.txt` and `site/public/llms-full.txt` files before Vite bundles the static site.

## Direct Links

- Short agent index: [`./llms.txt`](./llms.txt)
- Full single-file documentation corpus: [`./llms-full.txt`](./llms-full.txt)

## Next Steps

- Start from the beginning in [Introduction](introduction.md).
- Look up any exported symbol in the [API Reference](api-reference.md).
