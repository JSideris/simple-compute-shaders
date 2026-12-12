import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import { ShaderTexture } from "../src/shader-texture";
import { setupShaderWithMockDevice, type MockDevice } from "./webgpu-mock";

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

describe("PER-1844: ShaderTexture", () => {
	let device: MockDevice;

	beforeEach(async () => {
		device = await setupShaderWithMockDevice();
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.restoreAllMocks();
	});

	describe("creation", () => {
		it("throws if Shader.initialize has not been called", () => {
			Shader.resetForTests();
			expect(() => new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			})).toThrow(/Call `Shader\.initialize\(\)` before creating textures/);
		});

		it("creates a real GPUTexture + view for storage textures", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 8,
				height: 4,
				label: "storage-out",
				canCopyDst: true,
			});

			expect(device.createTexture).toHaveBeenCalledWith(
				expect.objectContaining({
					size: { width: 8, height: 4, depthOrArrayLayers: 1 },
					format: "rgba8unorm",
					dimension: "2d",
					mipLevelCount: 1,
					sampleCount: 1,
					label: "storage-out",
					usage: expect.any(Number),
				})
			);
			const created = device._textures[0];
			expect(created.usage & GPUTextureUsage.STORAGE_BINDING).toBeTruthy();
			expect(created.usage & GPUTextureUsage.COPY_DST).toBeTruthy();
			expect(created.createView).toHaveBeenCalled();
			expect(tex.texture).toBe(created);
			expect(tex.view).toBe(created._view);
			expect(tex.format).toBe("rgba8unorm");
			expect(tex.width).toBe(8);
			expect(tex.height).toBe(4);
		});

		it("creates sampled textures with TEXTURE_BINDING usage", () => {
			const tex = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 16,
				height: 16,
			});

			const created = device._textures[0];
			expect(created.usage & GPUTextureUsage.TEXTURE_BINDING).toBeTruthy();
			expect(created.usage & GPUTextureUsage.STORAGE_BINDING).toBeFalsy();
			expect(tex.getWgslBindingType()).toBe("texture_2d<f32>");
		});

		it("creates views matching the WGSL dimension and limits storage views to one mip", () => {
			new ShaderTexture({ dataType: "texture_cube<f32>", format: "rgba8unorm", width: 8, height: 8, depthOrArrayLayers: 6 });
			new ShaderTexture({ dataType: "texture_2d_array<f32>", format: "rgba8unorm", width: 8, height: 8 });
			new ShaderTexture({ dataType: "texture_storage_2d_array<rgba8unorm, write>", width: 8, height: 8, mipLevelCount: 2 });
			expect(device._textures[0].createView).toHaveBeenCalledWith(expect.objectContaining({ dimension: "cube" }));
			expect(device._textures[1].createView).toHaveBeenCalledWith(expect.objectContaining({ dimension: "2d-array" }));
			expect(device._textures[2].createView).toHaveBeenCalledWith(expect.objectContaining({ dimension: "2d-array", mipLevelCount: 1 }));
		});

		it("includes render attachment usage for multisampled textures", () => {
			new ShaderTexture({ dataType: "texture_multisampled_2d<f32>", format: "rgba8unorm", width: 8, height: 8, sampleCount: 4 });
			expect(device._textures[0].usage & GPUTextureUsage.RENDER_ATTACHMENT).toBeTruthy();
		});

		it("rejects invalid dimensions and missing sampled formats", () => {
			expect(() => new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 0,
				height: 4,
			})).toThrow(/width/i);

			expect(() => new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: -1,
			})).toThrow(/height/i);

			expect(() => new ShaderTexture({
				dataType: "texture_2d<f32>",
				width: 4,
				height: 4,
			})).toThrow(/format/i);
		});

		it("does not mutate frozen caller props", () => {
			const props = deepFreeze({
				dataType: "texture_storage_2d<rgba8unorm, write>" as const,
				width: 4,
				height: 4,
				canCopyDst: true,
				label: "frozen",
			});
			const before = structuredClone(props);

			const tex = new ShaderTexture(props);

			expect(props).toEqual(before);
			expect(Object.isFrozen(props)).toBe(true);
			expect(tex.props).not.toBe(props);
			expect(tex.label).toBe("frozen");
		});

		it("cleans up GPUTexture and skips onDeviceLost subscription when construction fails", () => {
			const listenersBefore = Shader.deviceLostListenerCountForTests();
			device.createTexture.mockImplementationOnce(() => {
				const view = { __type: "TextureView" };
				const texture = {
					width: 4,
					height: 4,
					depthOrArrayLayers: 1,
					format: "rgba8unorm",
					usage: GPUTextureUsage.STORAGE_BINDING,
					dimension: "2d",
					mipLevelCount: 1,
					sampleCount: 1,
					_view: view,
					createView: vi.fn(() => {
						throw new Error("createView boom");
					}),
					destroy: vi.fn(),
				};
				device._textures.push(texture as MockDevice["_textures"][number]);
				return texture;
			});

			expect(() => new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			})).toThrow(/createView boom/);

			expect(device._textures[0].destroy).toHaveBeenCalledOnce();
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);
		});

		it("does not destroy caller-owned gpuTexture on dispose", () => {
			const externalView = { __type: "ExternalView" };
			const external = {
				usage: GPUTextureUsage.STORAGE_BINDING,
				createView: vi.fn(() => externalView),
				destroy: vi.fn(),
			} as unknown as GPUTexture;

			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
				format: "rgba8unorm",
				gpuTexture: external,
			});

			expect(device.createTexture).not.toHaveBeenCalled();
			expect(external.createView).toHaveBeenCalled();
			expect(tex.view).toBe(externalView);

			tex.dispose();
			expect(external.destroy).not.toHaveBeenCalled();
			expect(tex.texture).toBeNull();
			expect(tex.view).toBeNull();
		});
	});

	describe("WGSL declarations", () => {
		it("emits bare var storage-texture declarations (never var<storage, ...>)", () => {
			const storage = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			});
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "write-only-texture",
						name: "out_tex",
						binding: storage,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(
				/@group\(0\) @binding\(0\) var out_tex: texture_storage_2d<rgba8unorm, write>;/
			);
			expect(module.code).not.toMatch(/var<storage/);
			expect(module.code).not.toMatch(/var<storage, read_write>/);
			void shader;
		});

		it("emits sampled texture_2d declarations with bare var", () => {
			const sampled = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "src_tex",
						binding: sampled,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(
				/@group\(0\) @binding\(0\) var src_tex: texture_2d<f32>;/
			);
			expect(module.code).not.toMatch(/var<storage/);
		});

		it("emits read-only and read-write storage texture declarations", () => {
			const readOnly = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, read>",
				width: 2,
				height: 2,
			});
			const readWrite = new ShaderTexture({
				dataType: "texture_storage_2d<rgba32float, read_write>",
				width: 2,
				height: 2,
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "read-only-texture", name: "ro", binding: readOnly },
						{ type: "read-write-texture", name: "rw", binding: readWrite },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const module = device.createShaderModule.mock.calls[0][0] as { code: string };
			expect(module.code).toMatch(
				/@group\(0\) @binding\(0\) var ro: texture_storage_2d<rgba8unorm, read>;/
			);
			expect(module.code).toMatch(
				/@group\(0\) @binding\(1\) var rw: texture_storage_2d<rgba32float, read_write>;/
			);
			expect(module.code).not.toMatch(/var<storage/);
		});
	});

	describe("bind group layout and bind groups", () => {
		it("uses storageTexture layout entries and texture-view bind group resources for write-only-texture", () => {
			const storage = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "write-only-texture",
						name: "out_tex",
						binding: storage,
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
				storageTexture: {
					access: "write-only",
					format: "rgba8unorm",
					viewDimension: "2d",
				},
			}));
			expect(layoutDesc.entries[0].buffer).toBeUndefined();
			expect(layoutDesc.entries[0].texture).toBeUndefined();

			const bindDesc = device.createBindGroup.mock.calls[0][0] as {
				entries: GPUBindGroupEntry[];
			};
			expect(bindDesc.entries[0].resource).toBe(storage.view);
			expect(bindDesc.entries[0].resource).not.toEqual(expect.objectContaining({ buffer: expect.anything() }));
		});

		it("uses texture layout entries for sampled textures", () => {
			const sampled = new ShaderTexture({
				dataType: "texture_2d<i32>",
				format: "rgba8sint",
				width: 4,
				height: 4,
			});
			new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "var",
						name: "src",
						binding: sampled,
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
				texture: {
					sampleType: "sint",
					viewDimension: "2d",
				},
			}));
			expect(layoutDesc.entries[0].buffer).toBeUndefined();
			expect(layoutDesc.entries[0].storageTexture).toBeUndefined();

			const bindDesc = device.createBindGroup.mock.calls[0][0] as {
				entries: GPUBindGroupEntry[];
			};
			expect(bindDesc.entries[0].resource).toBe(sampled.view);
		});
	});

	describe("view / usage review fixes (PR #12 round 1)", () => {
		it("creates views with dimension inferred from WGSL (cube / 2d-array / 3d)", () => {
			const cube = new ShaderTexture({
				dataType: "texture_cube<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				depthOrArrayLayers: 6,
			});
			expect((cube.texture as { createView: ReturnType<typeof vi.fn> }).createView).toHaveBeenCalledWith(
				expect.objectContaining({ dimension: "cube" })
			);
			expect(cube.getViewDimension()).toBe("cube");

			const array = new ShaderTexture({
				dataType: "texture_2d_array<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
				depthOrArrayLayers: 1,
			});
			expect((array.texture as { createView: ReturnType<typeof vi.fn> }).createView).toHaveBeenCalledWith(
				expect.objectContaining({ dimension: "2d-array" })
			);
			expect(array.getViewDimension()).toBe("2d-array");

			const volume = new ShaderTexture({
				dataType: "texture_3d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
				depthOrArrayLayers: 4,
				dimension: "3d",
			});
			expect((volume.texture as { createView: ReturnType<typeof vi.fn> }).createView).toHaveBeenCalledWith(
				expect.objectContaining({ dimension: "3d" })
			);
		});

		it("restricts storage texture views to a single mip level", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 8,
				height: 8,
				mipLevelCount: 2,
			});
			expect(device.createTexture).toHaveBeenCalledWith(
				expect.objectContaining({ mipLevelCount: 2 })
			);
			expect((tex.texture as { createView: ReturnType<typeof vi.fn> }).createView).toHaveBeenCalledWith(
				expect.objectContaining({
					dimension: "2d",
					baseMipLevel: 0,
					mipLevelCount: 1,
				})
			);
		});

		it("includes RENDER_ATTACHMENT usage for multisampled textures", () => {
			const tex = new ShaderTexture({
				dataType: "texture_multisampled_2d<f32>",
				format: "rgba8unorm",
				width: 4,
				height: 4,
				sampleCount: 4,
			});
			const created = device._textures[0];
			expect(created.sampleCount).toBe(4);
			expect(created.usage & GPUTextureUsage.TEXTURE_BINDING).toBeTruthy();
			expect(created.usage & GPUTextureUsage.RENDER_ATTACHMENT).toBeTruthy();
			expect(tex.getSampleType()).toBe("float");
			expect((tex.texture as { createView: ReturnType<typeof vi.fn> }).createView).toHaveBeenCalledWith(
				expect.objectContaining({ dimension: "2d" })
			);
		});
	});

	describe("write()", () => {
		it("defaults upload size to the selected mip extent", () => {
			const tex = new ShaderTexture({ dataType: "texture_storage_3d<rgba8unorm, write>", dimension: "3d", width: 8, height: 8, depthOrArrayLayers: 4, mipLevelCount: 2, canCopyDst: true });
			tex.write(new Uint8Array(4 * 4 * 2 * 4), { mipLevel: 1 });
			expect(device.queue.writeTexture.mock.calls[0][3]).toEqual({ width: 4, height: 4, depthOrArrayLayers: 2 });
			const array = new ShaderTexture({ dataType: "texture_2d_array<f32>", format: "rgba8unorm", width: 8, height: 8, depthOrArrayLayers: 4, mipLevelCount: 2, canCopyDst: true });
			array.write(new Uint8Array(4 * 4 * 4 * 4), { mipLevel: 1 });
			expect(device.queue.writeTexture.mock.calls[1][3]).toEqual({ width: 4, height: 4, depthOrArrayLayers: 4 });
		});

		it("uploads via queue.writeTexture with 256-byte row alignment", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 2,
				height: 2,
				canCopyDst: true,
			});
			// Tightly packed 2x2 rgba8 = 16 bytes; bytesPerRow must align to 256.
			const data = new Uint8Array(2 * 2 * 4);
			data.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
			tex.write(data);

			expect(device.queue.writeTexture).toHaveBeenCalledTimes(1);
			const [destination, written, layout, size] = device.queue.writeTexture.mock.calls[0];
			expect(destination).toEqual(expect.objectContaining({
				texture: tex.texture,
				mipLevel: 0,
				origin: { x: 0, y: 0, z: 0 },
			}));
			expect(layout).toEqual(expect.objectContaining({
				bytesPerRow: 256,
				rowsPerImage: 2,
			}));
			expect(size).toEqual({ width: 2, height: 2, depthOrArrayLayers: 1 });
			expect((written as Uint8Array).byteLength).toBe(256 * 2);
		});

		it("defaults write size to the selected mip level extent", () => {
			const tex = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				mipLevelCount: 2,
				canCopyDst: true,
			});
			// Mip 1 is 4x4 tightly packed = 64 bytes.
			const data = new Uint8Array(4 * 4 * 4);
			tex.write(data, { mipLevel: 1 });

			const [, , layout, size] = device.queue.writeTexture.mock.calls[0];
			expect(size).toEqual({ width: 4, height: 4, depthOrArrayLayers: 1 });
			expect(layout).toEqual(expect.objectContaining({
				bytesPerRow: 256,
				rowsPerImage: 4,
			}));
		});

		it("halves depth only for 3d textures and rejects out-of-bounds mip origins", () => {
			const volume = new ShaderTexture({
				dataType: "texture_3d<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				depthOrArrayLayers: 8,
				dimension: "3d",
				mipLevelCount: 2,
				canCopyDst: true,
			});
			volume.write(new Uint8Array(4 * 4 * 4 * 4), { mipLevel: 1 });
			expect(device.queue.writeTexture.mock.calls[0][3]).toEqual({
				width: 4,
				height: 4,
				depthOrArrayLayers: 4,
			});

			const array = new ShaderTexture({
				dataType: "texture_2d_array<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				depthOrArrayLayers: 3,
				mipLevelCount: 2,
				canCopyDst: true,
			});
			array.write(new Uint8Array(4 * 4 * 3 * 4), { mipLevel: 1 });
			expect(device.queue.writeTexture.mock.calls[1][3]).toEqual({
				width: 4,
				height: 4,
				depthOrArrayLayers: 3,
			});

			expect(() => texOutOfBoundsWrite()).toThrow(/origin/i);

			function texOutOfBoundsWrite() {
				const tex = new ShaderTexture({
					dataType: "texture_2d<f32>",
					format: "rgba8unorm",
					width: 8,
					height: 8,
					mipLevelCount: 2,
					canCopyDst: true,
				});
				tex.write(new Uint8Array(4), { mipLevel: 1, x: 4, width: 1, height: 1 });
			}
		});

		it("rejects writes when canCopyDst is false or texture is disposed", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 2,
				height: 2,
			});
			expect(() => tex.write(new Uint8Array(16))).toThrow(/not writable/i);

			const writable = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 2,
				height: 2,
				canCopyDst: true,
			});
			writable.dispose();
			expect(() => writable.write(new Uint8Array(16))).toThrow(/disposed/i);
		});
	});

	describe("dispose / destroy / device-lost", () => {
		it("destroys the GPUTexture, is idempotent, and unsubscribes from onDeviceLost", () => {
			const listenersBefore = Shader.deviceLostListenerCountForTests();
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			});
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore + 1);
			const gpu = tex.texture as { destroy: ReturnType<typeof vi.fn> };

			tex.dispose();
			expect(gpu.destroy).toHaveBeenCalledOnce();
			expect(tex.texture).toBeNull();
			expect(tex.view).toBeNull();
			expect(Shader.deviceLostListenerCountForTests()).toBe(listenersBefore);

			expect(() => tex.dispose()).not.toThrow();
			expect(() => tex.destroy()).not.toThrow();
			expect(gpu.destroy).toHaveBeenCalledOnce();
		});

		it("Shader.dispose does not dispose caller-owned ShaderTexture bindings", () => {
			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 4,
				height: 4,
			});
			const destroy = (tex.texture as { destroy: ReturnType<typeof vi.fn> }).destroy;
			const shader = new ComputeShader({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{
						type: "write-only-texture",
						name: "out_tex",
						binding: tex,
					}],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			shader.dispose();
			expect(destroy).not.toHaveBeenCalled();
			expect(tex.texture).not.toBeNull();
		});

		it("marks the texture unusable after device loss", async () => {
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

			const tex = new ShaderTexture({
				dataType: "texture_storage_2d<rgba8unorm, write>",
				width: 2,
				height: 2,
				canCopyDst: true,
			});

			resolveLost({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
			await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

			expect(() => tex.write(new Uint8Array(16))).toThrow(/device was lost/i);
		});
	});
});
