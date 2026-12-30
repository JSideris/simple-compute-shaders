# Initialization & Device Lifecycle

Call `await Shader.initialize()` once before constructing any `ComputeShader`, `RenderShader2d`, `ShaderBuffer`, `ShaderTexture`, `ShaderSampler`, or `PingPongTexturePair`. Constructing a GPU resource before initialization completes throws synchronously.

## Initialization Paths

### 1. Default Request Path

With no arguments (or with WebGPU request descriptors), `Shader.initialize()` requests an adapter from `navigator.gpu.requestAdapter()` and a device from `adapter.requestDevice()`:

```typescript
import { Shader } from "simple-compute-shaders";

// Zero-argument default path
await Shader.initialize();

// Or pass WebGPU adapter / device request descriptors
await Shader.initialize({
	adapterOptions: { powerPreference: "high-performance" },
	deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
});
```

On the default path, `Shader.initialize()` rejects with an `Error` if `navigator.gpu` is unavailable (unsupported browser or insecure context), if `requestAdapter()` returns `null`, or if `requestDevice()` returns `null`. The resulting device is **library-owned**.

### 2. Bring-Your-Own `GPUDevice` (`0.3.1+`, expanded in `0.3.2`)

If your application or engine already manages a `GPUDevice`, inject it directly to skip `requestAdapter()` and `requestDevice()`:

```typescript
// Minimal injection (0.3.1+)
await Shader.initialize({ device: existingDevice });

// Full v0.3.2 injection options
await Shader.initialize({
	device: existingDevice,
	adapter: existingAdapter,
	presentationFormat: navigator.gpu.getPreferredCanvasFormat(),
	onDeviceLost: (info) => {
		console.error("WebGPU device lost:", info.message);
	},
});
```

An injected `device` is **caller-owned**: `Shader.dispose()`, `Shader.destroy()`, and `device.lost` handling **never** call `device.destroy()` on it.

### 3. Adapter-Only Injection (`0.3.2`)

Passing `{ adapter, deviceDescriptor? }` without `device` skips `navigator.gpu.requestAdapter()`, calls `adapter.requestDevice(options.deviceDescriptor)`, stores `Shader.adapter`, and produces a **library-owned** device (which `Shader.dispose()` will destroy on teardown):

```typescript
await Shader.initialize({
	adapter: existingAdapter,
	deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
});
```

## `InitializeOptions` Reference

| Option | Type | Description |
|---|---|---|
| `adapterOptions` | `GPURequestAdapterOptions` | Passed to `navigator.gpu.requestAdapter()` on the default path. |
| `deviceDescriptor` | `GPUDeviceDescriptor` | Passed to `adapter.requestDevice()` on the default and adapter-only paths. |
| `device` | `GPUDevice` | Bring-your-own device (caller-owned). Skips `requestAdapter()` / `requestDevice()` and is never destroyed by `Shader.dispose()`. |
| `adapter` | `GPUAdapter` | Optional adapter stored alongside an injected `device`, or used to call `adapter.requestDevice()` when `device` is omitted (`v0.3.2`). |
| `presentationFormat` | `GPUTextureFormat` | Overrides the canvas presentation format. Fallback order when omitted: `navigator.gpu.getPreferredCanvasFormat()` (when `navigator.gpu` exists) → `"bgra8unorm"`. |
| `onDeviceLost` | `DeviceLostListener` | Callback `(info: GPUDeviceLostInfo) => void` invoked when the active device is lost. Shares the same channel as `Shader.onDeviceLost()`. Calling `initialize({ onDeviceLost })` again replaces the previous options callback rather than accumulating duplicates; cleared by `Shader.dispose()`. |

## Static & Lifecycle API

