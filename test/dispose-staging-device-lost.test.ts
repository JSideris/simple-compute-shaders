import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
import {
	createMockCanvas,
	createMockDevice,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

function installGpuConstants(): void {
	const g = globalThis as Record<string, unknown>;
	g.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
	g.GPUBufferUsage = {
		MAP_READ: 0x0001,
		MAP_WRITE: 0x0002,
		COPY_SRC: 0x0004,
		COPY_DST: 0x0008,
		INDEX: 0x0010,
		VERTEX: 0x0020,
		UNIFORM: 0x0040,
		STORAGE: 0x0080,
		INDIRECT: 0x0100,
		QUERY_RESOLVE: 0x0200,
	};
	g.GPUMapMode = { READ: 1, WRITE: 2 };
	g.GPUTextureUsage = {
		COPY_SRC: 0x01,
		COPY_DST: 0x02,
		TEXTURE_BINDING: 0x04,
		STORAGE_BINDING: 0x08,
		RENDER_ATTACHMENT: 0x10,
	};
}

function installNavigatorGpu(gpu: unknown): void {
	Object.defineProperty(globalThis, "navigator", {
		value: { gpu },
		configurable: true,
		writable: true,
	});
}

function removeNavigator(): void {
	Reflect.deleteProperty(globalThis, "navigator");
}

function isMapReadStaging(buffer: { usage: number }): boolean {
	const usage = buffer.usage;
	return (usage & GPUBufferUsage.MAP_READ) !== 0 && (usage & GPUBufferUsage.COPY_DST) !== 0;
}

describe("PER-1839: Shader.dispose / destroy", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
		vi.stubGlobal("performance", { now: () => 1000 });
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("ComputeShader.dispose tears down owned resources and clears pipeline/bind-group refs", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		const timeDestroy = (shader.timeBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const countDestroy = (shader.executionCountBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		expect(shader._bindGroupsByLayout.length).toBeGreaterThan(0);
		expect(shader.pipeline).toBeTruthy();

		shader.dispose();

		expect(timeDestroy).toHaveBeenCalledOnce();
		expect(countDestroy).toHaveBeenCalledOnce();
		expect(shader.timeBuffer).toBeUndefined();
		expect(shader.executionCountBuffer).toBeUndefined();
		expect(shader._bindGroupsByLayout).toEqual([]);
		expect(shader.pipeline).toBeUndefined();
	});

	it("ComputeShader.destroy is an alias for dispose", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		const timeDestroy = (shader.timeBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;

		shader.destroy();

		expect(timeDestroy).toHaveBeenCalledOnce();
		expect(shader.timeBuffer).toBeUndefined();
		expect(shader.pipeline).toBeUndefined();
	});

	it("dispatch after dispose fails fast with a clear error", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		shader.dispose();
		expect(() => shader.dispatch()).toThrow(/disposed/i);
	});

	it("dispose before ready settles is safe and still blocks later dispatch", async () => {
		let resolveInfo!: (info: GPUCompilationInfo) => void;
		const pendingInfo = new Promise<GPUCompilationInfo>((resolve) => {
			resolveInfo = resolve;
		});
		device.createShaderModule.mockImplementation((desc: { code: string; label?: string }) => ({
			__type: "ShaderModule",
			code: desc.code,
			label: desc.label,
			getCompilationInfo: vi.fn(() => pendingInfo),
		}));

		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		expect(() => shader.dispose()).not.toThrow();
		expect(() => shader.dispatch()).toThrow(/disposed/i);

		resolveInfo({ messages: [] } as GPUCompilationInfo);
		await expect(shader.ready).resolves.toBeUndefined();
		expect(() => shader.dispatch()).toThrow(/disposed/i);
	});

	it("dispose after ready settles remains idempotent", async () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		await shader.ready;
		shader.dispose();
		expect(() => shader.dispose()).not.toThrow();
		expect(() => shader.destroy()).not.toThrow();
		expect(() => shader.dispatch()).toThrow(/disposed/i);
	});

	it("does not dispose caller-owned binding buffers", () => {
		const owned = new UniformBuffer({ dataType: "f32", canCopyDst: true });
		const ownedDestroy = (owned.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [{
				default: [{ type: "uniform", name: "u", binding: owned }],
			}],
		});

		shader.dispose();

		expect(ownedDestroy).not.toHaveBeenCalled();
		expect(owned.buffer).not.toBeNull();
	});

	it("RenderShader2d.dispose/destroy clears owned size/vertex resources and blocks pass()", () => {
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		});
		const widthDestroy = (shader.widthBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const vertexDestroy = (shader.vertexBuffer as { destroy: ReturnType<typeof vi.fn> }).destroy;

		shader.destroy();

		expect(widthDestroy).toHaveBeenCalledOnce();
		expect(vertexDestroy).toHaveBeenCalledOnce();
		expect(shader.widthBuffer).toBeUndefined();
		expect(shader.vertexBuffer).toBeUndefined();
		expect(shader._bindGroupsByLayout).toEqual([]);
		expect(shader.pipeline).toBeUndefined();
		expect(() => shader.pass()).toThrow(/disposed/i);
		expect(() => shader.dispose()).not.toThrow();
	});
});

