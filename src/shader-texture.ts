import { Shader } from "./shader";
import type { WgslStorageFormat, WgslTexture } from "./shader-buffer";

export type StorageTextureAccess = "read" | "write" | "read_write";
export type GpuStorageTextureAccess = "read-only" | "write-only" | "read-write";

/**
 * Props for creating a {@link ShaderTexture}. Prefer this over putting texture
 * dataTypes on {@link import("./shader-buffer").BufferProps}.
 */
export type TextureProps = {
	/**
	 * WGSL texture type injected into shader bindings, e.g.
	 * `texture_2d<f32>` or `texture_storage_2d<rgba8unorm, write>`.
	 */
	dataType: WgslTexture;
	width: number;
	height: number;
	depthOrArrayLayers?: number;
	/**
	 * GPU texture format. Required for sampled textures; inferred from
	 * storage `dataType` when omitted.
	 */
	format?: GPUTextureFormat;
	dimension?: GPUTextureDimension;
	mipLevelCount?: number;
	sampleCount?: number;
	label?: string;
	/** Adds `GPUTextureUsage.COPY_SRC`. */
	canCopySrc?: boolean;
	/** Adds `GPUTextureUsage.COPY_DST` (required for {@link ShaderTexture.write}). */
	canCopyDst?: boolean;
	/**
	 * Optional caller-owned `GPUTexture`. When provided, ShaderTexture will
	 * create a view but will not create or destroy the underlying texture.
	 */
	gpuTexture?: GPUTexture;
};

const STORAGE_FORMAT_BYTES: Record<WgslStorageFormat, number> = {
	rgba8unorm: 4,
	rgba8snorm: 4,
	rgba8uint: 4,
	rgba8sint: 4,
	rgba16uint: 8,
	rgba16sint: 8,
	rgba16float: 8,
	rgba32uint: 16,
	rgba32sint: 16,
	rgba32float: 16,
};

const BYTES_PER_TEXEL: Partial<Record<GPUTextureFormat, number>> = {
	...STORAGE_FORMAT_BYTES,
	r8unorm: 1,
	r8snorm: 1,
	r8uint: 1,
	r8sint: 1,
	r16uint: 2,
	r16sint: 2,
	r16float: 2,
	rg8unorm: 2,
	rg8snorm: 2,
	rg8uint: 2,
	rg8sint: 2,
	r32uint: 4,
	r32sint: 4,
	r32float: 4,
	rg16uint: 4,
	rg16sint: 4,
	rg16float: 4,
	rgba8unorm: 4,
	"rgba8unorm-srgb": 4,
	bgra8unorm: 4,
	"bgra8unorm-srgb": 4,
	rgba16uint: 8,
	rgba16sint: 8,
	rgba16float: 8,
	rgba32uint: 16,
	rgba32sint: 16,
	rgba32float: 16,
};

const STORAGE_TYPE_RE =
	/^texture_storage_(1d|2d|2d_array|3d)<\s*([a-z0-9-]+)\s*,\s*(read|write|read_write)\s*>$/;
const SAMPLED_TYPE_RE =
	/^texture_(1d|2d|2d_array|3d|cube|cube_array|multisampled_2d)<\s*([fui]32)\s*>$/;
const DEPTH_TYPE_RE =
	/^texture_depth_(2d|2d_array|cube|cube_array|multisampled_2d)$/;

function cloneTextureProps(props: TextureProps): TextureProps {
	return { ...props };
}

function alignBytesPerRow(bytesPerRow: number): number {
	return Math.ceil(bytesPerRow / 256) * 256;
}

function parseStorageTextureType(dataType: string): {
	viewDimension: GPUTextureViewDimension;
	format: WgslStorageFormat;
	access: StorageTextureAccess;
} | null {
	const match = STORAGE_TYPE_RE.exec(dataType);
	if (!match) return null;
	const dim = match[1];
	const viewDimension: GPUTextureViewDimension =
		dim === "1d" ? "1d"
			: dim === "3d" ? "3d"
				: dim === "2d_array" ? "2d-array"
					: "2d";
	return {
		viewDimension,
		format: match[2] as WgslStorageFormat,
		access: match[3] as StorageTextureAccess,
	};
}

