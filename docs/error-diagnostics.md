# Error Diagnostics & Labels

WebGPU reports WGSL syntax/type errors and pipeline validation errors asynchronously. `simple-compute-shaders` captures both during shader construction, remaps compiler line numbers back to your user WGSL source, propagates GPU debug labels, and surfaces failures through `shader.ready`.

## Error Classes

Two typed `Error` subclasses and one compilation-message shape are exported for inspecting failures:

| Export | Properties | Description |
|---|---|---|
| `ShaderCompilationError` | `name: "ShaderCompilationError"`, `message: string`, `readonly label?: string`, `readonly messages: readonly CompilationMessageLike[]` | Thrown when any `GPUShaderModule.getCompilationInfo()` message has `type === "error"`. `message` contains the newline-joined formatted diagnostics with prelude-adjusted line numbers. |
| `ShaderValidationError` | `name: "ShaderValidationError"`, `message: string`, `readonly label?: string` | Thrown when compilation succeeds but WebGPU's `"validation"` error scope returns a `GPUError` during layout, pipeline, or bind-group creation. `message` is formatted as `[${label}] WebGPU validation error: ${gpuError.message}` (or without the label prefix when unlabeled). |
| `CompilationMessageLike` | `{ type: string; lineNum: number; linePos: number; message: string }` | Structural subset of `GPUCompilationMessage` stored on `ShaderCompilationError.messages` and accepted by `formatCompilationMessage()`. |

## `shader.ready` Compilation & Validation Lifecycle

When you construct a `ComputeShader` or `RenderShader2d`:

1. Bind-group layout creation, pipeline creation, and bind-group creation run inside `device.pushErrorScope("validation")` / `device.popErrorScope()`.
2. Each created `GPUShaderModule` is inspected asynchronously via `getCompilationInfo()`.
3. Any message with `type === "error"` rejects `shader.ready` with a `ShaderCompilationError`. Messages with `type === "warning"` or `"info"` are logged via `console.warn()` without failing `ready`.
4. If compilation succeeds and `popErrorScope()` returns a `GPUError`, `shader.ready` rejects with a `ShaderValidationError`.

### Unhandled-Rejection Safety & Synchronous Rethrow

`Shader` attaches an internal no-op `.catch(() => {})` handler to `ready` so leaving `shader.ready` unawaited will **not** trigger unhandled promise rejection warnings.

- **Awaiting `shader.ready`** rejects normally with `ShaderCompilationError` or `ShaderValidationError`.
- **Subsequent calls** to `dispatch()`, `dispatchFor()`, `pass()`, `encodePass()`, or `encodePassFor()` after a failed initialization rethrow the stored error synchronously.

```typescript
import {
	ComputeShader,
	ShaderCompilationError,
	ShaderValidationError,
} from "simple-compute-shaders";

const shader = new ComputeShader({
	code: `
		@compute @workgroup_size(64)
		fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
			let x: f32 = 1u; // intentional type mismatch
		}
	`,
	workgroupCount: [1, 1],
	label: "bad-compute",
	bindingLayouts: [],
});

try {
	await shader.ready;
} catch (err) {
	if (err instanceof ShaderCompilationError) {
		console.error("WGSL compilation failed for:", err.label);
		console.error(err.message);
		for (const msg of err.messages) {
			console.error(msg.type, msg.lineNum, msg.linePos, msg.message);
		}
	} else if (err instanceof ShaderValidationError) {
		console.error("WebGPU validation failed for:", err.label, err.message);
	} else {
		throw err;
	}
}
```

## GPU Debug `label` Propagation

Supplying `label` propagates readable names to WebGPU browser DevTools, validation messages, and GPU capture tools:

| Class | Default `label` | Derived WebGPU Object Labels |
|---|---|---|
| `ComputeShader` | `"ComputeShader"` | Shader module: `${label}` · Compute pipeline: `${label}` · Pipeline layout: `${label}:pipeline-layout` · Bind group layouts: `${label}:bind-group-layout-${i}` · Bind groups: `${label}:bind-group-${i}:${groupName}` |
| `RenderShader2d` | `"RenderShader2d"` | Vertex module: `${label}:vertex` · Fragment module: `${label}:fragment` · Render pipeline: `${label}` · Pipeline layout: `${label}:pipeline-layout` · Bind group layouts: `${label}:bind-group-layout-${i}` · Bind groups: `${label}:bind-group-${i}:${groupName}` |
| `ShaderTexture` | `undefined` | `GPUTexture`: `${label}` · Sampled view: `${label}:sampled` · Storage view: `${label}:storage` · Render view: `${label}:render` |
| `ShaderSampler` | `undefined` | `GPUSampler`: `${label}` |
| `PingPongTexturePair` | `undefined` | Internal `ShaderTexture`s: `${label}:a` and `${label}:b` (and their derived views) |

> **Note:** `BufferProps` (`StorageBuffer`, `UniformBuffer`, and `IndirectBuffer`) does **not** accept a `label` prop.

## Prelude-Aware Line Mapping Helpers

Because `ComputeShader` and `RenderShader2d` prepend a generated WGSL prelude (`defines`, uniform struct/array padding companions, and `@group` / `@binding` declarations) ahead of your WGSL source, raw GPU compiler line numbers are offset by the prelude length.

Three pure helper functions are exported for mapping and formatting diagnostics:

| Function | Signature | Behavior |
|---|---|---|
| `countPreludeLines` | `(prelude: string) => number` | Counts `\r\n`, `\n`, or `\r` line terminators in an injected prelude (`0` for an empty string). |
| `mapShaderLine` | `(reportedLine: number, preludeLineCount: number) => MappedShaderLine` | Returns `{ kind: "prelude", line: reportedLine }` when `reportedLine <= preludeLineCount`, otherwise `{ kind: "user", line: reportedLine - preludeLineCount }`. |
| `formatCompilationMessage` | `(message: CompilationMessageLike, options: { label?: string; preludeLineCount: number }) => string` | Formats `[<label>] <type> at line <N>, column <C>: <message>` for user WGSL lines, or `[<label>] <type> at generated prelude line <N>, column <C>: <message>` for prelude lines (omits `[<label>] ` when `label` is unset). |

```typescript
import {
	countPreludeLines,
	mapShaderLine,
	formatCompilationMessage,
} from "simple-compute-shaders";

const prelude = [
	"@group(0) @binding(0) var<storage, read_write> data: array<f32>;",
	"@group(1) @binding(0) var<uniform> time: f32;",
	"",
].join("\n");

const preludeLines = countPreludeLines(prelude); // 2
const mapped = mapShaderLine(7, preludeLines);   // { kind: "user", line: 5 }

const formatted = formatCompilationMessage(
	{ type: "error", lineNum: 7, linePos: 12, message: "unresolved identifier 'foo'" },
	{ label: "sim-step", preludeLineCount: preludeLines }
);
// "[sim-step] error at line 5, column 12: unresolved identifier 'foo'"
```

## Next Steps

- Browse every public class, function, and type in the [API Reference](api-reference.md).
- Learn how coding agents consume this documentation in [AI-Agent Docs (`llms.txt`)](ai-agent-docs.md).
