# API Reference

Complete index of every public class, function, and type exported from `simple-compute-shaders` (`v0.3.2`).

## Core Classes

| Class | Key Members | Guide |
|---|---|---|
| `Shader` *(abstract)* | Static: `initialize(options?)`, `getDevice(options?)`, `onDeviceLost(listener)`, `dispose()` / `destroy()` *(v0.3.2 — destroys library-owned device only, never an injected caller-owned device)*, `isInitialized`, `device`, `adapter` *(in 0.3.1, default path populates `adapter` while BYO `device` leaves it unset; in 0.3.2, an optional injected `adapter` may be stored alongside BYO `device`, but callers must not assume `adapter` is always defined)*, `presentationFormat`. Instance: `ready`, `setBinding(name, resource, opts?)`, `swapBindings(nameA, nameB, opts?)`, `dispose()` / `destroy()`, `executionCount`, `time`. | [Initialization & Device Lifecycle](initialization.md), [Compute Shaders](compute-shaders.md) |
| `ComputeShader` | Extends `Shader`. `workgroupSize`, `dispatch(opts?)`, `dispatchFor(x, y?, z?, opts?)`, `encodePass(encoder, opts?)`, `encodePassFor(encoder, x, y?, z?, opts?)`, `calcWorkgroups(x, y?, z?)`. | [Compute Shaders](compute-shaders.md) |
| `RenderShader2d` | Extends `Shader`. Fullscreen-quad 2D fragment pipeline. `targetFormat`, `defaultTarget`, `pass(opts?)`, `encodePass(encoder, opts?)`, `setTarget(target \| null \| undefined)`. | [2D Render Shaders](render-shaders-2d.md) |
| `ShaderBuffer` *(abstract)* | `buffer`, `dataType`, `baseType`, `sizeBytes`, `sizeElements`, `uniformLayout`, `getUsageFlags()`, `write(value, offset?)` *(synchronous)*, `writeEncoded(commandEncoder, value, offset?)`, `read(offset?, length?)` *(asynchronous, element-indexed, internal staging)*, `dispose()` / `destroy()`. Note: WGSL `bool` maps to a 4-byte `u32` (`0` / `1`) on the host. | [Buffers & Struct Serialization](buffers.md) |
| `StorageBuffer` | Extends `ShaderBuffer` with `GPUBufferUsage.STORAGE`. | [Buffers & Struct Serialization](buffers.md) |
| `UniformBuffer` | Extends `ShaderBuffer` with `GPUBufferUsage.UNIFORM` (automatic 16-byte uniform layout padding). | [Buffers & Struct Serialization](buffers.md) |
| `IndirectBuffer` | Extends `ShaderBuffer` with `GPUBufferUsage.INDIRECT`. | [Buffers & Struct Serialization](buffers.md) |
| `ShaderTexture` | `texture`, `view`, `sampledView`, `storageView`, `format`, `width`, `height`, `depthOrArrayLayers`, `dimension`, `mipLevelCount`, `sampleCount`, `baseType`, `label`, `write(data, opts?)`, `createRenderView(opts?)`, static `ShaderTexture.getRenderViewMeta(view)`, `getMipExtent(mipLevel)`, role/layout helpers, `dispose()` / `destroy()`. | [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md) |
| `ShaderSampler` | `sampler`, `dataType`, `baseType`, `label`, `getSamplerBindingType()`, `dispose()` / `destroy()`. | [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md) |
| `PingPongTexturePair` | `a`, `b`, `read`, `write`, `swap()`, `bind(shader, readName, writeName)`, `swapAndBind(shader, readName, writeName)`, `dispose()` / `destroy()`. | [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md) |
| `ShaderCommandBatch` | `encoder`, `ownsEncoder`, `submit()`, `release()`, static `ShaderCommandBatch.run(record)`. | [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md) |

## Error Classes

| Class | Properties | Guide |
|---|---|---|
| `ShaderCompilationError` | Extends `Error`. `name: "ShaderCompilationError"`, `message: string`, `readonly label?: string`, `readonly messages: readonly CompilationMessageLike[]`. | [Error Diagnostics & Labels](error-diagnostics.md) |
| `ShaderValidationError` | Extends `Error`. `name: "ShaderValidationError"`, `message: string`, `readonly label?: string`. | [Error Diagnostics & Labels](error-diagnostics.md) |

## Functions

### Command Recording & Batching

| Function | Signature | Description |
|---|---|---|
| `recordPasses` | `(record: (encoder: GPUCommandEncoder) => void) => GPUCommandEncoder` | Creates an encoder, runs `record(encoder)`, and returns the unfinished encoder without submitting. Pair with `releasePassRecording(encoder)` after submitting. |
| `submitPasses` | `(record: (encoder: GPUCommandEncoder) => void) => void` | Creates an encoder, runs `record(encoder)`, finishes, submits to `Shader.device.queue`, and releases retained staging buffers in `finally`. |
| `releasePassRecording` | `(encoder: GPUCommandEncoder) => void` | Destroys internal staging buffers retained for `encoder` during `encodePass` / `writeEncoded`. Safe to call more than once. |