function parseSampledTextureType(dataType: string): {
	viewDimension: GPUTextureViewDimension;
	component: "f32" | "i32" | "u32";
	multisampled: boolean;
} | null {
	if (DEPTH_TYPE_RE.test(dataType)) {
		const depthDim = dataType.replace(/^texture_depth_/, "");
		const viewDimension: GPUTextureViewDimension =
			depthDim === "2d_array" ? "2d-array"
				: depthDim === "cube" ? "cube"
					: depthDim === "cube_array" ? "cube-array"
						: "2d";
		return { viewDimension, component: "f32", multisampled: depthDim.includes("multisampled") };
	}
	const match = SAMPLED_TYPE_RE.exec(dataType);
	if (!match) return null;
	const dim = match[1];
	const viewDimension: GPUTextureViewDimension =
		dim === "1d" ? "1d"
			: dim === "3d" ? "3d"
				: dim === "2d_array" ? "2d-array"
					: dim === "cube" ? "cube"
						: dim === "cube_array" ? "cube-array"
							: "2d";
	return {
		viewDimension,
		component: match[2] as "f32" | "i32" | "u32",
		multisampled: dim === "multisampled_2d",
	};
}

function storageAccessToGpu(access: StorageTextureAccess): GpuStorageTextureAccess {
	if (access === "read") return "read-only";
	if (access === "write") return "write-only";
	return "read-write";
}

function sampleTypeForComponent(component: "f32" | "i32" | "u32", format: GPUTextureFormat): GPUTextureSampleType {
	if (format === "depth16unorm" || format === "depth24plus" || format === "depth24plus-stencil8" || format === "depth32float" || format === "depth32float-stencil8") {
		return "depth";
	}
	if (component === "i32") return "sint";
	if (component === "u32") return "uint";
	// unfilterable-float for 32-bit float formats that typically cannot be filtered
	if (format === "r32float" || format === "rg32float" || format === "rgba32float") {
		return "unfilterable-float";
	}
	return "float";
}

function bytesPerTexel(format: GPUTextureFormat): number {
	const bytes = BYTES_PER_TEXEL[format];
	if (!bytes) {
		throw new Error(`Unsupported texture format for CPU upload: ${format}`);
	}
	return bytes;
}

function packTextureData(
	data: ArrayBufferView,
	width: number,
	height: number,
	depthOrArrayLayers: number,
	bytesPerPixel: number,
	bytesPerRow: number
): ArrayBufferView {
	const tightlyPackedRow = width * bytesPerPixel;
	const tightlyPackedSize = tightlyPackedRow * height * depthOrArrayLayers;
	if (data.byteLength < tightlyPackedSize) {
		throw new Error(
			`Texture write data is too small: need at least ${tightlyPackedSize} bytes for ${width}x${height}x${depthOrArrayLayers}, got ${data.byteLength}.`
		);
	}
	if (bytesPerRow === tightlyPackedRow) {
		return data;
	}

	const rows = height * depthOrArrayLayers;
	const packed = new Uint8Array(bytesPerRow * rows);
	const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
	for (let row = 0; row < rows; row++) {
		packed.set(
			src.subarray(row * tightlyPackedRow, (row + 1) * tightlyPackedRow),
			row * bytesPerRow
		);
	}
	return packed;
}

/**
 * GPUTexture-backed resource for sampled and storage texture bindings.
 */
export class ShaderTexture {
	texture: GPUTexture | null = null;
	view: GPUTextureView | null = null;
	dataType: string;
	/** Host-side numeric kind, used for binding-layout compatibility checks. */
	baseType: "float" | "int" | "uint" | "mixed" = "float";
	format: GPUTextureFormat;
	width: number;
	height: number;
	depthOrArrayLayers: number;
	dimension: GPUTextureDimension;
	mipLevelCount: number;
	sampleCount: number;
	label?: string;
	props: TextureProps;

	private _ownsTexture = true;
	private _owningDevice: GPUDevice;
	private _deviceLost = false;
	private _unsubscribeDeviceLost: (() => void) | null = null;
	private _storageInfo: ReturnType<typeof parseStorageTextureType>;
	private _sampledInfo: ReturnType<typeof parseSampledTextureType>;

