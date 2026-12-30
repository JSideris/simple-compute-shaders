# 2D Render Shaders

`RenderShader2d` wraps a WebGPU render pipeline (`GPURenderPipeline`) for fullscreen 2D fragment shaders, shader art, compute visualizations, and offscreen post-processing passes.

## Fullscreen-Quad Architecture & Limitation

`RenderShader2d` always draws an internal managed fullscreen quad (two triangles / 6 vertices with `topology: "triangle-list"`).

> **Limitation:** Custom vertex buffers and arbitrary 3D/2D mesh pipelines are not supported. `RenderShader2d` is dedicated exclusively to fullscreen fragment pipelines.

The built-in vertex shader provides two inputs to your fragment shader:

- `@builtin(position) pos: vec4<f32>` — framebuffer pixel coordinates (`y` increases top-to-bottom).
- `@location(0) fragPosition: vec4<f32>` — normalized `[0, 1]` coordinates computed from clip space as `0.5 * (position + vec4(1.0, 1.0, 1.0, 1.0))` (note that in WebGPU clip space `+Y` points upward, so `fragPosition.y` is `0.0` at the bottom and `1.0` at the top).

## `RenderShader2dProps`

At least one of `canvas`, `target`, or `targetFormat` **must** be provided.

| Property | Type | Default | Description |
|---|---|---|---|
| `code` | `string \| string[]` | *required* | WGSL fragment source (arrays joined with `"\n"`). Do **not** declare `@group` / `@binding` bindings or enabled built-in uniforms. |
| `bindingLayouts` | `BindingGroupDef[]` | `[]` | Array of named bind-group maps (`Record<string, BindingDef[]>`), bound with `GPUShaderStage.FRAGMENT` visibility. |
| `canvas` | `HTMLCanvasElement` | `undefined` | Onscreen target. Acquires the `"webgpu"` canvas context and configures it with `{ device: Shader.device, format, alphaMode: "premultiplied" }`. Optional when `target` or `targetFormat` is set. |
| `target` | `ShaderTexture` | `undefined` | Default offscreen render target (caller-owned; never disposed by the shader). Must have `canRenderAttachment: true`, `sampleCount === 1`, `width >= 1`, `height >= 1`, and a `"2d"` or `"2d-array"` view dimension. |
| `targetFormat` | `GPUTextureFormat` | inferred | Explicit pipeline color-target format for offscreen-only shaders when supplying `target` per pass. |
| `blend` | `BlendPreset \| GPUBlendState` | `undefined` | Color-target blend configuration. `"none"` or `undefined` leaves blending disabled. |
| `writeMask` | `GPUColorWriteFlags` | `undefined` | Optional channel write mask (for example `GPUColorWrite.ALL`). |
| `vertexEntryPoint` | `string` | `"main"` | Entry point name for the built-in fullscreen-quad vertex shader (valid WGSL identifier; auto-renames the internal vertex output struct if set to `"VertexOutput"`). |
| `fragmentEntryPoint` | `string` | `"main"` | WGSL fragment entry point name (valid WGSL identifier). |
| `sizeBufferStyle` | `"floats" \| "vector" \| "none"` | `"floats"` | Controls injected target-size uniforms (see below). |
| `canvasWidthName` / `canvasHeightName` | `string` | `"canvas_width"` / `"canvas_height"` | Rename injected `f32` size uniforms when `sizeBufferStyle` is `"floats"`. |
| `canvasSizeName` | `string` | `"canvas_size"` | Rename injected `vec2<f32>` size uniform when `sizeBufferStyle` is `"vector"`. |
| `defines` | `Record<string, ShaderDefineValue>` | `undefined` | WGSL `const` declarations injected into the prelude before bindings. |
| `constants` | `Record<string, number>` | `undefined` | Pipeline-overridable constants forwarded to `fragment.constants`. |
| `useExecutionCountBuffer` / `executionCountBufferName` | `boolean` / `string` | `true` / `"execution_count"` | Built-in `u32` pass counter uniform. |
| `useTimeBuffer` / `timeBufferName` | `boolean` / `string` | `true` / `"time"` | Built-in `f32` elapsed-seconds uniform. |
| `label` | `string` | `"RenderShader2d"` | GPU debug label applied to vertex/fragment modules, pipeline, layouts, and bind groups. |

### Target & Format Consistency Rules

- If both `target` and `targetFormat` are supplied, `targetFormat` must match `target.format`.
- If `canvas` is combined with `target` or `targetFormat`, the resolved format must equal `Shader.presentationFormat` (otherwise construction throws).
- Size uniforms automatically track the active `canvas.width` / `canvas.height` when drawing onscreen, or the active offscreen target's resolved mip extent (`target.getMipExtent(mipLevel)` — including mip metadata attached to views from `ShaderTexture.createRenderView()`).

## Blend Presets & `resolveBlendState`

`blend` accepts any `BlendPreset` string or a raw WebGPU `GPUBlendState`:

| `BlendPreset` | Color (`srcFactor` / `dstFactor` / `operation`) | Alpha (`srcFactor` / `dstFactor` / `operation`) |
|---|---|---|
| `"none"` | Blending disabled (`undefined`) | Blending disabled (`undefined`) |
| `"alpha"` | `"src-alpha"` / `"one-minus-src-alpha"` / `"add"` | `"one"` / `"one-minus-src-alpha"` / `"add"` |
| `"additive"` | `"src-alpha"` / `"one"` / `"add"` | `"one"` / `"one"` / `"add"` |
| `"multiply"` | `"dst"` / `"zero"` / `"add"` | `"dst-alpha"` / `"zero"` / `"add"` |
| `"premultiplied-alpha"` | `"one"` / `"one-minus-src-alpha"` / `"add"` | `"one"` / `"one-minus-src-alpha"` / `"add"` |