| Member | Kind | Behavior |
|---|---|---|
| `Shader.initialize(options?)` | `static method` | Acquires or reuses the shared `GPUDevice` and returns `Promise<GPUDevice>`. |
| `Shader.getDevice(options?)` | `static method` | Alias for `Shader.initialize(options)`. |
| `Shader.isInitialized` | `static getter` | `boolean` readiness flag. `true` after initialization succeeds; reset to `false` on `device.lost` or `Shader.dispose()`. |
| `Shader.device` | `static property` | Active `GPUDevice` (cleared on device loss or `Shader.dispose()`). |
| `Shader.adapter` | `static property` | Active `GPUAdapter` when available (see the `0.3.1` vs. `0.3.2` note below). |
| `Shader.presentationFormat` | `static property` | Resolved `GPUTextureFormat` (`options.presentationFormat` → `navigator.gpu.getPreferredCanvasFormat()` → `"bgra8unorm"`). |
| `Shader.onDeviceLost(listener)` | `static method` | Registers a `DeviceLostListener` and returns an unsubscribe `() => void` function. Shares the same notification channel as `options.onDeviceLost` (both may be used together). Stale `device.lost` events from previously replaced or disposed devices are ignored. Subscriptions registered via `Shader.onDeviceLost()` remain active across `Shader.dispose()` until unsubscribed. |
| `instance.dispose()` / `instance.destroy()` | `instance method` | Available on `ComputeShader`, `RenderShader2d`, `ShaderBuffer`, `ShaderTexture`, `ShaderSampler`, and `PingPongTexturePair`. On shaders, releases shader-owned GPU resources (internal `time` / `execution_count` buffers, render size uniform buffers, fullscreen-quad vertex buffer, and pipeline/bind-group references). Does **not** dispose caller-owned bindings passed in `bindingLayouts`, does **not** dispose `defaultTarget`, and does **not** destroy the shared `Shader.device`. Idempotent. |
| `Shader.dispose()` / `Shader.destroy()` | `static method` (`v0.3.2`) | Tears down the shared `device` / `adapter` / `presentationFormat` cache (`Shader.isInitialized` becomes `false`), cancels any in-flight `Shader.initialize()` call (rejecting it with an `Error` whose `name` is `"InitializeCancelledError"` and quietly destroying any late-resolving library-owned device), notifies all `onDeviceLost` listeners with `{ reason: "destroyed", message: "Shader.dispose() released the WebGPU device." }` so live buffers/textures release internal staging resources, clears the `options.onDeviceLost` callback (while preserving `Shader.onDeviceLost()` subscriptions), and calls `device.destroy()` **only** when the device is library-owned — **never** on an injected caller-owned device. Idempotent. |

### `Shader.adapter` in `0.3.1` vs. `0.3.2`

- In **`0.3.1`**, the default request path populated `Shader.device`, `Shader.adapter`, and `Shader.presentationFormat`, while `Shader.initialize({ device })` set `Shader.device` and `Shader.presentationFormat` only and left `Shader.adapter` unset (`undefined`).
- In **`0.3.2`**, you can optionally pass `adapter` alongside a bring-your-own `device` (or pass `adapter` alone to call `adapter.requestDevice()`), which populates `Shader.adapter`. However, when only `device` is injected without `adapter`, `Shader.adapter` remains unset. Always guard reads of `Shader.adapter` rather than assuming it is defined.

## Re-Initialization, Concurrency & Recovery Rules

- **Repeated `initialize()` calls**: Calling `Shader.initialize()` again after initialization succeeds returns the existing `Shader.device` (and replaces the `options.onDeviceLost` callback if a new one is passed).
- **Conflicting device injection**: Passing a **different** `device` (`options.device !== Shader.device`) while already initialized rejects with an `Error`. Pass the same device, omit `device`, or wait for device loss / call `Shader.dispose()` before replacing it.
- **Concurrent callers**: Multiple concurrent `Shader.initialize()` calls share a single in-flight promise (the first caller's options win).
- **Device-loss handling**: When `device.lost` resolves for the active device, the library clears cached GPU state and notifies listeners. Device-loss handling **never** calls `device.destroy()`.
- **Post-loss / post-dispose errors**: Calling methods on shaders, buffers, or textures created on a lost or disposed device throws an error instructing you to recreate them after re-initializing.

## Device-Loss Recovery Example

```typescript
import { Shader, StorageBuffer, ComputeShader } from "simple-compute-shaders";

let dataBuffer: StorageBuffer | undefined;
let compute: ComputeShader | undefined;

async function initPipeline(): Promise<void> {
	await Shader.initialize();

	dataBuffer = new StorageBuffer({
		dataType: "array<f32>",
		size: 256,
		canCopyDst: true,
		canCopySrc: true,
	});

	compute = new ComputeShader({
		code: `
			@compute @workgroup_size(64)
			fn main(@builtin(global_invocation_id) id: vec3<u32>) {
				data[id.x] = data[id.x] + 1.0;
			}
		`,
		workgroupCount: [4, 1],
		workgroupSize: [64, 1, 1],
		bindingLayouts: [
			{
				default: [{ type: "storage", name: "data", binding: dataBuffer }],
			},
		],
	});

	await compute.ready;
}

const unsubscribe = Shader.onDeviceLost(async (info) => {
	console.warn(`WebGPU device lost (${info.reason}): ${info.message}`);

	// Release old JS/GPU wrapper references
	compute?.dispose();
	dataBuffer?.dispose();
	compute = undefined;
	dataBuffer = undefined;

	// If the loss was not an intentional teardown, re-initialize and rebuild
	if (info.reason !== "destroyed") {
		await initPipeline();
	}
});

await initPipeline();

// On app unmount:
unsubscribe();
compute?.dispose();
dataBuffer?.dispose();
Shader.dispose();
```

## Next Steps

- Build compute pipelines in [Compute Shaders](compute-shaders.md).
- Allocate typed storage and uniform buffers in [Buffers & Struct Serialization](buffers.md).
- Inspect compilation and validation errors in [Error Diagnostics & Labels](error-diagnostics.md).
