import { Shader } from "./shader";
import type { WgslStorageFormat, WgslTexture } from "./shader-buffer";

export type StorageTextureAccess = "read" | "write" | "read_write";
export type GpuStorageTextureAccess = "read-only" | "write-only" | "read-write";
/** Bind-group slot role used when selecting layout entries / texture views. */
export type TextureBindingRole = "sampled" | "storage";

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
	 * Adds `GPUTextureUsage.RENDER_ATTACHMENT` so this texture can be used as a
	 * color target for {@link import("./render-shader-2d").default | RenderShader2d}.
	 */
	canRenderAttachment?: boolean;
	/**
	 * Optional caller-owned `GPUTexture`. When provided, ShaderTexture will
	 * create a view but will not create or destroy the underlying texture.
	 */
	gpuTexture?: GPUTexture;
	/**
	 * Enable dual usage on a sampled-primary texture by also adding
	 * `STORAGE_BINDING`. Required for ping-pong slots that alternate between
	 * `texture_2d` and `texture_storage_2d`.
	 */
	storageAccess?: StorageTextureAccess;
	/**
	 * Enable dual usage on a storage-primary texture by also adding
	 * `TEXTURE_BINDING` and providing the sampled WGSL type used when bound
	 * as a sampled slot (typically `texture_2d<f32>`).
	 */
	sampledAs?: WgslTexture;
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

/** Metadata for views created by {@link ShaderTexture.createRenderView}. */
export type ShaderTextureRenderViewMeta = {
	mipLevel: number;
	baseArrayLayer: number;
	texture: ShaderTexture;
};

const renderViewMetaByView = new WeakMap<GPUTextureView, ShaderTextureRenderViewMeta>();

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
 * Dual-usage textures (`storageAccess` / `sampledAs`) expose both a sampled
 * view and a 1-mip storage view for ping-pong bind-group swapping.
 */
export class ShaderTexture {
	texture: GPUTexture | null = null;
	/** Canonical view: storage view for storage-primary, sampled otherwise. */
	view: GPUTextureView | null = null;
	/** Sampled (`texture_*`) view. Same as {@link view} for sampled-only textures. */
	sampledView: GPUTextureView | null = null;
	/** Storage (`texture_storage_*`) 1-mip view. Null for sampled-only textures. */
	storageView: GPUTextureView | null = null;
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
	private _dualUsage = false;
	private _sampledDataType: string | null = null;
	private _storageDataType: string | null = null;
	private _usageFlags = 0;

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

		if (this._storageInfo && this.props.storageAccess) {
			throw new Error(
				"storageAccess is only valid on sampled-primary textures. Storage access already comes from dataType."
			);
		}
		if (this._sampledInfo && this.props.sampledAs) {
			throw new Error(
				"sampledAs is only valid on storage-primary textures. Sampled type already comes from dataType."
			);
		}
		if (this.props.storageAccess && this.props.sampledAs) {
			throw new Error("Specify only one of storageAccess or sampledAs for dual-usage textures.");
		}

		if (this._storageInfo) {
			this.format = (this.props.format ?? this._storageInfo.format) as GPUTextureFormat;
			if (this.format.includes("sint")) this.baseType = "int";
			else if (this.format.includes("uint")) this.baseType = "uint";
			else this.baseType = "float";
			this._storageDataType = this.dataType;
			if (this.props.sampledAs) {
				const sampled = parseSampledTextureType(this.props.sampledAs);
				if (!sampled) {
					throw new Error(`Unsupported sampledAs texture type: ${this.props.sampledAs}`);
				}
				this._sampledInfo = sampled;
				this._sampledDataType = this.props.sampledAs;
				this._dualUsage = true;
			}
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
			this._sampledDataType = this.dataType;
			if (this.props.storageAccess) {
				const viewDimension = this._sampledInfo?.viewDimension ?? "2d";
				const storageDim =
					viewDimension === "2d-array" ? "2d_array"
						: viewDimension === "3d" ? "3d"
							: viewDimension === "1d" ? "1d"
								: "2d";
				if (viewDimension === "cube" || viewDimension === "cube-array") {
					throw new Error(
						`Cannot enable storageAccess on cube textures (view dimension "${viewDimension}").`
					);
				}
				this._storageInfo = {
					viewDimension: storageDim === "2d_array" ? "2d-array" : storageDim as GPUTextureViewDimension,
					format: this.format as WgslStorageFormat,
					access: this.props.storageAccess,
				};
				this._storageDataType =
					`texture_storage_${storageDim}<${this.format}, ${this.props.storageAccess}>`;
				this._dualUsage = true;
			}
		}

