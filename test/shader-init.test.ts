import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import { createMockDevice, type MockDevice } from "./webgpu-mock";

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

describe("Shader.initialize edge cases (PER-1833)", () => {
	let device: MockDevice;

	beforeEach(() => {
		installGpuConstants();
		Shader.resetForTests();
		device = createMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
		removeNavigator();
	});

	it("throws a clear Error when navigator is undefined", async () => {
		removeNavigator();

		let error: unknown;
		try {
			await Shader.initialize();
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(Error);
		expect(error).not.toBeInstanceOf(TypeError);
		expect((error as Error).message).toMatch(/WebGPU is unavailable/i);
		expect(Shader.isInitialized).toBe(false);
	});

	it("throws a clear Error when navigator.gpu is missing", async () => {
		installNavigatorGpu(undefined);

		let error: unknown;
		try {
			await Shader.initialize();
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(Error);
		expect(error).not.toBeInstanceOf(TypeError);
		expect((error as Error).message).toMatch(/WebGPU is unavailable/i);
		expect(Shader.isInitialized).toBe(false);
	});

	it("allows retry after navigator.gpu becomes available", async () => {
		installNavigatorGpu(undefined);
		await expect(Shader.initialize()).rejects.toThrow(/WebGPU is unavailable/i);
		expect(Shader.isInitialized).toBe(false);

		const requestDevice = vi.fn(async () => device);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		await expect(Shader.initialize()).resolves.toBe(device);
		expect(Shader.isInitialized).toBe(true);
		expect(requestDevice).toHaveBeenCalledTimes(1);
	});

	it("resets and retries when requestAdapter returns null", async () => {
		const requestAdapter = vi
			.fn()
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ requestDevice: vi.fn(async () => device) });
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await expect(Shader.initialize()).rejects.toThrow(/Failed to initialize WebGPU adapter/);
		expect(Shader.isInitialized).toBe(false);

		await expect(Shader.initialize()).resolves.toBe(device);
		expect(Shader.isInitialized).toBe(true);
		expect(requestAdapter).toHaveBeenCalledTimes(2);
	});

	it("resets and retries when requestDevice returns a falsy value", async () => {
		const requestDevice = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(device);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		await expect(Shader.initialize()).rejects.toThrow(/Failed to acquire a WebGPU device/);
		expect(Shader.isInitialized).toBe(false);

		await expect(Shader.initialize()).resolves.toBe(device);
		expect(Shader.isInitialized).toBe(true);
		expect(requestDevice).toHaveBeenCalledTimes(2);
	});

	it("returns the existing device without re-requesting when already initialized", async () => {
		const requestAdapter = vi.fn(async () => ({
			requestDevice: vi.fn(async () => device),
		}));
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await expect(Shader.initialize()).resolves.toBe(device);
		await expect(Shader.initialize()).resolves.toBe(device);
		expect(requestAdapter).toHaveBeenCalledTimes(1);
		expect(Shader.isInitialized).toBe(true);
	});

	it("re-initializes after device.lost and acquires a new device", async () => {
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
		expect(Shader.isInitialized).toBe(true);

		resolveLost({ reason: "unknown", message: "device lost for test" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

		await expect(Shader.initialize()).resolves.toBe(secondDevice);
		expect(Shader.isInitialized).toBe(true);
		expect(requestDevice).toHaveBeenCalledTimes(2);
		expect(Shader.device).toBe(secondDevice);
	});

	it("ignores a stale device.lost callback after a newer device is acquired", async () => {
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

		// Simulate a re-init path that replaces the device while the old lost promise is pending.
		Shader.resetForTests();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => secondDevice),
			})),
		});
		await Shader.initialize();
		expect(Shader.device).toBe(secondDevice);
		expect(Shader.isInitialized).toBe(true);

		resolveFirstLost({ reason: "unknown", message: "stale loss" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();

		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(secondDevice);
	});

	it("initializes successfully when device.lost is absent", async () => {
		const deviceWithoutLost = createMockDevice() as MockDevice & { lost?: Promise<GPUDeviceLostInfo> };
		delete deviceWithoutLost.lost;

		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => deviceWithoutLost),
			})),
		});

		await expect(Shader.initialize()).resolves.toBe(deviceWithoutLost);
		expect(Shader.isInitialized).toBe(true);
	});
});
