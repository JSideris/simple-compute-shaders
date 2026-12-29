import { UniformBuffer, type ShaderBuffer } from "./shader-buffer";
import { ShaderTexture, type TextureBindingRole } from "./shader-texture";
import { ShaderSampler } from "./shader-sampler";
import type { BaseShaderProps, BindingDef, BindingGroupDef, BindingType } from "./shader-types";
import {
	advanceBuiltinTime,
	assertShaderModulesCompiled,
	buildBuiltinUniformBindings,
	countPreludeLines,
	nextExecutionCount,
	selectBindGroup,
	ShaderValidationError,
	type PendingShaderModule,
} from "./shader-helpers";
import { cloneBindingLayouts, isValidWebGpuVarName } from "./util";
import { buildDefinesPrelude } from "./shader-defines";

export type ShaderBindingResource = ShaderBuffer | ShaderTexture | ShaderSampler;

export type DeviceLostListener = (info: GPUDeviceLostInfo) => void;

/**
 * Options for {@link Shader.initialize}.
 * - `adapterOptions` / `deviceDescriptor` configure the default request path.
 * - `device` / `adapter` / `presentationFormat` inject engine-owned WebGPU
 *   objects (bring-your-own device). An injected `device` is caller-owned and
 *   is never destroyed by {@link Shader.dispose} / {@link Shader.destroy} or
 *   device-lost handling.
 * - `onDeviceLost` is invoked from `device.lost` for the active device
 *   (same channel as {@link Shader.onDeviceLost}).
 *
 * Calling `initialize()` again after success is a no-op that returns the
 * existing device. Passing a *different* `device` while already initialized
 * throws. Concurrent callers share one in-flight promise (first options win).
 */
export type InitializeOptions = {
	adapterOptions?: GPURequestAdapterOptions;
	deviceDescriptor?: GPUDeviceDescriptor;
	/**
	 * Bring-your-own {@link GPUDevice}; skips `requestAdapter` / `requestDevice`.
	 * The caller retains ownership — {@link Shader.dispose} will not destroy it.
	 */
	device?: GPUDevice;
	/**
	 * Optional {@link GPUAdapter}. Used with an injected `device`, or instead of
	 * `navigator.gpu.requestAdapter` when `device` is omitted (then
	 * `adapter.requestDevice` runs and the resulting device is library-owned).
	 */
	adapter?: GPUAdapter;
	/** Override canvas presentation format (otherwise preferred / `bgra8unorm`). */
	presentationFormat?: GPUTextureFormat;
	/**
	 * Called when the active device is lost (`device.lost`). Equivalent to
	 * registering via {@link Shader.onDeviceLost}; both may be used together.
	 */
	onDeviceLost?: DeviceLostListener;
};

function isStorageTextureBindingType(type: BindingType): boolean {
	return (
		type === "write-only-texture"
		|| type === "read-only-texture"
		|| type === "read-write-texture"
	);
}

function textureRoleForBindingType(type: BindingType): TextureBindingRole | null {
	if (isStorageTextureBindingType(type)) return "storage";
	if (type === "var") return "sampled";
	return null;
}

function isBufferBindingType(type: BindingType): boolean {
	return type === "storage" || type === "read-only-storage" || type === "uniform";
}

function requiredBufferUsageForBindingType(type: BindingType): number {
	if (type === "storage" || type === "read-only-storage") {
		return GPUBufferUsage.STORAGE;
	}
	if (type === "uniform") {
		return GPUBufferUsage.UNIFORM;
	}
	return 0;
}

function wgslVarDeclaration(type: BindingDef["type"], name: string, dataType: string): string {
	// Textures (sampled + storage) and explicit `var` bindings use bare `var`
	// with the access mode encoded in the WGSL type (e.g. texture_storage_2d<…, write>).
	if (type === "var" || isStorageTextureBindingType(type)) {
		return `@group($GROUP) @binding($BINDING) var ${name}: ${dataType};\r\n`;
	}
	const addressSpace =
		type === "read-only-storage" ? "storage, read"
			: type === "storage" ? "storage, read_write"
				: "uniform";
	return `@group($GROUP) @binding($BINDING) var<${addressSpace}> ${name}: ${dataType};\r\n`;
}

/** Defensive clone so constructors can normalize without mutating caller props. */
function cloneBaseShaderProps<T extends BaseShaderProps>(props: T): T {
	return {
		...props,
		code: Array.isArray(props.code) ? [...props.code] : props.code,
		bindingLayouts: cloneBindingLayouts(props.bindingLayouts ?? []) as BindingGroupDef[],
		defines: props.defines ? { ...props.defines } : props.defines,
		constants: props.constants ? { ...props.constants } : props.constants,
	};
}