	constructor(props: TextureProps) {
		if (!Shader.isInitialized) {
			throw new Error("Call `Shader.initialize()` before creating textures.");
		}

		this._owningDevice = Shader.device;
		this.props = cloneTextureProps(props);
		this.dataType = this.props.dataType;
		this.width = this.props.width;
		this.height = this.props.height;
		this.depthOrArrayLayers = this.props.depthOrArrayLayers ?? 1;
		this.dimension = this.props.dimension ?? "2d";
		this.mipLevelCount = this.props.mipLevelCount ?? 1;
		this.sampleCount = this.props.sampleCount ?? 1;
		this.label = this.props.label;

		if (!Number.isFinite(this.width) || this.width <= 0) {
			throw new Error(`Texture width must be a positive integer, got ${this.props.width}.`);
		}
		if (!Number.isFinite(this.height) || this.height <= 0) {
			throw new Error(`Texture height must be a positive integer, got ${this.props.height}.`);
		}
		if (!Number.isFinite(this.depthOrArrayLayers) || this.depthOrArrayLayers <= 0) {
			throw new Error(
				`Texture depthOrArrayLayers must be a positive integer, got ${this.props.depthOrArrayLayers}.`
			);
		}

		this._storageInfo = parseStorageTextureType(this.dataType);
		this._sampledInfo = this._storageInfo ? null : parseSampledTextureType(this.dataType);

		if (!this._storageInfo && !this._sampledInfo && this.dataType !== "texture_external") {
			throw new Error(`Unsupported texture dataType: ${this.dataType}`);
		}

		if (this._storageInfo) {
			this.format = (this.props.format ?? this._storageInfo.format) as GPUTextureFormat;
			if (this.format.includes("sint")) this.baseType = "int";
			else if (this.format.includes("uint")) this.baseType = "uint";
			else this.baseType = "float";
		} else {
			if (!this.props.format) {
				throw new Error(
					`Sampled texture dataType "${this.dataType}" requires an explicit GPUTexture format.`
				);
			}
			this.format = this.props.format;
			const component = this._sampledInfo?.component;
			if (component === "i32") this.baseType = "int";
			else if (component === "u32") this.baseType = "uint";
			else this.baseType = "float";
		}

		try {
			if (this.props.gpuTexture) {
				this._ownsTexture = false;
				this.texture = this.props.gpuTexture;
			} else {
				let usage = 0;
				if (this._storageInfo) {
					usage |= GPUTextureUsage.STORAGE_BINDING;
				} else {
					usage |= GPUTextureUsage.TEXTURE_BINDING;
				}
				// WebGPU requires RENDER_ATTACHMENT for multisampled textures.
				if (this.sampleCount > 1 || this._sampledInfo?.multisampled) {
					usage |= GPUTextureUsage.RENDER_ATTACHMENT;
				}
				if (this.props.canCopySrc) usage |= GPUTextureUsage.COPY_SRC;
				if (this.props.canCopyDst) usage |= GPUTextureUsage.COPY_DST;

				this.texture = Shader.device.createTexture({
					size: {
						width: this.width,
						height: this.height,
						depthOrArrayLayers: this.depthOrArrayLayers,
					},
					format: this.format,
					usage,
					dimension: this.dimension,
					mipLevelCount: this.mipLevelCount,
					sampleCount: this.sampleCount,
					label: this.label,
				});
			}

			const viewDesc: GPUTextureViewDescriptor = {
				label: this.label,
				dimension: this.getViewDimension(),
			};
			// Storage texture bindings must use a view with exactly one mip level.
			if (this._storageInfo) {
				viewDesc.baseMipLevel = 0;
				viewDesc.mipLevelCount = 1;
			}
			this.view = this.texture.createView(viewDesc);

			this._unsubscribeDeviceLost = Shader.onDeviceLost(() => {
				this._deviceLost = true;
			});
		} catch (error) {
			if (this._ownsTexture && this.texture) {
				try {
					this.texture.destroy();
				} catch {
					// Device may already be lost; ignore destroy failures during construction cleanup.
				}
			}
			this.texture = null;
			this.view = null;
			throw error;
		}
	}

	/** True when this resource is a storage texture (`texture_storage_*`). */
	isStorageTexture(): boolean {
		return this._storageInfo !== null;
	}

	/** WebGPU storage-texture access mode, or null for sampled textures. */
	getStorageAccess(): GpuStorageTextureAccess | null {
		return this._storageInfo ? storageAccessToGpu(this._storageInfo.access) : null;
	}

	/** Sample type for bind-group layout entries (sampled textures only). */
	getSampleType(): GPUTextureSampleType {
		if (this._storageInfo) {
			throw new Error("Storage textures do not have a sample type.");
		}
		if (this.dataType === "texture_external") {
			return "float";
		}
		const component = this._sampledInfo?.component ?? "f32";
		return sampleTypeForComponent(component, this.format);
	}

	/** View dimension for bind-group layout entries. */
	getViewDimension(): GPUTextureViewDimension {
		if (this._storageInfo) return this._storageInfo.viewDimension;
		if (this._sampledInfo) return this._sampledInfo.viewDimension;
		return "2d";
	}

	/** GPUBindingResource for bind-group entries (`GPUTextureView`). */
	getBindGroupResource(): GPUBindingResource {
		this._assertUsable();
		return this.view!;
	}

