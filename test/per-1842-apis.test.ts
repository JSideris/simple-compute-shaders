import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import {
	calcWorkgroups,
	dispatchSize,
} from "../src/workgroup";
import {
	resolveBlendState,
	type BlendPreset,
} from "../src/blend";
import {
	measurePass,
	createTimestampProfiler,
} from "../src/shader-profiling";
import { countPreludeLines, formatCompilationMessage } from "../src/shader-helpers";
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
	g.GPUColorWrite = { RED: 0x1, GREEN: 0x2, BLUE: 0x4, ALPHA: 0x8, ALL: 0xf };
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

describe("PER-1842 workgroup dispatch helpers", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("calcWorkgroups returns ceil division for 1D", () => {
		expect(calcWorkgroups(100, 64)).toBe(2);
		expect(calcWorkgroups(64, 64)).toBe(1);
		expect(calcWorkgroups(1, 64)).toBe(1);
		expect(calcWorkgroups(0, 64)).toBe(0);
	});

	it("dispatchSize supports 1D/2D/3D element and workgroup sizes", () => {
		expect(dispatchSize(100, 64)).toEqual([2, 1, 1]);
		expect(dispatchSize([100, 50], [8, 8])).toEqual([13, 7, 1]);
		expect(dispatchSize([100, 50, 10], [8, 8, 4])).toEqual([13, 7, 3]);
		expect(dispatchSize([100, 50, 10], 8)).toEqual([13, 7, 2]);
	});

	it("rejects non-positive workgroup sizes", () => {
		expect(() => calcWorkgroups(10, 0)).toThrow(/workgroup/i);
		expect(() => calcWorkgroups(10, -1)).toThrow(/workgroup/i);
		expect(() => dispatchSize([10, 10], [8, 0])).toThrow(/workgroup/i);
		expect(() => dispatchSize(10, 1.5)).toThrow(/positive integer|workgroup/i);
	});

	it("rejects negative element counts", () => {
		expect(() => calcWorkgroups(-1, 8)).toThrow(/element|count|negative/i);
		expect(() => dispatchSize([-1, 4], [8, 8])).toThrow(/element|count|negative/i);
	});

	it("ComputeShader.calcWorkgroups uses configured workgroupSize", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(8) fn main() {}",
			workgroupCount: [1, 1, 1],
			workgroupSize: [8, 4, 2],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(shader.calcWorkgroups(100, 50, 10)).toEqual([13, 13, 5]);
		expect(shader.calcWorkgroups(100)).toEqual([13, 1, 1]);
	});

	it("ComputeShader defaults workgroupSize to [1,1,1] for helpers", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(shader.calcWorkgroups(7, 3)).toEqual([7, 3, 1]);
	});

	it("dispatchFor / encodePassFor dispatch calculated workgroup counts", async () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(8, 8) fn main() {}",
			workgroupCount: [1, 1, 1],
			workgroupSize: [8, 8],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		await shader.ready;

		shader.dispatchFor(100);
		expect(device._lastComputePass!.dispatchWorkgroups).toHaveBeenCalledWith(13, 1, 1);
		// Constructor workgroupCount is unchanged.
		expect(shader.props.workgroupCount).toEqual([1, 1, 1]);

		const encoder = device.createCommandEncoder();
		shader.encodePassFor(encoder, 100, 50);
		expect(device._lastComputePass!.dispatchWorkgroups).toHaveBeenCalledWith(13, 7, 1);
	});

	it("rejects zero workgroupSize on ComputeShader construction", () => {
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1, 1],
					workgroupSize: [8, 0, 1],
					bindingLayouts: [],
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
				})
		).toThrow(/workgroup/i);
	});
});