function attachDeviceLostHandler(device: GPUDevice): void {
	device.lost?.then((info) => {
		console.error(`WebGPU device was lost: ${info.message}`);
		// Ignore stale losses after a newer device has been acquired / disposed.
		if (Shader.device !== device) return;
		// Never call device.destroy() here — the device is already lost, and
		// caller-owned devices must remain under the caller's control.
		clearCachedGpuState();
		notifyDeviceLost(info);
	});
}

var shaderInitialized = false;
var initializationPromise: Promise<GPUDevice> | undefined;
/** True when this library created the current device via `requestDevice`. */
var ownsDevice = false;
/** Bumped by dispose so an in-flight initialize cannot publish afterward. */
var initializationGeneration = 0;
/** Last `initialize({ onDeviceLost })` callback; replaced, not accumulated. */
var optionsDeviceLostListener: DeviceLostListener | undefined;

const deviceLostListeners = new Set<DeviceLostListener>();

function clearCachedGpuState(): void {
	shaderInitialized = false;
	initializationPromise = undefined;
	ownsDevice = false;
	Shader.device = undefined as unknown as GPUDevice;
	Shader.adapter = undefined as unknown as GPUAdapter;
	Shader.presentationFormat = undefined as unknown as GPUTextureFormat;
}

function setOptionsDeviceLostListener(listener?: DeviceLostListener): void {
	if (optionsDeviceLostListener) {
		deviceLostListeners.delete(optionsDeviceLostListener);
		optionsDeviceLostListener = undefined;
	}
	if (listener) {
		optionsDeviceLostListener = listener;
		deviceLostListeners.add(listener);
	}
}

class InitializeCancelledError extends Error {
	constructor() {
		super("Shader initialization was cancelled by Shader.dispose().");
		this.name = "InitializeCancelledError";
	}
}

function throwIfInitializeCancelled(generation: number): void {
	if (generation !== initializationGeneration) {
		throw new InitializeCancelledError();
	}
}

function destroyOwnedDeviceQuietly(device: GPUDevice | undefined): void {
	if (!device || typeof device.destroy !== "function") return;
	try {
		device.destroy();
	} catch (error) {
		console.error("Shader.dispose failed to destroy device:", error);
	}
}

function resolvePresentationFormat(options?: InitializeOptions): GPUTextureFormat {
	if (options?.presentationFormat) {
		return options.presentationFormat;
	}
	if (typeof navigator !== "undefined" && navigator.gpu) {
		return navigator.gpu.getPreferredCanvasFormat();
	}
	return "bgra8unorm" as GPUTextureFormat;
}

function notifyDeviceLost(info: GPUDeviceLostInfo): void {
	for (const listener of [...deviceLostListeners]) {
		try {
			listener(info);
		} catch (error) {
			console.error("Shader.onDeviceLost listener failed:", error);
		}
	}
}

export abstract class Shader {
	static device: GPUDevice;
	static presentationFormat: GPUTextureFormat;
	static adapter: GPUAdapter;

	executionCountBuffer?: UniformBuffer;
	timeBuffer?: UniformBuffer;
	executionCount = 0;
	time = 0;
	lastTime = 0;

	static get isInitialized() {
		return shaderInitialized;
	};

	/** @internal Resets static WebGPU state between unit tests. */
	static resetForTests() {
		initializationGeneration += 1;
		clearCachedGpuState();
		setOptionsDeviceLostListener(undefined);
		deviceLostListeners.clear();
	}

	/** @internal Exposes device-lost listener count for unit tests. */
	static deviceLostListenerCountForTests(): number {
		return deviceLostListeners.size;
	}

	/** @internal Whether the current device was created by this library. */
	static ownsDeviceForTests(): boolean {
		return ownsDevice;
	}

	/**
	 * Subscribe to WebGPU device-loss notifications. Returns an unsubscribe function.
	 * Listeners are invoked only for the device that was current when it was lost
	 * (stale losses from replaced devices are ignored).
	 */
	static onDeviceLost(listener: DeviceLostListener): () => void {
		deviceLostListeners.add(listener);
		return () => {
			deviceLostListeners.delete(listener);
		};
	}

	/** Alias for {@link Shader.initialize}. */
	static getDevice(options?: InitializeOptions): Promise<GPUDevice> {
		return Shader.initialize(options);
	}

