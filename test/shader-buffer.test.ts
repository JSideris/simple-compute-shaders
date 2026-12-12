import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
import { setupShaderWithMockDevice, type MockDevice } from "./webgpu-mock";

describe("ShaderBuffer", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	it("throws if Shader.initialize has not been called", () => {
		Shader.resetForTests();
		expect(() => new UniformBuffer({ dataType: "f32" })).toThrow(
			/Call `Shader\.initialize\(\)` before creating buffers/
		);
	});

	it("creates a uniform buffer with the expected byte size for primitives", () => {
		const buffer = new UniformBuffer({ dataType: "f32", canCopyDst: true });
		expect(buffer.sizeBytes).toBe(4);
		expect(buffer.baseType).toBe("float");
		expect(device.createBuffer).toHaveBeenCalledWith(
			expect.objectContaining({
				size: 4,
				usage: expect.any(Number),
			})
		);
	});

	it("sizes vec and array buffers correctly", () => {
		const vec = new UniformBuffer({ dataType: "vec4<f32>" });
		expect(vec.sizeBytes).toBe(16);

		const arr = new StorageBuffer({ dataType: "array<f32>", size: 10 });
		expect(arr.sizeBytes).toBe(40);
		expect(arr.sizeElements).toBe(10);
	});

	it("sizes struct buffers with WGSL alignment rules", () => {
		const compact = new UniformBuffer({
			dataType: "struct",
			structName: "Particle",
			fields: [
				{ name: "pos", dataType: "vec3<f32>" },
				{ name: "mass", dataType: "f32" },
			],
		});
		// vec3 size 12 + f32 at offset 12 = 16, rounded to struct align 16
		expect(compact.sizeBytes).toBe(16);
		expect(compact.baseType).toBe("float");
		expect(compact.structName).toBe("Particle");

		const twoVec3 = new UniformBuffer({
			dataType: "struct",
			structName: "Pair",
			fields: [
				{ name: "a", dataType: "vec3<f32>" },
				{ name: "b", dataType: "vec3<f32>" },
			],
		});
		// second vec3 snaps to offset 16, ends at 28, rounded to 32
		expect(twoVec3.sizeBytes).toBe(32);
	});

	it("writes via queue.writeBuffer when canCopyDst is set", () => {
		const buffer = new UniformBuffer({ dataType: "f32", canCopyDst: true });
		const data = new Float32Array([1.25]);
		buffer.write(data);
		expect(device.queue.writeBuffer).toHaveBeenCalledWith(
			buffer.buffer,
			0,
			data
		);
	});

	it("rejects writes when canCopyDst is false", () => {
		const buffer = new UniformBuffer({ dataType: "f32" });
		expect(() => buffer.write(new Float32Array([1]))).toThrow(/not writable/);
	});

	it("rejects reads when canCopySrc is false", async () => {
		const buffer = new UniformBuffer({ dataType: "f32" });
		await expect(buffer.read()).rejects.toThrow(/not readable/);
	});

	it("reads a partial buffer from the requested element", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 3, canCopySrc: true });
		const read = buffer.read(1, 1);
		const staging = device._buffers[1];
		const encoder = device.createCommandEncoder.mock.results[0].value;
		expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(buffer.buffer, 4, staging, 0, 4);
		new Float32Array(staging._mapped!)[0] = 2.5;
		await expect(read).resolves.toEqual(new Float32Array([2.5]));
	});

	it("defaults omitted count to remaining elements after offset", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 3, canCopySrc: true });
		const read = buffer.read(1);
		const staging = device._buffers[1];
		const encoder = device.createCommandEncoder.mock.results[0].value;

		// Remaining 2 f32s: 8 bytes from byte offset 4 into staging at 0
		expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(buffer.buffer, 4, staging, 0, 8);
		expect(staging.size).toBe(8);
		new Float32Array(staging._mapped!)[0] = 2;
		new Float32Array(staging._mapped!)[1] = 3;
		await expect(read).resolves.toEqual(new Float32Array([2, 3]));
	});

	it("read(0) without count copies the full buffer", async () => {
		const buffer = new StorageBuffer({ dataType: "array<u32>", size: 3, canCopySrc: true });
		const read = buffer.read(0);
		const staging = device._buffers[1];
		const encoder = device.createCommandEncoder.mock.results[0].value;

		expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(buffer.buffer, 0, staging, 0, 12);
		new Uint32Array(staging._mapped!).set([7, 8, 9]);
		await expect(read).resolves.toEqual(new Uint32Array([7, 8, 9]));
	});

	it("read at end of buffer returns an empty typed array without copying past the end", async () => {
		const buffer = new StorageBuffer({ dataType: "array<f32>", size: 3, canCopySrc: true });
		const values = await buffer.read(3);
		expect(values).toEqual(new Float32Array([]));
		expect(device.createCommandEncoder).not.toHaveBeenCalled();
	});

	it("initializes mapped buffers from initialValue", () => {
		const buffer = new UniformBuffer({
			dataType: "f32",
			initialValue: [3.5],
		});
		const created = device._buffers[0];
		expect(created.getMappedRange).toHaveBeenCalled();
		expect(created.unmap).toHaveBeenCalled();
		expect(buffer.baseType).toBe("float");
	});

	it("disposes and destroys the underlying GPU buffer", () => {
		const buffer = new UniformBuffer({ dataType: "u32" });
		const gpuBuffer = buffer.buffer as { destroy: ReturnType<typeof vi.fn> };
		buffer.dispose();
		expect(gpuBuffer.destroy).toHaveBeenCalled();
		expect(buffer.buffer).toBeNull();
	});
});