You can also inspect or reuse a resolved blend state directly with `resolveBlendState(blend?: GPUBlendState | BlendPreset): GPUBlendState | undefined` (throws on unknown preset strings).

## Instance Properties & Methods

| Member | Signature / Type | Description |
|---|---|---|
| `targetFormat` | `GPUTextureFormat` | Resolved color-target format for the pipeline. |
| `defaultTarget` | `ShaderTexture \| undefined` | Current default offscreen target from constructor `target` or `setTarget()`. |
| `ready` | `Promise<void>` | Settles after vertex/fragment module compilation and pipeline validation succeed. Must be awaited before `encodePass()`. |
| `pass(opts?)` | `(opts?: RenderPassOptions) => void` | Records and immediately submits one fullscreen render pass. |
| `encodePass(encoder, opts?)` | `(commandEncoder: GPUCommandEncoder, opts?: RenderPassOptions) => void` | Records a render pass into `commandEncoder` without submitting. Requires `await render.ready`. Updates built-in size, time, and execution-count uniforms via `writeEncoded()` so multiple encodes in one batch keep distinct values. |
| `setTarget(target)` | `(target: ShaderTexture \| null \| undefined) => void` | Sets or clears `defaultTarget` (validates `canRenderAttachment`, format match, `sampleCount === 1`, dimensions, and view dimension). Caller-owned — never disposed by the shader. |
| `setBinding(...)` / `swapBindings(...)` | inherited from `Shader` | Rebinds resources and rebuilds affected `GPUBindGroup`s without recreating the render pipeline. |
| `dispose()` / `destroy()` | `() => void` | Destroys internal size/time/count uniform buffers and the fullscreen-quad vertex buffer, and clears pipeline/bind-group references. Does **not** dispose caller-owned bindings or `defaultTarget`. Idempotent. |

## `RenderPassOptions`

| Option | Type | Default | Description |
|---|---|---|---|
| `bindGroups` | `Record<number, string>` | `undefined` | Selects a named bind group per layout index. |
| `target` | `ShaderTexture` | `defaultTarget` → `canvas` | Per-pass offscreen render target override. Throws if no `target`, `defaultTarget`, or `canvas` is available. |
| `clearValue` | `GPUColor` | `{ r: 0, g: 0, b: 0, a: 1 }` | Clear color used when `loadOp` is `"clear"`. |
| `clearColor` | `GPUColor` | `undefined` | Alias for `clearValue` (`clearValue` takes precedence if both are provided). |
| `loadOp` | `GPULoadOp` | `"clear"` | Color-attachment load operation. Use `"load"` to composite over existing target contents (for example with blending). |
| `storeOp` | `GPUStoreOp` | `"store"` | Color-attachment store operation. |
| `view` | `GPUTextureView` | auto-resolved | Explicit color-attachment view. Views created via `ShaderTexture.createRenderView()` carry mip metadata and must belong to the selected pass target (otherwise throws). Raw external views default `mipLevel` to `0` for size uniforms unless `mipLevel` is passed. |
| `mipLevel` | `number` | `0` (or `createRenderView` mip) | Mip level used for size uniforms and auto-created render views. Must be an integer in `[0, target.mipLevelCount - 1]` and must match `createRenderView` metadata when both are provided. |
| `baseArrayLayer` | `number` | `0` | Base array layer for auto-created render views (ignored when `view` is set). |

## Examples

### Onscreen Animated Canvas

```typescript
import { Shader, UniformBuffer, RenderShader2d } from "simple-compute-shaders";

await Shader.initialize();

const canvas = document.getElementById("myCanvas") as HTMLCanvasElement;
const tint = new UniformBuffer({
	dataType: "vec4<f32>",
	canCopyDst: true,
	initialValue: [1, 0.4, 0.6, 1],
});

const render = new RenderShader2d({
	code: `
		@fragment
		fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
			let aspect = canvas_size.x / max(canvas_size.y, 1.0);
			let wave = 0.5 + 0.5 * sin(fragPosition.x * aspect * 6.2831 + time * 2.0);
			return vec4<f32>(tint.rgb * wave, 1.0);
		}
	`,
	canvas,
	sizeBufferStyle: "vector", // injects canvas_size: vec2<f32>
	bindingLayouts: [
		{
			default: [{ type: "uniform", name: "tint", binding: tint }],
		},
	],
});

await render.ready;

function frame(): void {
	const t = performance.now() / 1000;
	tint.write(
		new Float32Array([
			0.5 + 0.5 * Math.sin(t),
			0.5 + 0.5 * Math.sin(t + 2.094),
			0.5 + 0.5 * Math.sin(t + 4.188),
			1.0,
		])
	);
	render.pass();
	requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
```

### Offscreen Render Target with Alpha Blending

```typescript
import { ShaderTexture, RenderShader2d } from "simple-compute-shaders";

const offscreenTex = new ShaderTexture({
	dataType: "texture_2d<f32>",
	width: 512,
	height: 512,
	format: "rgba8unorm",
	canRenderAttachment: true,
});

const overlayPass = new RenderShader2d({
	code: `
		@fragment
		fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
			return vec4<f32>(fragPosition.xy, 0.5, 0.35);
		}
	`,
	target: offscreenTex,
	blend: "alpha",
	bindingLayouts: [],
});

await overlayPass.ready;

// Preserve existing offscreen pixels and alpha-composite the new layer on top
overlayPass.pass({ loadOp: "load" });
```

For full multi-pass compute-to-render pipelines and sampling offscreen targets onto the canvas, see [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md) and [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).
