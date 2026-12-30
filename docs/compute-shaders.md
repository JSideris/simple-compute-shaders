# Compute Shaders

`ComputeShader` wraps a WebGPU compute pipeline (`GPUComputePipeline`). It automatically injects `@group` / `@binding` declarations, WGSL `const` `defines`, and optional built-in `execution_count` / `time` uniforms before your WGSL source.

## `ComputeShaderProps`

| Property | Type | Default | Description |
|---|---|---|---|
| `code` | `string \| string[]` | *required* | WGSL compute source. Arrays are joined with `"\n"`. Do **not** declare `@group` / `@binding` bindings or enabled built-in uniforms — they are auto-injected. |
| `bindingLayouts` | `BindingGroupDef[]` | `[]` | Array of named bind-group maps (`Record<string, BindingDef[]>`). Layout index `i` maps to `@group(i)` and entry index `j` maps to `@binding(j)`. All named groups within the same layout must declare identical binding names, types, `baseType`, and `dataType` in the same order. |
| `workgroupCount` | `[number, number] \| [number, number, number]` | *required* | Dispatch dimensions in **workgroups**, not pixels or elements. A `0` in any axis logs a warning at construction and skips `dispatch()` / `encodePass()` safely to prevent GPU crashes. |
| `workgroupSize` | `number \| [number, number] \| [number, number, number]` | `[1, 1, 1]` | Local workgroup size used by `calcWorkgroups()`, `dispatchFor()`, and `encodePassFor()`. Must match your WGSL `@workgroup_size(...)` for exact coverage. Each axis must be a positive integer. |
| `entryPoint` | `string` | `"main"` | WGSL compute entry point name. Must be a valid WGSL identifier. |
| `defines` | `Record<string, ShaderDefineValue>` | `undefined` | Compile-time WGSL `const <name> = <value>;` declarations injected at the top of the prelude **before** bindings (`number \| boolean \| string`). Numbers must be finite; strings are emitted as raw WGSL expressions (for example `"vec3(1.0, 0.0, 0.0)"`); keys must be valid WGSL identifiers. |
| `constants` | `Record<string, number>` | `undefined` | WebGPU pipeline-overridable constants forwarded to `compute.constants` for WGSL `override` declarations. |
| `useExecutionCountBuffer` | `boolean` | `true` | When `true`, injects a `u32` uniform incremented after each dispatch/pass. |
| `executionCountBufferName` | `string` | `"execution_count"` | WGSL variable name for the built-in execution-count uniform. |
| `useTimeBuffer` | `boolean` | `true` | When `true`, injects an `f32` elapsed-seconds uniform. |
| `timeBufferName` | `string` | `"time"` | WGSL variable name for the built-in time uniform. |
| `label` | `string` | `"ComputeShader"` | GPU debug label propagated to the shader module, pipeline, pipeline layout, bind group layouts, and bind groups. |

### `workgroupCount` vs. `workgroupSize` Normalization

- `workgroupCount` is always specified in **workgroups**, never raw element counts or pixels.
- In `workgroupSize`, a bare number `N` normalizes to `[N, N, N]` (applied uniformly to all three axes), while a 2-tuple `[x, y]` pads to `[x, y, 1]`. To match `@workgroup_size(64)` in WGSL, pass `workgroupSize: [64, 1, 1]` (not `64`).

## Instance Properties & Methods

