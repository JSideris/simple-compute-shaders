import { Shader } from "./shader";
import type { WgslSampler } from "./shader-buffer";

/**
 * Props for creating a {@link ShaderSampler}. Prefer this over putting sampler
 * dataTypes on {@link import("./shader-buffer").BufferProps}.
 */
export type SamplerProps = {
	addressModeU?: GPUAddressMode;
	addressModeV?: GPUAddressMode;
	addressModeW?: GPUAddressMode;
	magFilter?: GPUFilterMode;
	minFilter?: GPUFilterMode;
	mipmapFilter?: GPUMipmapFilterMode;
	lodMinClamp?: number;
	lodMaxClamp?: number;
	compare?: GPUCompareFunction;
	maxAnisotropy?: number;
	label?: string;
	/**
	 * Bind-group layout sampler type. Inferred when omitted:
	 * - `'comparison'` when `compare` is set (or `dataType` is `sampler_comparison`)
	 * - `'filtering'` otherwise (default)
	 * Use `'non-filtering'` explicitly when binding unfilterable textures.
	 */
	bindingType?: GPUSamplerBindingType;
	/**
	 * WGSL sampler type. Inferred from `compare` / `bindingType: 'comparison'`
	 * when omitted (`sampler` or `sampler_comparison`).
	 */
	dataType?: WgslSampler;
	/**
	 * Optional caller-owned `GPUSampler`. When provided, ShaderSampler will
	 * not call `device.createSampler`.
	 */
	gpuSampler?: GPUSampler;
};

function cloneSamplerProps(props: SamplerProps): SamplerProps {
	return { ...props };
}

function hasLinearFilter(props: SamplerProps): boolean {
	return (
		props.magFilter === "linear"
		|| props.minFilter === "linear"
		|| props.mipmapFilter === "linear"
	);
}

function isComparisonRequested(props: SamplerProps): boolean {
	return (
		props.compare !== undefined
		|| props.bindingType === "comparison"
		|| props.dataType === "sampler_comparison"
	);
}

function resolveSamplerBindingType(props: SamplerProps): GPUSamplerBindingType {
	if (props.bindingType) return props.bindingType;
	if (isComparisonRequested(props)) return "comparison";
	return "filtering";
}

function resolveWgslSamplerType(
	props: SamplerProps,
	bindingType: GPUSamplerBindingType
): WgslSampler {
	if (props.dataType) return props.dataType;
	if (bindingType === "comparison" || props.compare !== undefined) {
		return "sampler_comparison";
	}
	return "sampler";
}

function buildGpuSamplerDescriptor(props: SamplerProps): GPUSamplerDescriptor {
	const descriptor: GPUSamplerDescriptor = {};
	if (props.addressModeU !== undefined) descriptor.addressModeU = props.addressModeU;
	if (props.addressModeV !== undefined) descriptor.addressModeV = props.addressModeV;
	if (props.addressModeW !== undefined) descriptor.addressModeW = props.addressModeW;
	if (props.magFilter !== undefined) descriptor.magFilter = props.magFilter;
	if (props.minFilter !== undefined) descriptor.minFilter = props.minFilter;
	if (props.mipmapFilter !== undefined) descriptor.mipmapFilter = props.mipmapFilter;
	if (props.lodMinClamp !== undefined) descriptor.lodMinClamp = props.lodMinClamp;
	if (props.lodMaxClamp !== undefined) descriptor.lodMaxClamp = props.lodMaxClamp;
	if (props.compare !== undefined) descriptor.compare = props.compare;
	if (props.maxAnisotropy !== undefined) descriptor.maxAnisotropy = props.maxAnisotropy;
	if (props.label !== undefined) descriptor.label = props.label;
	return descriptor;
}

