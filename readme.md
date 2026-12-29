# Simple Compute Shaders

- [Simple Compute Shaders on Github](https://github.com/JSideris/simple-compute-shaders)
- [Simple Compute Shaders on NPM](https://www.npmjs.com/package/simple-compute-shaders)
- [Follow me on X](https://x.com/joshsideris)

**AI / agent docs:** [llms.txt](./llms.txt) (concise machine-oriented reference) · [readme.vibe.md](./readme.vibe.md) (compact API cheat sheet for coding agents)

# See Also

- [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus) — linking and obfuscation for WGSL.

# Introduction

## Overview

This library is a simplified wrapper around the WebGPU API for compute shaders and simple 2D fragment pipelines. It handles device setup, binding layouts, buffer/texture/sampler wrappers, and common pass patterns so you can focus on WGSL.

## Features

- One-call `Shader.initialize()` for adapter/device (or bring your own device).
- `ComputeShader` and `RenderShader2d` with automatic binding injection.
- `ShaderBuffer` / `ShaderTexture` / `ShaderSampler` wrappers with sane defaults.
- Binding layouts with named groups for buffer/texture swapping.
- Built-in uniforms: `execution_count`, `time`, and render size (`canvas_width` / `canvas_height` or `canvas_size`).
- Workgroup helpers (`dispatchFor`, `calcWorkgroups`), blend presets, defines/constants.
- Offscreen render targets, ping-pong textures, multi-pass encoding (`submitPasses` / `ShaderCommandBatch`).
- Device-loss callbacks and `dispose()` / `destroy()` cleanup.
- Integration with [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus) obfuscated bindings.

## Limitations

- No custom vertex buffers or general mesh pipelines — `RenderShader2d` draws a managed fullscreen quad.
- `GPUBufferUsage.MAP_WRITE` / `MAP_READ` on user buffers are unsupported (reads use internal staging copies).
- Entry points default to `main` but can be overridden (`entryPoint`, `vertexEntryPoint`, `fragmentEntryPoint`).

## Requirements

- A browser (or environment) with WebGPU enabled in a secure context.
- On some Linux setups, launch Chrome with `--enable-features=Vulkan,WebGPU` if WebGPU is software-only.

# Getting Started

## View Examples

```bash
npm run examples
```

Opens the Vite gallery (`examples/gallery`) with Hello Triangle, Game of Life, and RPS-9.

## Installation

```bash
npm i simple-compute-shaders
```

## Basic Usage

1. Install the package. Load WGSL as strings (hard-coded, bundler `asset/source`, or [wgsl-plus](https://www.npmjs.com/package/wgsl-plus)).
2. Write WGSL without declaring bindings — they are injected. Default entry point is `main` (overridable).
3. `await Shader.initialize()` once per app.
4. Create buffers / textures / samplers.
5. Construct `ComputeShader` or `RenderShader2d` with `bindingLayouts` (and `workgroupCount` for compute).
6. Write inputs, then `dispatch()` / `pass()` (or encode into a batch). Use `requestAnimationFrame` for continuous rendering.
7. Call `dispose()` on shaders and GPU resources you own when finished. Optionally subscribe with `Shader.onDeviceLost()`.

## Examples

- **Hello Triangle** — basic `RenderShader2d` usage.
- **Game Of Life** — compute + render with buffer swapping.
- **RPS-9** — 9-way Rock Paper Scissors cellular automaton.

# Usage

## Initialization

```typescript
await Shader.initialize();
// or
await Shader.initialize({
  adapterOptions: { powerPreference: "high-performance" },
  deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
});
// or bring your own device / adapter / presentation format
await Shader.initialize({
  device: existingDevice,
  adapter: existingAdapter,
  presentationFormat: navigator.gpu.getPreferredCanvasFormat(),
  onDeviceLost: (info) => console.error("device lost", info.message),
});

const unsub = Shader.onDeviceLost((info) => {
  console.error("device lost", info.message);
});

// Tear down the shared device cache. Library-owned devices are destroyed;
// caller-owned injected devices are not.
Shader.dispose();
```

`Shader.getDevice()` is an alias for `initialize()`. Calling `initialize()` again after success returns the same device (passing a different `device` throws). An injected `device` is caller-owned: `Shader.dispose()` / `Shader.destroy()` and device-lost handling never call `device.destroy()` on it. `Shader.dispose()` cancels an in-flight `initialize()`, notifies `onDeviceLost` listeners, and releases library-owned devices only. Pass `onDeviceLost` again on a later `initialize()` to replace the previous options callback.

## ShaderBuffer

Abstract base for `StorageBuffer`, `UniformBuffer`, and `IndirectBuffer`.

```typescript
const buffer = new StorageBuffer({
  dataType: "array<f32>",
  size: 1024,          // element count for arrays
  initialValue: data,  // optional
  canCopyDst: true,    // required for write / writeEncoded
  canCopySrc: true,    // required for read
});
```

### BufferProps highlights

- **dataType** — WGSL store type: primitives (`u32`/`f32`/`i32`/`bool`), vectors, matrices, atomics, `array<…>`, or `"struct"`.
- **size** — required for arrays (element count, not bytes).
- **structName** + **fields** — required when `dataType: "struct"`.
- **canCopySrc** / **canCopyDst** / **canQueryResolve** — usage flags.

Textures and samplers are **not** buffer data types — use `ShaderTexture` and `ShaderSampler`.

### Struct buffers

```typescript
const particles = new StorageBuffer({
  dataType: "struct",
  structName: "Particle",
  size: 256,
  fields: [
    { name: "position", dataType: "vec3<f32>" },
    { name: "velocity", dataType: "vec3<f32>" },
  ],
  canCopyDst: true,
  canCopySrc: true,
});
```

### Reading and writing

```typescript
buffer.write(typedArray, offsetElements?);           // sync (queue.writeBuffer)
buffer.writeEncoded(encoder, typedArray, offset?); // encoder-ordered copy for multi-pass
const data = await buffer.read(offsetElements?, lengthElements?);
buffer.dispose(); // or destroy()
```

`write` / `read` offsets and lengths are in **elements** (struct indices for struct buffers), not bytes. `write` is synchronous; only `read` is async.

## ShaderTexture

```typescript
const tex = new ShaderTexture({
  dataType: "texture_2d<f32>",
  width: 512,
  height: 512,
  format: "rgba8unorm",
  canCopyDst: true,
  canRenderAttachment: true, // for RenderShader2d targets
  storageAccess: "write",    // dual-usage: also STORAGE_BINDING
});

tex.write(bytes, { mipLevel: 0 });
const view = tex.createRenderView({ mipLevel: 0 });
tex.dispose();
```

Dual-usage textures support both sampled (`var`) and storage (`write-only-texture` / …) roles for ping-pong. Use `PingPongTexturePair` for an A/B pair helper.

## ShaderSampler

```typescript
const sampler = new ShaderSampler({
  magFilter: "linear",
  minFilter: "linear",
  addressModeU: "clamp-to-edge",
  addressModeV: "clamp-to-edge",
});
// Bind with type: "var" and a matching sampled texture.
```

## PingPongTexturePair

```typescript
import { ComputeShader, PingPongTexturePair, dispatchSize } from "simple-compute-shaders";

const pair = new PingPongTexturePair({
  format: "rgba8unorm",
  width,
  height,
});

// Match WGSL `@workgroup_size(8, 8)`. workgroupCount is workgroups, not pixels:
// ceil(width/8) × ceil(height/8), same pattern as Game of Life (1024 / 16 → 64).
const shader = new ComputeShader({
  code,
  workgroupSize: [8, 8],
  workgroupCount: dispatchSize([width, height], [8, 8]),
  bindingLayouts: [{
    default: [
      { type: "var", name: "src", binding: pair.read },
      { type: "write-only-texture", name: "dst", binding: pair.write },
    ],
  }],
});

for (let i = 0; i < steps; i++) {
  shader.dispatch();
  // Or: shader.dispatchFor(width, height);
  pair.swapAndBind(shader, "src", "dst");
}
```

## ComputeShader

```typescript
const shader = new ComputeShader({
  code: wgsl,                          // @compute fn (default name "main")
  workgroupCount: [32, 1],             // or [x, y, z]
  // Tuple form matches `@workgroup_size(64)` → [64, 1, 1].
  // A bare number N means [N, N, N] (every axis), not 1D.
  workgroupSize: [64, 1, 1],           // for dispatchFor / calcWorkgroups
  entryPoint: "main",                  // optional override
  defines: { WIDTH: 1024 },            // prelude const WIDTH = 1024;
  constants: { /* pipeline overrides */ },
  label: "my-compute",
  bindingLayouts: [{
    default: [
      { binding: buffer, name: "data", type: "storage" },
    ],
  }],
  useExecutionCountBuffer: true,       // injects execution_count: u32
  useTimeBuffer: true,                 // injects time: f32
});

await shader.ready;
shader.dispatch();
shader.dispatchFor(elementCount);      // ceil-div by workgroupSize
shader.dispose();
```

### Workgroup helpers

```typescript
import { calcWorkgroups, dispatchSize, normalizeWorkgroupSize } from "simple-compute-shaders";

shader.calcWorkgroups(1024);           // instance helper
calcWorkgroups(1024, 64);              // -> 16
dispatchSize([1024, 512], [16, 16]); // -> [64, 32, 1]
```

### Example

```typescript
await Shader.initialize();

const dataBuffer = new StorageBuffer({
  dataType: "array<f32>",
  size: 2048,
  canCopyDst: true,
  canCopySrc: true,
});

const compute = new ComputeShader({
  code: `
    @compute @workgroup_size(64)
    fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
      let i = global_id.x;
      if (i >= 2048u) { return; }
      data[i] = data[i] * 2.0;
    }
  `,
  workgroupCount: [32, 1],
  workgroupSize: [64, 1, 1], // matches `@workgroup_size(64)`
  bindingLayouts: [{
    default: [{ binding: dataBuffer, name: "data", type: "storage" }],
  }],
});

const data = new Float32Array(2048);
for (let i = 0; i < data.length; i++) data[i] = Math.random();
dataBuffer.write(data);
compute.dispatch();
const out = await dataBuffer.read();
```

## RenderShader2d

```typescript
// Onscreen (canvas presentation format is used automatically):
const render = new RenderShader2d({
  code: fragmentWgsl,              // @fragment fn (default "main")
  canvas,
  blend: "alpha",                  // "none" | "alpha" | "additive" | "multiply" | "premultiplied-alpha" | GPUBlendState
  writeMask: undefined,
  vertexEntryPoint: "main",
  fragmentEntryPoint: "main",
  sizeBufferStyle: "floats",       // "floats" | "vector" | "none"
  // floats -> canvas_width, canvas_height; vector -> canvas_size
  bindingLayouts: [/* ... */],
});

// Offscreen-only (omit canvas). Format comes from target, or set targetFormat alone:
const offscreen = new RenderShader2d({
  code: fragmentWgsl,
  target: offscreenTex,            // must use canRenderAttachment: true
  // targetFormat: "rgba8unorm",   // use instead of target when passing per-pass targets
  bindingLayouts: [/* ... */],
});
// If both canvas and target/targetFormat are set, targetFormat must equal Shader.presentationFormat.

render.pass();
render.pass({
  target: otherTex,
  loadOp: "load",
  clearValue: { r: 0, g: 0, b: 0, a: 1 },
  mipLevel: 0,
});
render.setTarget(otherTex); // change default offscreen target
render.dispose();
```

Built-in size uniforms track the active canvas or offscreen target (including mip-aware views from `createRenderView`).

### Example

```typescript
await Shader.initialize();

const color = new UniformBuffer({
  dataType: "vec4<f32>",
  canCopyDst: true,
  initialValue: [1, 0, 0, 1],
});

const renderShader = new RenderShader2d({
  code: `
    @fragment
    fn main() -> @location(0) vec4<f32> {
      return color;
    }
  `,
  bindingLayouts: [{
    default: [{ type: "uniform", name: "color", binding: color }],
  }],
  canvas: document.getElementById("myCanvas") as HTMLCanvasElement,
});

function frame() {
  const t = Date.now() / 1000;
  color.write(new Float32Array([
    Math.sin(t) * 0.5 + 0.5,
    Math.sin(t * 1.667) * 0.5 + 0.5,
    Math.sin(t * 1.333) * 0.5 + 0.5,
    1,
  ]));
  renderShader.pass();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

## Binding layouts (`BindingGroupDef`)

`bindingLayouts` is an array of `BindingGroupDef` objects. Each layout is a record of **named groups** → `BindingDef[]`.

```typescript
type BindingDef = {
  type: BindingType;
  name: string;
  binding: ShaderBuffer | ShaderTexture | ShaderSampler;
};

type BindingType =
  | "storage" | "read-only-storage" | "uniform"
  | "write-only-texture" | "read-only-texture" | "read-write-texture"
  | "var"; // sampled textures and samplers
```

Within a layout, every named group must list the same binding names/types in the same order (for swapping). Layout index becomes WGSL `@group(N)`.

### Buffer / group swapping

```typescript
const shader = new ComputeShader({
  code,
  workgroupCount: [64, 64],
  bindingLayouts: [{
    group1: [
      { binding: buffers[0], name: "currentState", type: "storage" },
      { binding: buffers[1], name: "nextState", type: "storage" },
    ],
    group2: [
      { binding: buffers[1], name: "currentState", type: "storage" },
      { binding: buffers[0], name: "nextState", type: "storage" },
    ],
  }],
});

shader.dispatch({
  bindGroups: { 0: swapState === 0 ? "group1" : "group2" },
});
```

Or swap resources in place without alternate groups:

```typescript
shader.setBinding("src", textureA);
shader.swapBindings("src", "dst");
```

## Multi-pass encoding (compute → render)

```typescript
import { submitPasses, ShaderCommandBatch, recordPasses, releasePassRecording } from "simple-compute-shaders";

// One submit for several passes (no CPU round-trip):
submitPasses((encoder) => {
  compute.encodePass(encoder);
  compute.encodePassFor(encoder, width * height);
  render.encodePass(encoder, { loadOp: "load" });
});

// Or an owned batch:
const batch = new ShaderCommandBatch();
compute.encodePass(batch.encoder);
render.encodePass(batch.encoder);
batch.submit();

// Or wrap a caller-owned encoder:
const encoder = recordPasses((e) => compute.encodePass(e));
// ... finish/submit yourself, then:
releasePassRecording(encoder);
```

Await `shader.ready` before `encodePass` / `encodePassFor`.

## Profiling

```typescript
import { measurePass, createTimestampProfiler } from "simple-compute-shaders";

const { cpuMs } = await measurePass(() => shader.dispatch());

const profiler = createTimestampProfiler({
  // requires initialize({ deviceDescriptor: { requiredFeatures: ["timestamp-query"] } })
});
profiler.destroy();
```

## Built-in WGSL uniforms

| Name | Type | When |
|---|---|---|
| `execution_count` | `u32` | default on (rename via `executionCountBufferName`) |
| `time` | `f32` seconds | default on (rename via `timeBufferName`) |
| `canvas_width` / `canvas_height` | `f32` | render, `sizeBufferStyle: "floats"` (default) |
| `canvas_size` | `vec2<f32>` | render, `sizeBufferStyle: "vector"` |

Do not declare these in your WGSL — they are injected.

## WGSL-Plus bindings

List binding names with **quoted** `#binding` syntax for obfuscation:

```wgsl
#binding "data"
#binding "canvas_size"
```

wgsl-plus emits mapping comments that this library understands:

```wgsl
//#!binding data _x0
//#!binding canvas_size _x1
```

## Disposal and device loss

- Call `dispose()` (alias `destroy()`) on shaders and on buffers/textures/samplers you own.
- Shaders do **not** dispose caller-owned resources passed in `bindingLayouts`.
- `Shader.dispose()` / `Shader.destroy()` clear the shared device/adapter cache, cancel an in-flight `initialize()`, and notify `onDeviceLost` listeners. They destroy the device only when this library created it; injected (caller-owned) devices are never destroyed.
- After device loss, recreate resources following `Shader.onDeviceLost` / `initialize({ onDeviceLost })` and a fresh `Shader.initialize()`.

# How to Contribute

Suggestions, feedback, and bugfixes are welcome. For major API changes, speak with the maintainer first.

# License

MIT — see [LICENSE](./LICENSE).
