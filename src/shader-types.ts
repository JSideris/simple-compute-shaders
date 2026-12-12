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

export type BindingType =
	| "storage"
	| "read-only-storage"
	| "uniform"
	| "write-only-texture"
	| "read-only-texture"
	| "read-write-texture"
	| "var";

export type BindingDef = {
	type: BindingType;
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

export type BindingGroupDef = Record<string, BindingDef[]>;

export type ShaderDefineValue = number | boolean | string;

export type BaseShaderProps = {
	code: string|Array<string>;
	/**
	 * Optional GPU object label applied to the shader module, pipeline, layouts,
	 * and bind groups. Defaults to the shader class name when omitted.
	 */
	label?: string;
	/**
	 * @default "execution_counter"
	 */
	executionCountBufferName?: string;
	/**
	 * @default true
	 */
	useExecutionCountBuffer?: boolean;

	/**
	 * @default "time"
	 */
	timeBufferName?: string;
	/**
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
	 * `compute.constants` / `vertex.constants` / `fragment.constants`.
	 */
	constants?: Record<string, number>;

	/**
	 * @default []
	 * @description An array of binding layouts. Each binding layout is a record of binding groups. Each group must have a matching set of bindings.
	 * @example
	 * {
	 * 	bindingGroups: [{
	 * 		group1: [uniform1, binding1, texture1],
	 * 		group2: [uniform1, binding2, texture2]
	 * 	}, {
	 *      default: [uniform2, uniform3, texture3, texture4]
	 * }]
	 * }
	 */
	bindingLayouts: BindingGroupDef[];
};