describe("PER-1842 multiple entry points", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("ComputeShader uses entryPoint (default main)", () => {
		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(device.createComputePipeline.mock.calls[0][0].compute.entryPoint).toBe("main");

		new ComputeShader({
			code: "@compute @workgroup_size(1) fn blur_main() {}",
			workgroupCount: [1, 1, 1],
			entryPoint: "blur_main",
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(device.createComputePipeline.mock.calls[1][0].compute.entryPoint).toBe("blur_main");
	});

	it("rejects invalid ComputeShader entryPoint names", () => {
		for (const name of ["override", "__foo", "_", "123bad", "", "bad-name"] as const) {
			expect(
				() =>
					new ComputeShader({
						code: "@compute @workgroup_size(1) fn main() {}",
						workgroupCount: [1, 1, 1],
						entryPoint: name,
						bindingLayouts: [],
						useTimeBuffer: false,
						useExecutionCountBuffer: false,
					}),
				`expected rejection for entryPoint "${name}"`
			).toThrow(/Invalid entryPoint|identifier|WGSL/i);
		}
	});

	it("RenderShader2d uses vertexEntryPoint and fragmentEntryPoint (default main)", () => {
		new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const defaultDesc = device.createRenderPipeline.mock.calls[0][0];
		expect(defaultDesc.vertex.entryPoint).toBe("main");
		expect(defaultDesc.fragment.entryPoint).toBe("main");

		new RenderShader2d({
			code: "@fragment fn frag_main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			vertexEntryPoint: "vert_main",
			fragmentEntryPoint: "frag_main",
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const customDesc = device.createRenderPipeline.mock.calls[1][0];
		expect(customDesc.vertex.entryPoint).toBe("vert_main");
		expect(device.createShaderModule.mock.calls[2][0].code).toContain("fn vert_main(");
		expect(customDesc.fragment.entryPoint).toBe("frag_main");
	});

	it("rejects invalid vertexEntryPoint identifiers", () => {
		expect(
			() =>
				new RenderShader2d({
					code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
					canvas: createMockCanvas(),
					bindingLayouts: [],
					vertexEntryPoint: "bad-name",
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
					sizeBufferStyle: "none",
				})
		).toThrow(/vertexEntryPoint|identifier|WGSL/i);
	});

	it("rejects underscore-forbidden vertexEntryPoint names", () => {
		for (const name of ["_", "__", "__foo", "___bar"] as const) {
			expect(
				() =>
					new RenderShader2d({
						code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
						canvas: createMockCanvas(),
						bindingLayouts: [],
						vertexEntryPoint: name,
						useTimeBuffer: false,
						useExecutionCountBuffer: false,
						sizeBufferStyle: "none",
					}),
				`expected rejection for vertexEntryPoint "${name}"`
			).toThrow(/vertexEntryPoint|identifier|WGSL/i);
		}

		// Single leading underscore remains valid WGSL.
		expect(
			() =>
				new RenderShader2d({
					code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
					canvas: createMockCanvas(),
					bindingLayouts: [],
					vertexEntryPoint: "_foo",
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
					sizeBufferStyle: "none",
				})
		).not.toThrow();
	});

	it("rejects WGSL reserved keywords as vertexEntryPoint", () => {
		for (const name of ["override", "diagnostic", "requires", "alias", "const", "fn", "struct"] as const) {
			expect(
				() =>
					new RenderShader2d({
						code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
						canvas: createMockCanvas(),
						bindingLayouts: [],
						vertexEntryPoint: name,
						useTimeBuffer: false,
						useExecutionCountBuffer: false,
						sizeBufferStyle: "none",
					}),
				`expected rejection for vertexEntryPoint "${name}"`
			).toThrow(/vertexEntryPoint|identifier|WGSL/i);
		}
	});

	it("avoids struct/fn collision when vertexEntryPoint is VertexOutput", () => {
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			vertexEntryPoint: "VertexOutput",
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});

		const pipelineDesc = device.createRenderPipeline.mock.calls.at(-1)![0];
		expect(pipelineDesc.vertex.entryPoint).toBe("VertexOutput");

		const vertexCode = device.createShaderModule.mock.calls.find(
			(call) => call[0].label?.includes(":vertex")
		)?.[0].code as string;
		expect(vertexCode).toContain("fn VertexOutput(");
		// Must not declare both struct VertexOutput and fn VertexOutput.
		expect(vertexCode).not.toMatch(/struct\s+VertexOutput\b/);
		expect(vertexCode).toMatch(/struct\s+\w+/);
		expect(vertexCode).toMatch(/->\s+\w+/);

		expect(() => shader.pass()).not.toThrow();
		expect(device.queue.submit).toHaveBeenCalled();
	});
});

describe("PER-1842 blend modes", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
		installGpuConstants();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("resolveBlendState maps named presets", () => {
		const presets: BlendPreset[] = [
			"alpha",
			"additive",
			"multiply",
			"premultiplied-alpha",
			"none",
		];
		for (const preset of presets) {
			const state = resolveBlendState(preset);
			if (preset === "none") {
				expect(state).toBeUndefined();
			} else {
				expect(state).toMatchObject({
					color: expect.objectContaining({
						srcFactor: expect.any(String),
						dstFactor: expect.any(String),
						operation: expect.any(String),
					}),
					alpha: expect.objectContaining({
						srcFactor: expect.any(String),
						dstFactor: expect.any(String),
						operation: expect.any(String),
					}),
				});
			}
		}
	});

	it("passes blend preset through to fragment.targets[0]", () => {
		new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			blend: "alpha",
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const target = device.createRenderPipeline.mock.calls[0][0].fragment.targets[0];
		expect(target.blend).toEqual(resolveBlendState("alpha"));
	});

	it("passes custom GPUBlendState and writeMask through", () => {
		const custom: GPUBlendState = {
			color: { srcFactor: "one", dstFactor: "one", operation: "add" },
			alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
		};
		new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			blend: custom,
			writeMask: 0x7 as GPUColorWriteFlags,
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const target = device.createRenderPipeline.mock.calls[0][0].fragment.targets[0];
		expect(target.blend).toEqual(custom);
		expect(target.writeMask).toBe(0x7);
	});

	it("omits blend when not configured", () => {
		new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const target = device.createRenderPipeline.mock.calls[0][0].fragment.targets[0];
		expect(target.blend).toBeUndefined();
	});
});

