import { Shader } from "./shader";
import type { BaseShaderProps } from "./shader-types";

export type ComputeShaderProps = BaseShaderProps & {
	workgroupCount: [number, number, number] | [number, number];
}

export default class ComputeShader extends Shader{

	pipeline!: GPUComputePipeline;
	props: ComputeShaderProps;

	constructor(props: ComputeShaderProps){
		super(props);
		this.props = props;

		this._appendBuiltinUniformLayout();

		super._setupShader(GPUShaderStage.COMPUTE);

		if (this.props.workgroupCount.some(count => count === 0)) {
			console.warn("ComputeShader initialized with a workgroup count of 0 in one or more dimensions. Dispatches will be skipped to prevent GPU crashes.");
		}
	}

	dispatch(props?: {
		bindGroups?: Record<number, string>
	}) {
		if (this.props.workgroupCount.some(count => count === 0)) {
			return;
		}

		this._updateBuiltinTimeAndCountBuffers();

		let commandEncoder = Shader.device.createCommandEncoder();
		let passEncoder = commandEncoder.beginComputePass();

		passEncoder.setPipeline(this.pipeline as GPUComputePipeline);

		this._applyBindGroups(
			(index, group) => passEncoder.setBindGroup(index, group),
			props?.bindGroups
		);

		passEncoder.dispatchWorkgroups(
			this.props.workgroupCount[0], this.props.workgroupCount[1], this.props.workgroupCount[2]
		);
		passEncoder.end();

		Shader.device.queue.submit([commandEncoder.finish()]);
	}

	_configurePipeline(code: string, layouts: GPUBindGroupLayout[]): void {
		let shaderModule = Shader.device.createShaderModule({ code: code });

		this.pipeline = Shader.device.createComputePipeline({
			layout: Shader.device.createPipelineLayout({
				bindGroupLayouts: layouts,
			}),
			compute: {
				module: shaderModule,
				entryPoint: "main",
			},
		});
	}
}
