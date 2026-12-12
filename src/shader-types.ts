import type { ShaderBuffer } from "./shader-buffer";
import type {
	ShaderTexture,
	TextureBindingRole,
	ShaderTextureRenderViewMeta,
} from "./shader-texture";
import type { ShaderSampler } from "./shader-sampler";
import type { PingPongTexturePairProps } from "./ping-pong-texture-pair";
import type { RenderPassOptions, RenderShader2dProps } from "./render-shader-2d";
import type { ComputePassOptions, ComputeShaderProps } from "./compute-shader";
import type { BlendPreset } from "./blend";

export type { BlendPreset };

/**
 * Bind-group slot kind used when wiring {@link BindingDef} entries.
 * Buffer slots: `storage`, `read-only-storage`, `uniform`.
 * Texture slots: `write-only-texture`, `read-only-texture`, `read-write-texture`,
 * or `var` for sampled textures / samplers.
 */
export type BindingType =
	| "storage"
	| "read-only-storage"
	| "uniform"
	| "write-only-texture"
	| "read-only-texture"
	| "read-write-texture"
	| "var";

/**
 * Links a named WGSL binding to a concrete GPU resource.
 * The library injects `@group` / `@binding` declarations for each entry.
 */
export type BindingDef = {
	type: BindingType;
	/** WGSL identifier generated for this binding. */
	name: string;
	/** Buffer, texture, or sampler resource supplied to the bind group. */
	binding: ShaderBuffer | ShaderTexture | ShaderSampler;
};

export type {
	TextureBindingRole,
	PingPongTexturePairProps,
	RenderPassOptions,
	RenderShader2dProps,
	ShaderTextureRenderViewMeta,
	ComputePassOptions,
	ComputeShaderProps,
};

/**
 * One bind-group layout: a map of named groups to binding arrays.
 * Multiple group names enable buffer/texture swapping via `bindGroups`
 * on `dispatch` / `pass` / `encodePass`.
 */
export type BindingGroupDef = Record<string, BindingDef[]>;

/** Value accepted by {@link BaseShaderProps.defines}. */
export type ShaderDefineValue = number | boolean | string;

/**
 * Shared constructor props for {@link import("./compute-shader").default | ComputeShader}
 * and {@link import("./render-shader-2d").default | RenderShader2d}.
 */
export type BaseShaderProps = {
	/**
	 * WGSL source. Do not declare bindings — they are injected. Pass an array
	 * of strings to concatenate modular snippets.
	 */
	code: string|Array<string>;
	/**
	 * Optional GPU object label applied to the shader module, pipeline, layouts,
	 * and bind groups. Defaults to the shader class name when omitted.
	 */
	label?: string;
	/**
	 * WGSL name for the built-in `u32` execution-count uniform.
	 * @default "execution_count"
	 */
	executionCountBufferName?: string;
	/**
	 * When true (default), injects a `u32` uniform that increments each
	 * `dispatch` / `pass` / `encodePass`.
	 * @default true
	 */
	useExecutionCountBuffer?: boolean;

	/**
	 * WGSL name for the built-in `f32` time uniform (seconds since first run).
	 * @default "time"
	 */
	timeBufferName?: string;
	/**
	 * When true (default), injects a `f32` time uniform.
	 * @default true
	 */
	useTimeBuffer?: boolean;

	/**
	 * WGSL `const` overrides injected into the generated prelude (before
	 * bindings). Keys must be valid WGSL identifiers. Numbers/booleans are
	 * emitted literally; strings are treated as raw WGSL expressions.
	 */
	defines?: Record<string, ShaderDefineValue>;

	/**
	 * WebGPU pipeline-overridable constants forwarded to
	 * `compute.constants` / `fragment.constants`.
	 */
	constants?: Record<string, number>;

	/**
	 * Binding layouts for this shader. Each entry is a {@link BindingGroupDef}
	 * (named groups → binding arrays). An extra trailing layout is appended for
	 * built-in uniforms when enabled.
	 * @default []
	 * @example
	 * {
	 * 	bindingLayouts: [{
	 * 		group1: [
	 * 			{ type: "storage", name: "current", binding: bufferA },
	 * 			{ type: "storage", name: "next", binding: bufferB },
	 * 		],
	 * 		group2: [
	 * 			{ type: "storage", name: "current", binding: bufferB },
	 * 			{ type: "storage", name: "next", binding: bufferA },
	 * 		],
	 * 	}]
	 * }
	 */
	bindingLayouts: BindingGroupDef[];
};