describe("PER-1842 defines and pipeline constants", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("injects WGSL const defines into the prelude", () => {
		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			defines: {
				ITERATIONS: 16,
				ENABLE_DEBUG: true,
				OFFSET: "vec3(1.0, 0.0, 0.0)",
			},
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		const code = device.createShaderModule.mock.calls[0][0].code as string;
		expect(code).toMatch(/const\s+ITERATIONS\s*=\s*16\s*;/);
		expect(code).toMatch(/const\s+ENABLE_DEBUG\s*=\s*true\s*;/);
		expect(code).toMatch(/const\s+OFFSET\s*=\s*vec3\(1\.0, 0\.0, 0\.0\)\s*;/);
	});

	it("rejects invalid define identifiers", () => {
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1, 1],
					bindingLayouts: [],
					defines: { "bad-name": 1 },
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
				})
		).toThrow(/invalid.*identifier|define/i);

		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1, 1],
					bindingLayouts: [],
					defines: { fn: 1 },
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
				})
		).toThrow(/invalid.*identifier|define|reserved/i);
	});

	it("includes defines in prelude line-offset tracking", () => {
		const shader = new ComputeShader({
			code: "fn main() { let x = BAD; }",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			defines: {
				A: 1,
				B: 2,
			},
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		// Two define lines + trailing blank from binding prelude (no bindings → just \r\n)
		// Defines are prepended; each ends with \r\n.
		const code = device.createShaderModule.mock.calls[0][0].code as string;
		const preludeEnd = code.indexOf("fn main()");
		const prelude = code.slice(0, preludeEnd);
		expect(shader["_preludeLineCount"]).toBe(countPreludeLines(prelude));
		expect(shader["_preludeLineCount"]).toBeGreaterThanOrEqual(2);

		const formatted = formatCompilationMessage(
			{ type: "error", lineNum: shader["_preludeLineCount"] + 1, linePos: 1, message: "bad" },
			{ label: "test", preludeLineCount: shader["_preludeLineCount"] }
		);
		expect(formatted).toContain("line 1");
		expect(formatted).not.toMatch(/line -/);
	});

	it("forwards pipeline constants to compute.constants", () => {
		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			constants: { threshold: 0.5, steps: 4 },
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(device.createComputePipeline.mock.calls[0][0].compute.constants).toEqual({
			threshold: 0.5,
			steps: 4,
		});
	});

	it("forwards render pipeline constants to fragment.constants only", () => {
		new RenderShader2d({
			code: "override gamma: f32; @fragment fn main() -> @location(0) vec4f { return vec4f(gamma); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			constants: { gamma: 2.2 },
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		const desc = device.createRenderPipeline.mock.calls[0][0];
		expect(desc.fragment.constants).toEqual({ gamma: 2.2 });
		expect(desc.vertex.constants).toBeUndefined();
	});
});

describe("PER-1842 profiling helpers", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
		(device as unknown as { queue: MockDevice["queue"] & { onSubmittedWorkDone: ReturnType<typeof vi.fn> } }).queue.onSubmittedWorkDone = vi.fn(async () => {});
		(device as unknown as { features: Set<string> }).features = new Set();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("measurePass reports CPU wall time after onSubmittedWorkDone", async () => {
		let now = 1000;
		vi.stubGlobal("performance", { now: () => now });

		const result = await measurePass(() => {
			now = 1016.5;
		});

		expect(result.cpuMs).toBeCloseTo(16.5, 5);
		expect(device.queue.onSubmittedWorkDone).toHaveBeenCalled();
	});

	it("createTimestampProfiler throws clearly when timestamp-query is unsupported", () => {
		expect(() => createTimestampProfiler()).toThrow(/timestamp-query/i);
	});

	it("createTimestampProfiler succeeds when the feature is present", () => {
		(device as unknown as { features: Set<string> }).features = new Set(["timestamp-query"]);
		device.createQuerySet = vi.fn((desc) => ({ __type: "QuerySet", desc, destroy: vi.fn() }));
		expect(() => createTimestampProfiler()).not.toThrow();
		expect(device.createQuerySet).toHaveBeenCalled();
	});
});

describe("PER-1842 Shader.initialize options", () => {
	let device: MockDevice;

	beforeEach(() => {
		installGpuConstants();
		Shader.resetForTests();
		device = createMockDevice();
		(device as unknown as { features: Set<string> }).features = new Set();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
		removeNavigator();
	});

	it("forwards adapterOptions to requestAdapter", async () => {
		const requestDevice = vi.fn(async () => device);
		const requestAdapter = vi.fn(async () => ({ requestDevice }));
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await Shader.initialize({
			adapterOptions: { powerPreference: "high-performance" },
		});

		expect(requestAdapter).toHaveBeenCalledWith({ powerPreference: "high-performance" });
	});

	it("forwards deviceDescriptor to requestDevice", async () => {
		const requestDevice = vi.fn(async () => device);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		const descriptor: GPUDeviceDescriptor = {
			label: "scs-device",
			requiredFeatures: [],
			requiredLimits: { maxBindGroups: 4 },
		};
		await Shader.initialize({ deviceDescriptor: descriptor });
		expect(requestDevice).toHaveBeenCalledWith(descriptor);
	});

	it("accepts a pre-created device without requesting a new one", async () => {
		const requestAdapter = vi.fn();
		const requestDevice = vi.fn();
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "rgba8unorm"),
			requestAdapter,
		});

		const custom = createMockDevice();
		await expect(Shader.initialize({ device: custom as unknown as GPUDevice })).resolves.toBe(custom);
		expect(Shader.device).toBe(custom);
		expect(Shader.isInitialized).toBe(true);
		expect(Shader.presentationFormat).toBe("rgba8unorm");
		expect(requestAdapter).not.toHaveBeenCalled();
		expect(requestDevice).not.toHaveBeenCalled();
	});

	it("returns existing device when re-initialized without conflicting options", async () => {
		const requestDevice = vi.fn(async () => device);
		const requestAdapter = vi.fn(async () => ({ requestDevice }));
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await Shader.initialize();
		await expect(Shader.initialize({ adapterOptions: { powerPreference: "low-power" } })).resolves.toBe(device);
		expect(requestAdapter).toHaveBeenCalledTimes(1);
	});

	it("rejects a conflicting custom device while already initialized", async () => {
		const requestDevice = vi.fn(async () => device);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});
		await Shader.initialize();

		const other = createMockDevice();
		await expect(
			Shader.initialize({ device: other as unknown as GPUDevice })
		).rejects.toThrow(/already initialized|conflicting|different device/i);
		expect(Shader.device).toBe(device);
	});

	it("no-ops when the same custom device is passed again", async () => {
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});
		await Shader.initialize({ device: device as unknown as GPUDevice });
		await expect(
			Shader.initialize({ device: device as unknown as GPUDevice })
		).resolves.toBe(device);
	});

	it("still deduplicates concurrent initialize calls with options", async () => {
		let resolveDevice!: (d: GPUDevice) => void;
		const requestDevice = vi.fn(
			() => new Promise<GPUDevice>((resolve) => { resolveDevice = resolve; })
		);
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => ({ requestDevice })),
		});

		const first = Shader.initialize({ adapterOptions: { powerPreference: "high-performance" } });
		const second = Shader.initialize({ adapterOptions: { powerPreference: "low-power" } });
		expect(first).toBe(second);
		await vi.waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));
		resolveDevice(device as unknown as GPUDevice);
		await expect(Promise.all([first, second])).resolves.toEqual([device, device]);
		expect(requestDevice).toHaveBeenCalledTimes(1);
	});

	it("clears sticky failure and allows retry after error", async () => {
		const requestAdapter = vi
			.fn()
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ requestDevice: vi.fn(async () => device) });
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter,
		});

		await expect(
			Shader.initialize({ adapterOptions: { powerPreference: "high-performance" } })
		).rejects.toThrow(/adapter/i);
		expect(Shader.isInitialized).toBe(false);

		await expect(Shader.initialize()).resolves.toBe(device);
		expect(Shader.isInitialized).toBe(true);
	});

	it("wires device.lost for a provided custom device", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const custom = { ...createMockDevice(), lost } as unknown as MockDevice;
		installNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(),
		});

		await Shader.initialize({ device: custom as unknown as GPUDevice });
		expect(Shader.isInitialized).toBe(true);

		resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
		await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
	});
});
