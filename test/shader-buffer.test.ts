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

	describe("WGSL type sizing (PER-1835)", () => {
		it("sizes all nine f32 matrix shapes per WGSL §14.4", () => {
			const expected: Record<string, number> = {
				"mat2x2<f32>": 16,
				"mat2x3<f32>": 32,
				"mat2x4<f32>": 32,
				"mat3x2<f32>": 24,
				"mat3x3<f32>": 48,
				"mat3x4<f32>": 48,
				"mat4x2<f32>": 32,
				"mat4x3<f32>": 64,
				"mat4x4<f32>": 64,
			};

			for (const [dataType, sizeBytes] of Object.entries(expected)) {
				const buffer = new UniformBuffer({
					dataType: dataType as "mat4x4<f32>",
				});
				expect(buffer.sizeBytes, dataType).toBe(sizeBytes);
			}
		});

		it("uses 16-byte array stride for array<vec3<f32>>", () => {
			const arr = new StorageBuffer({ dataType: "array<vec3<f32>>", size: 10 });
			expect(arr.sizeBytes).toBe(160);
			expect(arr.sizeElements).toBe(10);

			const single = new UniformBuffer({ dataType: "vec3<f32>" });
			expect(single.sizeBytes).toBe(12);
		});

		it("sizes atomic<u32> and atomic<i32> as 4-byte scalars", () => {
			const u = new StorageBuffer({ dataType: "atomic<u32>" });
			expect(u.sizeBytes).toBe(4);
			expect(u.baseType).toBe("uint");

			const i = new StorageBuffer({ dataType: "atomic<i32>" });
			expect(i.sizeBytes).toBe(4);
			expect(i.baseType).toBe("int");

			const arr = new StorageBuffer({ dataType: "array<atomic<u32>>", size: 5 });
			expect(arr.sizeBytes).toBe(20);
		});

		it("sizes bool as a 4-byte host-mapped value (u32 0/1)", () => {
			const buffer = new UniformBuffer({ dataType: "bool" });
			expect(buffer.sizeBytes).toBe(4);
			expect(buffer.baseType).toBe("uint");

			const arr = new StorageBuffer({ dataType: "array<bool>", size: 4 });
			expect(arr.sizeBytes).toBe(16);
		});

		it("sizes nested structs with recursive alignment and padding", () => {
			const buffer = new UniformBuffer({
				dataType: "struct",
				structName: "Outer",
				fields: [
					{
						name: "inner",
						dataType: "struct",
						structName: "Inner",
						fields: [
							{ name: "v", dataType: "vec3<f32>" },
							{ name: "s", dataType: "f32" },
						],
					},
					{ name: "flag", dataType: "u32" },
				],
			});
			// Inner: vec3@0 (12) + f32@12 = 16, align 16
			// Outer: Inner@0 (16) + u32@16 = 20, roundUp(16, 20) = 32
			expect(buffer.sizeBytes).toBe(32);
		});
	});

	describe("struct array serialization (PER-1835)", () => {
		function captureMappedBytes(create: () => unknown): Uint8Array {
			let captured: Uint8Array | null = null;
			const impl = device.createBuffer.getMockImplementation()!;
			device.createBuffer.mockImplementation((desc: {
				size: number;
				usage: number;
				mappedAtCreation?: boolean;
				label?: string;
			}) => {
				const buffer = impl(desc) as MockDevice["_buffers"][number];
				const originalUnmap = buffer.unmap;
				buffer.unmap = vi.fn(() => {
					if (buffer._mapped) {
						captured = new Uint8Array(buffer._mapped.slice(0));
					}
					return originalUnmap();
				});
				return buffer;
			});

			create();
			expect(captured).not.toBeNull();
			return captured!;
		}

		it("pads array vectors and matrices on initialization and write", () => {
			const bytes = captureMappedBytes(() => new StorageBuffer({
				dataType: "array<vec3<f32>>", size: 2, initialValue: [1, 2, 3, 4, 5, 6],
			}));
			expect(Array.from(new Float32Array(bytes.buffer))).toEqual([1, 2, 3, 0, 4, 5, 6, 0]);
			const matrix = new UniformBuffer({ dataType: "mat3x3<f32>", canCopyDst: true });
			matrix.write(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
			const written = device.queue.writeBuffer.mock.calls[0][2] as ArrayBuffer;
			expect(Array.from(new Float32Array(written))).toEqual([1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]);
		});

		it("deserializes padded array<vec3> and mat3x3 layouts on read", async () => {
			const vecArray = new StorageBuffer({
				dataType: "array<vec3<f32>>",
				size: 2,
				canCopySrc: true,
			});
			const vecPending = vecArray.read();
			const vecStaging = device._buffers[1];
			new Float32Array(vecStaging._mapped!).set([1, 2, 3, 0, 4, 5, 6, 0]);
			await expect(vecPending).resolves.toEqual(new Float32Array([1, 2, 3, 4, 5, 6]));

			const matrix = new StorageBuffer({
				dataType: "mat3x3<f32>",
				canCopySrc: true,
			});
			const matPending = matrix.read();
			const matStaging = device._buffers[device._buffers.length - 1];
			new Float32Array(matStaging._mapped!).set([1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]);
			await expect(matPending).resolves.toEqual(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
		});

		it("uploads bool arrays as u32 values", () => {
			let buffer: StorageBuffer;
			const bytes = captureMappedBytes(() => { buffer = new StorageBuffer({
				dataType: "array<bool>", size: 2, initialValue: [1, 0], canCopyDst: true, canCopySrc: true,
			}); });
			expect(buffer!.baseType).toBe("uint");
			expect(Array.from(new Uint32Array(bytes.buffer))).toEqual([1, 0]);
			buffer!.write(new Float32Array([0, 1]));
			expect(Array.from(new Uint32Array(device.queue.writeBuffer.mock.calls[0][2] as ArrayBuffer))).toEqual([0, 1]);
		});

		it("reads bool arrays back as u32 values", async () => {
			const buffer = new StorageBuffer({
				dataType: "array<bool>",
				size: 2,
				canCopySrc: true,
			});
			expect(buffer.baseType).toBe("uint");
			const pending = buffer.read();
			const staging = device._buffers[1];
			new Uint32Array(staging._mapped!).set([1, 0]);
			await expect(pending).resolves.toEqual(new Uint32Array([1, 0]));
		});

		it("allocates size * structStride for struct arrays", () => {
			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				fields: [
					{ name: "pos", dataType: "vec3<f32>" },
					{ name: "mass", dataType: "f32" },
				],
			});
			expect(buffer.sizeElements).toBe(3);
			expect(buffer.sizeBytes).toBe(48);
		});

		it("uses 16-byte array stride for uniform struct arrays", () => {
			const fields = [{ name: "x", dataType: "f32" as const }];
			const storage = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				fields,
			});
			expect(storage.sizeBytes).toBe(12);

			const uniform = new UniformBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				fields,
				canCopyDst: true,
				canCopySrc: true,
			});
			expect(uniform.sizeBytes).toBe(48);
			expect(uniform.sizeBytes / uniform.sizeElements).toBe(16);
		});

		it("serializes and deserializes uniform struct arrays with 16-byte stride", async () => {
			const fields = [{ name: "x", dataType: "f32" as const }];
			const bytes = captureMappedBytes(() => {
				new UniformBuffer({
					dataType: "struct",
					structName: "Item",
					size: 3,
					fields,
					initialValue: [1, 2, 3],
				});
			});
			expect(bytes.byteLength).toBe(48);
			const layout = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			expect(layout.getFloat32(0, true)).toBe(1);
			expect(layout.getFloat32(16, true)).toBe(2);
			expect(layout.getFloat32(32, true)).toBe(3);

			const buffer = new UniformBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				fields,
				canCopySrc: true,
				canCopyDst: true,
			});
			buffer.write(new Float32Array([4, 5, 6]));
			const written = device.queue.writeBuffer.mock.calls[0][2] as ArrayBuffer;
			expect(written.byteLength).toBe(48);

			const pending = buffer.read();
			const staging = device._buffers[device._buffers.length - 1];
			new Uint8Array(staging._mapped!).set(new Uint8Array(written));
			await expect(pending).resolves.toEqual(new Float32Array([4, 5, 6]));
		});

		it("serializes every struct element from initialValue", () => {
			const bytes = captureMappedBytes(() => {
				new StorageBuffer({
					dataType: "struct",
					structName: "Item",
					size: 2,
					fields: [
						{ name: "pos", dataType: "vec3<f32>" },
						{ name: "mass", dataType: "f32" },
					],
					initialValue: [
						1, 2, 3, 4,
						5, 6, 7, 8,
					],
				});
			});

			expect(bytes.byteLength).toBe(32);
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			expect(view.getFloat32(0, true)).toBe(1);
			expect(view.getFloat32(4, true)).toBe(2);
			expect(view.getFloat32(8, true)).toBe(3);
			expect(view.getFloat32(12, true)).toBe(4);
			expect(view.getFloat32(16, true)).toBe(5);
			expect(view.getFloat32(20, true)).toBe(6);
			expect(view.getFloat32(24, true)).toBe(7);
			expect(view.getFloat32(28, true)).toBe(8);
		});

		it("serializes mat3x3 columns with 16-byte stride padding", () => {
			const bytes = captureMappedBytes(() => {
				new UniformBuffer({
					dataType: "struct",
					structName: "M",
					fields: [{ name: "m", dataType: "mat3x3<f32>" }],
					initialValue: [
						1, 2, 3,
						4, 5, 6,
						7, 8, 9,
					],
				});
			});

			expect(bytes.byteLength).toBe(48);
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			// column 0
			expect(view.getFloat32(0, true)).toBe(1);
			expect(view.getFloat32(4, true)).toBe(2);
			expect(view.getFloat32(8, true)).toBe(3);
			// column 1 at byte 16
			expect(view.getFloat32(16, true)).toBe(4);
			expect(view.getFloat32(20, true)).toBe(5);
			expect(view.getFloat32(24, true)).toBe(6);
			// column 2 at byte 32
			expect(view.getFloat32(32, true)).toBe(7);
			expect(view.getFloat32(36, true)).toBe(8);
			expect(view.getFloat32(40, true)).toBe(9);
		});

		it("deserializes every struct element on read", async () => {
			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 2,
				canCopySrc: true,
				fields: [
					{ name: "pos", dataType: "vec3<f32>" },
					{ name: "mass", dataType: "f32" },
				],
			});

			const pending = buffer.read();
			const staging = device._buffers[1];
			const view = new DataView(staging._mapped!);
			view.setFloat32(0, 1, true);
			view.setFloat32(4, 2, true);
			view.setFloat32(8, 3, true);
			view.setFloat32(12, 4, true);
			view.setFloat32(16, 5, true);
			view.setFloat32(20, 6, true);
			view.setFloat32(24, 7, true);
			view.setFloat32(28, 8, true);

			await expect(pending).resolves.toEqual(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]));
		});

		it("supports partial read(offset, length) on struct arrays", async () => {
			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				canCopySrc: true,
				fields: [
					{ name: "a", dataType: "f32" },
					{ name: "b", dataType: "f32" },
				],
			});
			// struct size 8, align 4 → stride 8; total 24
			expect(buffer.sizeBytes).toBe(24);

			const pending = buffer.read(1, 1);
			const staging = device._buffers[1];
			const encoder = device.createCommandEncoder.mock.results[0].value;
			expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(buffer.buffer, 8, staging, 0, 8);

			const view = new DataView(staging._mapped!);
			view.setFloat32(0, 30, true);
			view.setFloat32(4, 40, true);
			await expect(pending).resolves.toEqual(new Float32Array([30, 40]));
		});

		it("defaults omitted length to remaining struct elements", async () => {
			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 3,
				canCopySrc: true,
				fields: [
					{ name: "a", dataType: "f32" },
					{ name: "b", dataType: "f32" },
				],
			});

			const pending = buffer.read(1);
			const staging = device._buffers[1];
			const encoder = device.createCommandEncoder.mock.results[0].value;
			expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(buffer.buffer, 8, staging, 0, 16);

			const view = new DataView(staging._mapped!);
			view.setFloat32(0, 3, true);
			view.setFloat32(4, 4, true);
			view.setFloat32(8, 5, true);
			view.setFloat32(12, 6, true);
			await expect(pending).resolves.toEqual(new Float32Array([3, 4, 5, 6]));
		});

		it("write() serializes multiple structs into GPU layout", () => {
			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Item",
				size: 2,
				canCopyDst: true,
				fields: [
					{ name: "pos", dataType: "vec3<f32>" },
					{ name: "mass", dataType: "f32" },
				],
			});

			buffer.write(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]));
			expect(device.queue.writeBuffer).toHaveBeenCalledTimes(1);
			const written = device.queue.writeBuffer.mock.calls[0][2] as ArrayBuffer;
			expect(written.byteLength).toBe(32);
			const view = new DataView(written);
			expect(view.getFloat32(16, true)).toBe(5);
			expect(view.getFloat32(28, true)).toBe(8);
		});

		it("round-trips nested structs through serialize and deserialize", async () => {
			const fields = [
				{
					name: "inner",
					dataType: "struct" as const,
					structName: "Inner",
					fields: [
						{ name: "v", dataType: "vec3<f32>" as const },
						{ name: "s", dataType: "f32" as const },
					],
				},
				{ name: "flag", dataType: "u32" as const },
			];

			const bytes = captureMappedBytes(() => {
				new StorageBuffer({
					dataType: "struct",
					structName: "Outer",
					fields,
					initialValue: [1, 2, 3, 4, 9],
					canCopySrc: true,
				});
			});

			expect(bytes.byteLength).toBe(32);
			const layout = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			expect(layout.getFloat32(0, true)).toBe(1);
			expect(layout.getFloat32(12, true)).toBe(4);
			expect(layout.getUint32(16, true)).toBe(9);

			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Outer",
				fields,
				canCopySrc: true,
			});
			const pending = buffer.read();
			const staging = device._buffers[device._buffers.length - 1];
			new Uint8Array(staging._mapped!).set(bytes);
			await expect(pending).resolves.toEqual(new Float32Array([1, 2, 3, 4, 9]));
		});

		it("pads uniform scalar and vec2 array elements to 16-byte stride", () => {
			const bytes = captureMappedBytes(() => {
				new UniformBuffer({
					dataType: "array<f32>",
					size: 3,
					initialValue: [1, 2, 3],
				});
			});
			expect(bytes.byteLength).toBe(48);
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			expect(view.getFloat32(0, true)).toBe(1);
			expect(view.getFloat32(16, true)).toBe(2);
			expect(view.getFloat32(32, true)).toBe(3);

			const vec2 = new UniformBuffer({
				dataType: "array<vec2<f32>>",
				size: 2,
				canCopyDst: true,
			});
			expect(vec2.sizeBytes).toBe(32);
			vec2.write(new Float32Array([1, 2, 3, 4]));
			const written = device.queue.writeBuffer.mock.calls[0][2] as ArrayBuffer;
			expect(written.byteLength).toBe(32);
			const v2 = new DataView(written);
			expect(v2.getFloat32(0, true)).toBe(1);
			expect(v2.getFloat32(4, true)).toBe(2);
			expect(v2.getFloat32(16, true)).toBe(3);
			expect(v2.getFloat32(20, true)).toBe(4);
		});

		it("serializes nested uniform structs and explicit offsets at host byte offsets", () => {
			const nestedBytes = captureMappedBytes(() => {
				new UniformBuffer({
					dataType: "struct",
					structName: "Outer",
					fields: [
						{ name: "a", dataType: "f32" },
						{
							name: "inner",
							dataType: "struct",
							fields: [{ name: "x", dataType: "f32" }],
						},
					],
					initialValue: [1, 2],
				});
			});
			expect(nestedBytes.byteLength).toBe(32);
			const nestedView = new DataView(nestedBytes.buffer, nestedBytes.byteOffset, nestedBytes.byteLength);
			expect(nestedView.getFloat32(0, true)).toBe(1);
			expect(nestedView.getFloat32(16, true)).toBe(2);

			const spacedBytes = captureMappedBytes(() => {
				new UniformBuffer({
					dataType: "struct",
					structName: "Spaced",
					fields: [
						{ name: "x", dataType: "f32", offset: 16 },
						{ name: "y", dataType: "f32", offset: 32 },
					],
					initialValue: [3, 4],
				});
			});
			expect(spacedBytes.byteLength).toBe(48);
			const spacedView = new DataView(spacedBytes.buffer, spacedBytes.byteOffset, spacedBytes.byteLength);
			expect(spacedView.getFloat32(16, true)).toBe(3);
			expect(spacedView.getFloat32(32, true)).toBe(4);
		});

		it("serializes and deserializes bool fields as u32 0/1", async () => {
			const fields = [
				{ name: "a", dataType: "bool" as const },
				{ name: "b", dataType: "bool" as const },
			];
			const bytes = captureMappedBytes(() => {
				new StorageBuffer({
					dataType: "struct",
					structName: "Flags",
					fields,
					initialValue: [1, 0],
				});
			});
			expect(bytes.byteLength).toBe(8);
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			expect(view.getUint32(0, true)).toBe(1);
			expect(view.getUint32(4, true)).toBe(0);

			const uniform = new UniformBuffer({
				dataType: "struct",
				structName: "Flags",
				fields,
			});
			// Uniform address space rounds struct size up to a multiple of 16.
			expect(uniform.sizeBytes).toBe(16);

			const buffer = new StorageBuffer({
				dataType: "struct",
				structName: "Flags",
				canCopySrc: true,
				fields,
			});
			const pending = buffer.read();
			const staging = device._buffers[device._buffers.length - 1];
			new Uint8Array(staging._mapped!).set(bytes);
			await expect(pending).resolves.toEqual(new Uint32Array([1, 0]));
		});
	});
});