function validateSamplerProps(props: SamplerProps, bindingType: GPUSamplerBindingType): void {
	const lodMin = props.lodMinClamp ?? 0;
	const lodMax = props.lodMaxClamp ?? 32;
	if (lodMin < 0) {
		throw new Error(`Sampler lodMinClamp must be >= 0, got ${lodMin}.`);
	}
	if (lodMin > lodMax) {
		throw new Error(
			`Sampler lodMinClamp (${lodMin}) must be <= lodMaxClamp (${lodMax}).`
		);
	}

	const maxAnisotropy = props.maxAnisotropy;
	if (maxAnisotropy !== undefined) {
		if (!(maxAnisotropy >= 1)) {
			throw new Error(`Sampler maxAnisotropy must be >= 1, got ${maxAnisotropy}.`);
		}
		if (maxAnisotropy > 1) {
			const mag = props.magFilter ?? "nearest";
			const min = props.minFilter ?? "nearest";
			const mip = props.mipmapFilter ?? "nearest";
			if (mag !== "linear" || min !== "linear" || mip !== "linear") {
				throw new Error(
					"Sampler maxAnisotropy > 1 requires magFilter, minFilter, and mipmapFilter to be 'linear'."
				);
			}
		}
	}

	if (props.compare !== undefined && bindingType === "filtering") {
		throw new Error(
			"Sampler compare is incompatible with bindingType 'filtering'. Use 'comparison' (or omit bindingType)."
		);
	}
	if (props.compare !== undefined && bindingType === "non-filtering") {
		throw new Error(
			"Sampler compare is incompatible with bindingType 'non-filtering'. Use 'comparison'."
		);
	}
	if (bindingType === "comparison" && props.compare === undefined) {
		throw new Error(
			"Sampler bindingType 'comparison' (or dataType 'sampler_comparison') requires a compare function."
		);
	}
	if (bindingType === "non-filtering" && hasLinearFilter(props)) {
		throw new Error(
			"Sampler bindingType 'non-filtering' is incompatible with linear magFilter/minFilter/mipmapFilter."
		);
	}
	if (
		props.dataType === "sampler"
		&& (bindingType === "comparison" || props.compare !== undefined)
	) {
		throw new Error(
			"Sampler dataType 'sampler' is incompatible with comparison samplers."
		);
	}
	if (props.dataType === "sampler_comparison" && props.compare === undefined) {
		throw new Error(
			"Sampler dataType 'sampler_comparison' requires a compare function."
		);
	}
}

/**
 * GPUSampler-backed resource for regular and comparison sampler bindings.
 */
/**
 * GPU sampler wrapper for filter/wrap/compare configuration.
 * Bind with binding type `"var"` alongside a sampled
 * {@link import("./shader-texture").ShaderTexture}.
 */
export class ShaderSampler {
	sampler: GPUSampler | null = null;
	dataType: WgslSampler;
	/** Host-side numeric kind, used for binding-layout compatibility checks. */
	baseType: "float" | "int" | "uint" | "mixed" = "float";
	label?: string;
	props: SamplerProps;

	private _owningDevice: GPUDevice;
	private _deviceLost = false;
	private _unsubscribeDeviceLost: (() => void) | null = null;
	private _bindingType: GPUSamplerBindingType;

	constructor(props: SamplerProps = {}) {
		if (!Shader.isInitialized) {
			throw new Error("Call `Shader.initialize()` before creating samplers.");
		}

		this._owningDevice = Shader.device;
		this.props = cloneSamplerProps(props);
		this.label = this.props.label;
		this._bindingType = resolveSamplerBindingType(this.props);
		this.dataType = resolveWgslSamplerType(this.props, this._bindingType);

		validateSamplerProps(this.props, this._bindingType);

		try {
			if (this.props.gpuSampler) {
				this.sampler = this.props.gpuSampler;
			} else {
				this.sampler = Shader.device.createSampler(buildGpuSamplerDescriptor(this.props));
			}

			this._unsubscribeDeviceLost = Shader.onDeviceLost(() => {
				this._deviceLost = true;
			});
		} catch (error) {
			this.sampler = null;
			if (this._unsubscribeDeviceLost) {
				this._unsubscribeDeviceLost();
				this._unsubscribeDeviceLost = null;
			}
			throw error;
		}
	}

	/** Bind-group layout sampler type (`filtering` | `non-filtering` | `comparison`). */
	getSamplerBindingType(): GPUSamplerBindingType {
		return this._bindingType;
	}

	/** GPUBindingResource for bind-group entries (`GPUSampler`). */
	getBindGroupResource(): GPUBindingResource {
		this._assertUsable();
		return this.sampler!;
	}

	/**
	 * Build a bind-group layout entry for this sampler.
	 * Always uses `sampler` (never `buffer` or `texture`).
	 */
	getBindGroupLayoutEntry(binding: number, visibility: number): GPUBindGroupLayoutEntry {
		return {
			binding,
			visibility,
			sampler: {
				type: this._bindingType,
			},
		};
	}

	getWgslBindingType(): string {
		return this.dataType;
	}

	getWgslPrelude(_emitted: Set<string> = new Set()): string {
		return "";
	}

	/**
	 * Clears the sampler reference and unsubscribes from device-lost.
	 * Idempotent. GPUSampler has no destroy API; caller-owned `gpuSampler`
	 * props are left untouched aside from dropping this wrapper's reference.
	 */
	dispose(): void {
		if (this._unsubscribeDeviceLost) {
			this._unsubscribeDeviceLost();
			this._unsubscribeDeviceLost = null;
		}
		this.sampler = null;
	}

	/** Alias for {@link ShaderSampler.dispose}. */
	destroy(): void {
		this.dispose();
	}

	private _assertUsable(): void {
		if (!this.sampler) {
			throw new Error("Sampler has been disposed.");
		}
		if (this._deviceLost || !Shader.isInitialized || Shader.device !== this._owningDevice) {
			throw new Error(
				"WebGPU device was lost. Recreate this sampler after calling Shader.initialize()."
			);
		}
	}
}