	/**
	 * Acquire (or reuse) the shared {@link GPUDevice}. Call once before creating
	 * shaders, buffers, textures, or samplers.
	 * @param options Adapter/device request options, or bring-your-own
	 * `device` / `adapter` / `presentationFormat` / `onDeviceLost`.
	 * @returns The active {@link GPUDevice}.
	 */
	static initialize(options?: InitializeOptions): Promise<GPUDevice> {
		if (shaderInitialized && Shader.device) {
			if (options?.device && options.device !== Shader.device) {
				return Promise.reject(
					new Error(
						"Shader is already initialized with a different device. "
						+ "Pass the same device, call with no device option, or wait for device loss / Shader.dispose() before replacing it."
					)
				);
			}
			if (options?.onDeviceLost) {
				setOptionsDeviceLostListener(options.onDeviceLost);
			}
			return Promise.resolve(Shader.device);
		}

		if (initializationPromise) return initializationPromise;

		if (options?.onDeviceLost) {
			setOptionsDeviceLostListener(options.onDeviceLost);
		}

		const generation = initializationGeneration;
		initializationPromise = Promise.resolve().then(async () => {
			const presentationFormat = resolvePresentationFormat(options);
			throwIfInitializeCancelled(generation);

			if (options?.device) {
				throwIfInitializeCancelled(generation);
				Shader.presentationFormat = presentationFormat;
				if (options.adapter) {
					Shader.adapter = options.adapter;
				}
				Shader.device = options.device;
				ownsDevice = false;
				attachDeviceLostHandler(Shader.device);
				shaderInitialized = true;
				return Shader.device;
			}

			if (options?.adapter) {
				const adapter = options.adapter;
				const device = await adapter.requestDevice(options?.deviceDescriptor);
				if (generation !== initializationGeneration) {
					destroyOwnedDeviceQuietly(device);
					throw new InitializeCancelledError();
				}
				if (!device) {
					throw new Error("Failed to acquire a WebGPU device.");
				}
				Shader.presentationFormat = presentationFormat;
				Shader.adapter = adapter;
				Shader.device = device;
				ownsDevice = true;
				attachDeviceLostHandler(Shader.device);
				shaderInitialized = true;
				return Shader.device;
			}

			if (typeof navigator === "undefined" || !navigator.gpu) {
				throw new Error(
					"WebGPU is unavailable in this environment. Use a browser with WebGPU support in a secure context (HTTPS or localhost)."
				);
			}

			const adapter = await navigator.gpu.requestAdapter(options?.adapterOptions);
			throwIfInitializeCancelled(generation);

			if (!adapter) {
				throw new Error("Failed to initialize WebGPU adapter. Ensure your system and browser support WebGPU.");
			}

			const device = await adapter.requestDevice(options?.deviceDescriptor);
			if (generation !== initializationGeneration) {
				destroyOwnedDeviceQuietly(device);
				throw new InitializeCancelledError();
			}
			if (!device) {
				throw new Error("Failed to acquire a WebGPU device.");
			}

			Shader.presentationFormat = presentationFormat;
			Shader.adapter = adapter;
			Shader.device = device;
			ownsDevice = true;
			attachDeviceLostHandler(Shader.device);

			shaderInitialized = true;
			return Shader.device;
		}).catch((error) => {
			if (generation === initializationGeneration) {
				shaderInitialized = false;
				initializationPromise = undefined;
				ownsDevice = false;
				if (error instanceof InitializeCancelledError) {
					setOptionsDeviceLostListener(undefined);
				}
			}
			throw error;
		});
		return initializationPromise;
	}

	/**
	 * Tear down the shared WebGPU device/adapter cache.
	 * Destroys the device only when it is library-owned (created via
	 * `requestDevice`). Caller-owned injected devices are never destroyed.
	 * Notifies {@link Shader.onDeviceLost} listeners so live buffers/textures
	 * release GPU resources, then clears the `initialize({ onDeviceLost })`
	 * callback. Idempotent. Does not clear subscription listeners registered
	 * via {@link Shader.onDeviceLost}.
	 */
	static dispose(): void {
		initializationGeneration += 1;
		initializationPromise = undefined;

		if (!shaderInitialized && !Shader.device) {
			ownsDevice = false;
			setOptionsDeviceLostListener(undefined);
			return;
		}

		const device = Shader.device;
		const shouldDestroy = ownsDevice;
		clearCachedGpuState();
		notifyDeviceLost({
			reason: "destroyed",
			message: "Shader.dispose() released the WebGPU device.",
		} as GPUDeviceLostInfo);
		setOptionsDeviceLostListener(undefined);

		if (shouldDestroy) {
			destroyOwnedDeviceQuietly(device);
		}
	}

	/** Alias for {@link Shader.dispose}. */
	static destroy(): void {
		Shader.dispose();
	}

	_bindGroupsByLayout: Record<string, GPUBindGroup>[] = [];
	_lastBindGroup: string = "";
	pipeline!: GPUComputePipeline | GPURenderPipeline | undefined;
	props: BaseShaderProps;
	protected _disposed = false;
	protected _owningDevice!: GPUDevice;
	/** Cached layouts so {@link setBinding} / {@link swapBindings} can rebuild bind groups. */
	protected _bindGroupLayouts: GPUBindGroupLayout[] = [];
	protected _bindingVisibility: number = 0;

	/**
	 * Resolves when shader module compilation and pipeline validation succeed.
	 * Rejects with ShaderCompilationError / ShaderValidationError on failure.
	 * Safe to ignore: rejections are handled internally to avoid unhandled
	 * rejection events; await this (or call dispatch/pass) to observe errors.
	 */
	ready: Promise<void> = Promise.resolve();

