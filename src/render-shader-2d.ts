import { Shader } from "./shader";
import { UniformBuffer } from "./shader-buffer";
import { ShaderTexture } from "./shader-texture";
import type { BaseShaderProps, BindingDef } from "./shader-types";
import { releasePassRecording } from "./pass-recording";
import { isValidWebGpuVarName } from "./util";
import { resolveBlendState, type BlendPreset } from "./blend";

export type { BlendPreset };

const DEFAULT_VERTEX_STRUCT_NAME = "VertexOutput";
/** Used when `vertexEntryPoint` would collide with {@link DEFAULT_VERTEX_STRUCT_NAME}. */
const FALLBACK_VERTEX_STRUCT_NAME = "ScsVertexOutput";

/**
 * Build the fullscreen-quad vertex module, renaming the output struct when the
 * selected entry point would collide with `VertexOutput` at module scope.
 */
function buildDefaultVertexShader(entryPoint: string): string {
	const structName =
		entryPoint === DEFAULT_VERTEX_STRUCT_NAME
			? FALLBACK_VERTEX_STRUCT_NAME
			: DEFAULT_VERTEX_STRUCT_NAME;
	return /*WGSL*/`
struct ${structName} {
	@builtin(position) Position : vec4<f32>,
	@location(0) fragPosition: vec4<f32>,
}

@vertex
fn ${entryPoint}(
	@location(0) position : vec4<f32>,
) -> ${structName} {
	var output : ${structName};
	output.Position = position;
	output.fragPosition = 0.5 * (position + vec4(1.0, 1.0, 1.0, 1.0));
	return output;
}
`;
}

/**
 * Per-pass options for {@link RenderShader2d.pass}.
 * Extends the existing `bindGroups` selector with offscreen target and
 * color-attachment load/store controls.
 */
export type RenderPassOptions = {
	bindGroups?: Record<number, string>;
	/**
	 * Offscreen color target for this pass. When omitted, uses
	 * {@link RenderShader2d.defaultTarget} or the configured canvas.
	 */
	target?: ShaderTexture;
	/**
	 * Clear color used when `loadOp` is `"clear"`.
	 * @default { r: 0, g: 0, b: 0, a: 1 }
	 */
	clearValue?: GPUColor;
	/** Alias for {@link RenderPassOptions.clearValue}. */
	clearColor?: GPUColor;
	/**
	 * @default "clear"
	 */
	loadOp?: GPULoadOp;
	/**
	 * @default "store"
	 */
	storeOp?: GPUStoreOp;
	/**
	 * Explicit color-attachment view. When omitted, uses `target.view` or a
	 * single-mip {@link ShaderTexture.createRenderView} when needed.
	 *
	 * Views from {@link ShaderTexture.createRenderView} carry mip metadata so
	 * size uniforms match the view's mip even when `mipLevel` is omitted.
	 * A createRenderView view must belong to the selected pass target (the
	 * per-pass `target`, else the default constructor/`setTarget` target);
	 * a view from a different `ShaderTexture` throws.
	 * Raw external `GPUTextureView`s have no metadata — pass `mipLevel` to
	 * size uniforms for non-base mips (defaults to 0).
	 */
	view?: GPUTextureView;
	/**
	 * Mip level used for size uniforms (`canvas_width` / `canvas_height` /
	 * `canvas_size`) and for auto-created attachment views when `view` is
	 * omitted.
	 *
	 * - With `view` from {@link ShaderTexture.createRenderView}: optional; when
	 *   omitted, the tracked createRenderView mip is used. When provided, must
	 *   match that tracked mip.
	 * - With a raw external `view`: optional; defaults to `0` for size uniforms.
	 * - Without `view`: selects the auto-created render view mip (default `0`).
	 */
	mipLevel?: number;
	/** Base array layer for the auto-created render view (ignored when `view` is set). */
	baseArrayLayer?: number;
};

