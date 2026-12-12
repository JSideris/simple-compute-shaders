/**
 * Downstream consumer fixture for shipped package types.
 * Compiled against dist/ under both skipLibCheck settings.
 */
import {
	ShaderCompilationError,
	ShaderValidationError,
} from "simple-compute-shaders";
import type {
	BaseShaderProps,
	BindingDef,
	BufferProps,
	CompilationMessageLike,
	ComputeShaderProps,
	MappedShaderLine,
	RenderShader2dProps,
} from "simple-compute-shaders";

type IsAny<T> = 0 extends 1 & T ? true : false;
type AssertFalse<T extends false> = T;

// Compile-time proof these exports are real types, not `any`.
type _BaseShaderPropsIsNotAny = AssertFalse<IsAny<BaseShaderProps>>;
type _ComputeShaderPropsIsNotAny = AssertFalse<IsAny<ComputeShaderProps>>;
type _RenderShader2dPropsIsNotAny = AssertFalse<IsAny<RenderShader2dProps>>;
type _BufferPropsIsNotAny = AssertFalse<IsAny<BufferProps>>;
type _BindingDefIsNotAny = AssertFalse<IsAny<BindingDef>>;
type _MappedShaderLineIsNotAny = AssertFalse<IsAny<MappedShaderLine>>;
type _CompilationMessageLikeIsNotAny = AssertFalse<IsAny<CompilationMessageLike>>;

// Valid shapes — must type-check if public prop types are exported correctly.
const baseOk: BaseShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	label: "consumer-shader",
};

const computeOk: ComputeShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	workgroupCount: [1, 1, 1],
};

const renderOk: RenderShader2dProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	canvas: null as unknown as HTMLCanvasElement,
};

const bufferOk: BufferProps = {
	dataType: "f32",
};

const bindingOk: BindingDef = {
	type: "uniform",
	name: "time",
	binding: null as unknown as BindingDef["binding"],
};

void baseOk;
void computeOk;
void renderOk;
void bufferOk;
void bindingOk;
void ShaderCompilationError;
void ShaderValidationError;

// Excess-property checks: if a type were `any`, these directives would be unused (TS2578).
const baseBad: BaseShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	// @ts-expect-error BaseShaderProps must reject unknown props (not any)
	notARealBaseProp: true,
};
void baseBad;

const computeBad: ComputeShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	workgroupCount: [1, 1],
	// @ts-expect-error ComputeShaderProps must reject unknown props (not any)
	notARealComputeProp: true,
};
void computeBad;

const renderBad: RenderShader2dProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	canvas: null as unknown as HTMLCanvasElement,
	// @ts-expect-error RenderShader2dProps must reject unknown props (not any)
	notARealRenderProp: true,
};
void renderBad;

const bufferBad: BufferProps = {
	dataType: "f32",
	// @ts-expect-error BufferProps must reject unknown props (not any)
	notARealBufferProp: true,
};
void bufferBad;

const bindingBad: BindingDef = {
	type: "uniform",
	name: "time",
	binding: null as unknown as BindingDef["binding"],
	// @ts-expect-error BindingDef must reject unknown props (not any)
	notARealBindingProp: true,
};
void bindingBad;
