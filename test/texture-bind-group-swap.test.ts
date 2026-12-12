import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { ShaderTexture } from "../src/shader-texture";
import { PingPongTexturePair } from "../src/ping-pong-texture-pair";
import { ShaderSampler } from "../src/shader-sampler";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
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

function dualUsageTexture(label: string, mipLevelCount = 2): ShaderTexture {
	return new ShaderTexture({
		dataType: "texture_2d<f32>",
		format: "rgba8unorm",
		width: 8,
		height: 8,
		mipLevelCount,
		label,
		storageAccess: "write",
	});
}

function createPingPongCompute(texA: ShaderTexture, texB: ShaderTexture): ComputeShader {
	return new ComputeShader({
		code: "@compute @workgroup_size(1) fn main() {}",
		workgroupCount: [1, 1, 1],
		bindingLayouts: [{
			default: [
				{ type: "var", name: "src", binding: texA },
				{ type: "write-only-texture", name: "dst", binding: texB },
			],
		}],
		useTimeBuffer: false,
		useExecutionCountBuffer: false,
		label: "ping-pong-compute",
	});
}

function bindGroupEntries(device: MockDevice, callIndex = 0): GPUBindGroupEntry[] {
	const desc = device.createBindGroup.mock.calls[callIndex][0] as {
		entries: GPUBindGroupEntry[];
	};
	return desc.entries;
}