export type RenderShader2dProps = BaseShaderProps & {
	/**
	 * Onscreen canvas target. Optional when `target` or `targetFormat` is
	 * provided for headless / offscreen rendering.
	 */
	canvas?: HTMLCanvasElement;
	/**
	 * Default offscreen render target (caller-owned; never disposed by the
	 * shader). Implies the pipeline color format from `target.format`.
	 */
	target?: ShaderTexture;
	/**
	 * Pipeline color-target format. Required (alone or via `target`/`canvas`)
	 * so offscreen shaders can omit `canvas`. When both `target` and
	 * `targetFormat` are set they must match. When `canvas` is also provided,
	 * the format must equal `Shader.presentationFormat`.
	 */
	targetFormat?: GPUTextureFormat;
	/**
	 * Color-target blend state: a named preset or a raw {@link GPUBlendState}.
	 * `"none"` / omitted leaves blending disabled.
	 */
	blend?: GPUBlendState | BlendPreset;
	/** Optional color write mask for the pipeline color target. */
	writeMask?: GPUColorWriteFlags;
	/**
	 * WGSL vertex entry point name (built-in fullscreen quad).
	 * @default "main"
	 */
	vertexEntryPoint?: string;
	/**
	 * WGSL fragment entry point name.
	 * @default "main"
	 */
	fragmentEntryPoint?: string;
} & (
	{
		/**
		 * @default "floats"
		 */
		sizeBufferStyle?: "floats";
		/**
		 * @default "canvas_width"
		 */
		canvasWidthName?: string;
		/**
		 * @default "canvas_height"
		 */
		canvasHeightName?: string;
	} | {
		sizeBufferStyle: "vector";
		/**
		 * @default "canvas_size"
		 */
		canvasSizeName?: string;
	} | {
		sizeBufferStyle: "none";
	}
);

/**
 * Fullscreen-quad fragment pipeline for 2D effects and post-processing.
 * Supports canvas and offscreen {@link ShaderTexture} targets, blend presets,
 * custom entry points, and multi-pass encoding via {@link encodePass}.
 */
export default class RenderShader2d extends Shader{
	pipeline!: GPURenderPipeline;
	/** Initialized by `Shader` via a defensive clone; narrowed here for render props. */
	props!: RenderShader2dProps;
	vertexBuffer?: GPUBuffer;
	widthBuffer?: UniformBuffer;
	heightBuffer?: UniformBuffer;
	sizeVectorBuffer?: UniformBuffer;
	/** Resolved pipeline color-target format (canvas presentation or offscreen). */
	targetFormat!: GPUTextureFormat;
	/** Current default offscreen target from props / {@link setTarget}. */
	defaultTarget?: ShaderTexture;

	private canvasContext?: GPUCanvasContext;
	private _colorTargetFormat!: GPUTextureFormat;

