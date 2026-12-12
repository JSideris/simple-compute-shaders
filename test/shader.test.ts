import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
import ComputeShader from "../src/compute-shader";
import { setupShaderWithMockDevice, type MockDevice } from "./webgpu-mock";

describe("Shader", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("initializes the WebGPU adapter and device once", async () => {
		expect(Shader.isInitialized).toBe(true);
		expect(Shader.device).toBe(device);
		expect(Shader.presentationFormat).toBe("bgra8unorm");

		await Shader.initialize();
		expect(navigator.gpu.requestAdapter).toHaveBeenCalledTimes(1);
	});

	it("shares initialization until the device is ready", async () => {
		Shader.resetForTests();
		let resolveDevice!: (device: GPUDevice) => void;
		const requestDevice = vi.fn(() => new Promise<GPUDevice>((resolve) => { resolveDevice = resolve; }));
		vi.mocked(navigator.gpu.requestAdapter).mockResolvedValue({ requestDevice } as unknown as GPUAdapter);

		const first = Shader.initialize();
		const second = Shader.initialize();
		await vi.waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));
		expect(Shader.isInitialized).toBe(false);
		expect(first).toBe(second);
		resolveDevice(device as unknown as GPUDevice);
		await expect(Promise.all([first, second])).resolves.toEqual([device, device]);
		expect(Shader.isInitialized).toBe(true);
	});

	it("allows retrying after a device request fails", async () => {
		Shader.resetForTests();
		const requestDevice = vi.fn().mockRejectedValueOnce(new Error("request failed")).mockResolvedValue(device);
		vi.mocked(navigator.gpu.requestAdapter).mockResolvedValue({ requestDevice } as unknown as GPUAdapter);

		await expect(Shader.initialize()).rejects.toThrow("request failed");
		expect(Shader.isInitialized).toBe(false);
		await expect(Shader.initialize()).resolves.toBe(device);
		expect(requestDevice).toHaveBeenCalledTimes(2);
	});

	it("throws when constructing a shader before initialize", () => {
		Shader.resetForTests();
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1, 1],
					bindingLayouts: [],
				})
		).toThrow(/Call Shader\.initialize\(\)/);
	});

	it("rejects invalid built-in buffer names", () => {
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1],
					bindingLayouts: [],
					timeBufferName: "var",
				})
		).toThrow(/Invalid timeBufferName/);
	});

	it("rejects binding groups with missing buffer references", () => {
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1],
					bindingLayouts: [
						{
							default: [
								{
									type: "uniform",
									name: "u",
									binding: undefined as unknown as UniformBuffer,
								},
							],
						},
					],
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
				})
		).toThrow(/has no binding/);
	});

	it("rejects incompatible binding layouts across groups", () => {
		const a = new UniformBuffer({ dataType: "f32" });
		const b = new UniformBuffer({ dataType: "u32" });
		expect(
			() =>
				new ComputeShader({
					code: "@compute @workgroup_size(1) fn main() {}",
					workgroupCount: [1, 1],
					bindingLayouts: [
						{
							g1: [{ type: "uniform", name: "u", binding: a }],
							g2: [{ type: "uniform", name: "u", binding: b }],
						},
					],
					useTimeBuffer: false,
					useExecutionCountBuffer: false,
				})
		).toThrow(/baseType mismatch/);
	});

	it("generates struct array and host-shareable bool binding types", () => {
		const structs = new StorageBuffer({ dataType: "struct", structName: "Item", size: 2, fields: [{ name: "x", dataType: "f32" }] });
		const uniformStructs = new UniformBuffer({ dataType: "struct", structName: "Item", size: 3, fields: [{ name: "x", dataType: "f32" }] });
		expect(uniformStructs.sizeBytes).toBe(48);
		const flag = new UniformBuffer({ dataType: "bool" });
		const flags = new StorageBuffer({ dataType: "array<bool>", size: 2 });
		new ComputeShader({
			code: "struct Item { x: f32 }\n@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [{ default: [
				{ type: "storage", name: "values", binding: structs },
				{ type: "uniform", name: "items", binding: uniformStructs },
				{ type: "uniform", name: "flag", binding: flag },
				{ type: "storage", name: "flags", binding: flags },
			] }],
			useTimeBuffer: false, useExecutionCountBuffer: false,
		});
		const code = device.createShaderModule.mock.calls[0][0].code;
		expect(code).toContain("values: array<Item, 2>;");
		// Uniform arrays need an explicit 16-byte element stride via @size padding.
		expect(code).toContain("struct Item_scs_uniform");
		expect(code).toMatch(/@size\(12\)\s+_scs_pad\d*:\s*u32/);
		expect(code).toContain("var<uniform> items: array<Item_scs_uniform, 3>;");
		expect(code).toContain("flag: u32;");
		expect(code).toContain("flags: array<u32>;");
		expect(code).not.toContain(": bool");
		expect(code).not.toContain("values: Item;");
		expect(code).not.toContain("var<uniform> items: array<Item, 3>;");
	});

	it("injects binding prelude and obfuscated names into shader code", () => {
		const buffer = new UniformBuffer({ dataType: "f32" });
		new ComputeShader({
			code: [
				"//#!binding particles p_obf",
				"@compute @workgroup_size(1) fn main() {}",
			],
			workgroupCount: [1, 1, 1],
			bindingLayouts: [
				{
					default: [{ type: "uniform", name: "particles", binding: buffer }],
				},
			],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		const moduleCall = device.createShaderModule.mock.calls[0][0];
		expect(moduleCall.code).toContain("@group(0) @binding(0)");
		expect(moduleCall.code).toContain("p_obf");
		expect(moduleCall.code).not.toContain(" var<uniform> particles:");
	});

	it("aligns nested uniform companion structs and keeps declaration names consistent", () => {
		const buffer = new UniformBuffer({
			dataType: "struct",
			structName: "Outer",
			size: 2,
			fields: [
				{ name: "a", dataType: "f32" },
				{
					name: "inner",
					dataType: "struct",
					// unnamed nested struct — fallback name must match declaration and reference
					fields: [{ name: "x", dataType: "f32" }],
				},
			],
		});
		expect(buffer.sizeBytes).toBe(64); // two elements × 32-byte uniform stride

		const prelude = buffer.getWgslPrelude();
		expect(prelude).toContain("struct Outer_inner_scs_uniform");
		expect(prelude).toContain("struct Outer_scs_uniform");
		expect(prelude).toMatch(/@align\(16\)\s+inner:\s*Outer_inner_scs_uniform/);
		// Must not reference the short fallback name without the Outer_ prefix.
		expect(prelude).not.toMatch(/(?<!Outer_)inner_scs_uniform/);

		expect(buffer.getWgslBindingType()).toBe("array<Outer_scs_uniform, 2>");
	});

	it("honors explicit field offsets in uniform companion structs", () => {
		const buffer = new UniformBuffer({
			dataType: "struct",
			structName: "Spaced",
			size: 2,
			fields: [
				{ name: "x", dataType: "f32", offset: 16 },
				{ name: "y", dataType: "f32", offset: 32 },
			],
		});
		// Host: x@16 (size 4), y@32 (size 4), struct align 16 → size 48; ×2 = 96
		expect(buffer.sizeBytes).toBe(96);

		const prelude = buffer.getWgslPrelude();
		expect(prelude).toContain("struct Spaced_scs_uniform");
		// Leading pad so x starts at 16; gap pad so y starts at 32.
		expect(prelude).toMatch(/@size\(16\)\s+_scs_pad\d*:\s*u32/);
		expect(prelude).toMatch(/x:\s*f32/);
		expect(prelude).toMatch(/@size\(12\)\s+_scs_pad\d*:\s*u32/);
		expect(prelude).toMatch(/y:\s*f32/);
		expect(buffer.getWgslBindingType()).toBe("array<Spaced_scs_uniform, 2>");
	});

	it("emits a companion when member offsets differ even if total sizes match", () => {
		const buffer = new UniformBuffer({
			dataType: "struct",
			structName: "SameSize",
			fields: [
				{ name: "a", dataType: "f32" },
				{
					name: "nested",
					dataType: "struct",
					structName: "Tiny",
					fields: [{ name: "x", dataType: "f32" }],
				},
				{ name: "tail", dataType: "vec4<f32>", offset: 32 },
			],
		});
		// Storage and uniform both end at 48, but nested is @4 vs @16.
		expect(buffer.sizeBytes).toBe(48);
		const prelude = buffer.getWgslPrelude();
		expect(prelude).toContain("struct SameSize_scs_uniform");
		expect(prelude).toMatch(/@align\(16\)\s+nested:\s*Tiny_scs_uniform/);
		expect(prelude).toMatch(/tail:\s*vec4<f32>/);
		expect(buffer.getWgslBindingType()).toBe("SameSize_scs_uniform");
	});

	it("emits a companion when explicit offsets diverge from natural WGSL layout", () => {
		// Natural WGSL (no @offset): x@0, v@16, size 32.
		// Host uniform with offset:16: x@16, v@32, size 48 — but comparing two
		// offset-aware layouts both yield (16, 32) / size 48 and would skip the companion.
		const buffer = new UniformBuffer({
			dataType: "struct",
			structName: "OffsetOnly",
			fields: [
				{ name: "x", dataType: "f32", offset: 16 },
				{ name: "v", dataType: "vec4<f32>" },
			],
		});
		expect(buffer.sizeBytes).toBe(48);
		const prelude = buffer.getWgslPrelude();
		expect(prelude).toContain("struct OffsetOnly_scs_uniform");
		expect(prelude).toMatch(/@size\(16\)\s+_scs_pad\d*:\s*u32/);
		expect(prelude).toMatch(/x:\s*f32/);
		expect(prelude).toMatch(/v:\s*vec4<f32>/);
		expect(buffer.getWgslBindingType()).toBe("OffsetOnly_scs_uniform");
	});

	it("emits fixed-count 16-byte-strided types for uniform arrays", () => {
		const floats = new UniformBuffer({ dataType: "array<f32>", size: 3, canCopyDst: true });
		expect(floats.sizeBytes).toBe(48);
		expect(floats.getWgslBindingType()).toBe("array<f32_scs_uniform_elem, 3>");
		const floatPrelude = floats.getWgslPrelude();
		expect(floatPrelude).toContain("struct f32_scs_uniform_elem");
		expect(floatPrelude).toMatch(/@size\(16\)\s+value:\s*f32/);

		const vec2s = new UniformBuffer({ dataType: "array<vec2<f32>>", size: 2 });
		expect(vec2s.sizeBytes).toBe(32);
		expect(vec2s.getWgslBindingType()).toBe("array<vec2f32_scs_uniform_elem, 2>");

		const vec4s = new UniformBuffer({ dataType: "array<vec4<f32>>", size: 2 });
		expect(vec4s.sizeBytes).toBe(32);
		expect(vec4s.getWgslBindingType()).toBe("array<vec4<f32>, 2>");
		expect(vec4s.getWgslPrelude()).toBe("");

		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [{ default: [
				{ type: "uniform", name: "xs", binding: floats },
			] }],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		const code = device.createShaderModule.mock.calls[0][0].code;
		expect(code).toContain("var<uniform> xs: array<f32_scs_uniform_elem, 3>;");
		expect(code).not.toMatch(/var<uniform> xs: array<f32>/);
	});
});