		try {
			if (this.props.gpuTexture) {
				this._ownsTexture = false;
				this.texture = this.props.gpuTexture;
				this._usageFlags = Number((this.texture as GPUTexture).usage ?? 0);
				this._assertGpuUsageMatchesRoles();
			} else {
				let usage = 0;
				if (this._storageInfo) {
					usage |= GPUTextureUsage.STORAGE_BINDING;
				}
				if (this._sampledInfo || this._dualUsage || (!this._storageInfo && this.dataType === "texture_external")) {
					usage |= GPUTextureUsage.TEXTURE_BINDING;
				}
				if (this._dualUsage) {
					usage |= GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
				}
				// WebGPU requires RENDER_ATTACHMENT for multisampled textures.
				if (this.sampleCount > 1 || this._sampledInfo?.multisampled) {
					usage |= GPUTextureUsage.RENDER_ATTACHMENT;
				}
				if (this.props.canRenderAttachment) {
					usage |= GPUTextureUsage.RENDER_ATTACHMENT;
				}
				if (this.props.canCopySrc) usage |= GPUTextureUsage.COPY_SRC;
				if (this.props.canCopyDst) usage |= GPUTextureUsage.COPY_DST;
				this._usageFlags = usage;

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

			this._createViews();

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
			this.sampledView = null;
			this.storageView = null;
			throw error;
		}
	}

	private _createViews(): void {
		const sampledDimension = this._sampledInfo?.viewDimension
			?? this._storageInfo?.viewDimension
			?? "2d";
		const storageDimension = this._storageInfo?.viewDimension ?? sampledDimension;

		if (this.supportsSampledBinding()) {
			this.sampledView = this.texture!.createView({
				label: this.label ? `${this.label}:sampled` : undefined,
				dimension: sampledDimension,
			});
		}
		if (this.supportsStorageBinding()) {
			this.storageView = this.texture!.createView({
				label: this.label ? `${this.label}:storage` : undefined,
				dimension: storageDimension,
				baseMipLevel: 0,
				mipLevelCount: 1,
			});
		}

		// Canonical `view` keeps prior single-role behavior.
		this.view = this._storageInfo && !this._dualUsage
			? this.storageView
			: (this.sampledView ?? this.storageView);
	}

	/** True when this resource's primary dataType is a storage texture. */
	isStorageTexture(): boolean {
		return parseStorageTextureType(this.dataType) !== null;
	}

	/** True when metadata says this texture can act as a sampled (`texture_*`) slot. */
	supportsSampledBinding(): boolean {
		return this._sampledInfo !== null || this.dataType === "texture_external" || (this._dualUsage && !!this._sampledDataType);
	}

	/** True when metadata says this texture can act as a storage (`texture_storage_*`) slot. */
	supportsStorageBinding(): boolean {
		return this._storageInfo !== null;
	}

	/** True when the WGSL/sampled type is multisampled. */
	isMultisampled(): boolean {
		return this.sampleCount > 1 || !!this._sampledInfo?.multisampled;
	}

	/** WebGPU storage-texture access mode, or null when storage binding is unavailable. */
	getStorageAccess(): GpuStorageTextureAccess | null {
		return this._storageInfo ? storageAccessToGpu(this._storageInfo.access) : null;
	}

	/** Sample type for bind-group layout entries (sampled role). */
	getSampleType(): GPUTextureSampleType {
		if (!this.supportsSampledBinding()) {
			throw new Error("Storage textures do not have a sample type.");
		}
		if (this.dataType === "texture_external" || this._sampledDataType === "texture_external") {
			return "float";
		}
		const component = this._sampledInfo?.component ?? "f32";
		return sampleTypeForComponent(component, this.format);
	}

