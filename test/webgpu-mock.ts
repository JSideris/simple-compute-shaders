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

type MockTextureView = {
	__type: string;
	label?: string;
	descriptor?: GPUTextureViewDescriptor;
	role?: "sampled" | "storage" | "default";
};

type MockTexture = {
	width: number;
	height: number;
	depthOrArrayLayers: number;
	format: string;
	usage: number;
	dimension: string;
	mipLevelCount: number;
	sampleCount: number;
	label?: string;
	createView: ReturnType<typeof vi.fn>;
	destroy: ReturnType<typeof vi.fn>;
	_view: MockTextureView;
	_views: MockTextureView[];
};

type MockSampler = {
	__type: "Sampler";
	descriptor: GPUSamplerDescriptor;
	label?: string;
};

export type MockComputePass = {
	setPipeline: ReturnType<typeof vi.fn>;
	setBindGroup: ReturnType<typeof vi.fn>;
	dispatchWorkgroups: ReturnType<typeof vi.fn>;
	end: ReturnType<typeof vi.fn>;
};

export type MockRenderPass = {
	setPipeline: ReturnType<typeof vi.fn>;
	setBindGroup: ReturnType<typeof vi.fn>;
	setVertexBuffer: ReturnType<typeof vi.fn>;
	draw: ReturnType<typeof vi.fn>;
	end: ReturnType<typeof vi.fn>;
};

export type MockPassRecord =
	| { type: "compute"; pass: MockComputePass }
	| { type: "render"; pass: MockRenderPass; descriptor: GPURenderPassDescriptor };

export type MockCommandEncoder = {
	beginComputePass: ReturnType<typeof vi.fn>;
	beginRenderPass: ReturnType<typeof vi.fn>;
	copyBufferToBuffer: ReturnType<typeof vi.fn>;
	finish: ReturnType<typeof vi.fn>;
	_passes: MockPassRecord[];
	_copyBufferToBufferCalls: unknown[][];
};