	/**
	 * Build a bind-group layout entry for this texture.
	 * Storage textures use `storageTexture`; sampled textures use `texture`.
	 */
	getBindGroupLayoutEntry(binding: number, visibility: number): GPUBindGroupLayoutEntry {
		if (this.isStorageTexture()) {
			return {
				binding,
				visibility,
				storageTexture: {
					access: this.getStorageAccess()!,
					format: this.format,
					viewDimension: this.getViewDimension(),
				},
			};
		}
		const texture: GPUTextureBindingLayout = {
			sampleType: this.getSampleType(),
			viewDimension: this.getViewDimension(),
		};
		if (this._sampledInfo?.multisampled) {
			texture.multisampled = true;
		}
		return {
			binding,
			visibility,
			texture,
		};
	}

	getWgslBindingType(): string {
		return this.dataType;
	}

	getWgslPrelude(_emitted: Set<string> = new Set()): string {
		return "";
	}

	/**
	 * Upload tightly packed texel data via `queue.writeTexture`, padding
	 * `bytesPerRow` to the WebGPU 256-byte alignment as needed.
	 */
	write(
		data: ArrayBufferView,
		options?: {
			x?: number;
			y?: number;
			z?: number;
			width?: number;
			height?: number;
			depthOrArrayLayers?: number;
			mipLevel?: number;
		}
	): void {
		this._assertUsable();
		if (!this.props.canCopyDst) {
			throw new Error("Texture is not writable. Set canCopyDst: true to enable ShaderTexture.write().");
		}

		const mipLevel = options?.mipLevel ?? 0;
		if (!Number.isInteger(mipLevel) || mipLevel < 0 || mipLevel >= this.mipLevelCount) {
			throw new Error(
				`Texture write mipLevel must be in [0, ${this.mipLevelCount - 1}], got ${mipLevel}.`
			);
		}

		const mipExtent = this.getMipExtent(mipLevel);
		const width = options?.width ?? mipExtent.width;
		const height = options?.height ?? mipExtent.height;
		const depthOrArrayLayers = options?.depthOrArrayLayers ?? mipExtent.depthOrArrayLayers;
		const x = options?.x ?? 0;
		const y = options?.y ?? 0;
		const z = options?.z ?? 0;

		if (width <= 0 || height <= 0 || depthOrArrayLayers <= 0) {
			throw new Error("Texture write size must be positive.");
		}
		if (
			x < 0 || y < 0 || z < 0
			|| x + width > mipExtent.width
			|| y + height > mipExtent.height
			|| z + depthOrArrayLayers > mipExtent.depthOrArrayLayers
		) {
			throw new Error(
				`Texture write origin/size (${x},${y},${z})+${width}x${height}x${depthOrArrayLayers} exceeds mip ${mipLevel} extent ${mipExtent.width}x${mipExtent.height}x${mipExtent.depthOrArrayLayers}.`
			);
		}

		const bpp = bytesPerTexel(this.format);
		const bytesPerRow = alignBytesPerRow(width * bpp);
		const packed = packTextureData(data, width, height, depthOrArrayLayers, bpp, bytesPerRow);

		Shader.device.queue.writeTexture(
			{
				texture: this.texture!,
				mipLevel,
				origin: { x, y, z },
			},
			packed as BufferSource,
			{
				offset: 0,
				bytesPerRow,
				rowsPerImage: height,
			},
			{
				width,
				height,
				depthOrArrayLayers,
			}
		);
	}

	/**
	 * Extent of a mip level. Width/height (and depth for `3d`) are halved per
	 * level; array/cube layer counts stay constant.
	 */
	getMipExtent(mipLevel: number): { width: number; height: number; depthOrArrayLayers: number } {
		const width = Math.max(1, this.width >> mipLevel);
		const height = Math.max(1, this.height >> mipLevel);
		const depthOrArrayLayers = this.dimension === "3d"
			? Math.max(1, this.depthOrArrayLayers >> mipLevel)
			: this.depthOrArrayLayers;
		return { width, height, depthOrArrayLayers };
	}

	/**
	 * Destroys the owned GPUTexture (if any) and clears references.
	 * Idempotent. Does not destroy caller-owned `gpuTexture` props.
	 */
	dispose(): void {
		if (this._unsubscribeDeviceLost) {
			this._unsubscribeDeviceLost();
			this._unsubscribeDeviceLost = null;
		}
		if (this._ownsTexture && this.texture) {
			try {
				this.texture.destroy();
			} catch {
				// Device may already be lost.
			}
		}
		this.texture = null;
		this.view = null;
	}

	/** Alias for {@link ShaderTexture.dispose}. */
	destroy(): void {
		this.dispose();
	}

	private _assertUsable(): void {
		if (!this.texture || !this.view) {
			throw new Error("Texture has been disposed.");
		}
		if (this._deviceLost || !Shader.isInitialized || Shader.device !== this._owningDevice) {
			throw new Error(
				"WebGPU device was lost. Recreate this texture after calling Shader.initialize()."
			);
		}
	}
}