See [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).

### Workgroup Helpers

| Function | Signature | Description |
|---|---|---|
| `calcWorkgroups` | `(count: number, workgroupSize: number) => number` | Validated `Math.ceil(count / workgroupSize)` (`0` for `count === 0`). |
| `dispatchSize` | `(elements: number \| [number, number] \| [number, number, number], workgroupSize: number \| [number, number] \| [number, number, number]) => [number, number, number]` | Computes 3D workgroup counts from 1D/2D/3D element counts and workgroup sizes. Scalar `elements` is 1D (`[n, 1, 1]`); scalar `workgroupSize` applies to all axes (`[n, n, n]`). |
| `normalizeWorkgroupSize` | `(workgroupSize?: number \| [number, number] \| [number, number, number]) => [number, number, number]` | Normalizes an optional workgroup size to a validated positive-integer 3-tuple (defaults to `[1, 1, 1]`). |

See [Compute Shaders](compute-shaders.md).

### Blending

| Function | Signature | Description |
|---|---|---|
| `resolveBlendState` | `(blend?: GPUBlendState \| BlendPreset) => GPUBlendState \| undefined` | Resolves a `BlendPreset` string or raw `GPUBlendState` for pipeline color targets (`"none"` / `undefined` returns `undefined`). |

See [2D Render Shaders](render-shaders-2d.md).

### Profiling

| Function | Signature | Description |
|---|---|---|
| `measurePass` | `(work: () => void \| Promise<void>, options?: { device?: GPUDevice }) => Promise<MeasurePassResult>` | Measures CPU wall-clock milliseconds spanning `await work()` and `await device.queue.onSubmittedWorkDone()`. |
| `createTimestampProfiler` | `(options?: { device?: GPUDevice; count?: number }) => TimestampProfiler` | Creates a timestamp `GPUQuerySet` (default `count: 2`). Requires `"timestamp-query"` on the device; throws clearly if unsupported. |

See [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).

### Prelude & Error Formatting

| Function | Signature | Description |
|---|---|---|
| `countPreludeLines` | `(prelude: string) => number` | Counts line terminators (`\r\n`, `\n`, `\r`) in an injected WGSL prelude. |
| `mapShaderLine` | `(reportedLine: number, preludeLineCount: number) => MappedShaderLine` | Maps a 1-based compiler line number to `{ kind: "prelude" \| "user", line }`. |
| `formatCompilationMessage` | `(message: CompilationMessageLike, options: { label?: string; preludeLineCount: number }) => string` | Formats a compilation message with optional label and prelude-aware line/column coordinates. |

See [Error Diagnostics & Labels](error-diagnostics.md).

## Exported Types

### Initialization & Lifecycle

| Type | Definition / Purpose |
|---|---|
| `InitializeOptions` | `{ adapterOptions?, deviceDescriptor?, device?, adapter?, presentationFormat?, onDeviceLost? }` for `Shader.initialize()` / `Shader.getDevice()`. |
| `DeviceLostListener` | `(info: GPUDeviceLostInfo) => void` callback registered via `Shader.onDeviceLost()` or `InitializeOptions.onDeviceLost`. |

See [Initialization & Device Lifecycle](initialization.md).

### Shaders & Bindings

| Type | Definition / Purpose |
|---|---|
| `BaseShaderProps` | Shared constructor options for `ComputeShader` and `RenderShader2d` (`code`, `bindingLayouts`, `label`, `defines`, `constants`, `useExecutionCountBuffer`, `executionCountBufferName`, `useTimeBuffer`, `timeBufferName`). |
| `BindingDef` | `{ type: BindingType; name: string; binding: ShaderBuffer \| ShaderTexture \| ShaderSampler }`. |
| `BindingGroupDef` | `Record<string, BindingDef[]>` — map of named bind groups for one `@group(i)` layout. |
| `BindingType` | `"storage" \| "read-only-storage" \| "uniform" \| "write-only-texture" \| "read-only-texture" \| "read-write-texture" \| "var"`. |
| `ShaderDefineValue` | `number \| boolean \| string` value for `BaseShaderProps.defines`. |
| `ShaderBindingResource` | `ShaderBuffer \| ShaderTexture \| ShaderSampler` accepted by `setBinding()`. |
| `ComputeShaderProps` | Extends `BaseShaderProps` with `workgroupCount`, `workgroupSize?`, `entryPoint?`. |
| `ComputePassOptions` | `{ bindGroups?: Record<number, string> }`. |
| `RenderShader2dProps` | Extends `BaseShaderProps` with `canvas?`, `target?`, `targetFormat?`, `blend?`, `writeMask?`, `vertexEntryPoint?`, `fragmentEntryPoint?`, `sizeBufferStyle?`, `canvasWidthName?`, `canvasHeightName?`, `canvasSizeName?`. |
| `RenderPassOptions` | `{ bindGroups?, target?, clearValue?, clearColor?, loadOp?, storeOp?, view?, mipLevel?, baseArrayLayer? }`. |
| `BlendPreset` | `"none" \| "alpha" \| "additive" \| "multiply" \| "premultiplied-alpha"`. |