describe("PER-1839: ShaderBuffer staging reuse", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("reuses one cached staging buffer across repeated read() calls", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4, canCopySrc: true });
		const createCountBefore = device.createBuffer.mock.calls.length;

		const first = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(staging._mapped!).set([1, 2, 3, 4]);
		await expect(first).resolves.toEqual(new Float32Array([1, 2, 3, 4]));

		const afterFirst = device.createBuffer.mock.calls.length;
		expect(afterFirst - createCountBefore).toBe(1);

		const second = buffer.read();
		new Float32Array(staging._mapped!).set([5, 6, 7, 8]);
		await expect(second).resolves.toEqual(new Float32Array([5, 6, 7, 8]));

		expect(device.createBuffer.mock.calls.length).toBe(afterFirst);
		expect(staging.destroy).not.toHaveBeenCalled();
	});

	it("limits a smaller read to the requested range of a reused staging buffer", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4, canCopySrc: true });
		const first = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(staging._mapped!).set([1, 2, 3, 4]);
		await expect(first).resolves.toEqual(new Float32Array([1, 2, 3, 4]));

		const second = buffer.read(1, 1);
		new Float32Array(staging._mapped!).set([20, 2, 3, 4]);
		await expect(second).resolves.toEqual(new Float32Array([20]));
		expect(staging.getMappedRange).toHaveBeenLastCalledWith(0, 4);
	});

	it("destroys a buffer after failed initialization without registering a device-loss listener", () => {
		const subscribe = vi.spyOn(Shader, "onDeviceLost");
		expect(() => new UniformBuffer({ dataType: "f32", initialValue: [1, 2] })).toThrow(/Failed to initialize/);
		expect(device._buffers.at(-1)!.destroy).toHaveBeenCalledOnce();
		expect(subscribe).not.toHaveBeenCalled();
	});

	it("grows/replaces the staging buffer when a larger read is requested", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4, canCopySrc: true });

		const small = buffer.read(0, 1);
		const smallStaging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(smallStaging._mapped!)[0] = 1;
		await expect(small).resolves.toEqual(new Float32Array([1]));
		expect(smallStaging.size).toBe(4);

		const large = buffer.read(0, 4);
		expect(smallStaging.destroy).toHaveBeenCalledOnce();
		const largeStaging = device._buffers.filter(isMapReadStaging).at(-1)!;
		expect(largeStaging).not.toBe(smallStaging);
		expect(largeStaging.size).toBe(16);
		new Float32Array(largeStaging._mapped!).set([1, 2, 3, 4]);
		await expect(large).resolves.toEqual(new Float32Array([1, 2, 3, 4]));
	});

	it("overlapping concurrent read() calls do not conflict on a mapped staging buffer", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 2, canCopySrc: true });

		let releaseFirstMap!: () => void;
		const firstMapGate = new Promise<void>((resolve) => {
			releaseFirstMap = resolve;
		});
		let mapCalls = 0;

		const originalCreateBuffer = device.createBuffer.getMockImplementation()!;
		device.createBuffer.mockImplementation((desc) => {
			const created = originalCreateBuffer(desc) as {
				size: number;
				usage: number;
				_mapped: ArrayBuffer | null;
				getMappedRange: ReturnType<typeof vi.fn>;
				unmap: ReturnType<typeof vi.fn>;
				destroy: ReturnType<typeof vi.fn>;
				mapAsync: ReturnType<typeof vi.fn>;
			};
			if (isMapReadStaging(created)) {
				created.mapAsync = vi.fn(async () => {
					mapCalls += 1;
					if (mapCalls === 1) {
						await firstMapGate;
					}
					created._mapped = new ArrayBuffer(created.size);
					new Float32Array(created._mapped).set([9, 8]);
				});
			}
			return created;
		});

		const first = buffer.read();
		await vi.waitFor(() => expect(mapCalls).toBe(1));

		const second = buffer.read();
		// Second read must proceed without throwing "already mapped" on the first staging buffer.
		await vi.waitFor(() => expect(device._buffers.filter(isMapReadStaging).length).toBeGreaterThanOrEqual(2));
		releaseFirstMap();

		await expect(first).resolves.toEqual(new Float32Array([9, 8]));
		await expect(second).resolves.toEqual(new Float32Array([9, 8]));
	});

	it("dispose()/destroy() destroy the primary buffer and any cached staging buffer", async () => {
		const buffer = new StorageBuffer({ dataType: "array<u32>", size: 2, canCopySrc: true });
		const primary = buffer.buffer as { destroy: ReturnType<typeof vi.fn> };

		const pending = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Uint32Array(staging._mapped!).set([3, 4]);
		await pending;

		buffer.destroy();

		expect(primary.destroy).toHaveBeenCalledOnce();
		expect(staging.destroy).toHaveBeenCalledOnce();
		expect(buffer.buffer).toBeNull();
		expect(() => buffer.dispose()).not.toThrow();
		expect(primary.destroy).toHaveBeenCalledOnce();
		expect(staging.destroy).toHaveBeenCalledOnce();
	});

	it("releases cached staging when copy/submit throws so later reads can reuse it", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4, canCopySrc: true });

		const first = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(staging._mapped!).set([1, 2, 3, 4]);
		await expect(first).resolves.toEqual(new Float32Array([1, 2, 3, 4]));

		const createCountAfterCache = device.createBuffer.mock.calls.length;
		const originalCreateEncoder = device.createCommandEncoder.getMockImplementation()!;
		device.createCommandEncoder.mockImplementationOnce(() => {
			const encoder = originalCreateEncoder() as {
				copyBufferToBuffer: ReturnType<typeof vi.fn>;
				finish: ReturnType<typeof vi.fn>;
				beginComputePass: ReturnType<typeof vi.fn>;
				beginRenderPass: ReturnType<typeof vi.fn>;
			};
			encoder.copyBufferToBuffer = vi.fn(() => {
				throw new Error("Invalid buffer offset");
			});
			return encoder;
		});

		await expect(buffer.read(-1, 1)).rejects.toThrow(/Invalid buffer offset/);
		expect(device._buffers.filter(isMapReadStaging)).toHaveLength(1);

		const reused = buffer.read();
		expect(device.createBuffer.mock.calls.length).toBe(createCountAfterCache);
		expect(device._buffers.filter(isMapReadStaging)).toHaveLength(1);
		new Float32Array(staging._mapped!).set([5, 6, 7, 8]);
		await expect(reused).resolves.toEqual(new Float32Array([5, 6, 7, 8]));
		expect(staging.destroy).not.toHaveBeenCalled();
	});

	it("destroys a temporary staging buffer when copy/submit throws during an overlapping read", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 2, canCopySrc: true });

		let releaseFirstMap!: () => void;
		const firstMapGate = new Promise<void>((resolve) => {
			releaseFirstMap = resolve;
		});
		let mapCalls = 0;

		const originalCreateBuffer = device.createBuffer.getMockImplementation()!;
		device.createBuffer.mockImplementation((desc) => {
			const created = originalCreateBuffer(desc) as {
				size: number;
				usage: number;
				_mapped: ArrayBuffer | null;
				getMappedRange: ReturnType<typeof vi.fn>;
				unmap: ReturnType<typeof vi.fn>;
				destroy: ReturnType<typeof vi.fn>;
				mapAsync: ReturnType<typeof vi.fn>;
			};
			if (isMapReadStaging(created)) {
				created.mapAsync = vi.fn(async () => {
					mapCalls += 1;
					if (mapCalls === 1) {
						await firstMapGate;
					}
					created._mapped = new ArrayBuffer(created.size);
					new Float32Array(created._mapped).set([1, 2]);
				});
			}
			return created;
		});

		const first = buffer.read();
		await vi.waitFor(() => expect(mapCalls).toBe(1));

		const originalCreateEncoder = device.createCommandEncoder.getMockImplementation()!;
		device.createCommandEncoder.mockImplementationOnce(() => {
			const encoder = originalCreateEncoder() as {
				copyBufferToBuffer: ReturnType<typeof vi.fn>;
				finish: ReturnType<typeof vi.fn>;
				beginComputePass: ReturnType<typeof vi.fn>;
				beginRenderPass: ReturnType<typeof vi.fn>;
			};
			encoder.copyBufferToBuffer = vi.fn(() => {
				throw new Error("submit failed");
			});
			return encoder;
		});

		await expect(buffer.read()).rejects.toThrow(/submit failed/);
		const stagingBuffers = device._buffers.filter(isMapReadStaging);
		expect(stagingBuffers.length).toBeGreaterThanOrEqual(2);
		const temporary = stagingBuffers[1]!;
		expect(temporary.destroy).toHaveBeenCalledOnce();

		releaseFirstMap();
		await expect(first).resolves.toEqual(new Float32Array([1, 2]));
	});

	it("calls unmap() even when mapAsync fails", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 1, canCopySrc: true });
		const originalCreateBuffer = device.createBuffer.getMockImplementation()!;
		device.createBuffer.mockImplementation((desc) => {
			const created = originalCreateBuffer(desc) as {
				size: number;
				usage: number;
				_mapped: ArrayBuffer | null;
				getMappedRange: ReturnType<typeof vi.fn>;
				unmap: ReturnType<typeof vi.fn>;
				destroy: ReturnType<typeof vi.fn>;
				mapAsync: ReturnType<typeof vi.fn>;
			};
			if (isMapReadStaging(created)) {
				created.mapAsync = vi.fn(async () => {
					throw new Error("map failed");
				});
			}
			return created;
		});

		const pending = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;

		await expect(pending).rejects.toThrow(/Failed to map staging buffer/);
		expect(staging.unmap).toHaveBeenCalled();
	});

	it("large-then-small primitive reads return only the requested elements (no stale staging tail)", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4, canCopySrc: true });

		const full = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(staging._mapped!).set([1, 2, 3, 4]);
		await expect(full).resolves.toEqual(new Float32Array([1, 2, 3, 4]));

		// copyBufferToBuffer writes the requested slice at staging offset 0;
		// leave a stale tail so decoding the whole staging would return extra values.
		const partial = buffer.read(1, 1);
		new Float32Array(staging._mapped!).set([20, 2, 3, 4]);
		await expect(partial).resolves.toEqual(new Float32Array([20]));
		expect(staging.getMappedRange).toHaveBeenLastCalledWith(0, 4);
	});

	it("large-then-small struct-array reads return only the requested structs", async () => {
		const buffer = new StorageBuffer({
			dataType: "struct",
			structName: "Pair",
			size: 2,
			canCopySrc: true,
			fields: [
				{ name: "a", dataType: "f32" },
				{ name: "b", dataType: "f32" },
			],
		});

		const full = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		const fullView = new DataView(staging._mapped!);
		fullView.setFloat32(0, 1, true);
		fullView.setFloat32(4, 2, true);
		fullView.setFloat32(8, 3, true);
		fullView.setFloat32(12, 4, true);
		await expect(full).resolves.toEqual(new Float32Array([1, 2, 3, 4]));

		const partial = buffer.read(1, 1);
		const partialView = new DataView(staging._mapped!);
		// Copied struct lands at staging offset 0; stale second struct remains past byteSize.
		partialView.setFloat32(0, 30, true);
		partialView.setFloat32(4, 40, true);
		partialView.setFloat32(8, 99, true);
		partialView.setFloat32(12, 99, true);
		await expect(partial).resolves.toEqual(new Float32Array([30, 40]));
		expect(staging.getMappedRange).toHaveBeenLastCalledWith(0, 8);
	});
});