describe("PER-1846: texture bind-group swapping and ping-pong", () => {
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

	describe("dual-usage ShaderTexture", () => {
		it("creates TEXTURE_BINDING | STORAGE_BINDING when storageAccess is set on a sampled texture", () => {
			const tex = dualUsageTexture("dual-a");
			const created = device._textures[0];
			expect(created.usage & GPUTextureUsage.TEXTURE_BINDING).toBeTruthy();
			expect(created.usage & GPUTextureUsage.STORAGE_BINDING).toBeTruthy();
			expect(tex.supportsSampledBinding()).toBe(true);
			expect(tex.supportsStorageBinding()).toBe(true);
			expect(tex.getStorageAccess()).toBe("write-only");
		});

		it("creates dual usage when sampledAs is set on a storage texture", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
				mipLevelCount: 2,
				sampledAs: "texture_2d<f32>",
				label: "dual-storage-primary",
			});
			const created = device._textures[0];
			expect(created.usage & GPUTextureUsage.TEXTURE_BINDING).toBeTruthy();
			expect(created.usage & GPUTextureUsage.STORAGE_BINDING).toBeTruthy();
			expect(tex.supportsSampledBinding()).toBe(true);
			expect(tex.supportsStorageBinding()).toBe(true);
		});

		it("exposes distinct sampled and storage views (storage is 1-mip)", () => {
			const tex = dualUsageTexture("dual-views", 3);
			expect(tex.view).toBeTruthy();
			expect(tex.sampledView).toBeTruthy();
			expect(tex.storageView).toBeTruthy();
			expect(tex.sampledView).not.toBe(tex.storageView);

			const createView = (tex.texture as { createView: ReturnType<typeof vi.fn> }).createView;
			expect(createView).toHaveBeenCalledWith(
				expect.objectContaining({
					baseMipLevel: 0,
					mipLevelCount: 1,
				})
			);
			expect(createView).toHaveBeenCalledWith(
				expect.not.objectContaining({
					mipLevelCount: 1,
				})
			);
		});

		it("selects the correct view for sampled vs storage bind-group resources", () => {
			const tex = dualUsageTexture("dual-resource");
			expect(tex.getBindGroupResource("sampled")).toBe(tex.sampledView);
			expect(tex.getBindGroupResource("storage")).toBe(tex.storageView);
			expect(tex.getBindGroupResource("sampled")).not.toBe(
				tex.getBindGroupResource("storage")
			);
		});

		it("does not mutate frozen dual-usage caller props", () => {
			const props = deepFreeze({
				dataType: "texture_2d<f32>" as const,
				format: "rgba8unorm" as GPUTextureFormat,
				width: 4,
				height: 4,
				storageAccess: "write" as const,
				label: "frozen-dual",
			});
			const before = structuredClone(props);
			const tex = new ShaderTexture(props);
			expect(props).toEqual(before);
			expect(Object.isFrozen(props)).toBe(true);
			expect(tex.props).not.toBe(props);
			expect(tex.supportsStorageBinding()).toBe(true);
		});
	});

	describe("slot-aware layouts and named-group ping-pong", () => {
		it("builds layout entries from BindingDef slot types, not resource primary kind", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					group1: [
						{ type: "var", name: "src", binding: a },
						{ type: "write-only-texture", name: "dst", binding: b },
					],
					group2: [
						{ type: "var", name: "src", binding: b },
						{ type: "write-only-texture", name: "dst", binding: a },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const layoutDesc = device.createBindGroupLayout.mock.calls[0][0] as {
				entries: GPUBindGroupLayoutEntry[];
			};
			expect(layoutDesc.entries[0].texture).toEqual(
				expect.objectContaining({ sampleType: "float", viewDimension: "2d" })
			);
			expect(layoutDesc.entries[0].storageTexture).toBeUndefined();
			expect(layoutDesc.entries[1].storageTexture).toEqual(
				expect.objectContaining({
					access: "write-only",
					format: "rgba8unorm",
					viewDimension: "2d",
				})
			);
			expect(layoutDesc.entries[1].texture).toBeUndefined();
		});

		it("named bind groups bind sampled vs storage views for dual-usage textures", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					group1: [
						{ type: "var", name: "src", binding: a },
						{ type: "write-only-texture", name: "dst", binding: b },
					],
					group2: [
						{ type: "var", name: "src", binding: b },
						{ type: "write-only-texture", name: "dst", binding: a },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const group1 = bindGroupEntries(device, 0);
			const group2 = bindGroupEntries(device, 1);
			expect(group1[0].resource).toBe(a.sampledView);
			expect(group1[1].resource).toBe(b.storageView);
			expect(group2[0].resource).toBe(b.sampledView);
			expect(group2[1].resource).toBe(a.storageView);
		});

		it("alternates named groups across dispatches without recreating pipelines/modules", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					group1: [
						{ type: "var", name: "src", binding: a },
						{ type: "write-only-texture", name: "dst", binding: b },
					],
					group2: [
						{ type: "var", name: "src", binding: b },
						{ type: "write-only-texture", name: "dst", binding: a },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const modulesBefore = device.createShaderModule.mock.calls.length;
			const pipelinesBefore = device.createComputePipeline.mock.calls.length;
			const bindGroupsBefore = device.createBindGroup.mock.calls.length;

			shader.dispatch({ bindGroups: { 0: "group1" } });
			const group1 = device._lastComputePass!.setBindGroup.mock.calls[0][1];

			shader.dispatch({ bindGroups: { 0: "group2" } });
			const group2 = device._lastComputePass!.setBindGroup.mock.calls[0][1];

			shader.dispatch({ bindGroups: { 0: "group1" } });
			const group1Again = device._lastComputePass!.setBindGroup.mock.calls[0][1];

			expect(group1).not.toBe(group2);
			expect(group1Again).toBe(group1);
			expect(device.createShaderModule.mock.calls.length).toBe(modulesBefore);
			expect(device.createComputePipeline.mock.calls.length).toBe(pipelinesBefore);
			expect(device.createBindGroup.mock.calls.length).toBe(bindGroupsBefore);
		});
	});

	describe("setBinding / swapBindings", () => {
		it("setBinding rebuilds bind groups without recreating pipelines or shader modules", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const c = dualUsageTexture("C");
			const shader = createPingPongCompute(a, b);

			const modulesBefore = device.createShaderModule.mock.calls.length;
			const pipelinesBefore = device.createComputePipeline.mock.calls.length;
			const layoutsBefore = device.createBindGroupLayout.mock.calls.length;
			const bindGroupsBefore = device.createBindGroup.mock.calls.length;

			shader.setBinding("dst", c);

			expect(device.createShaderModule.mock.calls.length).toBe(modulesBefore);
			expect(device.createComputePipeline.mock.calls.length).toBe(pipelinesBefore);
			expect(device.createBindGroupLayout.mock.calls.length).toBe(layoutsBefore);
			expect(device.createBindGroup.mock.calls.length).toBeGreaterThan(bindGroupsBefore);

			const latest = bindGroupEntries(device, device.createBindGroup.mock.calls.length - 1);
			expect(latest[0].resource).toBe(a.sampledView);
			expect(latest[1].resource).toBe(c.storageView);
		});

		it("swapBindings alternates A/B across compute passes with correct views", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);

			const modulesBefore = device.createShaderModule.mock.calls.length;
			const pipelinesBefore = device.createComputePipeline.mock.calls.length;

			shader.dispatch();
			let entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(a.sampledView);
			expect(entries[1].resource).toBe(b.storageView);

			shader.swapBindings("src", "dst");
			shader.dispatch();
			entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(b.sampledView);
			expect(entries[1].resource).toBe(a.storageView);

			shader.swapBindings("src", "dst");
			shader.dispatch();
			entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(a.sampledView);
			expect(entries[1].resource).toBe(b.storageView);

			expect(device.createShaderModule.mock.calls.length).toBe(modulesBefore);
			expect(device.createComputePipeline.mock.calls.length).toBe(pipelinesBefore);
		});

		it("swapBindings works on RenderShader2d", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const canvas = createMockCanvas();
			const shader = new RenderShader2d({
				canvas,
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: a },
						{ type: "write-only-texture", name: "dst", binding: b },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
				sizeBufferStyle: "none",
			});

			const pipelinesBefore = device.createRenderPipeline.mock.calls.length;
			const modulesBefore = device.createShaderModule.mock.calls.length;

			shader.pass();
			let entries = (
				device._lastRenderPass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(a.sampledView);
			expect(entries[1].resource).toBe(b.storageView);

			shader.swapBindings("src", "dst");
			shader.pass();
			entries = (
				device._lastRenderPass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(b.sampledView);
			expect(entries[1].resource).toBe(a.storageView);

			expect(device.createRenderPipeline.mock.calls.length).toBe(pipelinesBefore);
			expect(device.createShaderModule.mock.calls.length).toBe(modulesBefore);
		});
	});

	describe("PingPongTexturePair", () => {
		it("creates a dual-usage pair and bind()/swapAndBind() update shader slots", () => {
			const pair = new PingPongTexturePair({
				format: "rgba8unorm",
				width: 8,
				height: 8,
				storageAccess: "write",
				sampledAs: "texture_2d<f32>",
				label: "pp",
			});
			expect(pair.a.supportsSampledBinding()).toBe(true);
			expect(pair.a.supportsStorageBinding()).toBe(true);
			expect(pair.read).toBe(pair.a);
			expect(pair.write).toBe(pair.b);

			const shader = createPingPongCompute(pair.read, pair.write);
			const modulesBefore = device.createShaderModule.mock.calls.length;

			pair.swapAndBind(shader, "src", "dst");
			expect(pair.read).toBe(pair.b);
			expect(pair.write).toBe(pair.a);

			shader.dispatch();
			const entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as { desc: { entries: GPUBindGroupEntry[] } }
			).desc.entries;
			expect(entries[0].resource).toBe(pair.b.sampledView);
			expect(entries[1].resource).toBe(pair.a.storageView);
			expect(device.createShaderModule.mock.calls.length).toBe(modulesBefore);
		});

		it("does not mutate frozen PingPongTexturePair props", () => {
			const props = deepFreeze({
				format: "rgba8unorm" as GPUTextureFormat,
				width: 4,
				height: 4,
				storageAccess: "write" as const,
				sampledAs: "texture_2d<f32>" as const,
				label: "frozen-pair",
			});
			const before = structuredClone(props);
			const pair = new PingPongTexturePair(props);
			expect(props).toEqual(before);
			expect(Object.isFrozen(props)).toBe(true);
			expect(pair.props).not.toBe(props);
		});
	});

	describe("validation", () => {
		it("rejects unknown binding names", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);
			expect(() => shader.setBinding("nope", dualUsageTexture("C"))).toThrow(/unknown binding/i);
			expect(() => shader.swapBindings("src", "missing")).toThrow(/unknown binding/i);
		});

		it("rejects disposed textures", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const c = dualUsageTexture("C");
			const shader = createPingPongCompute(a, b);
			c.dispose();
			expect(() => shader.setBinding("dst", c)).toThrow(/disposed/i);
		});

		it("rejects textures missing required usage flags for the target slot", () => {
			const sampledOnly = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
			});
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);
			expect(() => shader.setBinding("dst", sampledOnly)).toThrow(/STORAGE_BINDING|storage/i);
		});

		it("rejects incompatible resource kinds", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);
			const buffer = new StorageBuffer({ dataType: "array<f32>", size: 4 });
			expect(() => shader.setBinding("src", buffer as never)).toThrow(/incompatible|texture/i);
		});

		it("rejects setBinding / swapBindings after dispose", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);
			shader.dispose();
			expect(() => shader.setBinding("src", a)).toThrow(/disposed/i);
			expect(() => shader.swapBindings("src", "dst")).toThrow(/disposed/i);
		});
	});

	describe("device-lost and dispose safety", () => {
		it("setBinding fails after device loss and does not recreate pipelines", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const c = dualUsageTexture("C");
			const shader = createPingPongCompute(a, b);
			const pipelinesBefore = device.createComputePipeline.mock.calls.length;

			Shader.resetForTests();

			expect(() => shader.setBinding("dst", c)).toThrow(/device was lost/i);
			expect(device.createComputePipeline.mock.calls.length).toBe(pipelinesBefore);
		});

		it("dispose clears bind-group cache and leaves caller textures alone", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);
			expect(shader._bindGroupsByLayout.length).toBeGreaterThan(0);

			shader.dispose();
			expect(shader._bindGroupsByLayout).toEqual([]);
			expect(a.texture).toBeTruthy();
			expect(b.texture).toBeTruthy();
			a.dispose();
			b.dispose();
			expect(a.texture).toBeNull();
			expect(b.texture).toBeNull();
		});
	});

	describe("PR review fixes (BindingDef ownership + slot validation)", () => {
		it("clones BindingDef objects so setBinding does not mutate shared/frozen caller defs", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const c = dualUsageTexture("C");
			const srcDef = { type: "var" as const, name: "src", binding: a };
			const dstDef = { type: "write-only-texture" as const, name: "dst", binding: b };
			const props = deepFreeze({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1] as [number, number, number],
				bindingLayouts: [{
					default: [srcDef, dstDef],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const first = new ComputeShader(props);
			const second = new ComputeShader(props);

			expect(() => first.setBinding("src", c)).not.toThrow();

			expect(srcDef.binding).toBe(a);
			expect(first.props.bindingLayouts[0].default[0].binding).toBe(c);
			expect(second.props.bindingLayouts[0].default[0].binding).toBe(a);
			expect(first.props.bindingLayouts[0].default[0]).not.toBe(srcDef);
			expect(second.props.bindingLayouts[0].default[0]).not.toBe(
				first.props.bindingLayouts[0].default[0]
			);

			second.dispatch();
			const entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as {
					desc: { entries: GPUBindGroupEntry[] };
				}
			).desc.entries;
			expect(entries[0].resource).toBe(a.sampledView);
		});

		it("rejects view-dimension / sample-type / multisample mismatches on setBinding", () => {
			const a = dualUsageTexture("A");
			const b = dualUsageTexture("B");
			const shader = createPingPongCompute(a, b);

			const arrayTex = new ShaderTexture({
				dataType: "texture_2d_array<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				depthOrArrayLayers: 2,
				storageAccess: "write",
				label: "array",
			});
			expect(() => shader.setBinding("src", arrayTex)).toThrow(/view dimension|dimension/i);

			const sintTex = new ShaderTexture({
				dataType: "texture_2d<i32>",
				format: "rgba8sint",
				width: 8,
				height: 8,
				storageAccess: "write",
				label: "sint",
			});
			expect(() => shader.setBinding("src", sintTex)).toThrow(/sample type|baseType/i);

			const msaa = new ShaderTexture({
				dataType: "texture_multisampled_2d<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				sampleCount: 4,
				label: "msaa",
			});
			expect(() => shader.setBinding("src", msaa)).toThrow(/multisample/i);
		});

		it("rejects assigning a texture into a sampler slot", () => {
			const tex = dualUsageTexture("tex");
			const sampler = new ShaderSampler({});
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: tex },
						{ type: "var", name: "samp", binding: sampler },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.setBinding("samp", dualUsageTexture("other"))).toThrow(
				/sampler|incompatible/i
			);
		});

		it("rejects caller-owned textures that lack STORAGE_BINDING despite storageAccess", () => {
			const externalView = { __type: "ExternalView" };
			const external = {
				usage: GPUTextureUsage.TEXTURE_BINDING,
				createView: vi.fn(() => externalView),
				destroy: vi.fn(),
			} as unknown as GPUTexture;

			expect(() => new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
				storageAccess: "write",
				gpuTexture: external,
				label: "caller-sampled-only",
			})).toThrow(/STORAGE_BINDING|usage/i);

			const sampledOnlyExternal = {
				usage: GPUTextureUsage.TEXTURE_BINDING,
				createView: vi.fn(() => ({ __type: "ExternalView2" })),
				destroy: vi.fn(),
			} as unknown as GPUTexture;
			const wrapped = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
				gpuTexture: sampledOnlyExternal,
				label: "caller-sampled",
			});
			expect(() => wrapped.assertCompatibleWithRole("storage")).toThrow(/STORAGE_BINDING|usage/i);
		});

		it("rejects replacing a storage buffer slot with a uniform buffer lacking STORAGE usage", () => {
			const storage = new StorageBuffer({ dataType: "f32", canCopyDst: true });
			const uniform = new UniformBuffer({ dataType: "f32", canCopyDst: true });
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "storage", name: "data", binding: storage }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			expect(() => shader.setBinding("data", uniform)).toThrow(/STORAGE|usage/i);
			expect(shader.props.bindingLayouts[0].default[0].binding).toBe(storage);

			shader.dispatch();
			const entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as {
					desc: { entries: GPUBindGroupEntry[] };
				}
			).desc.entries;
			expect((entries[0].resource as GPUBufferBinding).buffer).toBe(storage.buffer);
		});

		it("rejects replacing a uniform buffer slot with a storage buffer lacking UNIFORM usage", () => {
			const uniform = new UniformBuffer({ dataType: "f32", canCopyDst: true });
			const storage = new StorageBuffer({ dataType: "f32", canCopyDst: true });
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "uniform", name: "params", binding: uniform }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			expect(() => shader.setBinding("params", storage)).toThrow(/UNIFORM|usage/i);
			expect(shader.props.bindingLayouts[0].default[0].binding).toBe(uniform);

			shader.dispatch();
			const entries = (
				device._lastComputePass!.setBindGroup.mock.calls[0][1] as {
					desc: { entries: GPUBindGroupEntry[] };
				}
			).desc.entries;
			expect((entries[0].resource as GPUBufferBinding).buffer).toBe(uniform.buffer);
		});

		it("accepts replacing a buffer slot with a compatible buffer that has the required usage", () => {
			const storageA = new StorageBuffer({ dataType: "f32", canCopyDst: true });
			const storageB = new StorageBuffer({ dataType: "f32", canCopyDst: true });
			const uniformA = new UniformBuffer({ dataType: "f32", canCopyDst: true });
			const uniformB = new UniformBuffer({ dataType: "f32", canCopyDst: true });

			const storageShader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "read-only-storage", name: "data", binding: storageA }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => storageShader.setBinding("data", storageB)).not.toThrow();
			expect(storageShader.props.bindingLayouts[0].default[0].binding).toBe(storageB);

			const uniformShader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "uniform", name: "params", binding: uniformA }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => uniformShader.setBinding("params", uniformB)).not.toThrow();
			expect(uniformShader.props.bindingLayouts[0].default[0].binding).toBe(uniformB);
		});
	});
});
