import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import RenderShader2d from "../src/render-shader-2d";
import { UniformBuffer } from "../src/shader-buffer";
import {
	createMockCanvas,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

describe("RenderShader2d", () => {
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

	it("creates float canvas size uniforms by default", () => {
		const canvas = createMockCanvas(320, 200);
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas,
			bindingLayouts: [],
		});

		expect(shader.widthBuffer).toBeInstanceOf(UniformBuffer);
		expect(shader.heightBuffer).toBeInstanceOf(UniformBuffer);
		const code = device.createShaderModule.mock.calls.find(
			(call) => typeof call[0].code === "string" && call[0].code.includes("canvas_width")
		)?.[0].code as string;
		expect(code).toContain("canvas_width");
		expect(code).toContain("canvas_height");
	});

	it("supports vector canvas size uniforms", () => {
		const canvas = createMockCanvas();
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas,
			bindingLayouts: [],
			sizeBufferStyle: "vector",
		});
		expect(shader.sizeVectorBuffer).toBeInstanceOf(UniformBuffer);
		expect(shader.widthBuffer).toBeUndefined();
	});

	it("rejects invalid canvas size variable names", () => {
		expect(
			() =>
				new RenderShader2d({
					code: "@fragment fn main() {}",
					canvas: createMockCanvas(),
					bindingLayouts: [],
					canvasWidthName: "fn",
				})
		).toThrow(/Invalid widthName/);
	});

	it("updates size/time/count buffers and draws a full-screen quad", () => {
		let now = 1000;
		vi.stubGlobal("performance", { now: () => now });
		const canvas = createMockCanvas(100, 50);
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas,
			bindingLayouts: [],
		});

		shader.pass(); // seeds lastTime
		expect(shader.time).toBe(0);

		now = 1500;
		shader.pass();

		expect(device.queue.writeBuffer).toHaveBeenCalled();
		expect(shader.executionCount).toBe(2);
		expect(shader.time).toBeCloseTo(0.5);

		const pass = device._lastRenderPass!;
		expect(pass.setPipeline).toHaveBeenCalledWith(shader.pipeline);
		expect(pass.setVertexBuffer).toHaveBeenCalled();
		expect(pass.setBindGroup).toHaveBeenCalled();
		expect(pass.draw).toHaveBeenCalledWith(6);
		expect(device.queue.submit).toHaveBeenCalled();
	});

	it("disposes built-in, size and vertex buffers", () => {
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		});
		const widthDestroy = (shader.widthBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const timeDestroy = (shader.timeBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const countDestroy = (shader.executionCountBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const vertexDestroy = (shader.vertexBuffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		shader.dispose();
		expect(widthDestroy).toHaveBeenCalled();
		expect(timeDestroy).toHaveBeenCalledOnce();
		expect(countDestroy).toHaveBeenCalledOnce();
		expect(vertexDestroy).toHaveBeenCalled();
		expect(shader.widthBuffer).toBeUndefined();
		expect(shader.timeBuffer).toBeUndefined();
		expect(shader.executionCountBuffer).toBeUndefined();
		expect(shader.vertexBuffer).toBeUndefined();
	});

	it("dispose is idempotent and safe when time/count built-ins are off", () => {
		const withBuiltIns = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		});
		const timeDestroy = (withBuiltIns.timeBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		withBuiltIns.dispose();
		expect(() => withBuiltIns.dispose()).not.toThrow();
		expect(timeDestroy).toHaveBeenCalledOnce();

		const withoutBuiltIns = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			sizeBufferStyle: "none",
		});
		expect(withoutBuiltIns.timeBuffer).toBeUndefined();
		expect(withoutBuiltIns.executionCountBuffer).toBeUndefined();
		expect(() => withoutBuiltIns.dispose()).not.toThrow();
		expect(() => withoutBuiltIns.dispose()).not.toThrow();
	});

	it("dispose does not destroy caller-owned binding buffers", () => {
		const owned = new UniformBuffer({ dataType: "vec4<f32>", canCopyDst: true });
		const ownedDestroy = (owned.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [{
				default: [{ type: "uniform", name: "color", binding: owned }],
			}],
		});

		shader.dispose();

		expect(ownedDestroy).not.toHaveBeenCalled();
		expect(owned.buffer).not.toBeNull();
		expect(shader.timeBuffer).toBeUndefined();
		expect(shader.executionCountBuffer).toBeUndefined();
	});

	describe("canvas size uniforms with time/count built-ins off (PER-1836)", () => {
		it("still creates float canvas size uniforms when time and execution-count are disabled", () => {
			const canvas = createMockCanvas(640, 360);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			expect(shader.timeBuffer).toBeUndefined();
			expect(shader.executionCountBuffer).toBeUndefined();
			expect(shader.widthBuffer).toBeInstanceOf(UniformBuffer);
			expect(shader.heightBuffer).toBeInstanceOf(UniformBuffer);

			const fragmentCode = device.createShaderModule.mock.calls.find(
				(call) => typeof call[0].code === "string" && call[0].code.includes("canvas_width")
			)?.[0].code as string | undefined;
			expect(fragmentCode).toBeDefined();
			expect(fragmentCode).toContain("canvas_width");
			expect(fragmentCode).toContain("canvas_height");
			expect(fragmentCode).not.toContain("var<uniform> time:");
			expect(fragmentCode).not.toContain("execution_count");
		});

		it("still creates vector canvas size uniforms when time and execution-count are disabled", () => {
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas: createMockCanvas(16, 9),
				bindingLayouts: [],
				sizeBufferStyle: "vector",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			expect(shader.sizeVectorBuffer).toBeInstanceOf(UniformBuffer);
			expect(shader.widthBuffer).toBeUndefined();
			expect(shader.heightBuffer).toBeUndefined();
			expect(shader.timeBuffer).toBeUndefined();
			expect(shader.executionCountBuffer).toBeUndefined();
		});

		it("writes canvas size on pass when only size uniforms are present", () => {
			const canvas = createMockCanvas(120, 80);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();

			expect(widthWrite).toHaveBeenCalledOnce();
			expect(heightWrite).toHaveBeenCalledOnce();
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([120]);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([80]);
			expect(device.queue.submit).toHaveBeenCalled();
		});
	});

	describe("sizeBufferStyle none (PER-1836)", () => {
		it("does not create or bind canvas size uniforms", () => {
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas: createMockCanvas(200, 100),
				bindingLayouts: [],
				sizeBufferStyle: "none",
			});

			expect(shader.widthBuffer).toBeUndefined();
			expect(shader.heightBuffer).toBeUndefined();
			expect(shader.sizeVectorBuffer).toBeUndefined();

			const fragmentCode = device.createShaderModule.mock.calls.find(
				(call) =>
					typeof call[0].code === "string" &&
					call[0].label?.includes("fragment")
			)?.[0].code as string;
			expect(fragmentCode).not.toContain("canvas_width");
			expect(fragmentCode).not.toContain("canvas_height");
			expect(fragmentCode).not.toContain("canvas_size");
		});

		it("passes without writing size uniforms when time/count are also disabled", () => {
			const canvas = createMockCanvas(200, 100);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				sizeBufferStyle: "none",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			expect(() => shader.pass()).not.toThrow();
			expect(device.queue.writeBuffer).not.toHaveBeenCalled();
			expect(device.queue.submit).toHaveBeenCalled();

			canvas.width = 400;
			canvas.height = 300;
			device.queue.writeBuffer.mockClear();
			expect(() => shader.pass()).not.toThrow();
			expect(device.queue.writeBuffer).not.toHaveBeenCalled();
		});
	});

	describe("size uniform updates", () => {
		it("with time/count enabled, writes size on every pass", () => {
			const canvas = createMockCanvas(100, 50);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
			});

			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);

			widthWrite.mockClear();
			heightWrite.mockClear();
			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);
			widthWrite.mockClear();
			heightWrite.mockClear();

			canvas.width = 101;
			canvas.height = 51;
			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([101]);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([51]);
		});

		it("writes float size uniforms on every pass", () => {
			const canvas = createMockCanvas(100, 50);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([100]);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([50]);

			widthWrite.mockClear();
			heightWrite.mockClear();
			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);
		});

		it("writes both float size uniforms on non-square resize", () => {
			const canvas = createMockCanvas(100, 50);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();
			widthWrite.mockClear();
			heightWrite.mockClear();

			canvas.width = 180;
			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(widthWrite.mock.calls[0][0] as Float32Array)).toEqual([180]);
			expect(heightWrite).toHaveBeenCalledTimes(1);

			widthWrite.mockClear();
			heightWrite.mockClear();
			canvas.height = 90;
			shader.pass();
			expect(heightWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(heightWrite.mock.calls[0][0] as Float32Array)).toEqual([90]);
			expect(widthWrite).toHaveBeenCalledTimes(1);
		});

		it("writes vector canvas size on every pass and updates on resize", () => {
			const canvas = createMockCanvas(64, 32);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				sizeBufferStyle: "vector",
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const sizeWrite = vi.spyOn(shader.sizeVectorBuffer!, "write");

			shader.pass();
			expect(sizeWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(sizeWrite.mock.calls[0][0] as Float32Array)).toEqual([64, 32]);

			sizeWrite.mockClear();
			shader.pass();
			expect(sizeWrite).toHaveBeenCalledTimes(1);
			sizeWrite.mockClear();

			canvas.width = 0;
			canvas.height = 0;
			shader.pass();
			expect(sizeWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(sizeWrite.mock.calls[0][0] as Float32Array)).toEqual([0, 0]);

			sizeWrite.mockClear();
			canvas.width = 128;
			canvas.height = 72;
			shader.pass();
			expect(sizeWrite).toHaveBeenCalledTimes(1);
			expect(Array.from(sizeWrite.mock.calls[0][0] as Float32Array)).toEqual([128, 72]);
		});

		it("does not write size when pass fails before ready succeeds", async () => {
			device.popErrorScope = vi.fn(async () => ({
				message: "pipeline validation failed",
			}));

			const canvas = createMockCanvas(100, 50);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			await expect(shader.ready).rejects.toThrow(/validation error/);
			expect(() => shader.pass()).toThrow(/validation error/);
			expect(device.queue.writeBuffer).not.toHaveBeenCalled();

			canvas.width = 200;
			expect(() => shader.pass()).toThrow(/validation error/);
			expect(device.queue.writeBuffer).not.toHaveBeenCalled();
		});

		it("seeds size uniforms after ready resolves on the first successful pass", async () => {
			const canvas = createMockCanvas(50, 25);
			const shader = new RenderShader2d({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			await shader.ready;
			const widthWrite = vi.spyOn(shader.widthBuffer!, "write");
			const heightWrite = vi.spyOn(shader.heightBuffer!, "write");

			shader.pass();
			expect(widthWrite).toHaveBeenCalledOnce();
			expect(heightWrite).toHaveBeenCalledOnce();

			widthWrite.mockClear();
			heightWrite.mockClear();
			shader.pass();
			expect(widthWrite).toHaveBeenCalledTimes(1);
			expect(heightWrite).toHaveBeenCalledTimes(1);
		});
	});
});
