import { vi } from "vitest";
import { Shader } from "../src/shader";

type MockBuffer = {
	size: number;
	usage: number;
	label?: string;
	getMappedRange: ReturnType<typeof vi.fn>;
	unmap: ReturnType<typeof vi.fn>;
	destroy: ReturnType<typeof vi.fn>;
	mapAsync: ReturnType<typeof vi.fn>;
	_mapped: ArrayBuffer | null;
};

export type MockDevice = {
	createBuffer: ReturnType<typeof vi.fn>;
	createBindGroupLayout: ReturnType<typeof vi.fn>;
	createBindGroup: ReturnType<typeof vi.fn>;
	createShaderModule: ReturnType<typeof vi.fn>;
	createComputePipeline: ReturnType<typeof vi.fn>;
	createRenderPipeline: ReturnType<typeof vi.fn>;
	createPipelineLayout: ReturnType<typeof vi.fn>;
	createCommandEncoder: ReturnType<typeof vi.fn>;
	pushErrorScope: ReturnType<typeof vi.fn>;
	popErrorScope: ReturnType<typeof vi.fn>;
	queue: {
		submit: ReturnType<typeof vi.fn>;
		writeBuffer: ReturnType<typeof vi.fn>;
	};
	lost: Promise<GPUDeviceLostInfo>;
	_buffers: MockBuffer[];
	_lastComputePass: {
		setPipeline: ReturnType<typeof vi.fn>;
		setBindGroup: ReturnType<typeof vi.fn>;
		dispatchWorkgroups: ReturnType<typeof vi.fn>;
		end: ReturnType<typeof vi.fn>;
	} | null;
	_lastRenderPass: {
		setPipeline: ReturnType<typeof vi.fn>;
		setBindGroup: ReturnType<typeof vi.fn>;
		setVertexBuffer: ReturnType<typeof vi.fn>;
		draw: ReturnType<typeof vi.fn>;
		end: ReturnType<typeof vi.fn>;
	} | null;
};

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

export function createMockDevice(): MockDevice {
	const buffers: MockBuffer[] = [];
	let lastComputePass: MockDevice["_lastComputePass"] = null;
	let lastRenderPass: MockDevice["_lastRenderPass"] = null;

	const device: MockDevice = {
		_buffers: buffers,
		_lastComputePass: null,
		_lastRenderPass: null,
		createBuffer: vi.fn(({ size, usage, mappedAtCreation, label }: {
			size: number;
			usage: number;
			mappedAtCreation?: boolean;
			label?: string;
		}) => {
			const mapped = mappedAtCreation ? new ArrayBuffer(size) : null;
			const buffer: MockBuffer = {
				size,
				usage,
				label,
				_mapped: mapped,
				getMappedRange: vi.fn((offset = 0, size?: number) => {
					if (!buffer._mapped) throw new Error("Buffer is not mapped");
					if (offset === 0 && (size === undefined || size === buffer._mapped.byteLength)) {
						return buffer._mapped;
					}
					const end = size === undefined ? buffer._mapped.byteLength : offset + size;
					return buffer._mapped.slice(offset, end);
				}),
				unmap: vi.fn(() => {
					buffer._mapped = null;
				}),
				destroy: vi.fn(),
				mapAsync: vi.fn(async () => {
					buffer._mapped = new ArrayBuffer(buffer.size);
				}),
			};
			buffers.push(buffer);
			return buffer;
		}),
		createBindGroupLayout: vi.fn((desc) => ({ __type: "BindGroupLayout", desc, label: desc?.label })),
		createBindGroup: vi.fn((desc) => ({ __type: "BindGroup", desc, label: desc?.label })),
		createShaderModule: vi.fn((desc: { code: string; label?: string }) => ({
			__type: "ShaderModule",
			code: desc.code,
			label: desc.label,
			getCompilationInfo: vi.fn(async () => ({ messages: [] as GPUCompilationMessage[] })),
		})),
		createComputePipeline: vi.fn((desc) => ({ __type: "ComputePipeline", desc, label: desc?.label })),
		createRenderPipeline: vi.fn((desc) => ({ __type: "RenderPipeline", desc, label: desc?.label })),
		createPipelineLayout: vi.fn((desc) => ({ __type: "PipelineLayout", desc, label: desc?.label })),
		pushErrorScope: vi.fn(),
		popErrorScope: vi.fn(async () => null),
		createCommandEncoder: vi.fn(() => {
			lastComputePass = null;
			lastRenderPass = null;
			return {
				beginComputePass: vi.fn(() => {
					lastComputePass = {
						setPipeline: vi.fn(),
						setBindGroup: vi.fn(),
						dispatchWorkgroups: vi.fn(),
						end: vi.fn(),
					};
					device._lastComputePass = lastComputePass;
					return lastComputePass;
				}),
				beginRenderPass: vi.fn(() => {
					lastRenderPass = {
						setPipeline: vi.fn(),
						setBindGroup: vi.fn(),
						setVertexBuffer: vi.fn(),
						draw: vi.fn(),
						end: vi.fn(),
					};
					device._lastRenderPass = lastRenderPass;
					return lastRenderPass;
				}),
				copyBufferToBuffer: vi.fn(),
				finish: vi.fn(() => ({ __type: "CommandBuffer" })),
			};
		}),
		queue: {
			submit: vi.fn(),
			writeBuffer: vi.fn(),
		},
		lost: new Promise<GPUDeviceLostInfo>(() => {}),
	};

	return device;
}

export function createMockCanvas(width = 100, height = 50): HTMLCanvasElement {
	const textureView = { __type: "TextureView" };
	const texture = {
		createView: vi.fn(() => textureView),
	};
	const context = {
		configure: vi.fn(),
		getCurrentTexture: vi.fn(() => texture),
	};
	return {
		width,
		height,
		getContext: vi.fn(() => context),
	} as unknown as HTMLCanvasElement;
}

/**
 * Installs navigator.gpu mocks and initializes Shader against a mock device.
 * Resets Shader static state so tests stay isolated.
 */
export async function setupShaderWithMockDevice(): Promise<MockDevice> {
	installGpuConstants();
	Shader.resetForTests();

	const device = createMockDevice();
	const adapter = {
		requestDevice: vi.fn(async () => device),
	};

	Object.defineProperty(globalThis, "navigator", {
		value: {
			gpu: {
				getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
				requestAdapter: vi.fn(async () => adapter),
			},
		},
		configurable: true,
		writable: true,
	});

	await Shader.initialize();
	return device;
}