export type MockDevice = {
	createBuffer: ReturnType<typeof vi.fn>;
	createTexture: ReturnType<typeof vi.fn>;
	createSampler: ReturnType<typeof vi.fn>;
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
		writeTexture: ReturnType<typeof vi.fn>;
	};
	lost: Promise<GPUDeviceLostInfo>;
	_buffers: MockBuffer[];
	_textures: MockTexture[];
	_samplers: MockSampler[];
	_encoders: MockCommandEncoder[];
	_passHistory: MockPassRecord[];
	_lastEncoder: MockCommandEncoder | null;
	_lastComputePass: MockComputePass | null;
	_lastRenderPass: MockRenderPass | null;
	_lastRenderPassDescriptor: GPURenderPassDescriptor | null;
	_mapAsyncCalls: number;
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
	const textures: MockTexture[] = [];
	const samplers: MockSampler[] = [];
	const encoders: MockCommandEncoder[] = [];
	const passHistory: MockPassRecord[] = [];
	let lastComputePass: MockComputePass | null = null;
	let lastRenderPass: MockRenderPass | null = null;
	let lastRenderPassDescriptor: GPURenderPassDescriptor | null = null;
	let mapAsyncCalls = 0;

	const device: MockDevice = {
		_buffers: buffers,
		_textures: textures,
		_samplers: samplers,
		_encoders: encoders,
		_passHistory: passHistory,
		_lastEncoder: null,
		_lastComputePass: null,
		_lastRenderPass: null,
		_lastRenderPassDescriptor: null,
		_mapAsyncCalls: 0,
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
					mapAsyncCalls += 1;
					device._mapAsyncCalls = mapAsyncCalls;
					buffer._mapped = new ArrayBuffer(buffer.size);
				}),
			};
			buffers.push(buffer);
			return buffer;
		}),
		createTexture: vi.fn((desc: {
			size: GPUExtent3DStrict | number[];
			format: string;
			usage: number;
			dimension?: string;
			mipLevelCount?: number;
			sampleCount?: number;
			label?: string;
		}) => {
			const size = desc.size as { width?: number; height?: number; depthOrArrayLayers?: number } | number[];
			const width = Array.isArray(size) ? size[0] : (size.width ?? 1);
			const height = Array.isArray(size) ? (size[1] ?? 1) : (size.height ?? 1);
			const depthOrArrayLayers = Array.isArray(size)
				? (size[2] ?? 1)
				: (size.depthOrArrayLayers ?? 1);
			const texture: MockTexture = {
				width,
				height,
				depthOrArrayLayers,
				format: desc.format,
				usage: desc.usage,
				dimension: desc.dimension ?? "2d",
				mipLevelCount: desc.mipLevelCount ?? 1,
				sampleCount: desc.sampleCount ?? 1,
				label: desc.label,
				_view: undefined as unknown as MockTextureView,
				_views: [],
				createView: vi.fn((viewDesc?: GPUTextureViewDescriptor) => {
					const hasExplicitMipWindow =
						!!viewDesc
						&& (
							Object.prototype.hasOwnProperty.call(viewDesc, "mipLevelCount")
							|| Object.prototype.hasOwnProperty.call(viewDesc, "baseMipLevel")
						);
					const isStorageView =
						hasExplicitMipWindow
						&& (viewDesc!.mipLevelCount ?? 1) === 1
						&& (viewDesc!.baseMipLevel ?? 0) === 0;
					const view: MockTextureView = {
						__type: "TextureView",
						label: viewDesc?.label ?? desc.label,
						descriptor: viewDesc ? { ...viewDesc } : undefined,
						role: isStorageView ? "storage" : "sampled",
					};
					texture._views.push(view);
					// First view remains the canonical `_view` for existing tests.
					if (!texture._view) {
						texture._view = view;
					}
					return view;
				}),
				destroy: vi.fn(),
			};
			textures.push(texture);
			return texture;
		}),
		createSampler: vi.fn((desc: GPUSamplerDescriptor = {}) => {
			const sampler: MockSampler = {
				__type: "Sampler",
				descriptor: { ...desc },
				label: desc.label,
			};
			samplers.push(sampler);
			return sampler;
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
			const encoderPasses: MockPassRecord[] = [];
			const copyCalls: unknown[][] = [];
			const encoder: MockCommandEncoder = {
				_passes: encoderPasses,
				_copyBufferToBufferCalls: copyCalls,
				beginComputePass: vi.fn(() => {
					lastComputePass = {
						setPipeline: vi.fn(),
						setBindGroup: vi.fn(),
						dispatchWorkgroups: vi.fn(),
						end: vi.fn(),
					};
					device._lastComputePass = lastComputePass;
					const record: MockPassRecord = { type: "compute", pass: lastComputePass };
					encoderPasses.push(record);
					passHistory.push(record);
					return lastComputePass;
				}),
				beginRenderPass: vi.fn((descriptor: GPURenderPassDescriptor) => {
					lastRenderPassDescriptor = descriptor;
					device._lastRenderPassDescriptor = descriptor;
					lastRenderPass = {
						setPipeline: vi.fn(),
						setBindGroup: vi.fn(),
						setVertexBuffer: vi.fn(),
						draw: vi.fn(),
						end: vi.fn(),
					};
					device._lastRenderPass = lastRenderPass;
					const record: MockPassRecord = {
						type: "render",
						pass: lastRenderPass,
						descriptor,
					};
					encoderPasses.push(record);
					passHistory.push(record);
					return lastRenderPass;
				}),
				copyBufferToBuffer: vi.fn((...args: unknown[]) => {
					copyCalls.push(args);
				}),
				finish: vi.fn(() => ({ __type: "CommandBuffer" })),
			};
			encoders.push(encoder);
			device._lastEncoder = encoder;
			return encoder;
		}),
		queue: {
			submit: vi.fn(),
			writeBuffer: vi.fn(),
			writeTexture: vi.fn(),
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
