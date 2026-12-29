/**
 * Downstream consumer fixture for shipped package types.
 * Compiled against dist/ under both skipLibCheck settings.
 */
import {
	ShaderCompilationError,
	ShaderValidationError,
	ShaderTexture,
	ShaderSampler,
	PingPongTexturePair,
	ShaderCommandBatch,
	recordPasses,
	submitPasses,
	releasePassRecording,
	calcWorkgroups,
	dispatchSize,
	resolveBlendState,
	measurePass,
	createTimestampProfiler,
} from "simple-compute-shaders";
import type {
	BaseShaderProps,
	BindingDef,
	BindingType,
	BufferProps,
	CompilationMessageLike,
	ComputeShaderProps,
	ComputePassOptions,
	MappedShaderLine,
	RenderShader2dProps,
	RenderPassOptions,
	TextureProps,
	SamplerProps,
	PingPongTexturePairProps,
	TextureBindingRole,
	ShaderTextureRenderViewMeta,
	ShaderBindingResource,
	WgslTexture,
	WgslSampler,
	BlendPreset,
	InitializeOptions,
	ShaderDefineValue,
	MeasurePassResult,
} from "simple-compute-shaders";

type IsAny<T> = 0 extends 1 & T ? true : false;
type AssertFalse<T extends false> = T;

// Compile-time proof these exports are real types, not `any`.
type _BaseShaderPropsIsNotAny = AssertFalse<IsAny<BaseShaderProps>>;
type _ComputeShaderPropsIsNotAny = AssertFalse<IsAny<ComputeShaderProps>>;
type _ComputePassOptionsIsNotAny = AssertFalse<IsAny<ComputePassOptions>>;
type _RenderShader2dPropsIsNotAny = AssertFalse<IsAny<RenderShader2dProps>>;
type _RenderPassOptionsIsNotAny = AssertFalse<IsAny<RenderPassOptions>>;
type _BufferPropsIsNotAny = AssertFalse<IsAny<BufferProps>>;
type _BindingDefIsNotAny = AssertFalse<IsAny<BindingDef>>;
type _BindingTypeIsNotAny = AssertFalse<IsAny<BindingType>>;
type _TexturePropsIsNotAny = AssertFalse<IsAny<TextureProps>>;
type _SamplerPropsIsNotAny = AssertFalse<IsAny<SamplerProps>>;
type _PingPongTexturePairPropsIsNotAny = AssertFalse<IsAny<PingPongTexturePairProps>>;
type _TextureBindingRoleIsNotAny = AssertFalse<IsAny<TextureBindingRole>>;
type _ShaderTextureRenderViewMetaIsNotAny = AssertFalse<IsAny<ShaderTextureRenderViewMeta>>;
type _ShaderBindingResourceIsNotAny = AssertFalse<IsAny<ShaderBindingResource>>;
type _WgslTextureIsNotAny = AssertFalse<IsAny<WgslTexture>>;
type _WgslSamplerIsNotAny = AssertFalse<IsAny<WgslSampler>>;
type _MappedShaderLineIsNotAny = AssertFalse<IsAny<MappedShaderLine>>;
type _CompilationMessageLikeIsNotAny = AssertFalse<IsAny<CompilationMessageLike>>;
type _BlendPresetIsNotAny = AssertFalse<IsAny<BlendPreset>>;
type _InitializeOptionsIsNotAny = AssertFalse<IsAny<InitializeOptions>>;
type _ShaderDefineValueIsNotAny = AssertFalse<IsAny<ShaderDefineValue>>;
type _MeasurePassResultIsNotAny = AssertFalse<IsAny<MeasurePassResult>>;

// Valid shapes — must type-check if public prop types are exported correctly.
const baseOk: BaseShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	label: "consumer-shader",
	defines: { ITERATIONS: 4, FLAG: true, OFFSET: "vec3(0.0)" },
	constants: { threshold: 0.5 },
};

const computeOk: ComputeShaderProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	workgroupCount: [1, 1, 1],
	workgroupSize: [8, 8, 1],
	entryPoint: "main",
};

