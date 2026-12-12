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

	it("disposes size and vertex buffers", () => {
		const shader = new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
		});
		const widthDestroy = (shader.widthBuffer!.buffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		const vertexDestroy = (shader.vertexBuffer as { destroy: ReturnType<typeof vi.fn> }).destroy;
		shader.dispose();
		expect(widthDestroy).toHaveBeenCalled();
		expect(vertexDestroy).toHaveBeenCalled();
		expect(shader.widthBuffer).toBeUndefined();
		expect(shader.vertexBuffer).toBeUndefined();
	});
});
