# Installation & Browser Support

## Install via npm

Install `simple-compute-shaders` (`v0.3.2`, MIT License):

```bash
npm i simple-compute-shaders
```

## Browser & Environment Requirements

- **WebGPU & secure context**: WebGPU requires a supported browser running in a **secure context** (`https://` or `http://localhost`).
- **Linux Chrome setups**: On some Linux configurations where WebGPU is disabled or falls back to software-only rendering, launch Chrome with:
  ```bash
  google-chrome --enable-features=Vulkan,WebGPU
  ```
- **Feature detection**: Check for `navigator.gpu` before calling `Shader.initialize()` so unsupported environments render a graceful fallback UI instead of throwing an uncaught error:

```typescript
const hasWebGpu = typeof navigator !== "undefined" && !!navigator.gpu;

if (!hasWebGpu) {
	// Render a fallback message with browser/WebGPU setup instructions
	// instead of calling Shader.initialize().
	console.warn("WebGPU is not available in this browser or context.");
}
```

## Package Entry Points & TypeScript Types

`simple-compute-shaders` publishes dual CommonJS and ES Module builds along with TypeScript declarations:

| Format | `package.json` Field | Entry Path |
|---|---|---|
| CommonJS | `main` / `exports["."].require` | `./dist/cjs/index.js` |
| ES Modules | `module` / `exports["."].import` | `./dist/esnext/index.js` |
| TypeScript declarations | `types` / `exports["."].types` | `./dist/esnext/index.d.ts` |

- **WebGPU types included**: `@webgpu/types` (`^0.1.54`) is a direct dependency of the package, and the entry point includes `/// <reference types="@webgpu/types" preserve="true" />` so types like `GPUDevice`, `GPUAdapter`, `GPUTextureFormat`, and `GPUCommandEncoder` are available to TypeScript projects automatically.

## Loading WGSL Shaders

`ComputeShader` and `RenderShader2d` accept WGSL source as a single `string` or a `string[]` (joined with `"\n"`). Common ways to author and load WGSL include:

- **Inline template literals**: Ideal for small shaders and quick prototypes.
- **Modular string arrays**: Pass `code: [commonMathWgsl, mainWgsl]` to compose shared WGSL snippets.
- **Bundler raw imports**: Import `.wgsl` files as strings using Vite `?raw` imports (`import shaderCode from "./sim.wgsl?raw"`) or webpack `asset/source` rules.
- **WGSL-Plus**: Compile linked and obfuscated WGSL with [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus) using quoted `#binding "name"` directives (see [Compute Shaders](compute-shaders.md#wgsl-plus-bindings)).

## Local Development Gallery

If you are working from a local clone of the repository, launch the interactive gallery (`examples/gallery` — Hello Triangle, Game of Life, and RPS-9) with:

```bash
npm run examples
```

## Quick-Start Verification

This minimal example initializes WebGPU, uploads 64 floats, increments each element on the GPU, reads the result back, and disposes the resources:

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
	code: `
		@compute @workgroup_size(64)
		fn main(@builtin(global_invocation_id) id: vec3<u32>) {
			data[id.x] = data[id.x] + 1.0;
		}
	`,
	workgroupCount: [1, 1],
	workgroupSize: [64, 1, 1], // matches @workgroup_size(64)
	bindingLayouts: [
		{
			default: [{ type: "storage", name: "data", binding: buf }],
		},
	],
});

buf.write(new Float32Array(64));
cs.dispatch();

const out = await buf.read();
console.log(out[0]); // 1

cs.dispose();
buf.dispose();
```

## Next Steps

- Learn about device ownership, bring-your-own device injection, and recovery in [Initialization & Device Lifecycle](initialization.md).
- Dive into workgroup sizing, named bind groups, and `defines`/`constants` in [Compute Shaders](compute-shaders.md).