	constructor(props: RenderShader2dProps){
		super(props);
		// Keep the defensive clone from Shader; do not reassign the caller object.
		this._shaderLabel = props.label ?? "RenderShader2d";

		{ // Default prop values.
			if(!this.props.sizeBufferStyle) this.props.sizeBufferStyle = "floats";
			if(this.props.sizeBufferStyle == "floats" && !this.props.canvasWidthName) this.props.canvasWidthName = "canvas_width";
			if(this.props.sizeBufferStyle == "floats" && !this.props.canvasHeightName) this.props.canvasHeightName = "canvas_height";
			if(this.props.sizeBufferStyle == "vector" && !this.props.canvasSizeName) this.props.canvasSizeName = "canvas_size";
			if(!this.props.vertexEntryPoint) this.props.vertexEntryPoint = "main";
			if(!this.props.fragmentEntryPoint) this.props.fragmentEntryPoint = "main";
		}

		{ // Target / canvas contract.
			const hasCanvas = !!this.props.canvas;
			const hasTarget = !!this.props.target;
			const hasTargetFormat = !!this.props.targetFormat;
			if (!hasCanvas && !hasTarget && !hasTargetFormat) {
				throw new Error(
					"RenderShader2d requires a canvas, an offscreen target, or targetFormat."
				);
			}

			let colorFormat: GPUTextureFormat;
			if (hasTarget) {
				colorFormat = this.props.target!.format;
				if (hasTargetFormat && this.props.targetFormat !== colorFormat) {
					throw new Error(
						`targetFormat "${this.props.targetFormat}" does not match target texture format "${colorFormat}".`
					);
				}
			} else if (hasTargetFormat) {
				colorFormat = this.props.targetFormat!;
			} else {
				colorFormat = Shader.presentationFormat;
			}

			if (hasCanvas && (hasTarget || hasTargetFormat) && colorFormat !== Shader.presentationFormat) {
				throw new Error(
					`Offscreen target format "${colorFormat}" conflicts with canvas presentation format "${Shader.presentationFormat}". Omit canvas, or use a target whose format matches the presentation format.`
				);
			}

			this._colorTargetFormat = colorFormat;
			this.targetFormat = colorFormat;
			if (hasTarget) {
				this._assertValidRenderTarget(this.props.target!);
				this.defaultTarget = this.props.target;
			}
		}

		{ // Validation
			if (this.props.vertexEntryPoint && !isValidWebGpuVarName(this.props.vertexEntryPoint)) {
				throw new Error(
					`Invalid vertexEntryPoint "${this.props.vertexEntryPoint}". Must be a valid WGSL identifier.`
				);
			}
			if (this.props.fragmentEntryPoint && !isValidWebGpuVarName(this.props.fragmentEntryPoint)) {
				throw new Error(
					`Invalid fragmentEntryPoint "${this.props.fragmentEntryPoint}". Must be a valid WGSL identifier.`
				);
			}

			if(this.props.sizeBufferStyle == "floats"){

				if(this.props.canvasWidthName && !isValidWebGpuVarName(this.props.canvasWidthName)){
					throw new Error("Invalid widthName. Must be a valid WGSL variable name.");
				}
				if(this.props.canvasHeightName && !isValidWebGpuVarName(this.props.canvasHeightName)){
					throw new Error("Invalid heightName. Must be a valid WGSL variable name.");
				}
			}
			else if(this.props.sizeBufferStyle == "vector"){
				if(this.props.canvasSizeName && !isValidWebGpuVarName(this.props.canvasSizeName)){
					throw new Error("Invalid sizeBufferName. Must be a valid WGSL variable name.");
				}
			}
		}

		try {
			{ // Internal binding layout (time / count / optional canvas size).
				const extraBindings: BindingDef[] = [];

				// Canvas-size uniforms follow sizeBufferStyle independently of
				// time / execution-count built-ins.
				if (this.props.sizeBufferStyle == "floats") {
					this.widthBuffer = new UniformBuffer({
						dataType: "f32",
						canCopyDst: true
					});
					this.heightBuffer = new UniformBuffer({
						dataType: "f32",
						canCopyDst: true
					});
					extraBindings.push({
						type: "uniform",
						name: this.props.canvasWidthName || "canvas_width",
						binding: this.widthBuffer
					});
					extraBindings.push({
						type: "uniform",
						name: this.props.canvasHeightName || "canvas_height",
						binding: this.heightBuffer
					});
				}
				else if (this.props.sizeBufferStyle == "vector") {
					this.sizeVectorBuffer = new UniformBuffer({
						dataType: "vec2<f32>",
						canCopyDst: true
					});
					extraBindings.push({
						type: "uniform",
						name: this.props.canvasSizeName || "canvas_size",
						binding: this.sizeVectorBuffer
					});
				}
				else if (this.props.sizeBufferStyle != "none") {
					throw new Error("Invalid sizeBufferStyle. Must be 'floats', 'vector', or 'none'.");
				}

				this._appendBuiltinUniformLayout(extraBindings);
			}

			super._setupShader(GPUShaderStage.FRAGMENT);
		} catch (error) {
			this.dispose();
			throw error;
		}
	}

	/**
	 * Set or clear the default offscreen render target used when `pass()` is
	 * called without a per-pass `target`. Caller-owned — never disposed here.
	 */
	setTarget(target: ShaderTexture | null | undefined): void {
		this._throwIfUnusable();
		if (!target) {
			this.defaultTarget = undefined;
			this.props.target = undefined;
			return;
		}
		this._assertValidRenderTarget(target);
		this.defaultTarget = target;
		this.props.target = target;
	}