	protected _shaderLabel: string = "Shader";
	protected _preludeLineCount = 0;
	protected _pendingModules: PendingShaderModule[] = [];
	private _compilationError: Error | null = null;
	/** True after {@link ready} resolves successfully (encodePass requires this). */
	protected _readySettled = false;

	constructor(props: BaseShaderProps) {

		this.props = cloneBaseShaderProps(props);

		{ // Default props
			if(this.props.useExecutionCountBuffer !== false) this.props.useExecutionCountBuffer = true;
			if(this.props.useTimeBuffer !== false) this.props.useTimeBuffer = true;
			if(this.props.useExecutionCountBuffer && !this.props.executionCountBufferName) this.props.executionCountBufferName = "execution_count";
			if(this.props.useTimeBuffer && !this.props.timeBufferName) this.props.timeBufferName = "time";
			if(!this.props.bindingLayouts) this.props.bindingLayouts = [];
		}
		
		// this.allBindingGroupNames = [];
		{ // Validation
			// Ensure the shader class has been initialized.
			if (!Shader.isInitialized) throw new Error("Call Shader.initialize() before instantiating a shader pipeline.");
			this._owningDevice = Shader.device;
		
			// let isMultiMode = false;
			let groupNamesSet = new Set<string>();
		
			if (this.props.bindingLayouts?.length) {
				// Ensure that all binding layouts have compatible bindings.
				for (let i = 0; i < props.bindingLayouts.length; i++) {
					let bl = props.bindingLayouts[i];

					// Make sure that each bind group within this layout has compatible bindings.
					let firstGroup = Object.keys(bl)[0];
					for (let group of Object.keys(bl)) {
						for (let b = 0; b < bl[group].length; b++) {
							let binding = bl[group][b];

							if(!binding?.binding){
								throw new Error(`Binding ${binding?.name} in group ${group} has no binding.`);
							}

							if (binding.type != bl[firstGroup][b].type) {
								throw new Error(`Binding type mismatch in group ${group}: expected '${bl[firstGroup][b].type}', got '${binding.type}'`);
							}

							if (binding.name != bl[firstGroup][b].name) {
								throw new Error(`Binding name mismatch in group ${group}: expected '${bl[firstGroup][b].name}', got '${binding.name}'`);
							}

							if (binding.binding.baseType != bl[firstGroup][b].binding.baseType) {
								throw new Error(`Binding baseType mismatch in group ${group}: expected '${bl[firstGroup][b].binding.baseType}', got '${binding.binding.baseType}'`);
							}

							if (binding.binding.dataType != bl[firstGroup][b].binding.dataType) {
								throw new Error(`Binding dataType mismatch in group ${group}: expected '${bl[firstGroup][b].binding.dataType}', got '${binding.binding.dataType}'`);
							}
						}
					}
				}
			}

			if(this.props.useExecutionCountBuffer && !isValidWebGpuVarName(this.props.executionCountBufferName as string)){
				throw new Error("Invalid executionCountBufferName. Must be a valid WGSL variable name.");
			}
			if(this.props.useTimeBuffer && !isValidWebGpuVarName(this.props.timeBufferName as string)){
				throw new Error("Invalid timeBufferName. Must be a valid WGSL variable name.");
			}
		}
	}

	/**
	 * Creates built-in time / execution-count uniform buffers and appends them
	 * (plus any extra bindings) as a trailing default bind-group layout.
	 */
	protected _appendBuiltinUniformLayout(extraBindings: BindingDef[] = []): void {
		if (this.props.useTimeBuffer) {
			this.timeBuffer = new UniformBuffer({
				dataType: "f32",
				canCopyDst: true,
			});
		}
		if (this.props.useExecutionCountBuffer) {
			this.executionCountBuffer = new UniformBuffer({
				dataType: "u32",
				canCopyDst: true,
			});
		}

		const bindings = buildBuiltinUniformBindings({
			timeBuffer: this.timeBuffer,
			executionCountBuffer: this.executionCountBuffer,
			timeBufferName: this.props.timeBufferName,
			executionCountBufferName: this.props.executionCountBufferName,
			extraBindings,
		});

		if (bindings) {
			this.props.bindingLayouts.push({
				default: bindings,
			});
		}
	}

	/** Writes the built-in time and execution-count uniforms for a pass/dispatch. */
	protected _updateBuiltinTimeAndCountBuffers(): void {
		if (this.props.useExecutionCountBuffer && this.executionCountBuffer) {
			this.executionCountBuffer.write(
				new Uint32Array([nextExecutionCount(this)])
			);
		}
		if (this.props.useTimeBuffer && this.timeBuffer) {
			this.timeBuffer.write(new Float32Array([advanceBuiltinTime(this)]));
		}
	}