| Member | Signature / Type | Description |
|---|---|---|
| `ready` | `Promise<void>` | Settles once shader module compilation and pipeline validation complete. Rejects with `ShaderCompilationError` or `ShaderValidationError` on failure. **Always `await shader.ready` before `encodePass()` or `encodePassFor()`.** |
| `workgroupSize` | `readonly [number, number, number]` | Normalized 3D workgroup size tuple. |
| `executionCount` | `number` | Current execution counter value. |
| `time` | `number` | Accumulated elapsed time in seconds since the first dispatch/pass. |
| `dispatch(opts?)` | `(opts?: ComputePassOptions) => void` | Records and immediately submits a single compute pass using the constructor `workgroupCount`. |
| `dispatchFor(x, y?, z?, opts?)` | `(x: number, y?: number, z?: number, opts?: ComputePassOptions) => void` | Computes workgroup counts from element dimensions `(x, y = 1, z = 1)` via `calcWorkgroups()` and submits a compute pass without mutating `props.workgroupCount`. |
| `encodePass(encoder, opts?)` | `(commandEncoder: GPUCommandEncoder, opts?: ComputePassOptions) => void` | Records a compute pass into an existing `GPUCommandEncoder` without submitting. Requires `await shader.ready`. Updates built-in uniforms via `writeEncoded()`. |
| `encodePassFor(encoder, x, y?, z?, opts?)` | `(commandEncoder: GPUCommandEncoder, x: number, y?: number, z?: number, opts?: ComputePassOptions) => void` | Element-count variant of `encodePass()`. Requires `await shader.ready`. |
| `calcWorkgroups(x, y?, z?)` | `(x: number, y?: number, z?: number) => [number, number, number]` | Computes `[wx, wy, wz]` workgroup counts using `this.workgroupSize`. |
| `setBinding(name, resource, opts?)` | `(name: string, resource: ShaderBindingResource, options?: { layoutIndex?: number; group?: string }) => void` | Replaces the GPU resource bound to `name` and rebuilds only affected `GPUBindGroup`s without recreating shader modules or pipelines. Validates resource kind, usage flags, and type compatibility. |
| `swapBindings(nameA, nameB, opts?)` | `(nameA: string, nameB: string, options?: { layoutIndex?: number; group?: string }) => void` | Swaps the bound resources of two slots that appear in the same bind group and rebuilds affected `GPUBindGroup`s without recreating pipelines. |
| `dispose()` / `destroy()` | `() => void` | Releases shader-owned resources (built-in uniform buffers, pipeline, and bind-group references). Does **not** dispose caller-owned bindings passed in `bindingLayouts`. Idempotent. |

## Standalone Workgroup Helpers

Three pure helpers are exported for sizing dispatches before constructing a `ComputeShader`:

```typescript
import {
	calcWorkgroups,
	dispatchSize,
	normalizeWorkgroupSize,
} from "simple-compute-shaders";

calcWorkgroups(1024, 64);               // 16 (0 returns 0; validates integer inputs)
dispatchSize(1024, [64, 1, 1]);         // [16, 1, 1]
dispatchSize([1024, 512], [16, 16]);    // [64, 32, 1]
normalizeWorkgroupSize();               // [1, 1, 1]
normalizeWorkgroupSize(8);              // [8, 8, 8]
normalizeWorkgroupSize([16, 16]);       // [16, 16, 1]
```

In `dispatchSize(elements, workgroupSize)`, a scalar `elements` value is treated as 1D (`[n, 1, 1]`), whereas a scalar `workgroupSize` applies uniformly to all three axes (`[n, n, n]`).

## Buffer Binding Types & Injected WGSL

Each `BindingDef` entry (`{ type, name, binding }`) in `bindingLayouts` injects a WGSL declaration at `@group(layoutIndex) @binding(entryIndex)`:

| `BindingType` | Required Resource | Injected WGSL Declaration | Typical Use |
|---|---|---|---|
| `"storage"` | `StorageBuffer` | `@group(G) @binding(B) var<storage, read_write> name: T;` | Read/write compute state buffers. |
| `"read-only-storage"` | `StorageBuffer` | `@group(G) @binding(B) var<storage, read> name: T;` | Read-only compute inputs, or binding compute output buffers inside a `RenderShader2d` fragment stage (as used by the Game of Life and RPS-9 examples). |
| `"uniform"` | `UniformBuffer` | `@group(G) @binding(B) var<uniform> name: T;` | Small read-only parameters and configuration structs. |

Texture and sampler slots use `"write-only-texture"`, `"read-only-texture"`, `"read-write-texture"`, or `"var"` (for sampled textures and `ShaderSampler`s). See [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md) for details.

## Named Bind Groups & Ping-Pong Patterns

`ComputePassOptions` accepts `{ bindGroups?: Record<number, string> }`, selecting a named group from `bindingLayouts` per layout index.

### Pattern A: Named-Group Ping-Pong (Game of Life Style)

Define two named groups (`group1` and `group2`) in layout `0` with swapped `StorageBuffer`s, then alternate them on each step. A companion `RenderShader2d` can bind the active buffer with `type: "read-only-storage"`:

```typescript
import { ComputeShader, RenderShader2d, StorageBuffer } from "simple-compute-shaders";

const stateA = new StorageBuffer({ dataType: "array<u32>", size: 1024 * 1024, canCopyDst: true });
const stateB = new StorageBuffer({ dataType: "array<u32>", size: 1024 * 1024, canCopyDst: true });

const stepShader = new ComputeShader({
	code: stepWgsl,
	workgroupCount: [64, 64],
	workgroupSize: [16, 16, 1],
	bindingLayouts: [
		{
			group1: [
				{ type: "storage", name: "currentState", binding: stateA },
				{ type: "storage", name: "nextState", binding: stateB },
			],
			group2: [
				{ type: "storage", name: "currentState", binding: stateB },
				{ type: "storage", name: "nextState", binding: stateA },
			],
		},
	],
});

const renderShader = new RenderShader2d({
	code: renderWgsl,
	canvas,
	bindingLayouts: [
		{
			group1: [{ type: "read-only-storage", name: "gridState", binding: stateB }],
			group2: [{ type: "read-only-storage", name: "gridState", binding: stateA }],
		},
	],
});

let step = 0;
function tick(): void {
	const group = step % 2 === 0 ? "group1" : "group2";
	stepShader.dispatch({ bindGroups: { 0: group } });
	renderShader.pass({ bindGroups: { 0: group } });
	step += 1;
}
```

### Pattern B: In-Place Rebinding (`setBinding` / `swapBindings`)

When you prefer a single `"default"` bind group without declaring alternate group maps, update bindings in place:

```typescript
// Swap two compatible slots in the same bind group without rebuilding the pipeline
stepShader.swapBindings("currentState", "nextState");

// Or replace a specific binding (optionally scoped to a layoutIndex and/or group)
stepShader.setBinding("currentState", stateB, { layoutIndex: 0, group: "default" });
```

## Built-In Injected Uniforms

When enabled (both are `true` by default), `Shader` appends a trailing bind-group layout containing:

| Default WGSL Name | WGSL Type | Rename Prop | Behavior |
|---|---|---|---|
| `execution_count` | `u32` | `executionCountBufferName` | Starts at `0` on the first dispatch/pass and increments after each execution. |
| `time` | `f32` | `timeBufferName` | `0.0` on the first run, then accumulated elapsed seconds between runs. |

Do not re-declare `execution_count` or `time` in your WGSL source; disable either via `useExecutionCountBuffer: false` or `useTimeBuffer: false`.

## WGSL-Plus Bindings

If you compile WGSL with [WGSL-Plus](https://www.npmjs.com/package/wgsl-plus), list binding names with **quoted** `#binding` directives:

```wgsl
#binding "data"
#binding "execution_count"
```

WGSL-Plus emits mapping comments in the compiled shader output:

```wgsl
//#!binding data _x0
//#!binding execution_count _x1
```

`Shader` parses `//#!binding <originalName> <obfuscatedName>` lines automatically and injects `@group` / `@binding` declarations using the obfuscated identifier so your TypeScript `bindingLayouts` keep readable names.

## Complete Runnable Example

```typescript
import { Shader, StorageBuffer, ComputeShader } from "simple-compute-shaders";

await Shader.initialize();

const elementCount = 2048;
const dataBuffer = new StorageBuffer({
	dataType: "array<f32>",
	size: elementCount,
	canCopyDst: true,
	canCopySrc: true,
});

const compute = new ComputeShader({
	code: `
		@compute @workgroup_size(64)
		fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
			let i = global_id.x;
			if (i >= COUNT) { return; }
			data[i] = data[i] * 2.0;
		}
	`,
	defines: { COUNT: `${elementCount}u` },
	workgroupCount: [32, 1],
	workgroupSize: [64, 1, 1],
	label: "double-array",
	bindingLayouts: [
		{
			default: [{ type: "storage", name: "data", binding: dataBuffer }],
		},
	],
});

await compute.ready;

const input = new Float32Array(elementCount);
for (let i = 0; i < elementCount; i++) {
	input[i] = i;
}

dataBuffer.write(input);
compute.dispatchFor(elementCount);

const output = await dataBuffer.read();
console.log(output[0], output[1], output[10]); // 0, 2, 20

compute.dispose();
dataBuffer.dispose();
```

## Next Steps

- Learn about buffer types, WGSL `bool` mapping, and AoS struct serialization in [Buffers & Struct Serialization](buffers.md).
- Chain compute and render passes into a single GPU submit in [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).