	_configurePipeline(fragmentCode: string, layouts: GPUBindGroupLayout[]): void {
		const label = this._shaderLabel;

		{ // Create the pipeline.
			const vertexLabel = `${label}:vertex`;
			const fragmentLabel = `${label}:fragment`;
			const vertexEntryPoint = this.props.vertexEntryPoint ?? "main";
			let vertexShader = Shader.device.createShaderModule({
				code: buildDefaultVertexShader(vertexEntryPoint),
				label: vertexLabel,
			});
			let fragmentShader = Shader.device.createShaderModule({
				code: fragmentCode,
				label: fragmentLabel,
			});
			this._registerShaderModule(vertexShader, vertexLabel, 0);
			this._registerShaderModule(fragmentShader, fragmentLabel);

			const blend = resolveBlendState(this.props.blend);
			const colorTarget: GPUColorTargetState = {
				format: this._colorTargetFormat,
			};
			if (blend) {
				colorTarget.blend = blend;
			}
			if (this.props.writeMask !== undefined) {
				colorTarget.writeMask = this.props.writeMask;
			}

			const vertexStage: GPUVertexState = {
				module: vertexShader,
				entryPoint: vertexEntryPoint,
				buffers: [
					{
						arrayStride: 4 * Float32Array.BYTES_PER_ELEMENT ,
						attributes: [
							{
								shaderLocation: 0,
								format: "float32x4" as "float32x4",
								offset: 0,
							}
						]
					}
				],
			};
			const fragmentStage: GPUFragmentState = {
				module: fragmentShader,
				entryPoint: this.props.fragmentEntryPoint ?? "main",
				targets: [colorTarget],
			};
			if (this.props.constants) {
				fragmentStage.constants = this.props.constants;
			}

			this.pipeline = Shader.device.createRenderPipeline({
				label,
				layout: Shader.device.createPipelineLayout({
					label: `${label}:pipeline-layout`,
					bindGroupLayouts: layouts,
				}),
				primitive: {
					topology: 'triangle-list',
				},
				vertex: vertexStage,
				fragment: fragmentStage,
			});
		}

		if (this.props.canvas) { // Get and configure the canvas context.
			let context = this.props.canvas.getContext('webgpu') as GPUCanvasContext | null;
			if(!context){
				throw new Error("Failed to get a webgpu canvas context.");
			}
			context.configure({
				device: Shader.device,
				format: this._colorTargetFormat,
				alphaMode: 'premultiplied',
			});
			this.canvasContext = context;
		}

		{ // Set the vertex buffer.
			const quadVertices = new Float32Array([
				// First triangle
				-1.0,  1.0, 0.0, 1.0, // Top-left
				 1.0, -1.0, 0.0, 1.0, // Bottom-right
				-1.0, -1.0, 0.0, 1.0, // Bottom-left

				// Second triangle
				-1.0,  1.0, 0.0, 1.0, // Top-left
				 1.0,  1.0, 0.0, 1.0, // Top-right
				 1.0, -1.0, 0.0, 1.0, // Bottom-right
			]);

			this.vertexBuffer = Shader.device.createBuffer({
				size: quadVertices.byteLength,
				usage: GPUBufferUsage.VERTEX,
				mappedAtCreation: true,
			});

			new Float32Array(this.vertexBuffer.getMappedRange()).set(quadVertices);
			this.vertexBuffer.unmap();
		}
	}

	/**
	 * Record a render pass into `commandEncoder` without finishing or submitting.
	 * Built-in size / time / count uniforms are updated with encoder-ordered
	 * copies so multiple encodes of this shader in one batch keep distinct values.
	 */
	encodePass(
		commandEncoder: GPUCommandEncoder,
		props?: RenderPassOptions
	): void {
		this._throwIfUnusable();
		this._throwIfNotReadyForEncoding();
		this._recordRenderPass(commandEncoder, props, "encoded");
	}