	/**
	 * Encoder-ordered built-in uniform updates for multi-pass recording.
	 * Uses staging + `copyBufferToBuffer` so each pass keeps its own values
	 * when several encodes share one `GPUCommandEncoder` / submit.
	 */
	protected _updateBuiltinTimeAndCountBuffersEncoded(
		commandEncoder: GPUCommandEncoder
	): void {
		if (this.props.useExecutionCountBuffer && this.executionCountBuffer) {
			this.executionCountBuffer.writeEncoded(
				commandEncoder,
				new Uint32Array([nextExecutionCount(this)])
			);
		}
		if (this.props.useTimeBuffer && this.timeBuffer) {
			this.timeBuffer.writeEncoded(
				commandEncoder,
				new Float32Array([advanceBuiltinTime(this)])
			);
		}
	}

	/** Applies resolved bind groups to a compute or render pass encoder. */
	protected _applyBindGroups(
		setBindGroup: (index: number, group: GPUBindGroup) => void,
		bindGroups?: Record<number, string>
	): void {
		for (let i = 0; i < this._bindGroupsByLayout.length; i++) {
			const group = selectBindGroup(this._bindGroupsByLayout[i], i, bindGroups);
			if (group) {
				setBindGroup(i, group);
			}
		}
	}

	/**
	 * Starts async compilation/validation tracking. Attaches a no-op catch so
	 * constructing a shader without awaiting `ready` does not cause an
	 * unhandled rejection; the same promise still rejects for awaiters.
	 */
	protected _beginReady(task: () => Promise<void>): void {
		this._readySettled = false;
		this.ready = task()
			.then(() => {
				this._readySettled = true;
			})
			.catch((err: unknown) => {
				const error = err instanceof Error ? err : new Error(String(err));
				this._compilationError = error;
				throw error;
			});
		this.ready.catch(() => {});
	}

	/** Throws a prior compilation/validation failure synchronously. */
	protected _throwIfFailed(): void {
		if (this._compilationError) {
			throw this._compilationError;
		}
	}

	/** Throws when the shader was disposed or its WebGPU device was lost. */
	protected _throwIfUnusable(): void {
		this._throwIfFailed();
		if (this._disposed) {
			throw new Error("Shader has been disposed.");
		}
		if (!Shader.isInitialized || Shader.device !== this._owningDevice) {
			throw new Error(
				"WebGPU device was lost. Recreate this shader after calling Shader.initialize()."
			);
		}
	}

	/**
	 * encodePass requires {@link ready} to have settled so callers don't record
	 * into a pipeline that may still fail validation asynchronously.
	 */
	protected _throwIfNotReadyForEncoding(): void {
		this._throwIfFailed();
		if (!this._readySettled) {
			throw new Error(
				"Shader is not ready. Await shader.ready before encoding passes."
			);
		}
	}

	protected _registerShaderModule(
		module: GPUShaderModule,
		label: string,
		preludeLineCount: number = this._preludeLineCount
	): void {
		this._pendingModules.push({ module, label, preludeLineCount });
	}

	_setupShader(bindingVisibility: number) {
		let code = "";

		{ // 1. Shader Code Construction

			// We can configure stuff in the shader automatically.

			// This adds all the binding stuff to the shader code.
			let extraCode = this._initialize();
			this._preludeLineCount = countPreludeLines(extraCode);
			code = extraCode + (
				typeof this.props.code === "string" ? this.props.code : this.props.code.join("\n")
			);
		}

		this._pendingModules = [];
		this._bindingVisibility = bindingVisibility;
		this._bindGroupLayouts = [];
		Shader.device.pushErrorScope("validation");

		let validationError: Promise<GPUError | null>;
		try {
			let layouts: GPUBindGroupLayout[] = [];
			{ // 2. Binding Layouts
				for(let i = 0; i < this.props.bindingLayouts.length; i++){
					this._bindGroupsByLayout.push({});

					let bg = this.props.bindingLayouts[i][Object.keys(this.props.bindingLayouts[i])[0]];
					let layout = Shader.device.createBindGroupLayout({
						label: `${this._shaderLabel}:bind-group-layout-${i}`,
						entries: bg.map((b, bi) => this._layoutEntryForBinding(b, bi, bindingVisibility)),
					});

					layouts.push(layout);
				}
			}

			this._bindGroupLayouts = layouts;

			{ // 3. Pipeline Configuration
				this._configurePipeline(code, layouts);
			}

			{ // 4. Bind groups.
				for(let i = 0; i < this.props.bindingLayouts.length; i++){
					let bl = this.props.bindingLayouts[i];
					let groupNames = Object.keys(bl);
					for(let j = 0; j < groupNames.length; j++){
						let name = groupNames[j];
						this._bindGroupsByLayout[i][name] = this._createBindGroup(i, name, bl[name]);
					}
				}
			}

		} finally {
			validationError = Shader.device.popErrorScope();
		}
		const modules = [...this._pendingModules];
		const label = this._shaderLabel;
		this._beginReady(async () => {
			await assertShaderModulesCompiled(modules);
			const gpuError = await validationError;
			if (gpuError) {
				throw new ShaderValidationError(
					`[${label}] WebGPU validation error: ${gpuError.message}`,
					{ label }
				);
			}
		});
	}