	/** View dimension for bind-group layout entries. */
	getViewDimension(role?: TextureBindingRole): GPUTextureViewDimension {
		if (role === "storage") {
			return this._storageInfo?.viewDimension ?? "2d";
		}
		if (role === "sampled") {
			return this._sampledInfo?.viewDimension ?? this._storageInfo?.viewDimension ?? "2d";
		}
		if (this._storageInfo && !this._dualUsage) return this._storageInfo.viewDimension;
		if (this._sampledInfo) return this._sampledInfo.viewDimension;
		if (this._storageInfo) return this._storageInfo.viewDimension;
		return "2d";
	}

	/**
	 * GPUBindingResource for bind-group entries (`GPUTextureView`).
	 * When `role` is omitted, returns the canonical {@link view}.
	 */
	getBindGroupResource(role?: TextureBindingRole): GPUBindingResource {
		this._assertUsable();
		if (role === "sampled") {
			if (!this.sampledView) {
				throw new Error("Texture does not support sampled binding (missing TEXTURE_BINDING).");
			}
			return this.sampledView;
		}
		if (role === "storage") {
			if (!this.storageView) {
				throw new Error("Texture does not support storage binding (missing STORAGE_BINDING).");
			}
			return this.storageView;
		}
		return this.view!;
	}

