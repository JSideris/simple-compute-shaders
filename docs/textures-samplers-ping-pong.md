# Textures, Samplers & Ping-Pong

WebGPU textures and samplers are first-class resources in `simple-compute-shaders`, modeled by `ShaderTexture`, `ShaderSampler`, and `PingPongTexturePair` rather than buffer classes.

## `ShaderTexture`

`ShaderTexture` wraps a `GPUTexture` and manages sampled (`texture_*`), storage (`texture_storage_*`), and render-attachment views. Creating a `ShaderTexture` requires `Shader.isInitialized === true`.

### `TextureProps`

| Property | Type | Default | Description |
|---|---|---|---|
| `dataType` | `WgslTexture` | *required* | WGSL texture type injected into shader bindings: sampled (`texture_1d`, `texture_2d`, `texture_2d_array`, `texture_3d`, `texture_cube`, `texture_cube_array`, `texture_multisampled_2d` of `<f32 \| i32 \| u32>`, `texture_depth_*`, `texture_external`) or storage (`texture_storage_1d/2d/2d_array/3d<WgslStorageFormat, read \| write \| read_write>`). |
| `width` | `number` | *required* | Texture width in texels (finite positive integer). |
| `height` | `number` | *required* | Texture height in texels (finite positive integer). |
| `depthOrArrayLayers` | `number` | `1` | Depth (for `"3d"`) or array layer count (finite positive integer). |
| `format` | `GPUTextureFormat` | inferred for storage | GPU texture format. **Required** for sampled textures; inferred from the storage `dataType` when omitted. |
| `dimension` | `GPUTextureDimension` | `"2d"` | Underlying `GPUTexture` dimension (`"1d"`, `"2d"`, or `"3d"`). |
| `mipLevelCount` | `number` | `1` | Number of mip levels allocated on the texture. |
| `sampleCount` | `number` | `1` | MSAA sample count. Values `> 1` or `texture_*multisampled_2d` automatically add `GPUTextureUsage.RENDER_ATTACHMENT`. |
| `label` | `string` | `undefined` | GPU debug label applied to the `GPUTexture` and derived views (`${label}:sampled`, `${label}:storage`, `${label}:render`). |
| `canCopySrc` | `boolean` | `false` | Adds `GPUTextureUsage.COPY_SRC`. |
| `canCopyDst` | `boolean` | `false` | Adds `GPUTextureUsage.COPY_DST` (required for `write()`). |
| `canRenderAttachment` | `boolean` | `false` | Adds `GPUTextureUsage.RENDER_ATTACHMENT` (required when using the texture as an offscreen `RenderShader2d` color target). |
| `gpuTexture` | `GPUTexture` | `undefined` | Optional caller-owned `GPUTexture`. Validates required `GPUTextureUsage` flags at construction, creates views, and is **never** destroyed by `dispose()`. |
| `storageAccess` | `StorageTextureAccess` | `undefined` | Dual-usage option (`"read" \| "write" \| "read_write"`) on a **sampled-primary** texture. Adds `STORAGE_BINDING` and creates a 1-mip `storageView`. Throws on storage-primary or cube/cube-array textures. |
| `sampledAs` | `WgslTexture` | `undefined` | Dual-usage option on a **storage-primary** texture (for example `"texture_2d<f32>"`). Adds `TEXTURE_BINDING` and creates a `sampledView`. Throws on sampled-primary textures. |

> Specify **at most one** of `storageAccess` or `sampledAs` when creating a dual-usage texture — combining both throws.

Supported `WgslStorageFormat` values for storage textures:

`rgba8unorm`, `rgba8snorm`, `rgba8uint`, `rgba8sint`, `rgba16uint`, `rgba16sint`, `rgba16float`, `rgba32uint`, `rgba32sint`, `rgba32float`.

### Properties, Views & Methods