	private _layoutEntryForBinding(
		b: BindingDef,
		bindingIndex: number,
		visibility: number
	): GPUBindGroupLayoutEntry {
		if (b.binding instanceof ShaderSampler) {
			return b.binding.getBindGroupLayoutEntry(bindingIndex, visibility);
		}
		if (b.binding instanceof ShaderTexture) {
			const role = textureRoleForBindingType(b.type) ?? (
				b.binding.isStorageTexture() ? "storage" : "sampled"
			);
			b.binding.assertCompatibleWithRole(role);
			return b.binding.getBindGroupLayoutEntry(bindingIndex, visibility, role);
		}
		if (isStorageTextureBindingType(b.type)) {
			throw new Error(
				`Binding "${b.name}" uses type "${b.type}" but was not given a ShaderTexture.`
			);
		}
		return {
			binding: bindingIndex,
			visibility,
			buffer: {
				type: b.type as GPUBufferBindingType,
			},
		};
	}

	private _bindGroupEntryForBinding(
		s: BindingDef,
		bindingIndex: number,
		groupLabel: string
	): GPUBindGroupEntry {
		if (s.binding instanceof ShaderSampler) {
			return {
				binding: bindingIndex,
				resource: s.binding.getBindGroupResource(),
			};
		}
		if (s.binding instanceof ShaderTexture) {
			const role = textureRoleForBindingType(s.type) ?? (
				s.binding.isStorageTexture() ? "storage" : "sampled"
			);
			s.binding.assertCompatibleWithRole(role);
			return {
				binding: bindingIndex,
				resource: s.binding.getBindGroupResource(role),
			};
		}
		return {
			binding: bindingIndex,
			resource: { buffer: s.binding.buffer!, label: groupLabel },
		};
	}

	private _createBindGroup(
		layoutIndex: number,
		groupName: string,
		spec: BindingDef[]
	): GPUBindGroup {
		const layout = this._bindGroupLayouts[layoutIndex];
		if (!layout) {
			throw new Error(`Missing bind-group layout for index ${layoutIndex}.`);
		}
		return Shader.device.createBindGroup({
			label: `${this._shaderLabel}:bind-group-${layoutIndex}:${groupName}`,
			layout,
			entries: spec.map((s, bi) => this._bindGroupEntryForBinding(s, bi, groupName)),
		});
	}

	private _findBindingsByName(
		name: string,
		options?: { layoutIndex?: number; group?: string }
	): Array<{ layoutIndex: number; groupName: string; bindingIndex: number; def: BindingDef }> {
		const matches: Array<{
			layoutIndex: number;
			groupName: string;
			bindingIndex: number;
			def: BindingDef;
		}> = [];

		for (let layoutIndex = 0; layoutIndex < this.props.bindingLayouts.length; layoutIndex++) {
			if (options?.layoutIndex !== undefined && options.layoutIndex !== layoutIndex) {
				continue;
			}
			const layout = this.props.bindingLayouts[layoutIndex];
			for (const groupName of Object.keys(layout)) {
				if (options?.group !== undefined && options.group !== groupName) {
					continue;
				}
				const defs = layout[groupName];
				for (let bindingIndex = 0; bindingIndex < defs.length; bindingIndex++) {
					if (defs[bindingIndex].name === name) {
						matches.push({
							layoutIndex,
							groupName,
							bindingIndex,
							def: defs[bindingIndex],
						});
					}
				}
			}
		}
		return matches;
	}

