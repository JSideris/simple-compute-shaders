# Website Specification — Simple Compute Shaders

> **Status:** Spec only. Do **not** build the website from this document in the same pass that authors it. An Operator will orchestrate implementation later against these acceptance criteria.
>
> **Gold standard:** [Gearbox 2D](https://gearboxphysics.com/2d/) (`JSideris/Gearbox2D`) — clean, fast, static multi-page Vite site. **Not** Gearbox 3D’s overbuilt app shell.
>
> **Library source of truth:** `JSideris/simple-compute-shaders` public API on `master` (**0.3.1**) plus the device-injection surface from open **PR #19** / **v0.3.2**. Never invent APIs. If a snippet below disagrees with `src/` + `llms.txt` + `readme.md`, the code wins.

---

## 0. Purpose & Non-Goals

### Purpose

Ship a portable, GitHub-Pages-ready project website that:

1. Communicates the library’s value proposition in one viewport.
2. Documents every public capability with accurate TypeScript / WGSL samples.
3. Showcases interactive WebGPU demos grounded in real classes (`ComputeShader`, `RenderShader2d`, `ShaderTexture`, `PingPongTexturePair`, `submitPasses`, etc.).
4. Publishes reproducible WebGPU benchmarks with honest methodology.
5. Exposes AI-agent docs (`llms.txt` / generated `llms-full.txt`).

### Non-goals

- No React / Vue / Svelte / SPA router framework.
- No Gearbox 3D-style app chrome, account systems, or heavy client state.
- No custom mesh / vertex-pipeline demos (library limitation: `RenderShader2d` is a managed fullscreen quad only).
- No claiming CPU `MAP_READ` / `MAP_WRITE` on user buffers (reads use internal staging).
- Do not implement this site in the same PR as this spec.

---

## 1. Product Positioning

| Field | Value |
|---|---|
| **Package** | `simple-compute-shaders` |
| **npm** | https://www.npmjs.com/package/simple-compute-shaders |
| **GitHub** | https://github.com/JSideris/simple-compute-shaders |
| **Author** | Joshua Sideris |
| **License** | MIT (see repo `LICENSE`, Copyright © 2024 Joshua Sideris) |
| **Current published line** | `0.3.1` on `master` |
| **Device-injection line** | `0.3.2` via PR #19 (`Shader.initialize({ device?, adapter?, presentationFormat?, onDeviceLost? })` + static `Shader.dispose()` / `destroy()` with ownership tracking) |
| **Tagline (homepage)** | Ergonomic WebGPU compute and 2D render shaders — without the boilerplate. |
| **One-sentence value** | Initialize once, bind typed buffers / textures / samplers, write WGSL without declaring bindings, and chain compute→render on the GPU. |

### Audience

1. Web developers prototyping GPU compute or fullscreen fragment effects.
2. Engine authors who inject a shared `GPUDevice` (PR #19).
3. Coding agents consuming `llms.txt` / `readme.vibe.md`.

### Browser requirements (must appear on home + Installation docs)

- WebGPU in a **secure context** (HTTPS or `localhost`).
- Some Linux Chrome setups may need `--enable-features=Vulkan,WebGPU` when WebGPU is software-only.
- Every live canvas must degrade gracefully when `navigator.gpu` is missing (message + docs link; never a blank crash).

---

## 2. Information Architecture

Mirror Gearbox 2D’s page map (minus blog unless Operator opts in later):

| Page | File | Role |
|---|---|---|
| Homepage | `site/index.html` | Brand hero, live demo, install snippet, feature grid, CTAs |
| Documentation | `site/documentation.html` | Hash-routed markdown from `docs/*.md` + `docs/structure.md` |
| Showcase | `site/showcase.html` | Interactive WebGPU examples from `site/examples/` |
| Benchmarks | `site/benchmarks.html` | Live reproducible benches from `site/benchmarks/` |

Primary nav (all pages, same order):

`Home · Docs · Examples · Benchmarks · GitHub · npm`

Footer: MIT license line, GitHub link, npm link, “AI docs: `llms.txt`”.

### Recommended production URL

Prefer GitHub Pages project site:

`https://jsideris.github.io/simple-compute-shaders/`

All asset URLs must work under that subpath **and** under arbitrary reverse-proxy prefixes → Vite `base: './'`.

---

## 3. Repository Layout (target after Operator build)

```
simple-compute-shaders/
├── docs/
│   ├── roadmap/
│   │   └── website-spec.md          # this file
│   ├── structure.md                 # docs sidebar TOC (contract below)
│   ├── introduction.md
│   ├── installation.md
│   ├── initialization.md
│   ├── compute-shaders.md
│   ├── buffers.md
│   ├── render-shaders-2d.md
│   ├── textures-samplers-ping-pong.md
│   ├── offscreen-chaining.md
│   ├── error-diagnostics.md
│   ├── api-reference.md
│   └── ai-agent-docs.md
├── site/
│   ├── index.html
│   ├── documentation.html
│   ├── documentation.ts             # docs loader; owns import.meta.glob (same depth as HTML)
│   ├── showcase.html
│   ├── benchmarks.html
│   ├── home.css / home.ts           # homepage-only
│   ├── styles/
│   │   ├── tokens.css               # design tokens
│   │   ├── shell.css                # shared sidebar chrome
│   │   └── docs-content.css         # markdown typography
│   ├── utils/
│   │   ├── markdown.ts              # MD → HTML renderer only; globs live in documentation.ts
│   │   ├── webgpu-guard.ts          # feature detect + fallback UI
│   │   └── copy-install.ts          # npm install clipboard helper
│   ├── examples/
│   │   ├── example.ts               # Example class (name/key/description/hooks)
│   │   ├── categories/
│   │   │   ├── getting-started.ts
│   │   │   ├── compute.ts
│   │   │   └── render-pipeline.ts
│   │   └── <demo-key>.ts
│   ├── benchmarks/
│   │   ├── scenarios.ts
│   │   └── <scenario>.ts
│   ├── public/
│   │   ├── favicon.svg / favicon.ico
│   │   ├── icon-192.png / icon-512.png / apple-touch-icon.png
│   │   ├── social-card.png          # 1200×630 OG image
│   │   ├── site.webmanifest
│   │   ├── llms.txt                 # short agent overview (synced from root or generated)
│   │   └── llms-full.txt            # generated at site:build from structure.md
│   └── tsconfig.json
├── vite.config.ts                   # repo root; root: 'site', base: './'
├── scripts/
│   ├── generate-llms-txt.js         # concatenates docs listed in structure.md
│   └── vite-plugin-raw-examples.js  # optional: inject example source into panels
└── package.json                     # add "site" / "site:build" scripts
```

Keep the existing `examples/gallery/` Vite app as the **library development gallery**. The website `site/examples/` demos may port patterns from it (Hello Triangle, Game of Life, RPS-9) but live under the MPA shell.

---

## 4. Technical Architecture

### 4.1 Vite multi-page config

Repo-root `vite.config.ts` (Gearbox 2D shape):

```ts
import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
	root: "site",
	base: "./",
	build: {
		rollupOptions: {
			input: {
				main: resolve(__dirname, "site/index.html"),
				showcase: resolve(__dirname, "site/showcase.html"),
				documentation: resolve(__dirname, "site/documentation.html"),
				benchmarks: resolve(__dirname, "site/benchmarks.html"),
			},
		},
		outDir: "../dist/site",
		emptyOutDir: true,
	},
	resolve: {
		alias: {
			// Prefer package source during site development
			"simple-compute-shaders": resolve(__dirname, "src/index.ts"),
		},
	},
	server: {
		open: true,
	},
});
```

### 4.2 package.json scripts (add)

```json
{
  "scripts": {
    "site": "vite",
    "site:build": "node scripts/generate-llms-txt.js && vite build",
    "start": "npm run site"
  }
}
```

Dev dependency: `vite` (match Gearbox 2D’s major line or current stable). Optional: `highlight.js` for docs/showcase code blocks.

### 4.3 Stack constraints

| Allowed | Forbidden |
|---|---|
| Plain HTML entry pages | React / Vue / Svelte / Next |
| TypeScript modules via Vite | Heavy SPA routers |
| CSS with `:root` tokens | CSS-in-JS runtime |
| In-house markdown → HTML | Full MDX toolchain |
| Library via alias / built `dist` | Bundling unrelated engines |

### 4.4 Relative asset paths

- `base: './'` is mandatory.
- No absolute `/assets/...` links in HTML.
- Deep links use hash (`documentation.html#compute-shaders`) or query (`benchmarks.html?scenario=buffer-upload`) so subpath hosting works without server rewrite rules.

---

## 5. Homepage (`index.html`)

### 5.1 First-viewport composition (one job)

Brand-first hero. First viewport contains **only**:

1. Brand / product name (hero-level, not nav-only): **Simple Compute Shaders**
2. One headline (must not overpower the brand)
3. One short supporting sentence
4. One CTA group (`Get started` → docs Installation; `Explore examples` → showcase)
5. One dominant live WebGPU demo canvas (full-bleed / edge-to-edge visual plane behind or as the hero stage — not an inset card)

Suggested copy:

- **Brand:** Simple Compute Shaders
- **Headline:** WebGPU compute and 2D shaders without the ceremony
- **Support:** One `Shader.initialize()`, typed buffers and textures, bindings injected into WGSL, compute→render chaining on the GPU.
- **Install affordance:** `npm i simple-compute-shaders` with copy button (`aria-live` feedback)

### 5.2 Hero demo (live canvas)

**Goal:** Immediate visual proof the library runs WebGPU.

**Recommended hero:** port / adapt **Game of Life** (existing gallery) — compute pass with named bind-group buffer swap + `RenderShader2d` visualization. It exercises real APIs (`ComputeShader`, `StorageBuffer`, `RenderShader2d`, `bindingLayouts` with `group1`/`group2`, `dispatch` / `pass`).

Requirements:

- `await Shader.initialize()` once; dispose resources on page teardown.
- `prefers-reduced-motion: reduce` → do **not** auto-start; show a Start control.
- Non-WebGPU fallback: replace canvas with a short explanation + link to Installation docs. Detect via `typeof navigator !== "undefined" && !!navigator.gpu`.
- Canvas accessible: descriptive `aria-label` (e.g. “Live Game of Life WebGPU demo”).

### 5.3 Below-the-fold sections (in order)

#### Quick start

Minimal accurate snippet (must match library; update for 0.3.2 when PR #19 merges):

```typescript
import { Shader, ComputeShader, StorageBuffer } from "simple-compute-shaders";

await Shader.initialize();

const buf = new StorageBuffer({
	dataType: "array<f32>",
	size: 64,
	canCopyDst: true,
	canCopySrc: true,
});

const cs = new ComputeShader({
	code: `@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	data[id.x] = data[id.x] + 1.0;
}`,
	workgroupCount: [1, 1],
	workgroupSize: [64, 1, 1], // match @workgroup_size(64)
	bindingLayouts: [{
		default: [{ type: "storage", name: "data", binding: buf }],
	}],
});

buf.write(new Float32Array(64));
cs.dispatch();
const out = await buf.read();
```

Link: “Full documentation →”.

#### Feature grid

Eight tiles max. Each: title + one sentence + deep link into docs. **Only real capabilities:**

| Feature | Docs target | Grounded in |
|---|---|---|
| Compute shaders | `#compute-shaders` | `ComputeShader`, `dispatch`, `dispatchFor`, `encodePass` |
| 2D render shaders | `#render-shaders-2d` | `RenderShader2d`, fullscreen quad, blend presets |
| Typed buffers & structs | `#buffers` | `StorageBuffer` / `UniformBuffer` / `IndirectBuffer`, `dataType: "struct"` |
| Real GPUTextures & samplers | `#textures-samplers-ping-pong` | `ShaderTexture`, `ShaderSampler` |
| Texture ping-pong | `#textures-samplers-ping-pong` | `PingPongTexturePair`, `swapAndBind` |
| Offscreen render targets | `#offscreen-chaining` | `target` / `pass({ target })` |
| Compute→render chaining | `#offscreen-chaining` | `submitPasses`, `encodePass` (no CPU round-trip) |
| Device injection & lifecycle | `#initialization` | `Shader.initialize` options, `onDeviceLost`, `dispose` / `destroy` (incl. PR #19 static dispose) |

#### Secondary CTA band

“Ready to build?” + install line + buttons to Docs / Examples / npm / GitHub.

No stats strips, no card-heavy marketing clutter in the hero. Feature tiles below the fold may use light surface separation only when it aids scanning — prefer open sections over bordered card grids when equivalent clarity is possible.

---

## 6. Documentation

### 6.1 Shell (`documentation.html`)

Match Gearbox 2D docs UX:

- Collapsible left sidebar from `docs/structure.md`
- Main content pane with markdown HTML
- Hash routing: `#introduction` → `introduction.md`
- Default hash = first page in structure
- Code highlighting on `pre code`
- Mobile: sidebar collapses ≤768px
- Rewrite relative `.md` links in content to `#slug`

Loader contract. `import.meta.glob` paths are **relative to the importing file**, not the Vite `site/` root. Put the loader in **`site/documentation.ts`** (same directory depth as `site/documentation.html`). `documentation.html` only loads that module (`<script type="module" src="./documentation.ts">`). From `site/documentation.ts`, `../docs/` resolves to **repo-root** `docs/`:

```ts
// site/documentation.ts — owns the globs. Vite root: 'site' does not rewrite these paths.
const structureModules = import.meta.glob("../docs/structure.md", { query: "?raw", eager: true });
const docModules = import.meta.glob("../docs/*.md", { query: "?raw", eager: true });
```

Gearbox2D happens to inline the same `../docs/` globs in `site/documentation.html`. That works only because the HTML file sits directly under `site/`. This spec requires the TS module so operators do not put globs in `site/utils/` or other nested paths.

`site/utils/markdown.ts` is the MD→HTML renderer only. It must **not** own these globs: from `site/utils/`, `"../docs/*.md"` resolves to `site/docs/*.md`, not repo `docs/*.md`. If a nested module must glob, use paths that still land on repo `docs/` (e.g. `"../../docs/*.md"` from `site/utils/`).

Parse `structure.md`:

- `## Category` → sidebar section
- `- \`file.md\`: Title` → page entry

### 6.2 `docs/structure.md` (required corpus)

Operator must create this file and every listed page. Exact sidebar contract:

```markdown
# Documentation Structure: Simple Compute Shaders

## Getting Started
- `introduction.md`: Introduction
- `installation.md`: Installation & Browser Support
- `initialization.md`: Initialization & Device Lifecycle

## Core Pipelines
- `compute-shaders.md`: Compute Shaders
- `buffers.md`: Buffers & Struct Serialization
- `render-shaders-2d.md`: 2D Render Shaders

## GPU Resources & Pipelines
- `textures-samplers-ping-pong.md`: Textures, Samplers & Ping-Pong
- `offscreen-chaining.md`: Offscreen Render Targets & Compute-to-Render Chaining

## Diagnostics & Reference
- `error-diagnostics.md`: Error Diagnostics & Labels
- `api-reference.md`: API Reference
- `ai-agent-docs.md`: AI-Agent Docs (`llms.txt`)
```

### 6.3 Page content requirements (accuracy)

Each page must use **only** exported symbols from `src/index.ts`. Key facts Operator must encode:

#### `introduction.md`

- Overview from README: WebGPU wrapper for compute + simple 2D fragment pipelines; bindings injected; beginners + prototypers.
- Feature list matching README “Features”.
- Limitations: no custom vertex/mesh pipelines; no user `MAP_READ`/`MAP_WRITE`; entry points default to `main` but are overridable.
- Links to Showcase / Examples gallery / npm / WGSL-Plus.

#### `installation.md`

```bash
npm i simple-compute-shaders
```

- Secure-context WebGPU requirement.
- Linux Chrome flag note.
- Package entry points: CJS `dist/cjs`, ESM `dist/esnext`, types `dist/esnext/index.d.ts`.
- Peer reality: depends on `@webgpu/types`.
- Optional: `npm run examples` for the existing gallery.

#### `initialization.md`

Document **both** lines clearly:

**Zero-arg / request path (0.3.1+):**

```typescript
await Shader.initialize();
await Shader.initialize({
	adapterOptions: { powerPreference: "high-performance" },
	deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
});
await Shader.initialize({ device: existingDevice }); // master already supports BYO device
```

**PR #19 / v0.3.2 injection surface (must be documented; gate version callouts if 0.3.2 not yet on npm):**

```typescript
await Shader.initialize({
	device: existingDevice,
	adapter: existingAdapter,
	presentationFormat: navigator.gpu.getPreferredCanvasFormat(),
	onDeviceLost: (info) => console.error("device lost", info.message),
});
```

Also document:

| API | Behavior |
|---|---|
| `Shader.getDevice(options?)` | Alias for `initialize` |
| `Shader.isInitialized` | Boolean |
| `Shader.device` / `Shader.adapter` / `Shader.presentationFormat` | Static cached WebGPU objects. **0.3.1:** default path assigns all three via `requestAdapter` / `requestDevice`. `initialize({ device })` sets `device` and `presentationFormat` only — it does **not** assign `Shader.adapter` (adapter is left unset). **0.3.2 / PR #19:** optional injected `adapter` may be stored with a BYO device; an injected adapter without `device` is used for `requestDevice`. Do not tell readers `Shader.adapter` is always defined after init. |
| `Shader.onDeviceLost(listener)` | Returns unsubscribe; same channel as `options.onDeviceLost` (0.3.2) |
| Instance `dispose()` / `destroy()` | Releases shader-owned GPU resources; does **not** dispose caller bindings; does **not** destroy shared device |
| Static `Shader.dispose()` / `Shader.destroy()` **(0.3.2)** | Clears shared cache; destroys device **only** if library-owned; **never** destroys injected caller-owned devices; device-lost handling **never** calls `device.destroy()` |
| Re-init rules | Re-entry returns same device; different `device` while initialized throws; after loss or static dispose, call `initialize` again and recreate resources |

#### `compute-shaders.md`

- `ComputeShaderProps`: `code`, `bindingLayouts`, `workgroupCount` (**workgroups**, not pixels), `workgroupSize` (bare `N` → `[N,N,N]`; use `[64,1,1]` to match `@workgroup_size(64)`), `entryPoint`, `defines`, `constants`, builtin uniform toggles/names, `label`.
- Methods: `dispatch`, `dispatchFor`, `encodePass`, `encodePassFor`, `calcWorkgroups`.
- Binding types for buffers: `"storage"` (read-write), `"read-only-storage"`, `"uniform"`. Game of Life / RPS-9 gallery render shaders bind compute results as `read-only-storage`.
- `ComputePassOptions.bindGroups` for named-group selection (Game of Life / RPS-9 dispatch `bindGroups: { 0: "group1" | "group2" }`).
- Instance `setBinding(name, resource, { layoutIndex?, group? })` and `swapBindings(nameA, nameB, { layoutIndex?, group? })` rebuild bind groups in place without recreating the pipeline (README buffer/group swapping).
- Helpers: `calcWorkgroups`, `dispatchSize`, `normalizeWorkgroupSize`.
- Built-ins injected (do not declare): `execution_count`, `time`.
- Named-group ping-pong buffer pattern (Game of Life). Render pass uses `"read-only-storage"` for the current state buffer.

#### `buffers.md`

- Classes: `ShaderBuffer`, `StorageBuffer`, `UniformBuffer`, `IndirectBuffer`.
- `dataType` families: primitives, `atomic<>`, `vecN<>`, `matCxR<>`, `array<>`, `"struct"` + `structName`/`fields`/`size`.
- `canCopyDst` required for `write` / `writeEncoded`; `canCopySrc` for `read`.
- Offsets/lengths in **elements** (struct indices for AoS).
- `write` sync; `read` async; `writeEncoded` for multi-pass encoder ordering.
- Staging reuse is internal — do not document fake public staging APIs.
- Document `bool` host mapping: WGSL `bool` is not host-shareable in uniform/storage buffers; the library maps `bool` to a 4-byte `u32` (0/1) for JS ↔ GPU transfers. Source of truth is `src/shader-buffer.ts` JSDoc (`BufferProps` / type mapping) and buffer tests — `readme.md` only lists `bool` as a `dataType` and does not describe the host mapping.

#### `render-shaders-2d.md`

- Fullscreen-quad fragment pipelines only.
- Props: `canvas` / `target` / `targetFormat` (at least one required), `blend` (`BlendPreset` or raw `GPUBlendState`), `writeMask`, `vertexEntryPoint`, `fragmentEntryPoint`, `sizeBufferStyle` (`"floats"` | `"vector"` | `"none"`).
- Built-ins: `canvas_width`/`canvas_height` or `canvas_size`.
- Methods: `pass`, `encodePass`, `setTarget`.
- `RenderPassOptions`: `bindGroups`, `target`, `clearValue`/`clearColor`, `loadOp`, `storeOp`, `view`, `mipLevel`, `baseArrayLayer`.
- Blend presets: `"none" | "alpha" | "additive" | "multiply" | "premultiplied-alpha"`.

#### `textures-samplers-ping-pong.md`

- `ShaderTexture` dual-usage (`storageAccess` / `sampledAs`), `write`, `createRenderView`, `canRenderAttachment`.
- Binding types: `write-only-texture` | `read-only-texture` | `read-write-texture` | `var` (sampled + samplers).
- `ShaderSampler` filter/wrap/`compare`; bind with `type: "var"`.
- `PingPongTexturePair`: `read`/`write`, `swap`, `bind`, `swapAndBind(shader, readName, writeName)`.

#### `offscreen-chaining.md`

```typescript
import { submitPasses } from "simple-compute-shaders";

await compute.ready;
await render.ready;

submitPasses((encoder) => {
	compute.encodePass(encoder);
	render.encodePass(encoder, { loadOp: "load" });
});
```

Also cover: `recordPasses` + `releasePassRecording`, `ShaderCommandBatch`, offscreen `new RenderShader2d({ target })`, per-pass `pass({ target, mipLevel })`. Emphasize **await `ready` before `encodePass*`**.

#### `error-diagnostics.md`

- `ShaderCompilationError` / `ShaderValidationError`
- `label` on shaders/resources for GPU debug tools
- `countPreludeLines`, `mapShaderLine`, `formatCompilationMessage` (prelude vs user line mapping)
- `shader.ready` rejection behavior

#### `api-reference.md`

Compact tables of every **public** export from `src/index.ts` (classes, functions, types), including `Shader.setBinding` / `Shader.swapBindings` and `BindingType` values such as `"read-only-storage"`. No private/`@internal` test helpers (`resetForTests`, `ownsDeviceForTests`, etc.).

#### `ai-agent-docs.md`

- Explain root `llms.txt` and `readme.vibe.md`.
- Site serves `llms.txt` + generated `llms-full.txt`.
- Homepage / docs should include `<link rel="llms" href="./llms.txt" />`.
- Point agents at structure.md-backed full corpus.

---

## 7. Examples / Showcase

### 7.1 Shell (`showcase.html`)

Gearbox-like layout:

- Sidebar categories + example list
- Main stage: canvas + metrics (FPS / dispatch size / particle count as relevant)
- Description (markdown)
- Collapsible code panels: Setup / Init / Tick (raw source via Vite plugin or static strings)
- Hash deep links: `showcase.html#game-of-life`
- WebGPU guard + reduced-motion Start gate

### 7.2 Example module contract

```ts
export type ExampleHooks = {
	name: string;
	key: string; // URL hash
	description: string; // markdown
	onInit: (canvas: HTMLCanvasElement) => Promise<void> | void;
	onFrame?: (dt: number) => void;
	onCleanup?: () => void;
};
```

Always `dispose()` owned shaders/buffers/textures/samplers in `onCleanup`. After device loss, show recovery UI that re-runs init following `Shader.onDeviceLost` + fresh `Shader.initialize()`.

### 7.3 Required demos (grounded in real APIs)

Port / extend from `examples/gallery` where noted. Categories:

#### Getting Started

| Key | Title | APIs exercised |
|---|---|---|
| `hello-triangle` | Hello Triangle | `Shader.initialize`, `RenderShader2d`, `UniformBuffer`, `pass`, time/execution builtins |
| `game-of-life` | Game of Life | `ComputeShader` + `RenderShader2d`, `StorageBuffer`, named `bindingLayouts` groups, bind-group swap |

#### Compute

| Key | Title | APIs exercised |
|---|---|---|
| `vector-particles` | Parallel vector / particle integrate | `StorageBuffer` with `dataType: "struct"` + fields (`position`, `velocity`), `dispatchFor` / `workgroupSize`, optional `RenderShader2d` point-as-fullscreen visualization **or** density field — must not invent mesh APIs |
| `rps-9` | RPS-9 cellular automaton | Large-grid compute + render (gallery port) |

#### Render pipeline

| Key | Title | APIs exercised |
|---|---|---|
| `reaction-diffusion` | Texture ping-pong reaction-diffusion | `PingPongTexturePair`, `ShaderSampler`, `swapAndBind`, compute storage write + sampled read, `RenderShader2d` present |
| `offscreen-post` | Offscreen post-process | `ShaderTexture` with `canRenderAttachment`, `RenderShader2d({ target })`, second pass samples target via `var` + sampler onto canvas |
| `compute-to-render` | Zero-copy compute→render chain | `submitPasses((e) => { compute.encodePass(e); render.encodePass(e); })` after `await ready` |

Optional stretch (only if time): boids using struct arrays + compute→render chaining — still fullscreen/data visualization only.

### 7.4 Code panel honesty

Displayed code must be the code that runs (raw extract or shared module). No pseudocode that calls non-existent methods.

---

## 8. Benchmarks

### 8.1 Shell (`benchmarks.html`)

- Scenario sidebar with `help` methodology text (`role="tooltip"` / accessible description)
- Run / stop controls; warm-up + measured iterations
- Chart (lightweight Canvas/SVG or Chart.js) of metric over time or bar of medians
- CSV export with headers documenting units, iteration count, warm-up, browser, GPU/adapter name when available
- URL state: `?scenario=buffer-upload`
- Hard requirement callout: **WebGPU required**; show fallback if unavailable

### 8.2 Scenario contract

```ts
export type BenchScenario = {
	id: string;
	name: string;
	help: string; // methodology shown in UI
	setup: () => Promise<void>;
	runIteration: () => Promise<number>; // returns primary metric (ms unless noted)
	teardown: () => void;
	unit: "ms" | "GB/s" | "dispatch/s";
	lowerIsBetter: boolean;
};
```

Prefer `measurePass` from the library for CPU-visible GPU completion time (`onSubmittedWorkDone`). Optional: `createTimestampProfiler` **only** when `initialize({ deviceDescriptor: { requiredFeatures: ["timestamp-query"] } })` succeeds — otherwise skip GPU timestamps and state that clearly.

### 8.3 Required scenarios (concrete & reproducible)

| ID | Name | What it measures | Methodology notes |
|---|---|---|---|
| `buffer-upload` | Buffer upload & staging reuse | Median ms for `StorageBuffer.write` of fixed N floats (e.g. 4–16 MiB) over K iterations after W warm-ups | Document N, K, W; note `canCopyDst`; same buffer reused |
| `buffer-readback` | Buffer readback | Median ms for `await buffer.read()` on same sizes | Emphasize internal staging copy (not MAP_READ) |
| `compute-dispatch` | Compute dispatch throughput | `dispatchFor` over element counts (e.g. 1M–16M) with trivial kernel; report ms and derived elements/s | Match `workgroupSize` to `@workgroup_size` |
| `compute-to-render-chain` | Zero-copy compute→render vs CPU round-trip | **A:** `submitPasses` compute+render encode in one submit. **B:** `dispatch` → `await read` → CPU touch → `write` → `pass`. Report both medians | Same resolution/workload; rendering cost included or excluded — pick one and disclose |
| `texture-ping-pong` | Texture ping-pong frame time | `PingPongTexturePair` + compute write + present; median frame ms over fixed frames | Fixed width/height (e.g. 1024² or 1920×1080); disclose warm-up frames |

### 8.4 Honesty rules

- State browser, OS, adapter (`adapter.info` when available), library version, date.
- Median of ≥5 measured runs after warm-up; show raw option via CSV.
- Never imply WASM/CPU physics comparisons (that’s Gearbox). This site benches **WebGPU wrapper overhead / GPU patterns**.
- Homepage may show a **static snapshot** JSON later (`public/measurements.json`) with the same disclosure style as Gearbox’s methodology footnote — optional for v1; live benches are required.

---

## 9. Licensing, Attribution & Project Metadata

| Item | Source | Site treatment |
|---|---|---|
| License text | `LICENSE` (MIT) | Footer “MIT License”; optional `/` note linking to raw LICENSE on GitHub |
| Copyright | © 2024 Joshua Sideris | Footer |
| Package name / version | `package.json` | Docs + footer; display `0.3.1` until 0.3.2 publishes, then bump |
| Description | `package.json` `description` | meta description / intro paraphrase OK |
| Repository | `package.json` `repository.url` | Nav + footer |
| Keywords | `package.json` `keywords` | Optional SEO keywords meta (don’t keyword-stuff visible UI) |
| Author | Joshua Sideris | About blurb / footer |
| Related | [wgsl-plus](https://www.npmjs.com/package/wgsl-plus) | Docs See Also |
| Agent docs | `llms.txt`, `readme.vibe.md` | Docs page + `public/` copies |

Do **not** claim trademarks or Gearbox affiliation on this site beyond “same author / similar static site architecture” in internal specs. User-facing copy stands alone.

---

## 10. Visual Design System

Architecture mirrors Gearbox 2D (tokens + shared shell + page CSS). **Visual identity must be SCS-owned** — do not copy Gearbox cyan/purple/Orbitron/Inter branding.

### 10.1 Direction

Technical, precise, GPU-lab atmosphere:

- Deep graphite base with subtle diagonal grid / soft radial highlight (atmosphere, not flat fill).
- Single sharp accent: electric mint / signal green (compute), with a cool secondary steel highlight — **avoid** purple-indigo gradients, cream+terracotta, and broadsheet newspaper layouts.
- Expressive typography: distinctive display face for brand/headers + readable body + monospace for code (do **not** default to Inter/Roboto/Arial/system-only stacks). Load via `fonts.google.com` or self-host in `site/public/fonts/`.
- Motion: 2–3 intentional motions (hero canvas animation, CTA underline/background shift, sidebar collapse). Respect `prefers-reduced-motion`.

### 10.2 Token sheet (`site/styles/tokens.css`)

Define at minimum:

```css
:root {
	--bg-deep: /* graphite */;
	--bg-surface: /* elevated */;
	--bg-elevated: /* panels */;
	--border: /* low-contrast hairline */;
	--accent: /* signal mint */;
	--accent-2: /* steel */;
	--text: /* primary */;
	--text-muted: /* secondary */;
	--font-display: /* distinctive */;
	--font-body: /* readable */;
	--font-mono: /* code */;
	--space-1: 0.25rem;
	/* … spacing scale … */
	--radius: 6px; /* modest; avoid pill-everything */
	--transition: 180ms cubic-bezier(0.4, 0, 0.2, 1);
	--focus: /* visible focus ring */;
}
```

### 10.3 Shared chrome

`shell.css` provides sidebar layout used by documentation / showcase / benchmarks (Gearbox pattern). Homepage may inline a subset of tokens + `home.css`.

### 10.4 Responsive targets

| Breakpoint | Behavior |
|---|---|
| ≥1080px | Full sidebar + multi-column features |
| ≤768px | Collapsible sidebar; stacked hero; single-column features |
| ≤400px | Readable type ≥16px body; CTAs full-width |

---

## 11. SEO, Social, PWA chrome

Every HTML page:

- Unique `<title>` and `<meta name="description">`
- Open Graph: `og:type`, `og:site_name` (“Simple Compute Shaders”), `og:url`, `og:title`, `og:description`, `og:image` (`./social-card.png`, 1200×630), `og:image:alt`
- Twitter: `twitter:card=summary_large_image` (+ title/description/image)
- Favicon stack + `apple-touch-icon` + `site.webmanifest`
- `<link rel="llms" href="./llms.txt" />` on homepage (and docs shell if practical)
- `lang="en"`

Suggested titles:

| Page | Title |
|---|---|
| Home | Simple Compute Shaders — Ergonomic WebGPU Compute & 2D Shaders |
| Docs | Documentation — Simple Compute Shaders |
| Showcase | Examples — Simple Compute Shaders |
| Benchmarks | Benchmarks — Simple Compute Shaders |

---

## 12. Accessibility

- Landmark `header` / `nav` / `main` / `footer` with labels where multiple navs exist.
- Visible `:focus-visible` rings using `--focus`.
- Toggle controls use `aria-pressed`; tooltips `role="tooltip"` + `aria-describedby`.
- Canvas demos: `aria-label`; decorative logos `aria-hidden="true"`.
- Copy-to-clipboard: `aria-live="polite"`.
- Do not autoplay heavy demos when `prefers-reduced-motion: reduce`.
- Color contrast ≥ WCAG AA for text/accent on backgrounds.
- Keyboard: sidebar links, example list, bench Run/Stop reachable without pointer.

---

## 13. Hosting / CI/CD

### 13.1 GitHub Pages

Deploy `dist/site` to `gh-pages` (or Actions `peaceiris` / `JamesIves` style upload). Include `dist/site/.nojekyll`.

### 13.2 Workflow shape

Extend or add alongside existing `.github/workflows/ci.yml`:

```yaml
name: Site

on:
  push:
    branches: [main, master]
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build-site:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run build
      - run: npm run site:build
      - run: touch dist/site/.nojekyll
      - uses: actions/upload-artifact@v4
        with:
          name: site
          path: dist/site

  deploy-site:
    needs: build-site
    if: github.event_name == 'push' && (github.ref == 'refs/heads/master' || github.ref == 'refs/heads/main')
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: site
          path: dist/site
      - name: Deploy to GitHub Pages
        uses: JamesIves/github-pages-deploy-action@v4
        with:
          folder: dist/site
          branch: gh-pages
```

Rules:

- Workflow-level and PR/`build-site` permissions stay `contents: read` (current `.github/workflows/ci.yml` requests no write). Only the default-branch-push `deploy-site` job gets `contents: write`.
- Push triggers include both `main` and `master`, matching `.github/workflows/ci.yml`. Deploy when the pushed ref is `refs/heads/master` **or** `refs/heads/main`.
- `deploy-site` must `actions/checkout` before `JamesIves/github-pages-deploy-action`; the action needs a git workspace to push `gh-pages`. Downloading the site artifact is not a substitute for checkout.
- PRs **build** the site but **do not** deploy and must not receive a write token.
- Library unit tests remain required; site build failure fails CI once site lands.
- Until the site is implemented, this workflow section stays inactive (spec only).
- Alternative acceptable shape: a single job whose `permissions: contents: write` is **job-scoped** and whose deploy step is gated to `main`/`master` push — still never grant write at workflow level for `pull_request`. That single job still needs checkout before deploy.

### 13.3 `llms` generation

`scripts/generate-llms-txt.js`:

1. Write short `site/public/llms.txt` (or copy/adapt root `llms.txt` with site URLs).
2. Build `site/public/llms-full.txt` by concatenating README + every markdown file listed in `docs/structure.md` (in order).

---

## 14. API Accuracy Checklist (Operator must verify before merge)

Before marking the site done, spot-check against `src/index.ts` + PR #19:

- [ ] `InitializeOptions` fields documented match shipped version (`adapterOptions`, `deviceDescriptor`, `device`; plus `adapter`, `presentationFormat`, `onDeviceLost` when 0.3.2 is the documented target).
- [ ] Property name is `bindingLayouts` (not legacy names).
- [ ] `workgroupCount` described as workgroups; `workgroupSize` normalization documented.
- [ ] No demos call non-exported APIs.
- [ ] `submitPasses` / `encodePass` snippets `await` `ready`.
- [ ] Ping-pong uses `PingPongTexturePair` or named bind groups — not invented helpers.
- [ ] Compute docs mention `setBinding`, `swapBindings`, and `"read-only-storage"` (gallery Game of Life / RPS-9).
- [ ] Buffer docs document `bool` → host `u32` 0/1 from `src/shader-buffer.ts`, not from README.
- [ ] Static vs instance `dispose` ownership rules correct for the documented version.
- [ ] Limitations section states fullscreen-quad-only rendering and staging-based reads.

---

## 15. Acceptance Criteria

Operator’s implementation PR is **done** when all of the following hold:

### Architecture

1. Vite MPA with `root: 'site'`, `base: './'`, four HTML inputs, `outDir: dist/site`.
2. `npm run site` serves locally; `npm run site:build` produces a fully static tree with relative assets.
3. Site loads correctly from a subpath (e.g. `/simple-compute-shaders/`).

### Homepage

4. Brand-first hero with one headline, one support sentence, one CTA group, one live WebGPU demo (or explicit fallback).
5. Install snippet + feature grid linking to real docs anchors.
6. Reduced-motion and non-WebGPU paths verified manually.

### Documentation

7. `docs/structure.md` drives the sidebar; all listed pages exist and render via hash routes. Loader `import.meta.glob` lives in `site/documentation.ts` (loaded by `documentation.html`) and resolves to repo `docs/*.md`.
8. Initialization docs cover zero-arg init, BYO device, 0.3.1 `Shader.adapter` unset on BYO `device`, and PR #19 fields / static dispose with version callouts as needed.
9. API Reference lists only public exports (`setBinding`, `swapBindings`, `read-only-storage`, `bool`→`u32` mapping); samples compile against the library typings.

### Showcase

10. At least the required demos in §7.3 run on a WebGPU browser; cleanup on example switch; hash deep links work.
11. Code panels show real source.

### Benchmarks

12. All five scenarios in §8.3 run, expose methodology text, and export CSV.
13. Chaining scenario reports both zero-copy and CPU round-trip paths.

### Quality bar

14. Unique SEO/OG tags per page; social card present; favicons + manifest.
15. `llms.txt` and generated `llms-full.txt` in build output; homepage `rel="llms"`.
16. AA contrast; keyboard navigation; `aria-*` patterns in §12.
17. CI builds site on PR with `contents: read`; deploys to Pages only from `main` or `master` pushes, with write scoped to the deploy job after `actions/checkout`.
18. Footer/metadata match MIT license, author, GitHub, npm.
19. No SPA framework dependencies added for the site.
20. Manual pass on Chrome (WebGPU) + one non-WebGPU path (fallback UI).

---

## 16. Implementation Phases (for Operator)

1. **Scaffold** — Vite MPA, tokens, shell CSS, empty HTML pages, CI build (no deploy until green).
2. **Docs pipeline** — `structure.md` + stub pages → markdown renderer → fill pages from README/`llms.txt`/`src`.
3. **Homepage** — hero + Game of Life (or Hello Triangle) demo + feature grid.
4. **Showcase** — port gallery demos + add ping-pong / offscreen / chaining examples.
5. **Benchmarks** — five scenarios + charts + CSV.
6. **Polish** — OG image, llms generation, a11y pass, Pages deploy, version bump notes for 0.3.2.

---

## 17. Reference Links

| Resource | URL / path |
|---|---|
| Gold-standard site | https://gearboxphysics.com/2d/ |
| Gold-standard repo | https://github.com/JSideris/Gearbox2D (`site/`, `docs/structure.md`, root `vite.config.ts`) |
| This library | https://github.com/JSideris/simple-compute-shaders |
| npm | https://www.npmjs.com/package/simple-compute-shaders |
| PR #19 (device injection / 0.3.2) | https://github.com/JSideris/simple-compute-shaders/pull/19 |
| Agent digest | `/llms.txt` |
| Agent cheat sheet | `/readme.vibe.md` |
| Human README | `/readme.md` |
| Existing demos | `/examples/gallery` |

---

## 18. Spec maintenance

When public API changes land:

1. Update docs markdown and showcase/bench snippets in the same release PR when possible.
2. Regenerate `llms-full.txt` via `site:build`.
3. Bump displayed version strings to match `package.json`.
4. Keep this roadmap spec’s API claims in sync or mark superseded sections explicitly.