describe("PER-1839: constructor failure cleanup", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
		vi.stubGlobal("performance", { now: () => 1000 });
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("ShaderBuffer constructor failure destroys the GPU buffer and does not retain a device-lost listener", () => {
		const listenersBefore = Shader.deviceLostListenerCountForTests();
		const buffersBefore = device._buffers.length;

		expect(() => new UniformBuffer({
			dataType: "f32",
			initialValue: [1, 2],
		})).toThrow(/Failed to initialize buffer/);

		expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);
		const created = device._buffers[buffersBefore];
		expect(created).toBeTruthy();
		expect(created.destroy).toHaveBeenCalledOnce();
	});

	it("ComputeShader cleans up owned buffers when pipeline setup throws", () => {
		const listenersBefore = Shader.deviceLostListenerCountForTests();
		device.createComputePipeline.mockImplementationOnce(() => {
			throw new Error("pipeline boom");
		});

		expect(() => new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		})).toThrow(/pipeline boom/);

		expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);
		const destroyedOwned = device._buffers.filter((b) => b.destroy.mock.calls.length > 0);
		expect(destroyedOwned.length).toBeGreaterThanOrEqual(2);
	});

	it("RenderShader2d cleans up owned size/builtin buffers when pipeline setup throws", () => {
		const listenersBefore = Shader.deviceLostListenerCountForTests();
		device.createRenderPipeline.mockImplementationOnce(() => {
			throw new Error("render pipeline boom");
		});

		expect(() => new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		})).toThrow(/render pipeline boom/);

		expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);
		const destroyedOwned = device._buffers.filter((b) => b.destroy.mock.calls.length > 0);
		expect(destroyedOwned.length).toBeGreaterThanOrEqual(4);
	});
});