const renderOk: RenderShader2dProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	canvas: null as unknown as HTMLCanvasElement,
	blend: "alpha",
	writeMask: 0xf as GPUColorWriteFlags,
	vertexEntryPoint: "main",
	fragmentEntryPoint: "main",
};

const initOk: InitializeOptions = {
	adapterOptions: { powerPreference: "high-performance" },
	deviceDescriptor: { label: "consumer-device" },
	device: null as unknown as GPUDevice,
	adapter: null as unknown as GPUAdapter,
	presentationFormat: "bgra8unorm",
	onDeviceLost: (_info) => {},
};

const blendPresetOk: BlendPreset = "additive";
void resolveBlendState(blendPresetOk);
void calcWorkgroups(64, 8);
void dispatchSize([64, 64], [8, 8]);
void measurePass;
void createTimestampProfiler;

const renderOffscreenOk: RenderShader2dProps = {
	code: "fn main() {}",
	bindingLayouts: [],
	targetFormat: "rgba8unorm",
};

const renderPassOk: RenderPassOptions = {
	loadOp: "load",
	storeOp: "store",
	clearValue: { r: 0, g: 0, b: 0, a: 1 },
	mipLevel: 0,
};

const computePassOk: ComputePassOptions = {
	bindGroups: { 0: "default" },
};

const bufferOk: BufferProps = {
	dataType: "f32",
};

const textureOk: TextureProps = {
	dataType: "texture_storage_2d<rgba8unorm, write>",
	width: 4,
	height: 4,
};

const samplerOk: SamplerProps = {
	magFilter: "linear",
	minFilter: "linear",
	addressModeU: "repeat",
};

const pingPongOk: PingPongTexturePairProps = {
	format: "rgba8unorm",
	width: 4,
	height: 4,
	storageAccess: "write",
	sampledAs: "texture_2d<f32>",
};

const roleOk: TextureBindingRole = "storage";
const renderViewMetaOk: ShaderTextureRenderViewMeta = {
	mipLevel: 0,
	baseArrayLayer: 0,
	texture: null as unknown as ShaderTexture,
};
const resourceOk: ShaderBindingResource = null as unknown as ShaderBindingResource;

const bindingOk: BindingDef = {
	type: "write-only-texture",
	name: "out_tex",
	binding: null as unknown as BindingDef["binding"],
};

void baseOk;
void computeOk;
void renderOk;
void initOk;
void renderOffscreenOk;
void renderPassOk;
void computePassOk;
void bufferOk;
void textureOk;
void samplerOk;
void pingPongOk;
void roleOk;
void renderViewMetaOk;
void resourceOk;
void bindingOk;
void ShaderCompilationError;
void ShaderValidationError;
void ShaderTexture;
void ShaderSampler;
void PingPongTexturePair;
void ShaderCommandBatch;
void recordPasses;
void submitPasses;
void releasePassRecording;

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

const renderPassBad: RenderPassOptions = {
	loadOp: "clear",
	// @ts-expect-error RenderPassOptions must reject unknown props (not any)
	notARealPassProp: true,
};
void renderPassBad;

const bufferBad: BufferProps = {
	dataType: "f32",
	// @ts-expect-error BufferProps must reject unknown props (not any)
	notARealBufferProp: true,
};
void bufferBad;

const textureBad: TextureProps = {
	dataType: "texture_2d<f32>",
	width: 4,
	height: 4,
	format: "rgba8unorm",
	// @ts-expect-error TextureProps must reject unknown props (not any)
	notARealTextureProp: true,
};
void textureBad;

const samplerBad: SamplerProps = {
	magFilter: "linear",
	// @ts-expect-error SamplerProps must reject unknown props (not any)
	notARealSamplerProp: true,
};
void samplerBad;

const pingPongBad: PingPongTexturePairProps = {
	format: "rgba8unorm",
	width: 4,
	height: 4,
	// @ts-expect-error PingPongTexturePairProps must reject unknown props (not any)
	notARealPingPongProp: true,
};
void pingPongBad;

const bindingBad: BindingDef = {
	type: "uniform",
	name: "time",
	binding: null as unknown as BindingDef["binding"],
	// @ts-expect-error BindingDef must reject unknown props (not any)
	notARealBindingProp: true,
};
void bindingBad;