| Member | Type / Signature | Description |
|---|---|---|
| `texture` | `GPUTexture \| null` | Underlying WebGPU texture (`null` after `dispose()`). |
| `view` | `GPUTextureView \| null` | Canonical view: `storageView` for storage-only textures, `sampledView ?? storageView` otherwise. |
| `sampledView` | `GPUTextureView \| null` | Sampled (`texture_*`) view across configured mips/layers. |
| `storageView` | `GPUTextureView \| null` | 1-mip (`baseMipLevel: 0, mipLevelCount: 1`) storage (`texture_storage_*`) view; `null` for sampled-only textures. |
| `format`, `width`, `height`, `depthOrArrayLayers`, `dimension`, `mipLevelCount`, `sampleCount`, `baseType`, `label` | instance fields | Resolved texture metadata (`baseType` is `"float" \| "int" \| "uint" \| "mixed"`). |
| `write(data, options?)` | `(data: ArrayBufferView, options?: { x?, y?, z?, width?, height?, depthOrArrayLayers?, mipLevel? }) => void` | Uploads tightly packed texel data via `queue.writeTexture`. Requires `canCopyDst: true`. Validates `mipLevel` and origin+size bounds against `getMipExtent(mipLevel)` and automatically pads `bytesPerRow` to WebGPU's 256-byte alignment when needed. |
| `createRenderView(options?)` | `(options?: { mipLevel?: number; baseArrayLayer?: number; arrayLayerCount?: number }) => GPUTextureView` | Creates a 1-mip render-attachment view and records internal `ShaderTextureRenderViewMeta` (`{ mipLevel, baseArrayLayer, texture }`) so `RenderShader2d` derives size uniforms automatically. |
| `ShaderTexture.getRenderViewMeta(view)` | `(view: GPUTextureView) => ShaderTextureRenderViewMeta \| undefined` | Static lookup returning mip/layer metadata for views created by `createRenderView()`, or `undefined` for external views. |
| `getMipExtent(mipLevel)` | `(mipLevel: number) => { width: number; height: number; depthOrArrayLayers: number }` | Halves `width`/`height` (and `depthOrArrayLayers` for `"3d"` textures) per level clamped to `>= 1`; array/cube layer counts remain constant. |
| Role & layout helpers | `isStorageTexture()`, `supportsSampledBinding()`, `supportsStorageBinding()`, `isMultisampled()`, `getStorageAccess()`, `getSampleType()`, `getViewDimension(role?)`, `getUsageFlags()`, `assertCompatibleWithRole(role)` | Inspect or validate texture capabilities and bind-group layout compatibility. |
| `dispose()` / `destroy()` | `() => void` | Destroys an owned `GPUTexture` (never a caller-owned `gpuTexture`), clears view references, and unsubscribes from device-lost. Idempotent. |

### Sample-Type Inference & 32-Bit Float Formats

`getSampleType()` infers the WebGPU `GPUTextureSampleType` from the texture format and component type (`"depth"` for depth formats, `"sint"` for `i32`, `"uint"` for `u32`, `"float"` for filterable float formats). Note that `r32float`, `rg32float`, and `rgba32float` resolve to `"unfilterable-float"`, so pairing them with a sampler requires `new ShaderSampler({ bindingType: "non-filtering" })` (with nearest filtering).

## Texture & Sampler Binding Types

In `bindingLayouts`, choose the `BindingType` matching the slot role:

| `BindingType` | Resource | Texture Role / View | Injected WGSL Declaration |
|---|---|---|---|
| `"write-only-texture"` | `ShaderTexture` (storage-capable) | `"storage"` (`storageView`) | `@group(G) @binding(B) var name: texture_storage_...;` |
| `"read-only-texture"` | `ShaderTexture` (storage-capable) | `"storage"` (`storageView`) | `@group(G) @binding(B) var name: texture_storage_...;` |
| `"read-write-texture"` | `ShaderTexture` (storage-capable) | `"storage"` (`storageView`) | `@group(G) @binding(B) var name: texture_storage_...;` |
| `"var"` | `ShaderTexture` (sampled-capable) | `"sampled"` (`sampledView`) | `@group(G) @binding(B) var name: texture_...;` |
| `"var"` | `ShaderSampler` | sampler | `@group(G) @binding(B) var name: sampler;` (or `sampler_comparison`) |

## `ShaderSampler`

