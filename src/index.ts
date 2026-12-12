/// <reference types="@webgpu/types" preserve="true" />

export { Shader } from './shader';
export type { DeviceLostListener, InitializeOptions } from './shader';
export { default as RenderShader2d } from './render-shader-2d';
export { default as ComputeShader } from './compute-shader';
export { ShaderBuffer, StorageBuffer, UniformBuffer, IndirectBuffer } from './shader-buffer';
export { ShaderTexture } from './shader-texture';
export { ShaderSampler } from './shader-sampler';
export { PingPongTexturePair } from './ping-pong-texture-pair';
export {
	ShaderCommandBatch,
	recordPasses,
	submitPasses,
	releasePassRecording,
} from './shader-command-batch';
export { calcWorkgroups, dispatchSize, normalizeWorkgroupSize } from './workgroup';
export { resolveBlendState } from './blend';
export type { BlendPreset } from './blend';
export { measurePass, createTimestampProfiler } from './shader-profiling';
export type { MeasurePassResult, TimestampProfiler } from './shader-profiling';
export type {
	BaseShaderProps,
	BindingDef,
	BindingGroupDef,
	BindingType,
	ShaderDefineValue,
} from './shader-types';
export type { ComputeShaderProps, ComputePassOptions } from './compute-shader';
export type { RenderShader2dProps, RenderPassOptions } from './render-shader-2d';
export type { ShaderBindingResource } from './shader';
export type {
	BufferProps,
	StructField,
	WgslPrimative,
	WgslAtomic,
	WgslVec,
	WgslMatrix,
	WgslArray,
	WgslStruct,
	WgslTexture,
	WgslStorageFormat,
	WgslSampler,
	Usage,
} from './shader-buffer';
export type {
	TextureProps,
	StorageTextureAccess,
	GpuStorageTextureAccess,
	TextureBindingRole,
	ShaderTextureRenderViewMeta,
} from './shader-texture';
export type { PingPongTexturePairProps } from './ping-pong-texture-pair';
export type { SamplerProps } from './shader-sampler';
export {
	ShaderCompilationError,
	ShaderValidationError,
	countPreludeLines,
	mapShaderLine,
	formatCompilationMessage,
} from './shader-helpers';
export type { MappedShaderLine, CompilationMessageLike } from './shader-helpers';
