# Buffers & Struct Serialization

`ShaderBuffer` is the abstract base class for typed WebGPU buffers with WGSL-aware byte sizing, alignment, struct serialization, and element-indexed CPU ↔ GPU transfers.

## Buffer Classes

| Class | Primary `GPUBufferUsage` | Typical Use |
|---|---|---|
| `StorageBuffer` | `GPUBufferUsage.STORAGE` | Large read/write (`"storage"`) or read-only (`"read-only-storage"`) compute and fragment buffers. |
| `UniformBuffer` | `GPUBufferUsage.UNIFORM` | Small constant/parameter buffers (`"uniform"`). Automatically applies WGSL uniform address-space layout rules (`uniformLayout === true`). |
| `IndirectBuffer` | `GPUBufferUsage.INDIRECT` | GPU-driven indirect dispatch or draw argument buffers. |

All concrete buffer subclasses inherit `buffer`, `dataType`, `baseType`, `sizeBytes`, `sizeElements`, `uniformLayout`, `getUsageFlags()`, `write()`, `writeEncoded()`, `read()`, and `dispose()` / `destroy()` from `ShaderBuffer`.

## `BufferProps` & `Usage` Flags

| Property | Type | Description |
|---|---|---|
| `dataType` | `WgslPrimative \| WgslAtomic \| WgslVec \| WgslMatrix \| WgslArray \| WgslStruct` | WGSL store type for the buffer (see [Supported `dataType` Families](#supported-datatype-families)). |
| `size` | `number` | Element count (not bytes). **Required** for `array<...>` types; **optional** (defaults to `1`) for `"struct"` (array-of-structs); omitted for scalars, vectors, matrices, and atomics. |
| `structName` | `string` | Required when `dataType: "struct"`. Must match the WGSL `struct` name declared in your shader. |
| `fields` | `StructField[]` | Required when `dataType: "struct"`. Each `StructField` has `{ name, dataType, offset?, structName?, fields? }`, supporting nested structs (optional `structName` defaults to `${parentStructName}_${field.name}`) and optional manual byte `offset` (`Math.max(alignedOffset, field.offset)`). |
| `initialValue` | `ArrayLike<number>` | Optional initial contents uploaded at creation via `mappedAtCreation: true` (automatically serializes structs, matrices, `bool`, and padded arrays). |
| `canCopyDst` | `boolean` | Adds `GPUBufferUsage.COPY_DST`. **Required** for `write()` and `writeEncoded()`. |
| `canCopySrc` | `boolean` | Adds `GPUBufferUsage.COPY_SRC`. **Required** for `read()`. |
| `canQueryResolve` | `boolean` | Adds `GPUBufferUsage.QUERY_RESOLVE` (for timestamp/query resolve targets). |

## Supported `dataType` Families

| Type Alias | Allowed Values | Notes |
|---|---|---|
| `WgslPrimative` | `"u32" \| "f32" \| "i32" \| "bool"` | 4-byte scalar types (`bool` is mapped to `u32` on the host; see below). |
| `WgslAtomic` | `"atomic<u32>" \| "atomic<i32>"` | 4-byte atomic scalars. |
| `WgslVec` | `` `vec${2 \| 3 \| 4}<${WgslPrimative}>` `` | 2-, 3-, or 4-component vectors. |
| `WgslMatrix` | `` `mat${2 \| 3 \| 4}x${2 \| 3 \| 4}<${WgslPrimative}>` `` | Stored column-major; 2-row matrices use an 8-byte column stride, while 3-row and 4-row matrices use a 16-byte column stride. |
| `WgslArray` | `` `array<${WgslPrimative \| WgslVec \| WgslMatrix \| WgslAtomic}>` `` | Requires `size` (element count). |
| `WgslStruct` | `"struct"` | Requires `structName` and `fields`; optional `size` (defaults to `1`). |

> **Note:** Textures and samplers are **not** buffer data types. Use `ShaderTexture` and `ShaderSampler` instead — see [Textures, Samplers & Ping-Pong](textures-samplers-ping-pong.md).

## WGSL `bool` Host Mapping

WGSL `bool` is **not** host-shareable in uniform or storage buffers. To keep TypeScript buffer descriptors ergonomic, `ShaderBuffer` maps `bool` (including `vecN<bool>`, `array<bool>`, and `bool` struct fields) to a 4-byte `u32` (`0` for falsy, `1` for truthy; `baseType === "uint"`) during JS ↔ GPU serialization and deserialization, and emits `u32` in the injected WGSL declaration.

```typescript
import { ComputeShader, StorageBuffer } from "simple-compute-shaders";

const enabledFlags = new StorageBuffer({
	dataType: "array<bool>",
	size: 4,
	initialValue: [1, 0, 1, 0],
	canCopyDst: true,
	canCopySrc: true,
});

const shader = new ComputeShader({
	code: `
		@compute @workgroup_size(4)
		fn main(@builtin(global_invocation_id) id: vec3<u32>) {
			// Injected declaration: var<storage, read_write> flags: array<u32>;
			let isActive = flags[id.x] != 0u;
			flags[id.x] = select(1u, 0u, isActive);
		}
	`,
	workgroupCount: [1, 1],
	workgroupSize: [4, 1, 1],
	bindingLayouts: [
		{
			default: [{ type: "storage", name: "flags", binding: enabledFlags }],
		},
	],
});

enabledFlags.write(new Uint32Array([1, 0, 1, 0]));
shader.dispatch();
const result = await enabledFlags.read(); // Uint32Array [0, 1, 0, 1]
```

## Struct Buffers

Set `dataType: "struct"` with `structName`, `fields`, and optional `size` (for an array of structs) to serialize structured data automatically according to WGSL layout rules:

```typescript
import { StorageBuffer } from "simple-compute-shaders";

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

Declare the matching struct in WGSL (the library injects `@group(...) @binding(...) var<storage, read_write> particles: array<Particle, 256>;` automatically):

```wgsl
struct Particle {
	position: vec3<f32>,
	velocity: vec3<f32>,
}
```

### Automatic WGSL Alignment & Padding

`ShaderBuffer` computes member offsets and struct strides automatically:

| WGSL Type | Alignment (bytes) | Size (bytes) |
|---|---|---|
| `f32`, `u32`, `i32`, `bool`, `atomic<u32>`, `atomic<i32>` | `4` | `4` |
| `vec2<T>` | `8` | `8` |
| `vec3<T>` | `16` | `12` |
| `vec4<T>` | `16` | `16` |
| `matCx2<T>` | `8` | `C * 8` |
| `matCx3<T>`, `matCx4<T>` | `16` | `C * 16` |
| `struct` | `max(member alignments)` (min `16` in uniform buffers) | Rounded up to struct alignment |

### Uniform Address-Space Padding

In WGSL uniform buffers (`UniformBuffer`), struct alignment is at least 16 bytes and array element strides must be multiples of 16 bytes. Whenever a `UniformBuffer` struct or array requires extra padding or explicit `field.offset` overrides, `UniformBuffer` automatically emits companion prelude declarations before the injected binding:

- Structs needing uniform padding emit a `<StructName>_scs_uniform` struct with `@size` / `@align` gap fields.
- Uniform arrays whose element stride is not already a multiple of 16 bytes emit a `<elem>_scs_uniform_elem` wrapper struct with `@size(stride)`.

### Flattened Host Arrays & Return Types

- **Flattened layout**: Pass struct values to `initialValue`, `write()`, and `writeEncoded()` in field declaration order **without** manual padding slots. For `Particle` above (`vec3<f32>` + `vec3<f32>`), each particle is 6 tightly packed floats in JS even though its GPU stride is 32 bytes.
- **Write validation**: `write()` and `writeEncoded()` check that `value.length` is an exact multiple of the number of scalar values per struct and throw an `Error` otherwise.
- **`read()` return types**:
  - `Float32Array` when all fields are `f32` or when the struct mixes numeric types (`baseType === "float" | "mixed"`).
  - `Uint32Array` when all fields are `u32` / `bool` (`baseType === "uint"`).
  - `Int32Array` when all fields are `i32` (`baseType === "int"`).

## Reading and Writing

```typescript
// Synchronous CPU -> GPU upload (queue.writeBuffer). Offset is in elements (or struct indices).
particles.write(new Float32Array([0, 1, 2, 0.1, 0.2, 0.3]), 0);

// Encoder-ordered CPU -> GPU upload for multi-pass batches (copyBufferToBuffer).
particles.writeEncoded(commandEncoder, new Float32Array([1, 2, 3, 0, 0, 0]), 0);

// Asynchronous GPU -> CPU readback. Offset and length are in elements (default: remaining elements).
const slice = await particles.read(0, 16);

// Destroy primary GPUBuffer and any cached internal staging buffer (idempotent).
particles.dispose(); // alias: particles.destroy()
```

### Key Transfer Rules

- **`write(value, offset = 0)`**: Synchronous (`queue.writeBuffer`). `offset` is in **elements** (struct indices for struct buffers), not bytes. Requires `canCopyDst: true`.
- **`writeEncoded(commandEncoder, value, offset = 0)`**: Stages data into an internal per-call copy buffer and records `commandEncoder.copyBufferToBuffer(...)`, ensuring multiple passes recorded into the same `GPUCommandEncoder` see distinct values instead of later `queue.writeBuffer` calls overwriting earlier passes. Requires `canCopyDst: true`. See [Offscreen Render Targets & Compute-to-Render Chaining](offscreen-chaining.md).
- **`await read(offset = 0, length?)`**: Asynchronous. `offset` and `length` are in **elements** (omitting `length` reads all remaining elements from `offset`). Requires `canCopySrc: true`.
- **Internal staging (no user `MAP_READ` / `MAP_WRITE`)**: `GPUBufferUsage.MAP_READ` and `GPUBufferUsage.MAP_WRITE` are not exposed on user buffers. `read()` copies through an internally managed reusable staging buffer (allocating a temporary staging buffer automatically if a concurrent `read()` is already in flight). There is no public staging-buffer API.
- **`dispose()` / `destroy()`**: Destroys the underlying `GPUBuffer` and cached staging buffer and unsubscribes from device-lost notifications. Idempotent.