`ShaderSampler` wraps a `GPUSampler` for regular filtering, non-filtering, or comparison sampling. Always bind samplers with `type: "var"` in `bindingLayouts`. Creating a `ShaderSampler` requires `Shader.isInitialized === true`.

### `SamplerProps`

`new ShaderSampler(props?: SamplerProps)` defaults to `{}`:

| Property | Type | Default | Description |
|---|---|---|---|
| `addressModeU` / `addressModeV` / `addressModeW` | `GPUAddressMode` | WebGPU default (`"clamp-to-edge"`) | Addressing mode per axis (`"clamp-to-edge"`, `"repeat"`, `"mirror-repeat"`). |
| `magFilter` / `minFilter` | `GPUFilterMode` | WebGPU default (`"nearest"`) | Magnification and minification filter modes (`"nearest"` or `"linear"`). |
| `mipmapFilter` | `GPUMipmapFilterMode` | WebGPU default (`"nearest"`) | Mipmap filter mode (`"nearest"` or `"linear"`). |
| `lodMinClamp` / `lodMaxClamp` | `number` | `0` / `32` | Level-of-detail clamp range. Validated so `0 <= lodMinClamp <= lodMaxClamp`. |
| `compare` | `GPUCompareFunction` | `undefined` | Comparison function for depth/shadow samplers. Setting `compare` infers `bindingType: "comparison"` and `dataType: "sampler_comparison"`. |
| `maxAnisotropy` | `number` | `undefined` (WebGPU `1`) | Anisotropic filtering level (`>= 1`). Values `> 1` require `magFilter`, `minFilter`, and `mipmapFilter` to all be `"linear"`. |
| `bindingType` | `GPUSamplerBindingType` | inferred (`"filtering"` or `"comparison"`) | Bind-group layout sampler type: `"filtering"`, `"non-filtering"`, or `"comparison"`. `"non-filtering"` is incompatible with `"linear"` filter modes; `"comparison"` requires `compare`. |
| `dataType` | `WgslSampler` | inferred (`"sampler"` or `"sampler_comparison"`) | Injected WGSL sampler type. `"sampler_comparison"` requires `compare`; `"sampler"` is incompatible with comparison samplers. |
| `gpuSampler` | `GPUSampler` | `undefined` | Optional caller-owned `GPUSampler` (skips `device.createSampler()`). |
| `label` | `string` | `undefined` | GPU debug label passed to `device.createSampler()`. |

### `ShaderSampler` Methods

- `getSamplerBindingType(): GPUSamplerBindingType` — returns the resolved `"filtering" | "non-filtering" | "comparison"` layout binding type.
- `dispose()` / `destroy(): void` — clears this wrapper's `sampler` reference and unsubscribes from device-lost. Idempotent (`GPUSampler` has no native destroy API, so caller-owned `gpuSampler` handles remain untouched).

## `PingPongTexturePair`

`PingPongTexturePair` manages an A/B pair of dual-usage `ShaderTexture`s (each created with both `TEXTURE_BINDING` and `STORAGE_BINDING`) for iterative compute simulations and multi-pass image filters.

### `PingPongTexturePairProps`

| Property | Type | Default | Description |
|---|---|---|---|
| `format` | `GPUTextureFormat` | *required* | Shared texture format for both textures. |
| `width` | `number` | *required* | Texture width in texels. |
| `height` | `number` | *required* | Texture height in texels. |
| `depthOrArrayLayers` | `number` | `1` | Depth or array layer count. |
| `dimension` | `GPUTextureDimension` | `"2d"` | Underlying texture dimension. |
| `mipLevelCount` | `number` | `1` | Number of mip levels. |
| `label` | `string` | `undefined` | Base label; internal textures are labeled `${label}:a` and `${label}:b`. |
| `canCopySrc` / `canCopyDst` | `boolean` | `false` | Optional copy usage flags forwarded to both textures. |
| `storageAccess` | `StorageTextureAccess` | `"write"` | Storage access mode used when bound as a storage texture (`"read" \| "write" \| "read_write"`). |
| `sampledAs` | `WgslTexture` | `"texture_2d<f32>"` | Sampled WGSL texture type used when bound with `type: "var"`. |

### Properties & Methods

