# Offscreen Render Targets & Compute-to-Render Chaining

Instead of submitting a separate command buffer for every `dispatch()` or `pass()`, `simple-compute-shaders` lets you encode multiple compute passes, offscreen render passes, and buffer updates into a single `GPUCommandEncoder` and submit them together with zero CPU readback.

## Prerequisite: Always `await shader.ready` Before Encoding

Calling `compute.encodePass()`, `compute.encodePassFor()`, or `render.encodePass()` before `shader.ready` settles throws synchronously:

```plaintext
Shader is not ready. Await shader.ready before encoding passes.
```

Always await `ready` on every shader participating in a recorded batch before calling any `encodePass*` method.

## Zero-Copy Compute-to-Render Chaining (`submitPasses`)

`submitPasses(record)` creates one `GPUCommandEncoder`, runs your recording callback, submits the finished command buffer via `Shader.device.queue.submit([encoder.finish()])`, and automatically releases any staging buffers retained during encoding in a `finally` block:

```typescript
import { submitPasses } from "simple-compute-shaders";

await compute.ready;
await render.ready;

submitPasses((encoder) => {
	compute.encodePass(encoder);
	render.encodePass(encoder, { loadOp: "load" });
});
```

Both `compute.encodePass(encoder, opts?)`, `compute.encodePassFor(encoder, x, y?, z?, opts?)`, and `render.encodePass(encoder, opts?)` accept the same pass options (`bindGroups`, `target`, `loadOp`, `clearValue`, etc.) as `dispatch()` / `pass()`.

## Low-Level Recording (`recordPasses` & `releasePassRecording`)

When you need to append custom WebGPU commands (`copyTextureToBuffer`, raw render/compute passes, or timestamp query resolves) before submitting, use `recordPasses()` and `releasePassRecording()`:

```typescript
import {
	Shader,
	recordPasses,
	releasePassRecording,
} from "simple-compute-shaders";

await compute.ready;
await render.ready;

const encoder = recordPasses((enc) => {
	compute.encodePass(enc);
	render.encodePass(enc);
});

try {
	// Append any custom WebGPU encoder commands here before finish()
	const commandBuffer = encoder.finish();
	Shader.device.queue.submit([commandBuffer]);
} finally {
	// Always release staging buffers retained during encodePass / writeEncoded
	releasePassRecording(encoder);
}
```

- `recordPasses(record)` returns an **unfinished** `GPUCommandEncoder` without calling `finish()` or `queue.submit()`.
- Always call `releasePassRecording(encoder)` in `finally` after submitting (or if an error occurs before submit) to destroy any internal staging buffers retained during recording. Calling `releasePassRecording` more than once on the same encoder is safe.

## `ShaderCommandBatch` (Owned vs. Wrapped Encoders)

`ShaderCommandBatch` provides an object wrapper around the same recording and staging-cleanup lifecycle in two modes:

| Construction | `ownsEncoder` | Lifecycle |
|---|---|---|
| `new ShaderCommandBatch()` | `true` | Creates and owns a `GPUCommandEncoder` on `Shader.device`. Record via `batch.encoder`, then call `batch.submit()` once (which finishes, submits, and calls `batch.release()`). Submitting twice or after `Shader.device` changes throws. |
| `ShaderCommandBatch.run(fn)` | `true` | Static convenience helper: creates a batch, runs `fn(batch)`, and calls `batch.submit()`. If `fn` throws, calls `batch.release()` and rethrows. |
| `new ShaderCommandBatch(existingEncoder)` | `false` | Wraps a caller-owned `GPUCommandEncoder`. Calling `batch.submit()` throws — finish and submit `existingEncoder` yourself, then call `batch.release()`. |

```typescript
import { ShaderCommandBatch } from "simple-compute-shaders";

// Owned-encoder static helper
ShaderCommandBatch.run((batch) => {
	compute.encodePass(batch.encoder);
	render.encodePass(batch.encoder);
});

// Wrapping an external encoder from another engine
const externalEncoder = Shader.device.createCommandEncoder();
const batch = new ShaderCommandBatch(externalEncoder);
try {
	compute.encodePass(batch.encoder);
	render.encodePass(batch.encoder);
	Shader.device.queue.submit([externalEncoder.finish()]);
} finally {
	batch.release();
}
```

## Encoder-Ordered Buffer Updates (`writeEncoded`)

`buffer.write(data)` calls `queue.writeBuffer()`, which executes **before** the next submitted command buffer. If you call `buffer.write()` twice while recording multiple passes into one encoder, the second write overwrites the first before either pass runs on the GPU.

Use `buffer.writeEncoded(encoder, data, offset?)` (requires `canCopyDst: true`) to stage each update and emit `copyBufferToBuffer` in exact command order:

```typescript
submitPasses((encoder) => {
	params.writeEncoded(encoder, new Float32Array([1.0, 0.0]));
	compute.encodePass(encoder);

	params.writeEncoded(encoder, new Float32Array([0.0, 1.0]));
	compute.encodePass(encoder);
});
```

Built-in `time`, `execution_count`, and render size uniforms are automatically updated via `writeEncoded()` inside `ComputeShader.encodePass()` / `encodePassFor()` and `RenderShader2d.encodePass()`, so repeated encodes of the same shader within one submission see distinct time and counter values.

