# Introduction

**Simple Compute Shaders** (`v0.3.2`) is an ergonomic TypeScript and JavaScript wrapper around the WebGPU API for running compute shaders and fullscreen 2D fragment pipelines.

Instead of manually wiring bind group layouts, pipeline layouts, vertex buffers, and staging readbacks for every prototype, you initialize WebGPU once, declare typed GPU resources, write plain WGSL without hand-writing `@group` / `@binding` declarations (the library injects them automatically), and dispatch or chain GPU passes.

## Key Features

- **Flexible WebGPU initialization**: Acquire an adapter and device in one call with `Shader.initialize()`, or bring your own `GPUDevice` / `GPUAdapter` (`v0.3.2`) when embedding alongside another engine.
- **Compute and 2D fragment pipelines**: `ComputeShader` and `RenderShader2d` inject `@group`/`@binding` declarations, WGSL `const` `defines`, and pipeline `override` `constants` automatically.
- **Typed GPU resource wrappers**: `StorageBuffer`, `UniformBuffer`, `IndirectBuffer`, `ShaderTexture`, and `ShaderSampler` provide WGSL-aware sizing, alignment, struct serialization, and element-indexed host transfers.
- **Named binding layouts & live rebinding**: Define named groups in `bindingLayouts` (`BindingGroupDef`) for buffer/texture swapping at pass time, or rebind resources in place with `setBinding()` and `swapBindings()` without recreating pipelines.
- **Built-in uniforms**: Automatic `execution_count` (`u32`) and `time` (`f32`) uniforms on all shaders, plus render size uniforms (`canvas_width` / `canvas_height` or `canvas_size`) on `RenderShader2d`.
- **Workgroup & blending ergonomics**: `dispatchFor()`, `encodePassFor()`, `calcWorkgroups()`, `dispatchSize()`, and `normalizeWorkgroupSize()` for compute dispatches, plus named `BlendPreset` modes and `resolveBlendState()` for 2D rendering.
- **Offscreen targets, ping-pong & multi-pass chaining**: Render into `ShaderTexture` targets, alternate textures with `PingPongTexturePair`, and chain compute-to-render passes into a single GPU submission with `submitPasses()`, `recordPasses()`, and `ShaderCommandBatch`.
- **Lifecycle & diagnostics**: Device-loss notifications (`Shader.onDeviceLost` / `options.onDeviceLost`), idempotent `dispose()` / `destroy()` cleanup on instances and `Shader`, GPU debug `label` propagation, and prelude-aware error line mapping.
- **WGSL-Plus integration**: Works out of the box with [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus) for WGSL module linking and `#binding "name"` obfuscation.

## Limitations

Keep these intentional scope boundaries in mind when evaluating the library:

- **Fullscreen-quad rendering only**: `RenderShader2d` always draws an internal managed fullscreen quad (two triangles). Custom vertex buffers and general 3D/2D mesh pipelines are not supported.
- **No user `MAP_READ` / `MAP_WRITE` buffers**: `GPUBufferUsage.MAP_WRITE` and `GPUBufferUsage.MAP_READ` are not exposed on user buffers. CPU readbacks via `buffer.read()` use internal staging copies and require `canCopySrc: true`.
- **Entry point defaults**: Compute and render entry points default to `"main"`. You can override them per shader via `entryPoint`, `vertexEntryPoint`, and `fragmentEntryPoint`.

## Typical Workflow

1. **Install the package** (`npm i simple-compute-shaders`) and load WGSL as inline strings, arrays of strings, bundler raw imports, or [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus) output.
2. **Write WGSL without binding declarations** — `@group` / `@binding` entries and enabled built-in uniforms are injected into the shader prelude automatically.
3. **Initialize WebGPU once** with `await Shader.initialize()` (or inject an existing `GPUDevice` / `GPUAdapter`).
4. **Allocate resources** with `StorageBuffer`, `UniformBuffer`, `IndirectBuffer`, `ShaderTexture`, `ShaderSampler`, or `PingPongTexturePair`.
5. **Create pipelines** with `new ComputeShader({ ... })` or `new RenderShader2d({ ... })` using `bindingLayouts`.
6. **Upload data and execute passes** via `buffer.write()`, `compute.dispatch()` / `dispatchFor()`, `render.pass()`, or multi-pass encoding via `submitPasses()`. Use `requestAnimationFrame` for continuous rendering.
7. **Clean up and handle device loss** by calling `dispose()` on shaders and resources you own, subscribing to `Shader.onDeviceLost()`, and optionally calling `Shader.dispose()` on teardown.

## Next Steps

- **Getting Started**: [Installation & Browser Support](installation.md) · [Initialization & Device Lifecycle](initialization.md)
- **Core Pipelines**: [Compute Shaders](compute-shaders.md) · [Buffers & Struct Serialization](buffers.md) · [2D Render Shaders](render-shaders-2d.md)
- **Reference & Agents**: [API Reference](api-reference.md) · [AI-Agent Docs](ai-agent-docs.md)
- **Interactive Demos & Data**: [Examples Showcase](./showcase.html) · [Benchmarks](./benchmarks.html)
- **Local Gallery & Links**: Run `npm run examples` to launch `examples/gallery` (Hello Triangle, Game of Life, and RPS-9). See the package on [npm](https://www.npmjs.com/package/simple-compute-shaders), browse the source on [GitHub](https://github.com/JSideris/simple-compute-shaders), or pair it with [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus).