| Member | Type / Signature | Description |
|---|---|---|
| `a` / `b` | `readonly ShaderTexture` | The two underlying dual-usage textures. |
| `read` | `ShaderTexture` (getter) | Texture currently assigned to the sampled / read role (`a` initially, `b` after an odd number of `swap()` calls). |
| `write` | `ShaderTexture` (getter) | Texture currently assigned to the storage / write role (`b` initially, `a` after an odd number of `swap()` calls). |
| `swap()` | `() => void` | Flips which texture is `read` vs. `write` without modifying any shader. |
| `bind(shader, readName, writeName)` | `(shader: Shader, readName: string, writeName: string) => void` | Updates `readName` and `writeName` via `shader.setBinding()`, rebuilding bind groups without recreating pipelines. |
| `swapAndBind(shader, readName, writeName)` | `(shader: Shader, readName: string, writeName: string) => void` | Calls `swap()` followed by `bind(shader, readName, writeName)`. |
| `dispose()` / `destroy()` | `() => void` | Disposes both owned textures (`a` and `b`). Idempotent. |

## Complete Ping-Pong Compute Loop Example

```typescript
import {
	Shader,
	PingPongTexturePair,
	ShaderSampler,
	ComputeShader,
	dispatchSize,
} from "simple-compute-shaders";

await Shader.initialize();

const width = 512;
const height = 512;

const pair = new PingPongTexturePair({
	format: "rgba8unorm",
	width,
	height,
	canCopyDst: true,
	label: "blur-field",
});

// Seed the initial read texture with RGBA texels
const seed = new Uint8Array(width * height * 4);
for (let i = 0; i < width * height; i++) {
	seed[i * 4 + 0] = (i % width) & 0xff;
	seed[i * 4 + 1] = Math.floor(i / width) & 0xff;
	seed[i * 4 + 2] = 128;
	seed[i * 4 + 3] = 255;
}
pair.read.write(seed);

const linearSampler = new ShaderSampler({
	magFilter: "linear",
	minFilter: "linear",
	addressModeU: "clamp-to-edge",
	addressModeV: "clamp-to-edge",
	label: "blur-sampler",
});

const blurStep = new ComputeShader({
	code: `
		@compute @workgroup_size(16, 16)
		fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
			let dims = textureDimensions(dst);
			if (gid.x >= dims.x || gid.y >= dims.y) { return; }

			let uv = (vec2<f32>(gid.xy) + 0.5) / vec2<f32>(dims);
			let texel = 1.0 / vec2<f32>(dims);

			let c = textureSampleLevel(src, linearSampler, uv, 0.0);
			let l = textureSampleLevel(src, linearSampler, uv - vec2<f32>(texel.x, 0.0), 0.0);
			let r = textureSampleLevel(src, linearSampler, uv + vec2<f32>(texel.x, 0.0), 0.0);
			let u = textureSampleLevel(src, linearSampler, uv - vec2<f32>(0.0, texel.y), 0.0);
			let d = textureSampleLevel(src, linearSampler, uv + vec2<f32>(0.0, texel.y), 0.0);

			let avg = (c * 4.0 + l + r + u + d) / 8.0;
			textureStore(dst, vec2<i32>(gid.xy), avg);
		}
	`,
	workgroupCount: dispatchSize([width, height], [16, 16]),
	workgroupSize: [16, 16, 1],
	label: "blur-step",
	bindingLayouts: [
		{
			default: [
				{ type: "var", name: "src", binding: pair.read },
				{ type: "var", name: "linearSampler", binding: linearSampler },
				{ type: "write-only-texture", name: "dst", binding: pair.write },
			],
		},
	],
});

await blurStep.ready;

for (let iteration = 0; iteration < 8; iteration++) {
	blurStep.dispatchFor(width, height);
	pair.swapAndBind(blurStep, "src", "dst");
}

// After the loop, `pair.read` holds the latest blurred result.
blurStep.dispose();
linearSampler.dispose();
pair.dispose();
```

## Next Steps

- Chain compute passes and offscreen render targets into a single GPU submit in [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).
- Inspect compilation errors, validation scopes, and debug labels in [Error Diagnostics & Labels](error-diagnostics.md).
