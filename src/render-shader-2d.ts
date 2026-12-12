import { Shader } from "./shader";
import { UniformBuffer } from "./shader-buffer";
import type { BaseShaderProps, BindingDef } from "./shader-types";
import { isValidWebGpuVarName } from "./util";

const defaultVertexShader = /*WGSL*/`
struct VertexOutput {
	@builtin(position) Position : vec4<f32>,
	@location(0) fragPosition: vec4<f32>,
}

@vertex
fn main(
	@location(0) position : vec4<f32>,
) -> VertexOutput {
	var output : VertexOutput;
	output.Position = position;
	output.fragPosition = 0.5 * (position + vec4(1.0, 1.0, 1.0, 1.0));
	return output;
}
`

export type RenderShader2dProps = BaseShaderProps & {
	canvas: HTMLCanvasElement;
	// blendMode?: 0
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

export default class RenderShader2d extends Shader{
	pipeline!: GPURenderPipeline;
	/** Initialized by `Shader` via a defensive clone; narrowed here for render props. */
	props!: RenderShader2dProps;
	vertexBuffer?: GPUBuffer;
	widthBuffer?: UniformBuffer;
	heightBuffer?: UniformBuffer;
	sizeVectorBuffer?: UniformBuffer;

	
	private lastHeight: number = -1;
	private lastWidth: number = -1;
	private canvasContext!: GPUCanvasContext;

	constructor(props: RenderShader2dProps){
		super(props);
		// Keep the defensive clone from Shader; do not reassign the caller object.
		this._shaderLabel = props.label ?? "RenderShader2d";

		{ // Default prop values.
			if(!this.props.sizeBufferStyle) this.props.sizeBufferStyle = "floats";
			if(this.props.sizeBufferStyle == "floats" && !this.props.canvasWidthName) this.props.canvasWidthName = "canvas_width";
			if(this.props.sizeBufferStyle == "floats" && !this.props.canvasHeightName) this.props.canvasHeightName = "canvas_height";
			if(this.props.sizeBufferStyle == "vector" && !this.props.canvasSizeName) this.props.canvasSizeName = "canvas_size";
		}

		{ // Validation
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

	_configurePipeline(fragmentCode: string, layouts: GPUBindGroupLayout[]): void {
		const label = this._shaderLabel;

		{ // Create the pipeline.
			const vertexLabel = `${label}:vertex`;
			const fragmentLabel = `${label}:fragment`;
			let vertexShader = Shader.device.createShaderModule({
				code: defaultVertexShader,
				label: vertexLabel,
			});
			let fragmentShader = Shader.device.createShaderModule({
				code: fragmentCode,
				label: fragmentLabel,
			});
			this._registerShaderModule(vertexShader, vertexLabel, 0);
			this._registerShaderModule(fragmentShader, fragmentLabel);

			this.pipeline = Shader.device.createRenderPipeline({
				label,
				layout: Shader.device.createPipelineLayout({
					label: `${label}:pipeline-layout`,
					bindGroupLayouts: layouts,
				}),
				primitive: {
					topology: 'triangle-list',
				},
				vertex: {
					module: vertexShader,
					entryPoint: 'main',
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
				},
				fragment: {
					module: fragmentShader,
					entryPoint: 'main',
					targets: [
						{
							format: Shader.presentationFormat,
						},
					],
				},

			});
		}

		{ // Get and configure the canvas context.
			let context = this.props.canvas.getContext('webgpu') as GPUCanvasContext | null;
			if(!context){
				throw new Error("Failed to get a webgpu canvas context.");
			}
			context.configure({
				device: Shader.device,
				format: Shader.presentationFormat,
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

	pass(props?:{
		bindGroups?: Record<number, string>
	}) {
		this._throwIfUnusable();

		{ // Update built-in buffers
			const width = this.props.canvas.width;
			const height = this.props.canvas.height;

			if(this.widthBuffer && width !== this.lastWidth) {
				this.widthBuffer.write(new Float32Array([width]));
				this.lastWidth = width;
			}
			if(this.heightBuffer && height !== this.lastHeight) {
				this.heightBuffer.write(new Float32Array([height]));
				this.lastHeight = height;
			}
			if(this.sizeVectorBuffer && (
				width !== this.lastWidth
				|| height !== this.lastHeight
			)) {
				this.sizeVectorBuffer.write(new Float32Array([width, height]));
				this.lastWidth = width;
				this.lastHeight = height;
			}

			this._updateBuiltinTimeAndCountBuffers();
		}

		// This needs to be recreated each frame because the texture is lost after each pass.
		let view = this.canvasContext.getCurrentTexture().createView();

		let renderPassDescriptor: GPURenderPassDescriptor = {
			colorAttachments: [
				{
					view: view,
					loadOp: "clear",
					storeOp: "store",
					clearValue: { r: 0, g: 0, b: 0, a: 1 }
				},
			],
		};

		let commandEncoder = Shader.device.createCommandEncoder();
		let passEncoder = commandEncoder.beginRenderPass(renderPassDescriptor);
		passEncoder.setPipeline(this.pipeline as GPURenderPipeline);

		passEncoder.setVertexBuffer(0, this.vertexBuffer);

		this._applyBindGroups(
			(index, group) => passEncoder.setBindGroup(index, group),
			props?.bindGroups
		);

		passEncoder.draw(6);
		passEncoder.end();

		Shader.device.queue.submit([commandEncoder.finish()]);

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
		this.canvasContext = undefined as unknown as GPUCanvasContext;

		super.dispose();
	}
}
