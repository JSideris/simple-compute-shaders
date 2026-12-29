# Simple Compute Shaders — agent cheat sheet

Compact API reference for coding agents. Full prose: [readme.md](./readme.md). Machine index: [llms.txt](./llms.txt).

## Installation
```
npm i simple-compute-shaders
```

## Core setup
```typescript
import {
  Shader, ComputeShader, RenderShader2d,
  StorageBuffer, UniformBuffer,
  ShaderTexture, ShaderSampler, PingPongTexturePair,
  submitPasses,
} from "simple-compute-shaders";

await Shader.initialize(); // once; options: adapterOptions, deviceDescriptor, device, adapter, presentationFormat, onDeviceLost
// Injected device is caller-owned — Shader.dispose()/destroy() will not destroy it
// Shader.onDeviceLost((info) => { ... }) → unsubscribe fn
// Shader.getDevice() aliases initialize()

const buffer = new StorageBuffer({
  dataType: "array<f32>",
  size: 1024,
  canCopyDst: true,
  canCopySrc: true,
});

const shader = new ComputeShader({
  code: wgslCode,                 // do not declare bindings
  workgroupCount: [16, 1],
  // Match `@workgroup_size(64)` with a tuple. Bare `64` means [64, 64, 64].
  workgroupSize: [64, 1, 1],
  entryPoint: "main",             // optional
  defines: { N: 1024 },
  bindingLayouts: [{
    default: [
      { binding: buffer, name: "myBuffer", type: "storage" },
    ],
  }],
});

buffer.write(data);               // sync
shader.dispatch();
const result = await buffer.read(); // async; offset/length in elements
```

## Exports (values)
`Shader`, `ComputeShader`, `RenderShader2d`, `ShaderBuffer`, `StorageBuffer`, `UniformBuffer`, `IndirectBuffer`, `ShaderTexture`, `ShaderSampler`, `PingPongTexturePair`, `ShaderCommandBatch`, `recordPasses`, `submitPasses`, `releasePassRecording`, `calcWorkgroups`, `dispatchSize`, `normalizeWorkgroupSize`, `resolveBlendState`, `measurePass`, `createTimestampProfiler`, `ShaderCompilationError`, `ShaderValidationError`, `countPreludeLines`, `mapShaderLine`, `formatCompilationMessage`

## Shader
- `initialize(options?)` — `{ adapterOptions?, deviceDescriptor?, device?, adapter?, presentationFormat?, onDeviceLost? }`
- `getDevice(options?)`, `onDeviceLost(listener)`, static `dispose()` / `destroy()` (destroys library-owned device only), `isInitialized`
- Instance: `ready`, `setBinding(name, resource, opts?)`, `swapBindings(a, b, opts?)`, `dispose()` / `destroy()`, `executionCount`, `time`

## ComputeShader
```typescript
new ComputeShader({
  code: string | string[],
  workgroupCount: [x, y] | [x, y, z],
  workgroupSize?: number | [x, y] | [x, y, z], // bare N → [N,N,N]; prefer [64,1,1] for 1D
  entryPoint?: string,            // default "main"
  bindingLayouts: BindingGroupDef[],
  defines?: Record<string, number | boolean | string>,
  constants?: Record<string, number>,
  label?: string,
  useExecutionCountBuffer?: boolean, // default true → execution_count
  useTimeBuffer?: boolean,           // default true → time
})
```
Methods: `dispatch(opts?)`, `dispatchFor(x,y?,z?,opts?)`, `encodePass(encoder, opts?)`, `encodePassFor(encoder,x,y?,z?,opts?)`, `calcWorkgroups(x,y?,z?)`, `dispose()`

## RenderShader2d
```typescript
new RenderShader2d({
  code: string | string[],
  canvas?: HTMLCanvasElement,     // optional if target/targetFormat set
  target?: ShaderTexture,
  targetFormat?: GPUTextureFormat,
  blend?: BlendPreset | GPUBlendState, // "none"|"alpha"|"additive"|"multiply"|"premultiplied-alpha"
  writeMask?: GPUColorWriteFlags,
  vertexEntryPoint?: string,      // default "main"
  fragmentEntryPoint?: string,    // default "main"
  sizeBufferStyle?: "floats" | "vector" | "none",
  bindingLayouts: BindingGroupDef[],
  // builtins same as compute
})
```
Methods: `pass(opts?)`, `encodePass(encoder, opts?)`, `setTarget(tex|undefined)`, `dispose()`

`RenderPassOptions`: `bindGroups`, `target`, `clearValue`/`clearColor`, `loadOp`, `storeOp`, `view`, `mipLevel`, `baseArrayLayer`

## Buffers
- Classes: `StorageBuffer`, `UniformBuffer`, `IndirectBuffer`
- Data types: `u32`/`f32`/`i32`/`bool`, `vecN<T>`, `matCxR<T>`, `atomic<T>`, `array<T>`, `"struct"` (+ `structName`, `fields`, `size`)
- Ops: `write(data, offsetElements?)` sync · `writeEncoded(encoder, data, offset?)` · `read(offset?, length?)` async · `dispose()`/`destroy()`
- Flags: `canCopySrc`, `canCopyDst`, `canQueryResolve`

## Textures / samplers / ping-pong
```typescript
new ShaderTexture({ dataType, width, height, format?, canCopyDst?, canRenderAttachment?, storageAccess?, sampledAs? })
tex.write(data, opts?); tex.createRenderView({ mipLevel?, ... }); tex.dispose();

new ShaderSampler({ magFilter?, minFilter?, addressModeU?, ... })

const pair = new PingPongTexturePair({ format, width, height });
pair.read / pair.write; pair.swap(); pair.bind(shader, "src", "dst"); pair.swapAndBind(...);
```

## Binding layouts
```typescript
bindingLayouts: BindingGroupDef[]   // type is BindingGroupDef (named groups → BindingDef[])
// BindingGroupDef = Record<string, BindingDef[]>
// BindingDef = { type, name, binding: ShaderBuffer | ShaderTexture | ShaderSampler }
// BindingType = storage | read-only-storage | uniform | write-only-texture | read-only-texture | read-write-texture | var
```

Swap groups at dispatch/pass time:
```typescript
shader.dispatch({ bindGroups: { 0: "group2" } });
```

## Multi-pass
```typescript
submitPasses((encoder) => {
  compute.encodePass(encoder);
  render.encodePass(encoder);
});
// or new ShaderCommandBatch() → encode → batch.submit()
// or recordPasses(fn) then finish/submit + releasePassRecording(encoder)
```

## Built-in uniforms (injected)
- `execution_count`: `u32` (overridable via `executionCountBufferName`)
- `time`: `f32` seconds
- Render floats: `canvas_width`, `canvas_height` · vector: `canvas_size`

## wgsl-plus
```wgsl
#binding "myBuffer"
#binding "src"
```
Emits `//#!binding myBuffer _x0` — library remaps automatically.

## Patterns
- **Ping-pong buffers**: two named groups with swapped bindings, or `setBinding` / `swapBindings`.
- **Ping-pong textures**: `PingPongTexturePair` + `swapAndBind`.
- **Offscreen**: `RenderShader2d({ target })` or `pass({ target })`.
- **Compute→render**: `submitPasses` / `encodePass` (await `ready` first).
- **Cleanup**: `dispose()` on owned resources; `Shader.dispose()` clears shared device (never destroys injected devices). Shaders do not dispose caller bindings. Recreate after `onDeviceLost`.