	private _assertResourceCompatibleWithSlot(
		slot: BindingDef,
		resource: ShaderBindingResource
	): void {
		const current = slot.binding;

		if (current instanceof ShaderSampler) {
			if (!(resource instanceof ShaderSampler)) {
				throw new Error(
					`Binding "${slot.name}" is a sampler slot; got incompatible ${resource.constructor.name}.`
				);
			}
			if (resource.getSamplerBindingType() !== current.getSamplerBindingType()) {
				throw new Error(
					`Incompatible sampler binding type for "${slot.name}": expected '${current.getSamplerBindingType()}', got '${resource.getSamplerBindingType()}'.`
				);
			}
			return;
		}

		if (current instanceof ShaderTexture) {
			if (!(resource instanceof ShaderTexture)) {
				throw new Error(
					`Binding "${slot.name}" is a texture slot; got incompatible ${resource.constructor.name}.`
				);
			}
			const role = textureRoleForBindingType(slot.type) ?? (
				current.isStorageTexture() ? "storage" : "sampled"
			);
			resource.assertCompatibleWithRole(role);

			const expectedDim = current.getViewDimension(role);
			const actualDim = resource.getViewDimension(role);
			if (actualDim !== expectedDim) {
				throw new Error(
					`Incompatible texture view dimension for binding "${slot.name}": expected '${expectedDim}', got '${actualDim}'.`
				);
			}

			if (role === "sampled") {
				const expectedSample = current.getSampleType();
				const actualSample = resource.getSampleType();
				if (actualSample !== expectedSample) {
					throw new Error(
						`Incompatible texture sample type for binding "${slot.name}": expected '${expectedSample}', got '${actualSample}'.`
					);
				}
				if (resource.isMultisampled() !== current.isMultisampled()) {
					throw new Error(
						`Incompatible texture multisampling for binding "${slot.name}": expected multisampled=${current.isMultisampled()}, got ${resource.isMultisampled()}.`
					);
				}
			} else {
				if (resource.format !== current.format) {
					throw new Error(
						`Incompatible texture format for binding "${slot.name}": expected '${current.format}', got '${resource.format}'.`
					);
				}
				const expectedAccess = current.getStorageAccess();
				const actualAccess = resource.getStorageAccess();
				if (expectedAccess && actualAccess && actualAccess !== expectedAccess) {
					throw new Error(
						`Incompatible storage texture access for binding "${slot.name}": expected '${expectedAccess}', got '${actualAccess}'.`
					);
				}
			}

			if (resource.baseType !== current.baseType) {
				throw new Error(
					`Incompatible texture baseType for binding "${slot.name}": expected '${current.baseType}', got '${resource.baseType}'.`
				);
			}
			return;
		}

		// Buffer slot
		if (resource instanceof ShaderTexture || resource instanceof ShaderSampler) {
			throw new Error(
				`Binding "${slot.name}" expects a buffer resource, got incompatible ${resource.constructor.name}.`
			);
		}
		if (!isBufferBindingType(slot.type) && slot.type !== "var") {
			throw new Error(
				`Binding "${slot.name}" is incompatible with buffer resources.`
			);
		}
		if (resource.baseType !== current.baseType) {
			throw new Error(
				`Incompatible buffer baseType for binding "${slot.name}": expected '${current.baseType}', got '${resource.baseType}'.`
			);
		}

		const requiredUsage = requiredBufferUsageForBindingType(slot.type);
		if (requiredUsage !== 0 && (resource.getUsageFlags() & requiredUsage) === 0) {
			const flagName =
				requiredUsage === GPUBufferUsage.STORAGE ? "STORAGE"
					: requiredUsage === GPUBufferUsage.UNIFORM ? "UNIFORM"
						: `0x${requiredUsage.toString(16)}`;
			throw new Error(
				`Buffer for binding "${slot.name}" is missing required GPUBufferUsage.${flagName} for slot type "${slot.type}".`
			);
		}
	}

	/**
	 * Replace the resource for a named binding and rebuild affected bind groups.
	 * Does not recreate shader modules or GPU pipelines.
	 */
	setBinding(
		name: string,
		resource: ShaderBindingResource,
		options?: { layoutIndex?: number; group?: string }
	): void {
		this._throwIfUnusable();
		const matches = this._findBindingsByName(name, options);
		if (matches.length === 0) {
			throw new Error(`Unknown binding name "${name}".`);
		}

		const rebuilt = new Set<string>();
		for (const match of matches) {
			this._assertResourceCompatibleWithSlot(match.def, resource);
			match.def.binding = resource;
			const key = `${match.layoutIndex}:${match.groupName}`;
			if (rebuilt.has(key)) continue;
			rebuilt.add(key);
			const spec = this.props.bindingLayouts[match.layoutIndex][match.groupName];
			this._bindGroupsByLayout[match.layoutIndex][match.groupName] =
				this._createBindGroup(match.layoutIndex, match.groupName, spec);
		}
	}

	/**
	 * Swap the resources bound to two named bindings (e.g. ping-pong read/write
	 * slots) and rebuild affected bind groups. Does not recreate pipelines.
	 */
	swapBindings(
		nameA: string,
		nameB: string,
		options?: { layoutIndex?: number; group?: string }
	): void {
		this._throwIfUnusable();
		const matchesA = this._findBindingsByName(nameA, options);
		const matchesB = this._findBindingsByName(nameB, options);
		if (matchesA.length === 0) {
			throw new Error(`Unknown binding name "${nameA}".`);
		}
		if (matchesB.length === 0) {
			throw new Error(`Unknown binding name "${nameB}".`);
		}

		// Pair matches that share the same layout+group so each group's slots swap locally.
		type Pair = {
			layoutIndex: number;
			groupName: string;
			a: (typeof matchesA)[number];
			b: (typeof matchesB)[number];
		};
		const pairs: Pair[] = [];
		for (const a of matchesA) {
			const b = matchesB.find(
				(candidate) =>
					candidate.layoutIndex === a.layoutIndex
					&& candidate.groupName === a.groupName
			);
			if (b) {
				pairs.push({ layoutIndex: a.layoutIndex, groupName: a.groupName, a, b });
			}
		}
		if (pairs.length === 0) {
			throw new Error(
				`Bindings "${nameA}" and "${nameB}" do not appear together in the same bind group.`
			);
		}

		const rebuilt = new Set<string>();
		for (const pair of pairs) {
			const resourceA = pair.a.def.binding;
			const resourceB = pair.b.def.binding;
			this._assertResourceCompatibleWithSlot(pair.a.def, resourceB);
			this._assertResourceCompatibleWithSlot(pair.b.def, resourceA);
			pair.a.def.binding = resourceB;
			pair.b.def.binding = resourceA;

			const key = `${pair.layoutIndex}:${pair.groupName}`;
			if (rebuilt.has(key)) continue;
			rebuilt.add(key);
			const spec = this.props.bindingLayouts[pair.layoutIndex][pair.groupName];
			this._bindGroupsByLayout[pair.layoutIndex][pair.groupName] =
				this._createBindGroup(pair.layoutIndex, pair.groupName, spec);
		}
	}

