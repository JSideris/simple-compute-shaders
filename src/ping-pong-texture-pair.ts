import { Shader } from "./shader";
import {
	ShaderTexture,
	type StorageTextureAccess,
	type TextureProps,
} from "./shader-texture";
import type { WgslTexture } from "./shader-buffer";

/**
 * Props for a paired dual-usage texture set used in ping-pong simulations.
 * Creates two textures with both `TEXTURE_BINDING` and `STORAGE_BINDING`.
 */
export type PingPongTexturePairProps = {
	format: GPUTextureFormat;
	width: number;
	height: number;
	depthOrArrayLayers?: number;
	dimension?: GPUTextureDimension;
	mipLevelCount?: number;
	label?: string;
	canCopySrc?: boolean;
	canCopyDst?: boolean;
	/**
	 * Storage access mode used when either texture is bound as
	 * `texture_storage_*` (default `"write"`).
	 */
	storageAccess?: StorageTextureAccess;
	/**
	 * Sampled WGSL type used when either texture is bound as `texture_*`
	 * (default `"texture_2d<f32>"`).
	 */
	sampledAs?: WgslTexture;
};

function clonePingPongProps(props: PingPongTexturePairProps): PingPongTexturePairProps {
	return { ...props };
}

/**
 * Ergonomic A/B texture pair for ping-pong compute/filter loops.
 *
 * ```ts
 * const pair = new PingPongTexturePair({ format: "rgba8unorm", width, height });
 * const shader = new ComputeShader({
 *   bindingLayouts: [{
 *     default: [
 *       { type: "var", name: "src", binding: pair.read },
 *       { type: "write-only-texture", name: "dst", binding: pair.write },
 *     ],
 *   }],
 *   ...
 * });
 * for (...) {
 *   shader.dispatch();
 *   pair.swapAndBind(shader, "src", "dst");
 * }
 * ```
 */
export class PingPongTexturePair {
	readonly a: ShaderTexture;
	readonly b: ShaderTexture;
	readonly props: PingPongTexturePairProps;
	private _flipped = false;

	constructor(props: PingPongTexturePairProps) {
		if (!Shader.isInitialized) {
			throw new Error("Call `Shader.initialize()` before creating ping-pong textures.");
		}

		this.props = clonePingPongProps(props);
		const storageAccess = this.props.storageAccess ?? "write";
		const sampledAs = this.props.sampledAs ?? "texture_2d<f32>";
		const base: Omit<TextureProps, "dataType"> = {
			format: this.props.format,
			width: this.props.width,
			height: this.props.height,
			depthOrArrayLayers: this.props.depthOrArrayLayers,
			dimension: this.props.dimension,
			mipLevelCount: this.props.mipLevelCount,
			canCopySrc: this.props.canCopySrc,
			canCopyDst: this.props.canCopyDst,
			storageAccess,
		};

		let a: ShaderTexture | undefined;
		let b: ShaderTexture | undefined;
		try {
			a = new ShaderTexture({
				...base,
				dataType: sampledAs,
				label: this.props.label ? `${this.props.label}:a` : undefined,
			});
			b = new ShaderTexture({
				...base,
				dataType: sampledAs,
				label: this.props.label ? `${this.props.label}:b` : undefined,
			});
			this.a = a;
			this.b = b;
		} catch (error) {
			a?.dispose();
			b?.dispose();
			throw error;
		}
	}

	/** Texture currently intended for the sampled / read slot. */
	get read(): ShaderTexture {
		return this._flipped ? this.b : this.a;
	}

	/** Texture currently intended for the storage / write slot. */
	get write(): ShaderTexture {
		return this._flipped ? this.a : this.b;
	}

	/** Flip which texture is read vs write without touching a shader. */
	swap(): void {
		this._flipped = !this._flipped;
	}

	/**
	 * Assign the current read/write textures to the named shader bindings,
	 * rebuilding bind groups without recreating pipelines.
	 */
	bind(shader: Shader, readName: string, writeName: string): void {
		shader.setBinding(readName, this.read);
		shader.setBinding(writeName, this.write);
	}

	/** {@link swap} then {@link bind}. */
	swapAndBind(shader: Shader, readName: string, writeName: string): void {
		this.swap();
		this.bind(shader, readName, writeName);
	}

	/** Dispose both owned textures. Idempotent. */
	dispose(): void {
		this.a.dispose();
		this.b.dispose();
	}

	/** Alias for {@link PingPongTexturePair.dispose}. */
	destroy(): void {
		this.dispose();
	}
}