	/**
	 * Draw one fullscreen pass and submit immediately.
	 * @param props Optional offscreen target, load/store ops, mip view, and bind groups.
	 */
	pass(props?: RenderPassOptions) {
		this._throwIfUnusable();

		const commandEncoder = Shader.device.createCommandEncoder();
		try {
			this._recordRenderPass(commandEncoder, props, "immediate");
			Shader.device.queue.submit([commandEncoder.finish()]);
		} finally {
			releasePassRecording(commandEncoder);
		}
	}

	private _recordRenderPass(
		commandEncoder: GPUCommandEncoder,
		props: RenderPassOptions | undefined,
		uniformMode: "immediate" | "encoded"
	): void {
		const target = props?.target ?? this.defaultTarget;
		const useCanvas = !target;
		if (useCanvas && !this.canvasContext) {
			throw new Error(
				"No render target: pass({ target }) or setTarget(...), or construct with a canvas."
			);
		}
		if (target) {
			this._assertValidRenderTarget(target);
			this._assertViewBelongsToTarget(target, props);
		}

		let width: number;
		let height: number;
		if (target) {
			const mipLevel = this._resolvePassMipLevel(target, props);
			const extent = target.getMipExtent(mipLevel);
			width = extent.width;
			height = extent.height;
		} else {
			width = this.props.canvas!.width;
			height = this.props.canvas!.height;
		}

		{ // Update built-in buffers
			const writeSize = (buffer: UniformBuffer, data: Float32Array) => {
				if (uniformMode === "encoded") {
					buffer.writeEncoded(commandEncoder, data);
				} else {
					buffer.write(data);
				}
			};

			if (this.widthBuffer) {
				writeSize(this.widthBuffer, new Float32Array([width]));
			}
			if (this.heightBuffer) {
				writeSize(this.heightBuffer, new Float32Array([height]));
			}
			if (this.sizeVectorBuffer) {
				writeSize(this.sizeVectorBuffer, new Float32Array([width, height]));
			}

			if (uniformMode === "encoded") {
				this._updateBuiltinTimeAndCountBuffersEncoded(commandEncoder);
			} else {
				this._updateBuiltinTimeAndCountBuffers();
			}
		}

		const view = target
			? this._resolveTargetView(target, props)
			// Canvas swap-chain textures are lost after each submit.
			: this.canvasContext!.getCurrentTexture().createView();

		const clearValue = props?.clearValue ?? props?.clearColor ?? { r: 0, g: 0, b: 0, a: 1 };
		const loadOp = props?.loadOp ?? "clear";
		const storeOp = props?.storeOp ?? "store";

		const renderPassDescriptor: GPURenderPassDescriptor = {
			colorAttachments: [
				{
					view,
					loadOp,
					storeOp,
					clearValue,
				},
			],
		};

		const passEncoder = commandEncoder.beginRenderPass(renderPassDescriptor);
		passEncoder.setPipeline(this.pipeline as GPURenderPipeline);
		passEncoder.setVertexBuffer(0, this.vertexBuffer);
		this._applyBindGroups(
			(index, group) => passEncoder.setBindGroup(index, group),
			props?.bindGroups
		);
		passEncoder.draw(6);
		passEncoder.end();
	}

	private _assertCompatibleTargetFormat(target: ShaderTexture): void {
		if (target.format !== this._colorTargetFormat) {
			throw new Error(
				`Render target format "${target.format}" does not match pipeline target format "${this._colorTargetFormat}".`
			);
		}
	}