	private _initialize(): string{
		// Defines first so prelude line offsets stay exact for compile errors.
		let extraCode = buildDefinesPrelude(this.props.defines);

		let codeStr = typeof this.props.code === "string" ? this.props.code : this.props.code.join("\n");
	
		// Parse binding mappings from the obfuscated shader code
		let bindingMap: { [originalName: string]: string } = {};
		{
			let lines = codeStr.split("\n");
			for (let line of lines) {
				let trimmedLine = line.trim();
				if (trimmedLine.startsWith("//#!binding")) {
					let parts = trimmedLine.split(" ");
					if (parts.length >= 3) {
						let originalName = parts[1];
						let obfuscatedName = parts[2];
						bindingMap[originalName] = obfuscatedName;
					}
				}
			}
		}

		const emittedStructs = new Set<string>();
		let bindingCode = "";

		if (this.props.bindingLayouts) {
			for (let bl = 0; bl < this.props.bindingLayouts.length; bl++) {
				// Just get the first group. All groups should be the same (aside from specific buffers/uniforms).
				let bg = this.props.bindingLayouts[bl][Object.keys(this.props.bindingLayouts[bl])[0]];
				if(bg){
					for(let b = 0; b < bg.length; b++){

						// Determine the name to inject: obfuscated if available, original otherwise
						let originalName = bg[b].name;
						let nameToUse = bindingMap[originalName] || originalName;

						const binding = bg[b].binding;
						if (!binding) {
							console.warn(`No binding found for ${originalName}.`);
							continue;
						}

						extraCode += binding.getWgslPrelude(emittedStructs);

						let type = bg[b].type;
						if (isStorageTextureBindingType(type) && !(binding instanceof ShaderTexture)) {
							throw new Error(
								`Binding "${originalName}" uses type "${type}" but was not given a ShaderTexture.`
							);
						}

						let dataType: string | undefined;
						try {
							if (binding instanceof ShaderTexture) {
								const role = textureRoleForBindingType(type) ?? (
									binding.isStorageTexture() ? "storage" : "sampled"
								);
								dataType = binding.getWgslBindingType(role);
							} else {
								dataType = binding.getWgslBindingType();
							}
						} catch {
							dataType = binding.dataType;
						}

						if (!dataType) {
							console.warn(`No data type found for binding ${originalName}.`);
							continue;
						}

						// Texture and sampler resources always use bare `var`
						// (access / sampler kind lives in the WGSL type).
						const declarationType =
							(binding instanceof ShaderTexture || binding instanceof ShaderSampler)
							&& !isStorageTextureBindingType(type)
							&& type !== "var"
								? "var"
								: type;
						let newBinding = wgslVarDeclaration(declarationType, nameToUse, dataType)
							.replace("$GROUP", String(bl))
							.replace("$BINDING", String(b));

						bindingCode += newBinding;
						
					}
				}
			}
		}
		extraCode += bindingCode;
		extraCode += `\r\n`;

		return extraCode;
	}

	abstract _configurePipeline(extraCode: string, layouts: GPUBindGroupLayout[]): void;

	/**
	 * Releases shader-owned GPU resources (built-in buffers, bind-group/pipeline
	 * references). Does not dispose caller-owned `ShaderBuffer`s /
	 * `ShaderTexture`s / `ShaderSampler`s passed in via binding layouts, and
	 * does not destroy the shared {@link Shader.device}. Idempotent.
	 */
	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;

		this.timeBuffer?.dispose();
		this.timeBuffer = undefined;
		this.executionCountBuffer?.dispose();
		this.executionCountBuffer = undefined;

		this._bindGroupsByLayout = [];
		this._bindGroupLayouts = [];
		this._lastBindGroup = "";
		this.pipeline = undefined;
		this._pendingModules = [];
	}

	/** Alias for instance {@link dispose}. */
	destroy(): void {
		this.dispose();
	}
}