## Offscreen Render Targets & Multi-Pass Post-Processing

`RenderShader2d` supports three target configurations (see [2D Render Shaders](render-shaders-2d.md) for all `RenderShader2dProps` and `RenderPassOptions`):

- **Fixed offscreen target**: `new RenderShader2d({ target: offscreenTex, ... })` sets `defaultTarget` and infers `targetFormat` from `target.format`.
- **Format-only offscreen pipeline**: `new RenderShader2d({ targetFormat: "rgba8unorm", ... })` creates a reusable pipeline with no default target; supply a target later via `render.setTarget(tex)` or per pass via `render.pass({ target: tex, mipLevel, baseArrayLayer, view, loadOp, storeOp, clearValue })`.
- **Specific mip levels or array layers**: create a 1-mip view with `const mipView = tex.createRenderView({ mipLevel: 1, baseArrayLayer: 0 })` and pass `{ target: tex, view: mipView }`. Size uniforms automatically track `tex.getMipExtent(1)`.

### Two-Pass Offscreen-to-Canvas Post-Processing Example

Pass 1 renders a procedural pattern into an offscreen `ShaderTexture` (`canRenderAttachment: true`). Pass 2 samples that texture via `type: "var"` + `ShaderSampler` and applies a vignette onto the canvas — all in one `submitPasses()` call:

```typescript
import {
	Shader,
	ShaderTexture,
	ShaderSampler,
	RenderShader2d,
	submitPasses,
} from "simple-compute-shaders";

await Shader.initialize();

const canvas = document.getElementById("myCanvas") as HTMLCanvasElement;

const offscreen = new ShaderTexture({
	dataType: "texture_2d<f32>",
	width: canvas.width,
	height: canvas.height,
	format: "rgba8unorm",
	canRenderAttachment: true,
	label: "scene-color",
});

const sampler = new ShaderSampler({
	magFilter: "linear",
	minFilter: "linear",
	addressModeU: "clamp-to-edge",
	addressModeV: "clamp-to-edge",
	label: "scene-sampler",
});

const scenePass = new RenderShader2d({
	code: `
		@fragment
		fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
			let wave = 0.5 + 0.5 * sin(fragPosition.x * 12.0 + time * 2.0);
			return vec4<f32>(fragPosition.x, fragPosition.y, wave, 1.0);
		}
	`,
	target: offscreen,
	label: "scene-pass",
	bindingLayouts: [],
});

const postPass = new RenderShader2d({
	code: `
		@fragment
		fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
			let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
			let color = textureSample(sceneTex, sceneSampler, uv);
			let d = distance(uv, vec2<f32>(0.5, 0.5));
			let vignette = smoothstep(0.9, 0.25, d);
			return vec4<f32>(color.rgb * vignette, 1.0);
		}
	`,
	canvas,
	label: "post-pass",
	bindingLayouts: [
		{
			default: [
				{ type: "var", name: "sceneTex", binding: offscreen },
				{ type: "var", name: "sceneSampler", binding: sampler },
			],
		},
	],
});

await scenePass.ready;
await postPass.ready;

submitPasses((encoder) => {
	scenePass.encodePass(encoder);
	postPass.encodePass(encoder);
});
```

## Profiling Passes (`measurePass` & `createTimestampProfiler`)

Two optional profiling helpers incur zero overhead when unused:

### `measurePass(work, options?)`

Measures wall-clock milliseconds (`{ cpuMs: number }`) from before `await work()` through `await device.queue.onSubmittedWorkDone()`:

```typescript
import { measurePass, submitPasses } from "simple-compute-shaders";

const { cpuMs } = await measurePass(() => {
	submitPasses((encoder) => {
		compute.encodePass(encoder);
		render.encodePass(encoder);
	});
});
console.log(`Submitted work finished in ${cpuMs.toFixed(2)} ms`);
```

`options` accepts `{ device?: GPUDevice }` (defaults to `Shader.device`). Throws if no `GPUDevice` is available or if `device.queue.onSubmittedWorkDone` is unavailable.

### `createTimestampProfiler(options?)`

Creates a WebGPU timestamp `GPUQuerySet` (`{ readonly querySet: GPUQuerySet; destroy(): void }`) for GPU-side pass timing:

```typescript
import { Shader, createTimestampProfiler } from "simple-compute-shaders";

await Shader.initialize({
	deviceDescriptor: {
		requiredFeatures: ["timestamp-query"],
	},
});

const profiler = createTimestampProfiler({ count: 2 });
// Use profiler.querySet in timestampWrites / resolveQuerySet, then clean up:
profiler.destroy();
```

`options` accepts `{ device?: GPUDevice; count?: number }` (`count` defaults to `2`). Requires the `"timestamp-query"` feature on the active device and throws a clear error when the feature is missing (never silently no-ops).

## Next Steps

- Learn how `shader.ready`, error classes, and debug labels report WGSL and pipeline issues in [Error Diagnostics & Labels](error-diagnostics.md).
- Browse every exported class, function, and type in the [API Reference](api-reference.md).