	/**
	 * Build a bind-group layout entry for this texture.
	 * Pass `role` (or rely on primary kind) so dual-usage textures can appear
	 * as either `texture` or `storageTexture` depending on the binding slot.
	 */
	getBindGroupLayoutEntry(
		binding: number,
		visibility: number,
		role?: TextureBindingRole
	): GPUBindGroupLayoutEntry {
		const resolved = role ?? (this.isStorageTexture() && !this._dualUsage ? "storage" : "sampled");
		if (resolved === "storage") {
			if (!this.supportsStorageBinding()) {
				throw new Error("Texture does not support storage binding (missing STORAGE_BINDING).");
			}
			return {
				binding,
				visibility,
				storageTexture: {
					access: this.getStorageAccess()!,
					format: this.format,
					viewDimension: this.getViewDimension("storage"),
				},
			};
		}
		if (!this.supportsSampledBinding()) {
			throw new Error("Texture does not support sampled binding (missing TEXTURE_BINDING).");
		}
		const texture: GPUTextureBindingLayout = {
			sampleType: this.getSampleType(),
			viewDimension: this.getViewDimension("sampled"),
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

	/**
	 * WGSL type for this texture. When `role` is provided on a dual-usage
	 * texture, returns the type appropriate for that bind-group slot.
	 */
	getWgslBindingType(role?: TextureBindingRole): string {
		if (role === "storage") {
			if (!this._storageDataType) {
				throw new Error("Texture does not support storage binding WGSL type.");
			}
			return this._storageDataType;
		}
		if (role === "sampled") {
			if (!this._sampledDataType) {
				throw new Error("Texture does not support sampled binding WGSL type.");
			}
			return this._sampledDataType;
		}
		return this.dataType;
	}

	/** Actual GPUTextureUsage flags for the underlying texture. */
	getUsageFlags(): number {
		if (this.texture && typeof (this.texture as GPUTexture).usage === "number") {
			return Number((this.texture as GPUTexture).usage);
		}
		return this._usageFlags;
	}

	/**
	 * Look up mip/layer metadata for a view created by
	 * {@link ShaderTexture.createRenderView}. Returns `undefined` for raw
	 * `GPUTextureView`s created outside this helper.
	 */
	static getRenderViewMeta(view: GPUTextureView): ShaderTextureRenderViewMeta | undefined {
		return renderViewMetaByView.get(view);
	}

	/**
	 * Create a single-mip (and optionally single-layer) texture view suitable
	 * as a render-pass color attachment. Prefer this over {@link view} when
	 * `mipLevelCount > 1` or when targeting a specific array layer.
	 *
	 * Views created here retain internal mip metadata so
	 * {@link import("./render-shader-2d").default.pass | RenderShader2d.pass}
	 * can size canvas uniforms correctly when only `view` is supplied.
	 */
	createRenderView(options?: {
		mipLevel?: number;
		baseArrayLayer?: number;
		arrayLayerCount?: number;
	}): GPUTextureView {
		this._assertUsable();
		const mipLevel = options?.mipLevel ?? 0;
		if (!Number.isInteger(mipLevel) || mipLevel < 0 || mipLevel >= this.mipLevelCount) {
			throw new Error(
				`Render view mipLevel must be in [0, ${this.mipLevelCount - 1}], got ${mipLevel}.`
			);
		}
		const baseArrayLayer = options?.baseArrayLayer ?? 0;
		if (!Number.isInteger(baseArrayLayer) || baseArrayLayer < 0 || baseArrayLayer >= this.depthOrArrayLayers) {
			throw new Error(
				`Render view baseArrayLayer must be in [0, ${this.depthOrArrayLayers - 1}], got ${baseArrayLayer}.`
			);
		}
		const arrayLayerCount = options?.arrayLayerCount ?? 1;
		if (!Number.isInteger(arrayLayerCount) || arrayLayerCount < 1
			|| baseArrayLayer + arrayLayerCount > this.depthOrArrayLayers) {
			throw new Error(
				`Render view arrayLayerCount ${arrayLayerCount} from base ${baseArrayLayer} exceeds depthOrArrayLayers ${this.depthOrArrayLayers}.`
			);
		}

		const viewDimension = this.getViewDimension();
		const dimension: GPUTextureViewDimension =
			viewDimension === "2d-array" || arrayLayerCount > 1 || this.depthOrArrayLayers > 1
				? (viewDimension === "3d" ? "3d" : "2d-array")
				: "2d";

		const view = this.texture!.createView({
			label: this.label ? `${this.label}:render` : undefined,
			dimension,
			baseMipLevel: mipLevel,
			mipLevelCount: 1,
			baseArrayLayer,
			arrayLayerCount,
		});
		renderViewMetaByView.set(view, {
			mipLevel,
			baseArrayLayer,
			texture: this,
		});
		return view;
	}

	/**
	 * Assert this texture can fill a sampled or storage bind-group slot.
	 * Checks both declared roles and the real GPUTextureUsage flags.
	 */
	assertCompatibleWithRole(role: TextureBindingRole): void {
		this._assertUsable();
		const usage = this.getUsageFlags();
		if (role === "sampled") {
			if (!this.supportsSampledBinding()) {
				throw new Error(
					`Texture "${this.label ?? this.dataType}" cannot be bound as sampled: not configured for TEXTURE_BINDING.`
				);
			}
			if ((usage & GPUTextureUsage.TEXTURE_BINDING) === 0) {
				throw new Error(
					`Texture "${this.label ?? this.dataType}" cannot be bound as sampled: missing TEXTURE_BINDING usage.`
				);
			}
			return;
		}
		if (!this.supportsStorageBinding()) {
			throw new Error(
				`Texture "${this.label ?? this.dataType}" cannot be bound as storage: not configured for STORAGE_BINDING.`
			);
		}
		if ((usage & GPUTextureUsage.STORAGE_BINDING) === 0) {
			throw new Error(
				`Texture "${this.label ?? this.dataType}" cannot be bound as storage: missing STORAGE_BINDING usage.`
			);
		}
	}

	private _assertGpuUsageMatchesRoles(): void {
		const usage = this.getUsageFlags();
		if (this.supportsSampledBinding() && (usage & GPUTextureUsage.TEXTURE_BINDING) === 0) {
			throw new Error(
				`Caller-owned gpuTexture is missing TEXTURE_BINDING usage required for sampled binding.`
			);
		}
		if (this.supportsStorageBinding() && (usage & GPUTextureUsage.STORAGE_BINDING) === 0) {
			throw new Error(
				`Caller-owned gpuTexture is missing STORAGE_BINDING usage required for storage binding.`
			);
		}
		if (this.props.canRenderAttachment && (usage & GPUTextureUsage.RENDER_ATTACHMENT) === 0) {
			throw new Error(
				`Caller-owned gpuTexture is missing RENDER_ATTACHMENT usage required for canRenderAttachment.`
			);
		}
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
		this.sampledView = null;
		this.storageView = null;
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

