import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { ShaderTexture } from "../src/shader-texture";
import { ShaderSampler } from "../src/shader-sampler";
import { StorageBuffer } from "../src/shader-buffer";
import {
	createMockCanvas,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

/** Deep-freeze plain objects/arrays for immutability tests. Leaves class instances alone. */
function deepFreeze<T>(value: T): T {
	if (value === null || typeof value !== "object") return value;
	if (Object.isFrozen(value)) return value;

	if (Array.isArray(value)) {
		for (const item of value) deepFreeze(item);
		return Object.freeze(value);
	}

	if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
		return value;
	}
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) {
		return value;
	}

	for (const key of Reflect.ownKeys(value as object)) {
		const desc = Object.getOwnPropertyDescriptor(value as object, key);
		if (desc?.value && typeof desc.value === "object") {
			deepFreeze(desc.value);
		}
	}
	return Object.freeze(value);
}

describe("PER-1845: ShaderSampler", () => {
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

	describe("creation", () => {
		it("throws if Shader.initialize has not been called", () => {
			Shader.resetForTests();
			expect(() => new ShaderSampler({})).toThrow(
				/Call `Shader\.initialize\(\)` before creating samplers/
			);
		});

		it("creates a GPUSampler with default options", () => {
			const sampler = new ShaderSampler({});

			expect(device.createSampler).toHaveBeenCalledWith({});
			expect(sampler.sampler).toBe(device._samplers[0]);
			expect(sampler.getSamplerBindingType()).toBe("filtering");
			expect(sampler.getWgslBindingType()).toBe("sampler");
			expect(sampler.dataType).toBe("sampler");
		});

		it("passes custom filter/wrap/LOD/anisotropy options to createSampler", () => {
			const sampler = new ShaderSampler({
				addressModeU: "repeat",
				addressModeV: "mirror-repeat",
				addressModeW: "clamp-to-edge",
				magFilter: "linear",
				minFilter: "linear",
				mipmapFilter: "linear",
				lodMinClamp: 0.5,
				lodMaxClamp: 4,
				maxAnisotropy: 8,
				label: "albedo-sampler",
			});

			expect(device.createSampler).toHaveBeenCalledWith({
				addressModeU: "repeat",
				addressModeV: "mirror-repeat",
				addressModeW: "clamp-to-edge",
				magFilter: "linear",
				minFilter: "linear",
				mipmapFilter: "linear",
				lodMinClamp: 0.5,
				lodMaxClamp: 4,
				maxAnisotropy: 8,
				label: "albedo-sampler",
			});
			expect(sampler.label).toBe("albedo-sampler");
			expect(sampler.getSamplerBindingType()).toBe("filtering");
			expect(sampler.props).not.toBeNull();
		});

		it("creates comparison samplers when compare is set", () => {
			const sampler = new ShaderSampler({
				compare: "less",
				label: "shadow",
			});

			expect(device.createSampler).toHaveBeenCalledWith({
				compare: "less",
				label: "shadow",
			});
			expect(sampler.getSamplerBindingType()).toBe("comparison");
			expect(sampler.getWgslBindingType()).toBe("sampler_comparison");
			expect(sampler.dataType).toBe("sampler_comparison");
		});

		it("uses explicit bindingType non-filtering when filters are nearest", () => {
			const sampler = new ShaderSampler({
				magFilter: "nearest",
				minFilter: "nearest",
				mipmapFilter: "nearest",
				bindingType: "non-filtering",
			});

			expect(device.createSampler).toHaveBeenCalledWith({
				magFilter: "nearest",
				minFilter: "nearest",
				mipmapFilter: "nearest",
			});
			expect(sampler.getSamplerBindingType()).toBe("non-filtering");
			expect(sampler.getWgslBindingType()).toBe("sampler");
		});

		it("does not mutate frozen caller props", () => {
			const props = deepFreeze({
				magFilter: "linear" as const,
				minFilter: "linear" as const,
				mipmapFilter: "linear" as const,
				addressModeU: "repeat" as const,
				label: "frozen",
			});
			const before = structuredClone(props);

			const sampler = new ShaderSampler(props);

			expect(props).toEqual(before);
			expect(Object.isFrozen(props)).toBe(true);
			expect(sampler.props).not.toBe(props);
			expect(sampler.label).toBe("frozen");
		});

		it("skips onDeviceLost subscription when construction fails", () => {
			const listenersBefore = Shader.deviceLostListenerCountForTests();
			device.createSampler.mockImplementationOnce(() => {
				throw new Error("createSampler boom");
			});

			expect(() => new ShaderSampler({ label: "boom" })).toThrow(/createSampler boom/);
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);
		});

		it("does not destroy/dispose caller-owned gpuSampler on dispose", () => {
			const external = { __type: "ExternalSampler", label: "external" } as unknown as GPUSampler;
			const sampler = new ShaderSampler({
				gpuSampler: external,
				label: "wrapped",
			});

			expect(device.createSampler).not.toHaveBeenCalled();
			expect(sampler.sampler).toBe(external);

			sampler.dispose();
			expect(sampler.sampler).toBeNull();
		});
	});

	describe("validation", () => {
		it("rejects compare with filtering bindingType", () => {
			expect(() => new ShaderSampler({
				compare: "less",
				bindingType: "filtering",
			})).toThrow(/compare.*filtering|filtering.*compare/i);
		});

		it("rejects linear filters with non-filtering bindingType", () => {
			expect(() => new ShaderSampler({
				magFilter: "linear",
				bindingType: "non-filtering",
			})).toThrow(/non-filtering|linear/i);

			expect(() => new ShaderSampler({
				minFilter: "linear",
				bindingType: "non-filtering",
			})).toThrow(/non-filtering|linear/i);

			expect(() => new ShaderSampler({
				mipmapFilter: "linear",
				bindingType: "non-filtering",
			})).toThrow(/non-filtering|linear/i);
		});

		it("rejects lodMinClamp < 0", () => {
			expect(() => new ShaderSampler({
				lodMinClamp: -0.1,
			})).toThrow(/lodMinClamp/i);
		});

		it("rejects lodMinClamp > lodMaxClamp", () => {
			expect(() => new ShaderSampler({
				lodMinClamp: 3,
				lodMaxClamp: 1,
			})).toThrow(/lodMinClamp|lodMaxClamp/i);
		});

		it("rejects an invalid LOD range when either bound is omitted", () => {
			expect(() => new ShaderSampler({ lodMinClamp: 33 })).toThrow(/lodMinClamp|lodMaxClamp/i);
			expect(() => new ShaderSampler({ lodMaxClamp: -1 })).toThrow(/lodMinClamp|lodMaxClamp/i);
		});

		it("rejects maxAnisotropy < 1", () => {
			expect(() => new ShaderSampler({
				maxAnisotropy: 0,
			})).toThrow(/maxAnisotropy/i);
		});

		it("rejects maxAnisotropy > 1 without linear filters", () => {
			expect(() => new ShaderSampler({
				maxAnisotropy: 4,
				magFilter: "nearest",
				minFilter: "nearest",
				mipmapFilter: "nearest",
			})).toThrow(/maxAnisotropy|linear/i);

			expect(() => new ShaderSampler({
				maxAnisotropy: 2,
			})).toThrow(/maxAnisotropy|linear/i);
		});

		it("rejects comparison bindingType without compare", () => {
			expect(() => new ShaderSampler({
				bindingType: "comparison",
			})).toThrow(/compare/i);
		});

		it("rejects compare with non-filtering bindingType", () => {
			expect(() => new ShaderSampler({
				compare: "greater",
				bindingType: "non-filtering",
			})).toThrow(/compare|non-filtering|comparison/i);
		});
	});

	describe("WGSL declarations", () => {
		it("emits bare var sampler declarations", () => {
			const sampler = new ShaderSampler({ label: "mySampler" });
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "mySampler",
						binding: sampler,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(
				/@group\(0\) @binding\(0\) var mySampler: sampler;/
			);
			expect(module.code).not.toMatch(/var<storage/);
			expect(module.code).not.toMatch(/var<uniform/);
		});

		it("emits sampler_comparison declarations for comparison samplers", () => {
			const sampler = new ShaderSampler({
				compare: "less-equal",
				label: "shadowSampler",
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "shadowSampler",
						binding: sampler,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(
				/@group\(0\) @binding\(0\) var shadowSampler: sampler_comparison;/
			);
		});

		it("honors explicit dataType sampler_comparison with compare", () => {
			const sampler = new ShaderSampler({
				dataType: "sampler_comparison",
				compare: "greater",
			});
			expect(sampler.getWgslBindingType()).toBe("sampler_comparison");
			expect(sampler.getSamplerBindingType()).toBe("comparison");
		});
	});

	describe("bind group layout and bind groups", () => {
		it("uses sampler layout entries and GPUSampler resources in ComputeShader", () => {
			const sampler = new ShaderSampler({
				magFilter: "linear",
				minFilter: "linear",
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "samp",
						binding: sampler,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const layoutDesc = device.createBindGroupLayout.mock.calls[0][0] as {
				entries: GPUBindGroupLayoutEntry[];
			};
			expect(layoutDesc.entries[0]).toEqual(expect.objectContaining({
				binding: 0,
				sampler: { type: "filtering" },
			}));
			expect(layoutDesc.entries[0].buffer).toBeUndefined();
			expect(layoutDesc.entries[0].texture).toBeUndefined();
			expect(layoutDesc.entries[0].storageTexture).toBeUndefined();

			const bindDesc = device.createBindGroup.mock.calls[0][0] as {
				entries: GPUBindGroupEntry[];
			};
			expect(bindDesc.entries[0].resource).toBe(sampler.sampler);
			expect(bindDesc.entries[0].resource).not.toEqual(
				expect.objectContaining({ buffer: expect.anything() })
			);
		});

		it("uses non-filtering and comparison sampler layout types", () => {
			const nonFiltering = new ShaderSampler({
				bindingType: "non-filtering",
				magFilter: "nearest",
				minFilter: "nearest",
				mipmapFilter: "nearest",
			});
			const comparison = new ShaderSampler({ compare: "less" });

			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "var", name: "nf", binding: nonFiltering },
						{ type: "var", name: "cmp", binding: comparison },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const layoutDesc = device.createBindGroupLayout.mock.calls[0][0] as {
				entries: GPUBindGroupLayoutEntry[];
			};
			expect(layoutDesc.entries[0].sampler).toEqual({ type: "non-filtering" });
			expect(layoutDesc.entries[1].sampler).toEqual({ type: "comparison" });
		});

		it("binds ShaderSampler alongside ShaderTexture, ShaderBuffer, and built-ins", () => {
			const tex = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
			});
			const sampler = new ShaderSampler({ magFilter: "linear", minFilter: "linear" });
			const buffer = new StorageBuffer({ dataType: "f32", canCopyDst: true });

			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: tex },
						{ type: "var", name: "samp", binding: sampler },
						{ type: "storage", name: "out_buf", binding: buffer },
					],
				}],
				useTimeBuffer: true,
				useExecutionCountBuffer: true,
			});

			const layoutDesc = device.createBindGroupLayout.mock.calls[0][0] as {
				entries: GPUBindGroupLayoutEntry[];
			};
			expect(layoutDesc.entries[0].texture).toBeTruthy();
			expect(layoutDesc.entries[1].sampler).toEqual({ type: "filtering" });
			expect(layoutDesc.entries[2].buffer).toEqual({ type: "storage" });

			const bindDesc = device.createBindGroup.mock.calls[0][0] as {
				entries: GPUBindGroupEntry[];
			};
			expect(bindDesc.entries[0].resource).toBe(tex.view);
			expect(bindDesc.entries[1].resource).toBe(sampler.sampler);
			expect(bindDesc.entries[2].resource).toEqual(
				expect.objectContaining({ buffer: buffer.buffer })
			);

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(/var src: texture_2d<f32>;/);
			expect(module.code).toMatch(/var samp: sampler;/);
			expect(module.code).toMatch(/var<storage, read_write> out_buf:/);
		});

		it("uses sampler layout entries in RenderShader2d", () => {
			const sampler = new ShaderSampler({
				addressModeU: "repeat",
				magFilter: "linear",
				minFilter: "linear",
			});
			const canvas = createMockCanvas();
			new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "mySampler",
						binding: sampler,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
				sizeBufferStyle: "none",
			});

			const layoutDesc = device.createBindGroupLayout.mock.calls[0][0] as {
				entries: GPUBindGroupLayoutEntry[];
			};
			expect(layoutDesc.entries[0]).toEqual(expect.objectContaining({
				binding: 0,
				sampler: { type: "filtering" },
			}));
			expect(layoutDesc.entries[0].buffer).toBeUndefined();

			const bindDesc = device.createBindGroup.mock.calls[0][0] as {
				entries: GPUBindGroupEntry[];
			};
			expect(bindDesc.entries[0].resource).toBe(sampler.sampler);

			const moduleCalls = device.createShaderModule.mock.calls.map(
				(call) => (call[0] as { code: string }).code
			);
			expect(moduleCalls.some((code) =>
				/@group\(0\) @binding\(0\) var mySampler: sampler;/.test(code)
			)).toBe(true);
		});
	});

	describe("dispose / destroy / device-lost", () => {
		it("clears the sampler, is idempotent, and unsubscribes from onDeviceLost", () => {
			const listenersBefore = Shader.deviceLostListenerCountForTests();
			const sampler = new ShaderSampler({ label: "dispose-me" });
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore + 1);
			const gpu = sampler.sampler;

			sampler.dispose();
			expect(sampler.sampler).toBeNull();
			expect(gpu).toBeTruthy();
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);

			expect(() => sampler.dispose()).not.toThrow();
			expect(() => sampler.destroy()).not.toThrow();
			expect(sampler.sampler).toBeNull();
		});

		it("Shader.dispose does not dispose caller-owned ShaderSampler bindings", () => {
			const sampler = new ShaderSampler({});
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "samp",
						binding: sampler,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			shader.dispose();
			expect(sampler.sampler).not.toBeNull();
		});

		it("marks the sampler unusable after dispose and device loss", async () => {
			const sampler = new ShaderSampler({});
			sampler.dispose();
			expect(() => sampler.getBindGroupResource()).toThrow(/disposed/i);

			Shader.resetForTests();
			let resolveLost!: (info: GPUDeviceLostInfo) => void;
			const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
				resolveLost = resolve;
			});
			const lostDevice = { ...device, lost } as unknown as MockDevice;
			Object.defineProperty(globalThis, "navigator", {
				value: {
					gpu: {
						getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
						requestAdapter: vi.fn(async () => ({
							requestDevice: vi.fn(async () => lostDevice),
						})),
					},
				},
				configurable: true,
				writable: true,
			});
			await Shader.initialize();

			const live = new ShaderSampler({});
			resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
			await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

			expect(() => live.getBindGroupResource()).toThrow(/device was lost/i);
		});
	});
});