See [Compute Shaders](compute-shaders.md) and [2D Render Shaders](render-shaders-2d.md).

### Buffers & WGSL Type Aliases

| Type | Definition / Purpose |
|---|---|
| `BufferProps` | Constructor props for `StorageBuffer`, `UniformBuffer`, and `IndirectBuffer` (`dataType`, `size?`, `structName?`, `fields?`, `initialValue?`, plus `Usage` flags). |
| `Usage` | `{ canCopySrc?: boolean; canCopyDst?: boolean; canQueryResolve?: boolean }`. |
| `StructField` | `{ name: string; dataType: WgslPrimative \| WgslVec \| WgslMatrix \| WgslAtomic \| WgslStruct; offset?: number; structName?: string; fields?: StructField[] }`. |
| `WgslPrimative` | `` `${"u" \| "f" \| "i"}32` \| "bool" `` *(note exact exported spelling `WgslPrimative`; `bool` serializes as 4-byte `u32` `0`/`1`)*. |
| `WgslAtomic` | `` `atomic<${"u32" \| "i32"}>` ``. |
| `WgslVec` | `` `vec${2 \| 3 \| 4}<${WgslPrimative}>` ``. |
| `WgslMatrix` | `` `mat${2 \| 3 \| 4}x${2 \| 3 \| 4}<${WgslPrimative}>` ``. |
| `WgslArray` | `` `array<${WgslPrimative \| WgslVec \| WgslMatrix \| WgslAtomic}>` ``. |
| `WgslStruct` | `"struct"`. |
| `WgslTexture` | Sampled (`texture_1d/2d/2d_array/3d/cube/cube_array/multisampled_2d<...>`, `texture_depth_*`, `texture_external`) and storage (`texture_storage_1d/2d/2d_array/3d<WgslStorageFormat, read \| write \| read_write>`) WGSL texture types. |
| `WgslStorageFormat` | `"rgba8unorm" \| "rgba8snorm" \| "rgba8uint" \| "rgba8sint" \| "rgba16uint" \| "rgba16sint" \| "rgba16float" \| "rgba32uint" \| "rgba32sint" \| "rgba32float"`. |
| `WgslSampler` | `"sampler" \| "sampler_comparison"`. |

See [Buffers & Struct Serialization](buffers.md).

### Textures, Samplers & Ping-Pong

| Type | Definition / Purpose |
|---|---|
| `TextureProps` | Constructor props for `ShaderTexture` (`dataType`, `width`, `height`, `depthOrArrayLayers?`, `format?`, `dimension?`, `mipLevelCount?`, `sampleCount?`, `label?`, `canCopySrc?`, `canCopyDst?`, `canRenderAttachment?`, `gpuTexture?`, `storageAccess?`, `sampledAs?`). |
| `StorageTextureAccess` | `"read" \| "write" \| "read_write"` (WGSL storage texture access). |
| `GpuStorageTextureAccess` | `"read-only" \| "write-only" \| "read-write"` (WebGPU bind-group layout storage texture access). |
| `TextureBindingRole` | `"sampled" \| "storage"` bind-group slot role for `ShaderTexture`. |
| `ShaderTextureRenderViewMeta` | `{ mipLevel: number; baseArrayLayer: number; texture: ShaderTexture }` returned by `ShaderTexture.getRenderViewMeta()`. |
| `SamplerProps` | Constructor props for `ShaderSampler` (`addressModeU/V/W`, filter modes, `lodMinClamp`, `lodMaxClamp`, `compare`, `maxAnisotropy`, `bindingType`, `dataType`, `gpuSampler`, `label`). |
| `PingPongTexturePairProps` | Constructor props for `PingPongTexturePair` (`format`, `width`, `height`, `depthOrArrayLayers?`, `dimension?`, `mipLevelCount?`, `label?`, `canCopySrc?`, `canCopyDst?`, `storageAccess?`, `sampledAs?`). |

See [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md).

### Profiling & Diagnostics

| Type | Definition / Purpose |
|---|---|
| `MeasurePassResult` | `{ cpuMs: number }` returned by `measurePass()`. |
| `TimestampProfiler` | `{ readonly querySet: GPUQuerySet; destroy(): void }` returned by `createTimestampProfiler()`. |
| `MappedShaderLine` | `{ kind: "user"; line: number } \| { kind: "prelude"; line: number }` returned by `mapShaderLine()`. |
| `CompilationMessageLike` | `{ type: string; lineNum: number; linePos: number; message: string }` stored on `ShaderCompilationError.messages`. |

See [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md) and [Error Diagnostics & Labels](error-diagnostics.md).

## Next Steps

- Learn how coding agents index this documentation in [AI-Agent Docs (`llms.txt`)](ai-agent-docs.md).
- Explore interactive WebGPU demos in the [Showcase](./showcase.html) or run performance suites in [Benchmarks](./benchmarks.html).
