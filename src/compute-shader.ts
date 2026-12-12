import { Shader } from "./shader";
import type { BaseShaderProps } from "./shader-types";
import { releasePassRecording } from "./pass-recording";
import { isValidWebGpuVarName } from "./util";
import {
	dispatchSize,
	normalizeWorkgroupSize,
} from "./workgroup";

export type ComputeShaderProps = BaseShaderProps & {
	workgroupCount: [number, number, number] | [number, number];
	/**
	 * Local workgroup size used by {@link ComputeShader.calcWorkgroups},
	 * {@link ComputeShader.dispatchFor}, and {@link ComputeShader.encodePassFor}.
	 * Defaults to `[1, 1, 1]` when omitted. Must match the shader's
	 * `@workgroup_size` for correct coverage.
	 */
	workgroupSize?: number | [number, number] | [number, number, number];
	/**
	 * WGSL compute entry point name.
	 * @default "main"
	 */
	entryPoint?: string;
}

/**
 * Per-dispatch options for {@link ComputeShader.dispatch},
 * {@link ComputeShader.dispatchFor}, {@link ComputeShader.encodePass}, and
 * {@link ComputeShader.encodePassFor}.
 */
export type ComputePassOptions = {
	/**
	 * Select a named bind group per layout index. Keys are layout indices;
	 * values are group names from {@link BaseShaderProps.bindingLayouts}.
	 */
	bindGroups?: Record<number, string>;
};

/**
 * General-purpose compute pipeline. Bindings are injected into WGSL; call
 * {@link dispatch} for a one-shot submit or {@link encodePass} to chain
 * multiple passes via {@link import("./shader-command-batch").submitPasses}.
 */
export default class ComputeShader extends Shader{

	pipeline!: GPUComputePipeline;
	/** Initialized by `Shader` via a defensive clone; narrowed here for compute props. */
	props!: ComputeShaderProps;
	/** Normalized 3D workgroup size used by dispatch helpers. */
	readonly workgroupSize: [number, number, number];

	constructor(props: ComputeShaderProps){
		super(props);
		this.workgroupSize = normalizeWorkgroupSize(props.workgroupSize);
		const entryPoint = props.entryPoint ?? "main";
		if (!isValidWebGpuVarName(entryPoint)) {
			throw new Error(
				`Invalid entryPoint "${entryPoint}". Must be a valid WGSL identifier.`
			);
		}
		// Keep the defensive clone from Shader; only narrow and copy workgroupCount.
		this.props = {
			...this.props,
			workgroupCount: [...props.workgroupCount] as ComputeShaderProps["workgroupCount"],
			workgroupSize: this.workgroupSize,
			entryPoint,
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

	/**
	 * Compute dispatch workgroup counts from element counts using this
	 * shader's configured {@link workgroupSize}.
	 */
	calcWorkgroups(x: number, y: number = 1, z: number = 1): [number, number, number] {
		return dispatchSize([x, y, z], this.workgroupSize);
	}

	/**
	 * Record a compute pass into `commandEncoder` without finishing or submitting.
	 * Prefer {@link dispatch} for a one-shot submit, or chain multiple
	 * `encodePass` calls via `submitPasses` / {@link ShaderCommandBatch}.
	 */
	encodePass(
		commandEncoder: GPUCommandEncoder,
		props?: ComputePassOptions
	): void {
		this._encodePassWithCount(
			commandEncoder,
			this.props.workgroupCount[0],
			this.props.workgroupCount[1] ?? 1,
			this.props.workgroupCount[2] ?? 1,
			props
		);
	}

	/**
	 * Like {@link encodePass}, but dispatches enough workgroups to cover
	 * `x`/`y`/`z` elements given {@link workgroupSize}.
	 */
	encodePassFor(
		commandEncoder: GPUCommandEncoder,
		x: number,
		y: number = 1,
		z: number = 1,
		props?: ComputePassOptions
	): void {
		const [wx, wy, wz] = this.calcWorkgroups(x, y, z);
		this._encodePassWithCount(commandEncoder, wx, wy, wz, props);
	}

	/**
	 * Run one compute dispatch with the constructor `workgroupCount`, then
	 * submit. Prefer {@link encodePass} when chaining multiple GPU passes.
	 * @param props Optional bind-group selection for this dispatch.
	 */
	dispatch(props?: ComputePassOptions) {
		this._dispatchWithCount(
			this.props.workgroupCount[0],
			this.props.workgroupCount[1] ?? 1,
			this.props.workgroupCount[2] ?? 1,
			props
		);
	}

	/**
	 * Like {@link dispatch}, but dispatches enough workgroups to cover
	 * `x`/`y`/`z` elements given {@link workgroupSize}. Does not mutate
	 * {@link ComputeShaderProps.workgroupCount}.
	 */
	dispatchFor(
		x: number,
		y: number = 1,
		z: number = 1,
		props?: ComputePassOptions
	): void {
		const [wx, wy, wz] = this.calcWorkgroups(x, y, z);
		this._dispatchWithCount(wx, wy, wz, props);
	}

	private _encodePassWithCount(
		commandEncoder: GPUCommandEncoder,
		wx: number,
		wy: number,
		wz: number,
		props?: ComputePassOptions
	): void {
		this._throwIfUnusable();
		this._throwIfNotReadyForEncoding();

		if (wx === 0 || wy === 0 || wz === 0) {
			return;
		}

		this._updateBuiltinTimeAndCountBuffersEncoded(commandEncoder);

		const passEncoder = commandEncoder.beginComputePass();
		passEncoder.setPipeline(this.pipeline as GPUComputePipeline);
		this._applyBindGroups(
			(index, group) => passEncoder.setBindGroup(index, group),
			props?.bindGroups
		);
		passEncoder.dispatchWorkgroups(wx, wy, wz);
		passEncoder.end();
	}

	private _dispatchWithCount(
		wx: number,
		wy: number,
		wz: number,
		props?: ComputePassOptions
	): void {
		this._throwIfUnusable();

		if (wx === 0 || wy === 0 || wz === 0) {
			return;
		}

		// One-shot path: immediate queue writes are fine (single pass per submit).
		this._updateBuiltinTimeAndCountBuffers();

		const commandEncoder = Shader.device.createCommandEncoder();
		try {
			const passEncoder = commandEncoder.beginComputePass();
			passEncoder.setPipeline(this.pipeline as GPUComputePipeline);
			this._applyBindGroups(
				(index, group) => passEncoder.setBindGroup(index, group),
				props?.bindGroups
			);
			passEncoder.dispatchWorkgroups(wx, wy, wz);
			passEncoder.end();
			Shader.device.queue.submit([commandEncoder.finish()]);
		} finally {
			releasePassRecording(commandEncoder);
		}
	}

	_configurePipeline(code: string, layouts: GPUBindGroupLayout[]): void {
		const label = this._shaderLabel;
		let shaderModule = Shader.device.createShaderModule({ code, label });
		this._registerShaderModule(shaderModule, label);

		const compute: GPUProgrammableStage = {
			module: shaderModule,
			entryPoint: this.props.entryPoint ?? "main",
		};
		if (this.props.constants) {
			compute.constants = this.props.constants;
		}

		this.pipeline = Shader.device.createComputePipeline({
			label,
			layout: Shader.device.createPipelineLayout({
				label: `${label}:pipeline-layout`,
				bindGroupLayouts: layouts,
			}),
			compute,
		});
	}
}
