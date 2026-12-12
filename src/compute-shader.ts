import { Shader } from "./shader";
import type { BaseShaderProps } from "./shader-types";

export type ComputeShaderProps = BaseShaderProps & {
	workgroupCount: [number, number, number] | [number, number];
}

export default class ComputeShader extends Shader{

	pipeline!: GPUComputePipeline;
	/** Initialized by `Shader` via a defensive clone; narrowed here for compute props. */
	props!: ComputeShaderProps;

	constructor(props: ComputeShaderProps){
		super(props);
		// Keep the defensive clone from Shader; only narrow and copy workgroupCount.
		this.props = {
			...this.props,
			workgroupCount: [...props.workgroupCount] as ComputeShaderProps["workgroupCount"],
		};
		this._shaderLabel = props.label ?? "ComputeShader";

		try {
			this._appendBuiltinUniformLayout();
			super._setupShader(GPUShaderStage.COMPUTE);
		} catch (error) {
			this.dispose();
			throw error;
		}

		if (this.props.workgroupCount.some(count => count === 0)) {
			console.warn("ComputeShader initialized with a workgroup count of 0 in one or more dimensions. Dispatches will be skipped to prevent GPU crashes.");
		}
	}

	dispatch(props?: {
		bindGroups?: Record<number, string>
	}) {
		this._throwIfUnusable();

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
		const label = this._shaderLabel;
		let shaderModule = Shader.device.createShaderModule({ code, label });
		this._registerShaderModule(shaderModule, label);

		this.pipeline = Shader.device.createComputePipeline({
			label,
			layout: Shader.device.createPipelineLayout({
				label: `${label}:pipeline-layout`,
				bindGroupLayouts: layouts,
			}),
			compute: {
				module: shaderModule,
				entryPoint: "main",
			},
		});
	}
}