	private _assertValidRenderTarget(target: ShaderTexture): void {
		if (!target.texture || !target.view) {
			throw new Error("Texture has been disposed.");
		}
		// Prefer the texture's own usability checks (device-lost / disposed).
		try {
			target.getBindGroupResource();
		} catch (error) {
			if (error instanceof Error) throw error;
			throw new Error("Texture has been disposed.");
		}

		const usage = target.getUsageFlags();
		if ((usage & GPUTextureUsage.RENDER_ATTACHMENT) === 0) {
			throw new Error(
				`Render target is missing GPUTextureUsage.RENDER_ATTACHMENT (set canRenderAttachment: true when creating the ShaderTexture).`
			);
		}

		this._assertCompatibleTargetFormat(target);

		const sampleCount = this._getTargetSampleCount(target);
		if (sampleCount !== 1) {
			throw new Error(
				`Render target sampleCount must be 1 (got ${sampleCount}). Multisampled offscreen targets are not supported yet.`
			);
		}

		if (!Number.isFinite(target.width) || target.width < 1
			|| !Number.isFinite(target.height) || target.height < 1) {
			throw new Error(
				`Render target dimensions must be >= 1, got ${target.width}x${target.height}.`
			);
		}

		const viewDim = target.getViewDimension();
		if (viewDim !== "2d" && viewDim !== "2d-array") {
			throw new Error(
				`Render target must use a 2d or 2d-array view dimension, got "${viewDim}".`
			);
		}
	}

	/** Prefer the underlying GPUTexture sampleCount when available. */
	private _getTargetSampleCount(target: ShaderTexture): number {
		const gpu = target.texture as GPUTexture | null;
		if (gpu && typeof gpu.sampleCount === "number") {
			return Number(gpu.sampleCount);
		}
		return target.sampleCount;
	}

	/**
	 * Ensure a createRenderView `view` belongs to the selected pass target.
	 * Raw external views (no metadata) are allowed without this check.
	 */
	private _assertViewBelongsToTarget(target: ShaderTexture, props?: RenderPassOptions): void {
		if (!props?.view) return;
		const tracked = ShaderTexture.getRenderViewMeta(props.view);
		if (tracked && tracked.texture !== target) {
			throw new Error(
				"Render pass view belongs to a different ShaderTexture than the selected target."
			);
		}
	}

	/**
	 * Resolve the mip level that drives size uniforms (and auto views).
	 * Prefers explicit `mipLevel`, then createRenderView metadata, else 0.
	 */
	private _resolvePassMipLevel(target: ShaderTexture, props?: RenderPassOptions): number {
		const tracked = props?.view ? ShaderTexture.getRenderViewMeta(props.view) : undefined;

		if (props?.mipLevel !== undefined) {
			const mipLevel = props.mipLevel;
			if (!Number.isInteger(mipLevel) || mipLevel < 0 || mipLevel >= target.mipLevelCount) {
				throw new Error(
					`Render pass mipLevel must be in [0, ${target.mipLevelCount - 1}], got ${mipLevel}.`
				);
			}
			if (tracked && tracked.mipLevel !== mipLevel) {
				throw new Error(
					`Render pass mipLevel ${mipLevel} does not match createRenderView mipLevel ${tracked.mipLevel}.`
				);
			}
			return mipLevel;
		}

		if (tracked) {
			return tracked.mipLevel;
		}

		return 0;
	}

	private _resolveTargetView(
		target: ShaderTexture,
		props?: RenderPassOptions
	): GPUTextureView {
		if (props?.view) return props.view;

		const needsExplicitView =
			props?.mipLevel != null
			|| props?.baseArrayLayer != null
			|| target.mipLevelCount > 1
			|| target.depthOrArrayLayers > 1;

		if (needsExplicitView) {
			return target.createRenderView({
				mipLevel: props?.mipLevel,
				baseArrayLayer: props?.baseArrayLayer,
			});
		}
		return target.view!;
	}

	dispose(): void {
		if (this._disposed) return;

		if(this.widthBuffer){
			this.widthBuffer.dispose();
			this.widthBuffer = undefined;
		}
		if(this.heightBuffer){
			this.heightBuffer.dispose();
			this.heightBuffer = undefined;
		}
		if(this.sizeVectorBuffer){
			this.sizeVectorBuffer.dispose();
			this.sizeVectorBuffer = undefined;
		}
		if (this.vertexBuffer) {
			this.vertexBuffer.destroy();
		}
		this.vertexBuffer = undefined;
		this.canvasContext = undefined;
		// Caller-owned defaultTarget / props.target are intentionally not disposed.
		this.defaultTarget = undefined;

		super.dispose();
	}
}
