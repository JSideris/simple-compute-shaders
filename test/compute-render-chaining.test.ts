import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { ShaderTexture } from "../src/shader-texture";
import { PingPongTexturePair } from "../src/ping-pong-texture-pair";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
import {
	recordPasses,
	releasePassRecording,
	ShaderCommandBatch,
	submitPasses,
} from "../src/shader-command-batch";
import {
	createMockCanvas,
	createMockDevice,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

const COMPUTE = "@compute @workgroup_size(1) fn main() {}";
const FRAGMENT = "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";

function createRenderTarget(
	overrides: Partial<{
		width: number;
		height: number;
		format: GPUTextureFormat;
		mipLevelCount: number;
		label: string;
	}> = {}
): ShaderTexture {
	return new ShaderTexture({
		dataType: "texture_2d<f32>",
		format: overrides.format ?? "rgba8unorm",
		width: overrides.width ?? 64,
		height: overrides.height ?? 32,
		mipLevelCount: overrides.mipLevelCount,
		label: overrides.label,
		canRenderAttachment: true,
	});
}

function dualStorageSampled(label: string): ShaderTexture {
	return new ShaderTexture({
		dataType: "texture_2d<f32>",
		format: "rgba8unorm",
		width: 8,
		height: 8,
		label,
		storageAccess: "write",
		canRenderAttachment: true,
	});
}

describe("PER-1848: compute-to-render chaining", () => {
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

	describe("encodePass + single submit", () => {
		it("chains ComputeShader → RenderShader2d (offscreen) on one encoder with one submit and no mapAsync", async () => {
			const storageOut = dualStorageSampled("compute-out");
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [2, 2, 1],
				bindingLayouts: [{
					default: [
						{ type: "write-only-texture", name: "dst", binding: storageOut },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const target = createRenderTarget({ width: 32, height: 16, label: "offscreen" });
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: storageOut },
					],
				}],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, render.ready]);

			const submitsBefore = device.queue.submit.mock.calls.length;
			const encodersBefore = device.createCommandEncoder.mock.calls.length;

			submitPasses((encoder) => {
				compute.encodePass(encoder);
				render.encodePass(encoder, { target });
			});

			expect(device.createCommandEncoder.mock.calls.length).toBe(encodersBefore + 1);
			expect(device.queue.submit.mock.calls.length).toBe(submitsBefore + 1);
			expect(device._mapAsyncCalls).toBe(0);

			const encoder = device._lastEncoder!;
			expect(encoder.finish).toHaveBeenCalledOnce();
			expect(encoder._passes.map((p) => p.type)).toEqual(["compute", "render"]);
			expect(encoder._passes[0].type === "compute" && encoder._passes[0].pass.dispatchWorkgroups)
				.toHaveBeenCalledWith(2, 2, 1);
			expect(encoder._passes[1].type === "render" && encoder._passes[1].pass.draw)
				.toHaveBeenCalledWith(6);
			expect(device._lastRenderPassDescriptor?.colorAttachments?.[0]).toMatchObject({
				view: target.view,
			});
		});

		it("chains compute → canvas render in one submit", async () => {
			const tex = dualStorageSampled("to-canvas");
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "write-only-texture", name: "dst", binding: tex }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const canvas = createMockCanvas(100, 50);
			const render = new RenderShader2d({
				code: FRAGMENT,
				canvas,
				bindingLayouts: [{
					default: [{ type: "var", name: "src", binding: tex }],
				}],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, render.ready]);

			submitPasses((encoder) => {
				compute.encodePass(encoder);
				render.encodePass(encoder);
			});

			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(device._lastEncoder!._passes.map((p) => p.type)).toEqual(["compute", "render"]);
			expect(device._mapAsyncCalls).toBe(0);
		});
	});

	describe("multi-step chains with ping-pong", () => {
		it("records Compute → PingPong swap → Compute → Render(offscreen) → Render(canvas) with bind-group snapshots", async () => {
			const pair = new PingPongTexturePair({
				format: "rgba8unorm",
				width: 8,
				height: 8,
				storageAccess: "write",
				sampledAs: "texture_2d<f32>",
			});
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: pair.read },
						{ type: "write-only-texture", name: "dst", binding: pair.write },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const offscreen = createRenderTarget({
				format: "bgra8unorm",
				width: 8,
				height: 8,
				label: "chain-offscreen",
			});
			const canvas = createMockCanvas(8, 8);
			const blit = new RenderShader2d({
				code: FRAGMENT,
				canvas,
				target: offscreen,
				bindingLayouts: [{
					default: [
						{ type: "var", name: "src", binding: pair.read },
					],
				}],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, blit.ready]);

			const bindGroupsAtEncode: GPUBindGroup[] = [];

			submitPasses((encoder) => {
				compute.encodePass(encoder);
				const firstComputeBg = device._lastComputePass!.setBindGroup.mock.calls[0][1];
				bindGroupsAtEncode.push(firstComputeBg);

				pair.swapAndBind(compute, "src", "dst");
				compute.encodePass(encoder);
				const secondComputeBg = device._lastComputePass!.setBindGroup.mock.calls[0][1];
				bindGroupsAtEncode.push(secondComputeBg);

				blit.encodePass(encoder, { target: offscreen });
				const offscreenBg = device._lastRenderPass!.setBindGroup.mock.calls[0][1];
				bindGroupsAtEncode.push(offscreenBg);

				blit.encodePass(encoder);
				const canvasBg = device._lastRenderPass!.setBindGroup.mock.calls[0][1];
				bindGroupsAtEncode.push(canvasBg);
			});

			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(device._lastEncoder!._passes.map((p) => p.type)).toEqual([
				"compute",
				"compute",
				"render",
				"render",
			]);
			// First and second compute passes must snapshot different bind groups after swap.
			expect(bindGroupsAtEncode[0]).not.toBe(bindGroupsAtEncode[1]);
			expect(device._mapAsyncCalls).toBe(0);
			expect(device._buffers.some((b) => b.mapAsync.mock.calls.length > 0)).toBe(false);
		});
	});

	describe("built-in uniforms across multiple encodes", () => {
		it("uses encoder-ordered copies so two passes of the same shader keep distinct uniform values", async () => {
			const targetA = createRenderTarget({ width: 64, height: 32, mipLevelCount: 2 });
			const targetB = createRenderTarget({ width: 128, height: 64 });
			const shader = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "floats",
				useTimeBuffer: true,
				useExecutionCountBuffer: true,
			});
			await shader.ready;

			const widthBuffer = shader.widthBuffer!.buffer!;
			const heightBuffer = shader.heightBuffer!.buffer!;
			const timeBuffer = shader.timeBuffer!.buffer!;
			const countBuffer = shader.executionCountBuffer!.buffer!;

			submitPasses((encoder) => {
				shader.encodePass(encoder, { target: targetA, mipLevel: 0 });
				shader.encodePass(encoder, { target: targetA, mipLevel: 1 });
				shader.encodePass(encoder, { target: targetB });
			});

			const encoder = device._lastEncoder!;
			expect(encoder._passes).toHaveLength(3);
			// Each size/time/count update must be a copy into the live uniform buffers,
			// not a single queue.writeBuffer that would clobber earlier passes.
			const copies = encoder._copyBufferToBufferCalls;
			expect(copies.length).toBeGreaterThanOrEqual(3);

			const destinations = copies.map((args) => args[2]);
			expect(destinations).toEqual(
				expect.arrayContaining([widthBuffer, heightBuffer, timeBuffer, countBuffer])
			);

			// Distinct staging sources (not the same buffer overwritten for every pass).
			const sourcesForWidth = copies
				.filter((args) => args[2] === widthBuffer)
				.map((args) => args[0]);
			expect(sourcesForWidth.length).toBeGreaterThanOrEqual(2);
			expect(new Set(sourcesForWidth).size).toBe(sourcesForWidth.length);

			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(shader.executionCount).toBe(3);
		});

		it("writes size for abandoned recordings and encoders submitted in reverse order", async () => {
			const target = createRenderTarget();
			const shader = new RenderShader2d({ code: FRAGMENT, target, bindingLayouts: [],
				useTimeBuffer: false, useExecutionCountBuffer: false });
			await shader.ready;
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");
			const abandoned = recordPasses((encoder) => shader.encodePass(encoder));
			shader.pass();
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([64]);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([32]);
			releasePassRecording(abandoned);

			const first = recordPasses((encoder) => shader.encodePass(encoder));
			const firstMock = device._lastEncoder!;
			const second = recordPasses((encoder) => shader.encodePass(encoder));
			const secondMock = device._lastEncoder!;
			for (const encoder of [firstMock, secondMock]) {
				expect(encoder._copyBufferToBufferCalls.map((args) => args[2])).toEqual(
					expect.arrayContaining([shader.widthBuffer!.buffer, shader.heightBuffer!.buffer])
				);
			}
			device.queue.submit([second.finish(), first.finish()]);
			releasePassRecording(first);
			releasePassRecording(second);
		});

		it("advances execution_count once per encodePass inside a batch", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
			});
			await compute.ready;

			submitPasses((encoder) => {
				compute.encodePass(encoder);
				compute.encodePass(encoder);
			});

			expect(compute.executionCount).toBe(2);
			const copies = device._lastEncoder!._copyBufferToBufferCalls;
			const countDest = compute.executionCountBuffer!.buffer!;
			expect(copies.filter((args) => args[2] === countDest)).toHaveLength(2);
		});
	});

	describe("caller-supplied encoder vs helper-managed submit", () => {
		it("does not finish or submit when encodePass uses a caller-supplied encoder", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await compute.ready;
			const encoder = Shader.device.createCommandEncoder() as unknown as ReturnType<
				MockDevice["createCommandEncoder"]
			> extends (...args: never[]) => infer R ? R : never;
			const mockEncoder = device._lastEncoder!;

			compute.encodePass(mockEncoder as unknown as GPUCommandEncoder);

			expect(mockEncoder.finish).not.toHaveBeenCalled();
			expect(device.queue.submit).not.toHaveBeenCalled();
			expect(mockEncoder._passes.map((p) => p.type)).toEqual(["compute"]);

			releasePassRecording(mockEncoder as unknown as GPUCommandEncoder);
			void encoder;
		});

		it("recordPasses returns an unfinished encoder for the caller to submit", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await compute.ready;

			const encoder = recordPasses((enc) => {
				compute.encodePass(enc);
			});

			expect(device._lastEncoder!.finish).not.toHaveBeenCalled();
			expect(device.queue.submit).not.toHaveBeenCalled();

			Shader.device.queue.submit([encoder.finish()]);
			releasePassRecording(encoder);
			expect(device.queue.submit).toHaveBeenCalledOnce();
		});

		it("ShaderCommandBatch.submit submits once for an owned encoder and refuses caller-owned encoders", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await compute.ready;

			const batch = new ShaderCommandBatch();
			compute.encodePass(batch.encoder);
			batch.submit();
			expect(device.queue.submit).toHaveBeenCalledOnce();

			const external = Shader.device.createCommandEncoder();
			const wrapped = new ShaderCommandBatch(external);
			expect(() => wrapped.submit()).toThrow(/caller-supplied|owned|finish/i);
			expect(device.queue.submit.mock.calls.length).toBe(1);
			releasePassRecording(external);
		});

		it("rejects a batch after its device is lost and replaced", async () => {
			let loseDevice!: (info: GPUDeviceLostInfo) => void;
			device.lost = new Promise((resolve) => { loseDevice = resolve; });
			const replacement = createMockDevice();
			Shader.resetForTests();
			const requestDevice = vi.fn().mockResolvedValueOnce(device).mockResolvedValueOnce(replacement);
			Object.defineProperty(globalThis, "navigator", {
				value: { gpu: { getPreferredCanvasFormat: () => "bgra8unorm",
					requestAdapter: async () => ({ requestDevice }) } }, configurable: true,
			});
			await Shader.initialize();
			const batch = new ShaderCommandBatch();
			const encoder = device._lastEncoder!;
			loseDevice({ reason: "unknown", message: "lost" } as GPUDeviceLostInfo);
			await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));
			await Shader.initialize();
			expect(() => batch.submit()).toThrow(/previous device/i);
			expect(encoder.finish).not.toHaveBeenCalled();
			expect(replacement.queue.submit).not.toHaveBeenCalled();
			batch.release();
		});

		it("ShaderCommandBatch.run records and submits once", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [3, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await compute.ready;

			ShaderCommandBatch.run((batch) => {
				compute.encodePass(batch.encoder);
			});

			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(device._lastEncoder!._passes[0].type).toBe("compute");
		});
	});

	describe("GPU-resident resource sharing without CPU round-trips", () => {
		it("shares ShaderBuffer storage writes from compute into render without read()/write() between passes", async () => {
			const shared = new StorageBuffer({
				dataType: "f32",
				size: 4,
				canCopyDst: true,
				canCopySrc: true,
			});
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [{ type: "storage", name: "data", binding: shared }],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const target = createRenderTarget();
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [{
					default: [{ type: "read-only-storage", name: "data", binding: shared }],
				}],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, render.ready]);

			const readSpy = vi.spyOn(shared, "read");
			const writeSpy = vi.spyOn(shared, "write");

			submitPasses((encoder) => {
				compute.encodePass(encoder);
				render.encodePass(encoder);
			});

			expect(readSpy).not.toHaveBeenCalled();
			expect(writeSpy).not.toHaveBeenCalled();
			expect(device._mapAsyncCalls).toBe(0);
			expect(device.queue.submit).toHaveBeenCalledOnce();
		});
	});

	describe("validation and lifecycle", () => {
		it("rejects disposed compute/render shaders before encoding", async () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const render = new RenderShader2d({
				code: FRAGMENT,
				targetFormat: "rgba8unorm",
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, render.ready]);
			compute.dispose();
			render.dispose();

			const encoder = Shader.device.createCommandEncoder();
			expect(() => compute.encodePass(encoder)).toThrow(/disposed/i);
			expect(() => render.encodePass(encoder)).toThrow(/disposed/i);
			expect(device.queue.submit).not.toHaveBeenCalled();
			releasePassRecording(encoder);
		});

		it("rejects a disposed render target during encodePass", async () => {
			const target = createRenderTarget();
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await render.ready;
			target.dispose();

			const encoder = Shader.device.createCommandEncoder();
			expect(() => render.encodePass(encoder, { target })).toThrow(/disposed/i);
			expect(device.queue.submit).not.toHaveBeenCalled();
			releasePassRecording(encoder);
		});

		it("rejects encodePass when shader.ready has not settled", async () => {
			let resolvePop: (value: null) => void = () => {};
			device.popErrorScope.mockImplementation(
				() =>
					new Promise<null>((resolve) => {
						resolvePop = resolve;
					})
			);

			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const encoder = Shader.device.createCommandEncoder();
			expect(() => compute.encodePass(encoder)).toThrow(/ready/i);
			expect(device.queue.submit).not.toHaveBeenCalled();

			resolvePop(null);
			await compute.ready;
			compute.encodePass(encoder);
			expect(device._lastEncoder!._passes).toHaveLength(1);
			releasePassRecording(encoder);
		});

		it("rejects invalid render options during encodePass", async () => {
			const target = createRenderTarget({ mipLevelCount: 2 });
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await render.ready;
			const encoder = Shader.device.createCommandEncoder();
			expect(() => render.encodePass(encoder, { target, mipLevel: 99 })).toThrow(/mipLevel/i);
			releasePassRecording(encoder);
		});

		it("rejects encodePass after device loss", async () => {
			let loseDevice: (info: GPUDeviceLostInfo) => void = () => {};
			const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
				loseDevice = resolve;
			});
			(device as { lost: Promise<GPUDeviceLostInfo> }).lost = lost;

			Shader.resetForTests();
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

			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await compute.ready;

			loseDevice({ reason: "unknown", message: "mock device lost" } as GPUDeviceLostInfo);
			await vi.waitFor(() => expect(Shader.isInitialized).toBe(false));

			expect(() => {
				const encoder = device.createCommandEncoder() as unknown as GPUCommandEncoder;
				compute.encodePass(encoder);
			}).toThrow(/device was lost|initialize/i);
		});

		it("does not dispose caller-owned textures, buffers, or encoders", async () => {
			const tex = dualStorageSampled("owned");
			const buf = new UniformBuffer({ dataType: "f32", canCopyDst: true });
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [{
					default: [
						{ type: "write-only-texture", name: "dst", binding: tex },
						{ type: "uniform", name: "u", binding: buf },
					],
				}],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const target = createRenderTarget();
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			await Promise.all([compute.ready, render.ready]);

			const texDestroy = (tex.texture as { destroy: ReturnType<typeof vi.fn> }).destroy;
			const bufDestroy = (buf.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
			const targetDestroy = (target.texture as { destroy: ReturnType<typeof vi.fn> }).destroy;

			const external = Shader.device.createCommandEncoder();
			const mockEncoder = device._lastEncoder!;
			compute.encodePass(external);
			render.encodePass(external, { target });
			expect(mockEncoder.finish).not.toHaveBeenCalled();

			expect(texDestroy).not.toHaveBeenCalled();
			expect(bufDestroy).not.toHaveBeenCalled();
			expect(targetDestroy).not.toHaveBeenCalled();
			releasePassRecording(external);
		});
	});

	describe("dispatch/pass remain single-submit helpers", () => {
		it("ComputeShader.dispatch still submits its own encoder", () => {
			const compute = new ComputeShader({
				code: COMPUTE,
				workgroupCount: [1, 1, 1],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			compute.dispatch();
			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(device._lastEncoder!._passes.map((p) => p.type)).toEqual(["compute"]);
		});

		it("RenderShader2d.pass still submits its own encoder", () => {
			const target = createRenderTarget();
			const render = new RenderShader2d({
				code: FRAGMENT,
				target,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			render.pass();
			expect(device.queue.submit).toHaveBeenCalledOnce();
			expect(device._lastEncoder!._passes.map((p) => p.type)).toEqual(["render"]);
		});
	});
});