describe("PER-1839: device-lost recovery", () => {
	beforeEach(() => {
		installGpuConstants();
		Shader.resetForTests();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
		removeNavigator();
	});

	it("clears cached adapter/device on device.lost and getDevice()/initialize acquires a fresh device", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const firstDevice = { ...createMockDevice(), lost } as unknown as MockDevice;
		const secondDevice = createMockDevice();
		const requestDevice = vi
			.fn()
			.mockResolvedValueOnce(firstDevice)
			.mockResolvedValueOnce(secondDevice);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		await expect(Shader.initialize()).resolves.toBe(firstDevice);
		expect(Shader.device).toBe(firstDevice);
		expect(Shader.adapter).toBeTruthy();

		const lostListener = vi.fn();
		const unsubscribe = Shader.onDeviceLost(lostListener);

		resolveLost({ reason: "unknown", message: "device lost for test" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
		expect(Shader.device).toBeFalsy();
		expect(Shader.adapter).toBeFalsy();
		expect(lostListener).toHaveBeenCalledOnce();
		unsubscribe();

		await expect(Shader.initialize()).resolves.toBe(secondDevice);
		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(secondDevice);
		expect(requestDevice).toHaveBeenCalledTimes(2);
	});

	it("ignores a stale device.lost from an older device after a newer device is acquired", async () => {
		let resolveFirstLost!: (info: GPUDeviceLostInfo) => void;
		const firstLost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveFirstLost = resolve;
		});
		const firstDevice = {
			...createMockDevice(),
			lost: firstLost,
		} as unknown as MockDevice;
		const secondDevice = createMockDevice();

		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => firstDevice),
			})),
		});
		await Shader.initialize();

		Shader.resetForTests();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => secondDevice),
			})),
		});
		await Shader.initialize();
		expect(Shader.device).toBe(secondDevice);

		const listener = vi.fn();
		Shader.onDeviceLost(listener);
		resolveFirstLost({ reason: "unknown", message: "stale loss" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();

		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(secondDevice);
		expect(listener).not.toHaveBeenCalled();
	});

	it("ShaderBuffer destroys cached staging on device loss and reports a clear error on later read/write", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const device = { ...createMockDevice(), lost } as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});
		await Shader.initialize();

		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 2, canCopySrc: true, canCopyDst: true });
		const pending = buffer.read();
		const staging = device._buffers.find(isMapReadStaging)!;
		new Float32Array(staging._mapped!).set([1, 2]);
		await pending;

		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
		expect(staging.destroy).toHaveBeenCalled();

		await expect(buffer.read()).rejects.toThrow(/device was lost/i);
		expect(() => buffer.write(new Float32Array([0, 0]))).toThrow(/device was lost/i);
	});

	it("Shader dispatch/pass report a clear error after device loss instead of using dead GPU objects", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const device = { ...createMockDevice(), lost } as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});
		await Shader.initialize();
		vi.stubGlobal("performance", { now: () => 1000 });

		const compute = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
		});
		const render = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		});

		resolveLost({ reason: "destroyed", message: "device gone" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

		expect(() => compute.dispatch()).toThrow(/device was lost/i);
		expect(() => render.pass()).toThrow(/device was lost/i);
		vi.unstubAllGlobals();
	});
});
