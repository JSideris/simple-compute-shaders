import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import RenderShader2d from "../src/render-shader-2d";
import { ShaderTexture } from "../src/shader-texture";
import { ShaderSampler } from "../src/shader-sampler";
import {
	createMockCanvas,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

const FRAGMENT = "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";

function deepFreeze<T>(value: T): T {
	if (value === null || typeof value !== "object") return value;
	if (Object.isFrozen(value)) return value;
	if (Array.isArray(value)) {
		for (const item of value) deepFreeze(item);
		return Object.freeze(value);
	}
	if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return value;
	for (const key of Reflect.ownKeys(value as object)) {
		const desc = Object.getOwnPropertyDescriptor(value as object, key);
		if (desc?.value && typeof desc.value === "object") deepFreeze(desc.value);
	}
	return Object.freeze(value);
}

function createRenderTarget(
	overrides: Partial<{
		width: number;
		height: number;
		format: GPUTextureFormat;
		mipLevelCount: number;
		dimension: GPUTextureDimension;
		depthOrArrayLayers: number;
		label: string;
	}> = {}
): ShaderTexture {
	return new ShaderTexture({
		dataType: "texture_2d<f32>",
		format: overrides.format ?? "rgba8unorm",
		width: overrides.width ?? 64,
		height: overrides.height ?? 32,
		mipLevelCount: overrides.mipLevelCount,
		dimension: overrides.dimension,
		depthOrArrayLayers: overrides.depthOrArrayLayers,
		label: overrides.label,
		canRenderAttachment: true,
	});
}

describe("RenderShader2d offscreen targets (PER-1847)", () => {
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

	describe("construction", () => {
		it("constructs with a ShaderTexture target and no canvas", () => {
			const target = createRenderTarget({ format: "rgba8unorm", width: 128, height: 64 });
			const canvasGetContext = vi.fn();
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const pipelineDesc = device.createRenderPipeline.mock.calls[0][0];
			expect(pipelineDesc.fragment.targets[0].format).toBe("rgba8unorm");
			expect(canvasGetContext).not.toHaveBeenCalled();
			expect(shader.targetFormat).toBe("rgba8unorm");
			expect(shader.defaultTarget).toBe(target);
		});

		it("constructs with targetFormat only (no canvas, no default target)", () => {
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba16float",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const pipelineDesc = device.createRenderPipeline.mock.calls[0][0];
			expect(pipelineDesc.fragment.targets[0].format).toBe("rgba16float");
			expect(shader.targetFormat).toBe("rgba16float");
			expect(shader.defaultTarget).toBeUndefined();
		});

		it("keeps canvas-only construction on the preferred canvas format", () => {
			const canvas = createMockCanvas();
			new RenderShader2d({
				code: FRAGMENT,
				canvas,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const pipelineDesc = device.createRenderPipeline.mock.calls[0][0];
			expect(pipelineDesc.fragment.targets[0].format).toBe("bgra8unorm");
			expect(canvas.getContext).toHaveBeenCalled();
		});

		it("rejects construction with neither canvas nor target/targetFormat", () => {
			expect(
				() =>
					new RenderShader2d({
						code: FRAGMENT,
						bindingLayouts: [],
					} as never)
			).toThrow(/canvas|target|targetFormat/i);
		});

		it("rejects target + targetFormat mismatch", () => {
			const target = createRenderTarget({ format: "rgba8unorm" });
			expect(
				() =>
					new RenderShader2d({
						code: FRAGMENT,
						target,
						targetFormat: "bgra8unorm",
						bindingLayouts: [],
					})
			).toThrow(/format/i);
		});

		it("rejects canvas + target when formats conflict with presentation format", () => {
			const target = createRenderTarget({ format: "rgba8unorm" });
			expect(
				() =>
					new RenderShader2d({
						code: FRAGMENT,
						canvas: createMockCanvas(),
						target,
						bindingLayouts: [],
					})
			).toThrow(/format/i);
		});
	});

	describe("ShaderTexture canRenderAttachment", () => {
		it("adds RENDER_ATTACHMENT usage when canRenderAttachment is true", () => {
			const tex = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				canRenderAttachment: true,
			});
			expect(tex.getUsageFlags() & GPUTextureUsage.RENDER_ATTACHMENT).toBeTruthy();
			expect(device._textures.at(-1)!.usage & GPUTextureUsage.RENDER_ATTACHMENT).toBeTruthy();
		});

		it("createRenderView returns a single-mip attachment view", () => {
			const tex = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 16,
				height: 16,
				mipLevelCount: 3,
				canRenderAttachment: true,
			});
			const view = tex.createRenderView({ mipLevel: 1 });
			const gpuTex = device._textures.at(-1)!;
			expect(gpuTex.createView).toHaveBeenCalledWith(
				expect.objectContaining({
					baseMipLevel: 1,
					mipLevelCount: 1,
				})
			);
			expect(view).toBeDefined();
		});
	});

	describe("pass into offscreen targets", () => {
		it("renders into the constructor target view and updates size uniforms", () => {
			const target = createRenderTarget({ width: 128, height: 64 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();

			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(target.view);
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.loadOp).toBe("clear");
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.storeOp).toBe("store");
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([128]);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([64]);
			expect(device._lastRenderPass!.draw).toHaveBeenCalledWith(6);
		});

		it("accepts per-pass target with loadOp/storeOp/clearValue options", () => {
			const a = createRenderTarget({ width: 32, height: 16, label: "A" });
			const b = createRenderTarget({ width: 32, height: 16, label: "B" });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			shader.pass({
				target: a,
				loadOp: "clear",
				storeOp: "store",
				clearValue: { r: 0.25, g: 0.5, b: 0.75, a: 1 },
			});
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(a.view);
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.clearValue).toEqual({
				r: 0.25,
				g: 0.5,
				b: 0.75,
				a: 1,
			});

			shader.pass({
				target: b,
				loadOp: "load",
				storeOp: "store",
			});
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(b.view);
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.loadOp).toBe("load");
		});

		it("switches between differently sized targets and refreshes size uniforms", () => {
			const small = createRenderTarget({ width: 16, height: 8 });
			const large = createRenderTarget({ width: 256, height: 128 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass({ target: small });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([16]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);

			shader.pass({ target: large });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([256]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([128]);

			// Same format — pipeline is not recreated.
			expect(device.createRenderPipeline).toHaveBeenCalledTimes(1);
		});

		it("setTarget updates the default offscreen attachment", () => {
			const a = createRenderTarget({ width: 10, height: 10, label: "a" });
			const b = createRenderTarget({ width: 20, height: 20, label: "b" });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target: a,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			shader.pass();
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(a.view);

			shader.setTarget(b);
			expect(shader.defaultTarget).toBe(b);
			shader.pass();
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(b.view);
		});

		it("uses createRenderView for multi-mip targets when mipLevel is specified", () => {
			const target = createRenderTarget({ width: 32, height: 32, mipLevelCount: 3 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const renderView = target.createRenderView({ mipLevel: 2 });
			const createSpy = vi.spyOn(target, "createRenderView").mockReturnValue(renderView);
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass({ mipLevel: 2 });

			expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ mipLevel: 2 }));
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(renderView);
			expect(widthWrite).toHaveBeenCalledWith(new Float32Array([8]));
			expect(heightWrite).toHaveBeenCalledWith(new Float32Array([8]));
		});

		it("updates size uniforms when switching mip levels on the same texture", () => {
			const target = createRenderTarget({ width: 32, height: 32, mipLevelCount: 3 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass({ mipLevel: 2 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);

			shader.pass({ mipLevel: 0 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);

			shader.pass({ mipLevel: 1 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([16]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([16]);
		});

		it("clamps non-power-of-two mip size uniforms to at least 1", () => {
			const target = createRenderTarget({ width: 5, height: 3, mipLevelCount: 4 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass({ mipLevel: 1 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([2]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([1]);

			shader.pass({ mipLevel: 0 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([5]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([3]);

			shader.pass({ mipLevel: 3 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([1]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([1]);
		});

		it("infers mip size uniforms from createRenderView metadata when only view is passed", () => {
			const target = createRenderTarget({ width: 32, height: 32, mipLevelCount: 3 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			const mip2View = target.createRenderView({ mipLevel: 2 });
			shader.pass({ view: mip2View });
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(mip2View);
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);

			const mip0View = target.createRenderView({ mipLevel: 0 });
			shader.pass({ view: mip0View });
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(mip0View);
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
		});

		it("uses explicit mipLevel for size uniforms with a raw external GPUTextureView", () => {
			const target = createRenderTarget({ width: 32, height: 32, mipLevelCount: 3 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			// External view — not created via createRenderView, so no metadata.
			const rawView = target.texture!.createView({
				baseMipLevel: 2,
				mipLevelCount: 1,
			});

			shader.pass({ view: rawView });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);

			shader.pass({ view: rawView, mipLevel: 2 });
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([8]);
		});

		it("rejects mismatched mipLevel when paired with a createRenderView view", () => {
			const target = createRenderTarget({ width: 32, height: 32, mipLevelCount: 3 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const view = target.createRenderView({ mipLevel: 2 });
			expect(() => shader.pass({ view, mipLevel: 1 })).toThrow(/mipLevel/i);
		});

		it("rejects a createRenderView from a different texture than the selected target", () => {
			const targetA = createRenderTarget({ width: 32, height: 32, label: "A" });
			const targetB = createRenderTarget({
				width: 64,
				height: 64,
				mipLevelCount: 2,
				label: "B",
			});
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target: targetA,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");
			const submitCountBefore = device.queue.submit.mock.calls.length;

			expect(() => shader.pass({ view: targetB.createRenderView() })).toThrow(
				/different|mismatch|belong|target/i
			);
			expect(() =>
				shader.pass({ target: targetA, view: targetB.createRenderView() })
			).toThrow(/different|mismatch|belong|target/i);
			expect(device.queue.submit.mock.calls.length).toBe(submitCountBefore);
			expect(widthWrite).not.toHaveBeenCalled();
			expect(heightWrite).not.toHaveBeenCalled();

			const matchingView = targetB.createRenderView({ mipLevel: 1 });
			shader.pass({ target: targetB, view: matchingView });
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(matchingView);
			expect(Array.from(widthWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
			expect(Array.from(heightWrite.mock.calls.at(-1)![0] as Float32Array)).toEqual([32]);
		});
	});

	describe("multi-pass texture workflows", () => {
		it("renders texture-to-texture then texture-to-canvas without recreating pipelines of matching format", () => {
			const offscreen = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "bgra8unorm",
				width: 64,
				height: 32,
				canRenderAttachment: true,
			});
			const sampler = new ShaderSampler({ magFilter: "nearest", minFilter: "nearest" });
			const canvas = createMockCanvas(64, 32);

			const fill = new RenderShader2d({
				code: FRAGMENT,
				target: offscreen,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			fill.pass({ clearValue: { r: 1, g: 0, b: 0, a: 1 } });
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(offscreen.view);

			const blit = new RenderShader2d({
				code: `@fragment fn main(@location(0) fragPosition: vec4f) -> @location(0) vec4f {
					return textureSample(src, samp, fragPosition.xy);
				}`,
				canvas,
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: offscreen },
						{ type: "var", name: "samp", binding: sampler },
					],
				}],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			blit.pass();

			const canvasView = (canvas.getContext("webgpu") as GPUCanvasContext)
				.getCurrentTexture()
				.createView();
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]?.view).toBe(canvasView);
		});
	});

	describe("validation", () => {
		it("rejects a disposed target texture", () => {
			const target = createRenderTarget();
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			target.dispose();
			expect(() => shader.pass({ target })).toThrow(/disposed/i);
		});

		it("rejects a target lacking RENDER_ATTACHMENT usage flags", () => {
			const sampledOnly = new ShaderTexture({
				dataType: "texture_2d<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
			});
			expect(sampledOnly.getUsageFlags() & GPUTextureUsage.RENDER_ATTACHMENT).toBeFalsy();

			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.pass({ target: sampledOnly })).toThrow(/RENDER_ATTACHMENT/i);
		});

		it("rejects a target whose format mismatches the pipeline", () => {
			const target = createRenderTarget({ format: "rgba8unorm" });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "bgra8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.pass({ target })).toThrow(/format/i);
		});

		it("rejects multisampled render targets on pass, setTarget, and construction", () => {
			const makeMsaa = () =>
				new ShaderTexture({
					dataType: "texture_multisampled_2d<f32>",
					format: "rgba8unorm",
					width: 8,
					height: 8,
					sampleCount: 4,
					canRenderAttachment: true,
				});

			expect(
				() =>
					new RenderShader2d({
						code: FRAGMENT,
						target: makeMsaa(),
						bindingLayouts: [],
						sizeBufferStyle: "none",
						useTimeBuffer: false,
						useExecutionCountBuffer: false,
					})
			).toThrow(/sampleCount/i);

			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.setTarget(makeMsaa())).toThrow(/sampleCount/i);
			expect(() => shader.pass({ target: makeMsaa() })).toThrow(/sampleCount/i);
		});

		it("rejects pass with no canvas and no target", () => {
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.pass()).toThrow(/target/i);
		});

		it("rejects non-2d texture dimensions for render targets", () => {
			const cube = new ShaderTexture({
				dataType: "texture_cube<f32>",
				format: "rgba8unorm",
				width: 8,
				height: 8,
				depthOrArrayLayers: 6,
				canRenderAttachment: true,
			});
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			expect(() => shader.pass({ target: cube })).toThrow(/2d|dimension/i);
		});
	});

	describe("disposal and device lost", () => {
		it("dispose does not destroy caller-owned target textures", () => {
			const target = createRenderTarget();
			const destroy = (target.texture as { destroy: ReturnType<typeof vi.fn> }).destroy;
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			shader.dispose();
			expect(destroy).not.toHaveBeenCalled();
			expect(target.texture).not.toBeNull();
			expect(() => shader.pass({ target })).toThrow(/disposed/i);
		});

		it("pass throws after device loss", async () => {
			let resolveLost!: (info: GPUDeviceLostInfo) => void;
			const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
				resolveLost = resolve;
			});
			Shader.resetForTests();
			const mock = {
				...device,
				lost,
				createBuffer: device.createBuffer,
				createTexture: device.createTexture,
				createSampler: device.createSampler,
				createBindGroupLayout: device.createBindGroupLayout,
				createBindGroup: device.createBindGroup,
				createShaderModule: device.createShaderModule,
				createComputePipeline: device.createComputePipeline,
				createRenderPipeline: device.createRenderPipeline,
				createPipelineLayout: device.createPipelineLayout,
				createCommandEncoder: device.createCommandEncoder,
				pushErrorScope: device.pushErrorScope,
				popErrorScope: device.popErrorScope,
				queue: device.queue,
			} as unknown as MockDevice;

			Object.defineProperty(globalThis, "navigator", {
				value: {
					gpu: {
						getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
						requestAdapter: vi.fn(async () => ({
							requestDevice: vi.fn(async () => mock),
						})),
					},
				},
				configurable: true,
				writable: true,
			});
			await Shader.initialize();

			const target = createRenderTarget();
			const shader = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			resolveLost({ reason: "destroyed", message: "lost for test" } as GPUDeviceLostInfo);
			await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
			expect(() => shader.pass()).toThrow(/device was lost/i);
		});
	});

	describe("caller props immutability", () => {
		it("does not mutate frozen constructor props including nested pass defaults", () => {
			const target = createRenderTarget();
			const props = deepFreeze({
				code: FRAGMENT,
				target,
				bindingLayouts: [] as [],
				targetFormat: "rgba8unorm" as const,
			});

			const shader = new RenderShader2d(props);
			expect(props.bindingLayouts).toHaveLength(0);
			expect(props).not.toHaveProperty("sizeBufferStyle");
			expect(shader.props.sizeBufferStyle).toBe("floats");
			expect(shader.props.target).toBe(target);

			const passProps = deepFreeze({
				target,
				loadOp: "load" as const,
				storeOp: "store" as const,
				clearValue: { r: 0, g: 0, b: 0, a: 1 },
			});
			const before = structuredClone({
				loadOp: passProps.loadOp,
				storeOp: passProps.storeOp,
				clearValue: { ...passProps.clearValue },
			});
			shader.pass(passProps);
			expect(passProps.loadOp).toBe(before.loadOp);
			expect(passProps.storeOp).toBe(before.storeOp);
			expect(passProps.clearValue).toEqual(before.clearValue);
		});
	});
});
