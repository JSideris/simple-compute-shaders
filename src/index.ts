/// <reference types="@webgpu/types" preserve="true" />

export { Shader } from './shader';
export type { DeviceLostListener } from './shader';
export { default as RenderShader2d } from './render-shader-2d';
export { default as ComputeShader } from './compute-shader';
export { ShaderBuffer, StorageBuffer, UniformBuffer, IndirectBuffer } from './shader-buffer';
export type { BaseShaderProps, BindingDef, BindingGroupDef } from './shader-types';
export type { ComputeShaderProps } from './compute-shader';
export type { RenderShader2dProps } from './render-shader-2d';
export type {
	BufferProps,
	StructField,
	WgslPrimative,
	WgslAtomic,
	WgslVec,
	WgslMatrix,
	WgslArray,
	WgslStruct,
	Usage,
} from './shader-buffer';
export {
	ShaderCompilationError,
	ShaderValidationError,
	countPreludeLines,
	mapShaderLine,
	formatCompilationMessage,
} from './shader-helpers';
export type { MappedShaderLine, CompilationMessageLike } from './shader-helpers';
