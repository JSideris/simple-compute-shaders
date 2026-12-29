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

function withDestroy(device: MockDevice): MockDevice & { destroy: ReturnType<typeof vi.fn> } {
	const destroy = vi.fn();
	return Object.assign(device, { destroy });
}

describe("PER-1653: Shader.initialize({ device, adapter, presentationFormat, onDeviceLost })", () => {
	beforeEach(() => {
		installGpuConstants();
		Shader.resetForTests();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
		removeNavigator();
	});

	it("preserves backward compatibility when called with no arguments", async () => {
		const device = withDestroy(createMockDevice());
		const requestDevice = vi.fn(async () => device);
		const adapter = { requestDevice };
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => adapter),
		});

		await expect(Shader.initialize()).resolves.toBe(device);
		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(device);
		expect(Shader.adapter).toBe(adapter);
		expect(Shader.presentationFormat).toBe("bgra8unorm");
		expect(Shader.ownsDeviceForTests()).toBe(true);
	});

	it("accepts an injected device without requesting adapter/device", async () => {
		const requestAdapter = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "rgba8unorm"),
			requestAdapter,
		});
		const custom = withDestroy(createMockDevice());

		await expect(Shader.initialize({ device: custom as unknown as GPUDevice })).resolves.toBe(custom);
		expect(Shader.device).toBe(custom);
		expect(Shader.isInitialized).toBe(true);
		expect(Shader.ownsDeviceForTests()).toBe(false);
		expect(requestAdapter).not.toHaveBeenCalled();
	});

	it("accepts an injected adapter alongside an injected device", async () => {
		removeNavigator();
		const custom = withDestroy(createMockDevice());
		const adapter = { requestDevice: vi.fn(), label: "engine-adapter" } as unknown as GPUAdapter;

		await Shader.initialize({
			device: custom as unknown as GPUDevice,
			adapter,
			presentationFormat: "rgba8unorm",
		});

		expect(Shader.device).toBe(custom);
		expect(Shader.adapter).toBe(adapter);
		expect(Shader.presentationFormat).toBe("rgba8unorm");
		expect(Shader.ownsDeviceForTests()).toBe(false);
	});

	it("uses an injected adapter to requestDevice when device is omitted", async () => {
		const device = withDestroy(createMockDevice());
		const requestDevice = vi.fn(async () => device);
		const adapter = { requestDevice };
		const requestAdapter = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await Shader.initialize({
			adapter: adapter as unknown as GPUAdapter,
			deviceDescriptor: { label: "from-injected-adapter" },
		});

		expect(requestAdapter).not.toHaveBeenCalled();
		expect(requestDevice).toHaveBeenCalledWith({ label: "from-injected-adapter" });
		expect(Shader.device).toBe(device);
		expect(Shader.adapter).toBe(adapter);
		expect(Shader.ownsDeviceForTests()).toBe(true);
	});

	it("honors an explicit presentationFormat over getPreferredCanvasFormat", async () => {
		const device = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice: vi.fn(async () => device) })),
		});

		await Shader.initialize({ presentationFormat: "rgba16float" });
		expect(Shader.presentationFormat).toBe("rgba16float");
	});

	it("honors presentationFormat when injecting a device without navigator.gpu", async () => {
		removeNavigator();
		const custom = withDestroy(createMockDevice());

		await Shader.initialize({
			device: custom as unknown as GPUDevice,
			presentationFormat: "rgba8unorm",
		});

		expect(Shader.presentationFormat).toBe("rgba8unorm");
		expect(Shader.isInitialized).toBe(true);
	});

	it("registers options.onDeviceLost and invokes it from device.lost", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const custom = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice & {
			destroy: ReturnType<typeof vi.fn>;
		};
		const onDeviceLost = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({
			device: custom as unknown as GPUDevice,
			onDeviceLost,
		});

		const info = { reason: "unknown", message: "engine lost" } as GPUDeviceLostInfo;
		resolveLost(info);
		await vi.waitFor(() => expect(onDeviceLost).toHaveBeenCalledOnce());
		expect(onDeviceLost).toHaveBeenCalledWith(info);
		expect(Shader.isInitialized).toBe(false);
		expect(custom.destroy).not.toHaveBeenCalled();
	});

	it("still supports Shader.onDeviceLost subscription alongside options.onDeviceLost", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const custom = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice;
		const optionListener = vi.fn();
		const subscribed = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({
			device: custom as unknown as GPUDevice,
			onDeviceLost: optionListener,
		});
		Shader.onDeviceLost(subscribed);

		resolveLost({ reason: "destroyed", message: "gone" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(optionListener).toHaveBeenCalledOnce());
		expect(subscribed).toHaveBeenCalledOnce();
	});

	it("never destroys a caller-owned device from Shader.dispose()/destroy()", async () => {
		const custom = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: custom as unknown as GPUDevice });
		expect(Shader.ownsDeviceForTests()).toBe(false);

		Shader.dispose();
		expect(custom.destroy).not.toHaveBeenCalled();
		expect(Shader.isInitialized).toBe(false);
		expect(Shader.device).toBeFalsy();

		await Shader.initialize({ device: custom as unknown as GPUDevice });
		Shader.destroy();
		expect(custom.destroy).not.toHaveBeenCalled();
		expect(Shader.isInitialized).toBe(false);
	});

	it("destroys a library-owned device from Shader.dispose()/destroy()", async () => {
		const device = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});

		await Shader.initialize();
		expect(Shader.ownsDeviceForTests()).toBe(true);

		Shader.dispose();
		expect(device.destroy).toHaveBeenCalledOnce();
		expect(Shader.isInitialized).toBe(false);
		expect(Shader.device).toBeFalsy();
		expect(Shader.ownsDeviceForTests()).toBe(false);
	});

	it("never destroys a caller-owned device during device-lost handling", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const custom = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice & {
			destroy: ReturnType<typeof vi.fn>;
		};
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: custom as unknown as GPUDevice });
		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
		expect(custom.destroy).not.toHaveBeenCalled();
	});

	it("never destroys a library-owned device during device-lost handling", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const device = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice & {
			destroy: ReturnType<typeof vi.fn>;
		};
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});

		await Shader.initialize();
		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
		expect(device.destroy).not.toHaveBeenCalled();
	});

	it("allows re-initialization after dispose of a caller-owned device", async () => {
		const first = withDestroy(createMockDevice());
		const second = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: first as unknown as GPUDevice });
		Shader.dispose();
		await expect(Shader.initialize({ device: second as unknown as GPUDevice })).resolves.toBe(second);
		expect(Shader.device).toBe(second);
		expect(first.destroy).not.toHaveBeenCalled();
		expect(second.destroy).not.toHaveBeenCalled();
	});

	it("allows re-initialization after device loss for both ownership modes", async () => {
		let resolveInjectedLost!: (info: GPUDeviceLostInfo) => void;
		const injectedLost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveInjectedLost = resolve;
		});
		const injected = {
			...withDestroy(createMockDevice()),
			lost: injectedLost,
		} as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: injected as unknown as GPUDevice });
		resolveInjectedLost({ reason: "unknown", message: "injected lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

		let resolveOwnedLost!: (info: GPUDeviceLostInfo) => void;
		const ownedLost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveOwnedLost = resolve;
		});
		const owned = {
			...withDestroy(createMockDevice()),
			lost: ownedLost,
		} as unknown as MockDevice;
		const replacement = withDestroy(createMockDevice());
		const requestDevice = vi
			.fn()
			.mockResolvedValueOnce(owned)
			.mockResolvedValueOnce(replacement);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		await Shader.initialize();
		expect(Shader.ownsDeviceForTests()).toBe(true);
		resolveOwnedLost({ reason: "unknown", message: "owned lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

		await expect(Shader.initialize()).resolves.toBe(replacement);
		expect(Shader.isInitialized).toBe(true);
		expect(requestDevice).toHaveBeenCalledTimes(2);
	});

	it("keeps concurrent initialize calls sharing one in-flight promise (first options win)", async () => {
		let resolveDevice!: (d: GPUDevice) => void;
		const requestDevice = vi.fn(
			() => new Promise<GPUDevice>((resolve) => { resolveDevice = resolve; })
		);
		const device = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		const first = Shader.initialize({ presentationFormat: "rgba8unorm" });
		const second = Shader.initialize({ presentationFormat: "bgra8unorm" });
		expect(first).toBe(second);
		await vi.waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));
		resolveDevice(device as unknown as GPUDevice);
		await expect(Promise.all([first, second])).resolves.toEqual([device, device]);
		expect(Shader.presentationFormat).toBe("rgba8unorm");
	});

	it("rejects a conflicting injected device while already initialized", async () => {
		const first = withDestroy(createMockDevice());
		const other = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: first as unknown as GPUDevice });
		await expect(
			Shader.initialize({ device: other as unknown as GPUDevice })
		).rejects.toThrow(/already initialized|different device/i);
		expect(Shader.device).toBe(first);
		expect(other.destroy).not.toHaveBeenCalled();
	});

	it("instance dispose/destroy does not destroy the shared GPUDevice", async () => {
		const { default: ComputeShader } = await import("../src/compute-shader");
		const device = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});
		await Shader.initialize();

		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		shader.dispose();
		expect(device.destroy).not.toHaveBeenCalled();
		expect(Shader.isInitialized).toBe(true);

		const shader2 = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		shader2.destroy();
		expect(device.destroy).not.toHaveBeenCalled();
		expect(Shader.isInitialized).toBe(true);
	});

	it("ignores a stale device.lost after dispose + re-init with a new device", async () => {
		let resolveFirstLost!: (info: GPUDeviceLostInfo) => void;
		const firstLost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveFirstLost = resolve;
		});
		const first = {
			...withDestroy(createMockDevice()),
			lost: firstLost,
		} as unknown as MockDevice;
		const second = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: first as unknown as GPUDevice });
		Shader.dispose();
		await Shader.initialize({ device: second as unknown as GPUDevice });
		expect(Shader.device).toBe(second);

		const listener = vi.fn();
		Shader.onDeviceLost(listener);
		resolveFirstLost({ reason: "unknown", message: "stale" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();

		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(second);
		expect(listener).not.toHaveBeenCalled();
	});

	it("static dispose is idempotent when not initialized", () => {
		expect(() => Shader.dispose()).not.toThrow();
		expect(() => Shader.destroy()).not.toThrow();
		expect(Shader.isInitialized).toBe(false);
	});

	it("destroys a library-owned device created from an injected adapter on Shader.dispose()", async () => {
		const device = withDestroy(createMockDevice());
		const adapter = {
			requestDevice: vi.fn(async () => device),
		};
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ adapter: adapter as unknown as GPUAdapter });
		expect(Shader.ownsDeviceForTests()).toBe(true);

		Shader.dispose();
		expect(device.destroy).toHaveBeenCalledOnce();
		expect(Shader.isInitialized).toBe(false);
		expect(Shader.ownsDeviceForTests()).toBe(false);
	});

	it("cancels an in-flight initialize when Shader.dispose() runs before the device is published", async () => {
		let resolveDevice!: (d: GPUDevice) => void;
		const requestDevice = vi.fn(
			() => new Promise<GPUDevice>((resolve) => { resolveDevice = resolve; })
		);
		const device = withDestroy(createMockDevice());
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		const pending = Shader.initialize();
		await vi.waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));

		Shader.dispose();
		resolveDevice(device as unknown as GPUDevice);

		await expect(pending).rejects.toThrow(/dispose|cancel/i);
		expect(Shader.isInitialized).toBe(false);
		expect(Shader.device).toBeFalsy();
		expect(device.destroy).toHaveBeenCalledOnce();
	});

	it("does not leak a library-owned device when dispose is followed by a new initialize", async () => {
		let resolveFirst!: (d: GPUDevice) => void;
		const firstDevice = withDestroy(createMockDevice());
		const secondDevice = withDestroy(createMockDevice());
		const requestDevice = vi
			.fn()
			.mockImplementationOnce(
				() => new Promise<GPUDevice>((resolve) => { resolveFirst = resolve; })
			)
			.mockResolvedValueOnce(secondDevice);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		const firstInit = Shader.initialize();
		await vi.waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));

		Shader.dispose();
		const secondInit = Shader.initialize();
		resolveFirst(firstDevice as unknown as GPUDevice);

		await expect(firstInit).rejects.toThrow(/dispose|cancel/i);
		await expect(secondInit).resolves.toBe(secondDevice);
		expect(Shader.device).toBe(secondDevice);
		expect(Shader.isInitialized).toBe(true);
		expect(firstDevice.destroy).toHaveBeenCalledOnce();
		expect(secondDevice.destroy).not.toHaveBeenCalled();
	});

	it("does not register options.onDeviceLost when a conflicting device is rejected", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const first = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice;
		const other = withDestroy(createMockDevice());
		const rejectedListener = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: first as unknown as GPUDevice });
		const listenersAfterInit = Shader.deviceLostListenerCountForTests();

		await expect(
			Shader.initialize({
				device: other as unknown as GPUDevice,
				onDeviceLost: rejectedListener,
			})
		).rejects.toThrow(/already initialized|different device/i);
		expect(Shader.deviceLostListenerCountForTests()).toBe(listenersAfterInit);

		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
		expect(rejectedListener).not.toHaveBeenCalled();
	});

	it("replaces options.onDeviceLost across dispose and re-init instead of accumulating callbacks", async () => {
		let resolveSecondLost!: (info: GPUDeviceLostInfo) => void;
		const secondLost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveSecondLost = resolve;
		});
		const first = withDestroy(createMockDevice());
		const second = {
			...withDestroy(createMockDevice()),
			lost: secondLost,
		} as unknown as MockDevice;
		const firstListener = vi.fn();
		const secondListener = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({
			device: first as unknown as GPUDevice,
			onDeviceLost: firstListener,
		});
		Shader.dispose();
		expect(firstListener).toHaveBeenCalledOnce();

		await Shader.initialize({
			device: second as unknown as GPUDevice,
			onDeviceLost: secondListener,
		});

		resolveSecondLost({ reason: "destroyed", message: "second lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(secondListener).toHaveBeenCalledOnce());
		expect(firstListener).toHaveBeenCalledOnce();
	});


	it("updates options.onDeviceLost on the already-initialized fast path", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const device = { ...withDestroy(createMockDevice()), lost } as unknown as MockDevice;
		const firstListener = vi.fn();
		const secondListener = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({
			device: device as unknown as GPUDevice,
			onDeviceLost: firstListener,
		});
		await Shader.initialize({ onDeviceLost: secondListener });

		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(secondListener).toHaveBeenCalledOnce());
		expect(firstListener).not.toHaveBeenCalled();
	});

	it("notifies onDeviceLost listeners on Shader.dispose() so live buffers release staging", async () => {
		const { StorageBuffer } = await import("../src/shader-buffer");
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const custom = {
			...withDestroy(createMockDevice()),
			lost,
		} as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: custom as unknown as GPUDevice });
		const buffer = new StorageBuffer({
			dataType: "array<f32>",
			size: 2,
			canCopySrc: true,
			canCopyDst: true,
		});
		const pending = buffer.read();
		const staging = custom._buffers.find((b) =>
			(b.usage & GPUBufferUsage.MAP_READ) !== 0 && (b.usage & GPUBufferUsage.COPY_DST) !== 0
		)!;
		new Float32Array(staging._mapped!).set([1, 2]);
		await pending;

		const listener = vi.fn();
		Shader.onDeviceLost(listener);

		Shader.dispose();

		expect(custom.destroy).not.toHaveBeenCalled();
		expect(listener).toHaveBeenCalledOnce();
		expect(staging.destroy).toHaveBeenCalled();
		await expect(buffer.read()).rejects.toThrow(/device was lost/i);
		expect(Shader.isInitialized).toBe(false);

		resolveLost({ reason: "destroyed", message: "late" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();
		expect(listener).toHaveBeenCalledOnce();
	});

	it("does not double-notify when a library-owned device.lost follows Shader.dispose()", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const device = {
			...withDestroy(createMockDevice()),
			lost,
		} as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({
				requestDevice: vi.fn(async () => device),
			})),
		});

		await Shader.initialize();
		const listener = vi.fn();
		Shader.onDeviceLost(listener);

		Shader.dispose();
		expect(listener).toHaveBeenCalledOnce();

		resolveLost({ reason: "destroyed", message: "after destroy" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();
		expect(listener).toHaveBeenCalledOnce();
	});
});
