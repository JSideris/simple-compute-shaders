import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import { UniformBuffer } from "../src/shader-buffer";
import { setupShaderWithMockDevice, type MockDevice } from "./webgpu-mock";

describe("ComputeShader", () => {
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

	it("appends a default layout for time and execution-count uniforms", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [8, 4, 1],
			bindingLayouts: [],
		});

		expect(shader.props.bindingLayouts).toHaveLength(1);
		expect(shader.timeBuffer).toBeInstanceOf(UniformBuffer);
		expect(shader.executionCountBuffer).toBeInstanceOf(UniformBuffer);

		const code = device.createShaderModule.mock.calls[0][0].code as string;
		expect(code).toContain("var<uniform> time: f32;");
		expect(code).toContain("var<uniform> execution_count: u32;");
	});

	it("can disable built-in time and execution-count buffers", () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		expect(shader.timeBuffer).toBeUndefined();
		expect(shader.executionCountBuffer).toBeUndefined();
		expect(shader.props.bindingLayouts).toHaveLength(0);
	});

	it("warns and skips dispatch when a workgroup count dimension is 0", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [0, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(warn).toHaveBeenCalled();

		shader.dispatch();
		expect(device.createCommandEncoder).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it("updates built-in buffers and dispatches workgroups", () => {
		let now = 2000;
		vi.stubGlobal("performance", { now: () => now });
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [2, 3, 4],
			bindingLayouts: [],
		});

		shader.dispatch(); // seeds lastTime
		expect(shader.time).toBe(0);
		expect(shader.executionCount).toBe(1);

		now = 2500;
		shader.dispatch();

		expect(device.queue.writeBuffer).toHaveBeenCalled();
		expect(shader.executionCount).toBe(2);
		expect(shader.time).toBeCloseTo(0.5);

		const pass = device._lastComputePass!;
		expect(pass.setPipeline).toHaveBeenCalledWith(shader.pipeline);
		expect(pass.setBindGroup).toHaveBeenCalled();
		expect(pass.dispatchWorkgroups).toHaveBeenCalledWith(2, 3, 4);
		expect(pass.end).toHaveBeenCalled();
		expect(device.queue.submit).toHaveBeenCalled();
	});

	it("selects named bind groups when provided", () => {
		const a = new UniformBuffer({ dataType: "f32" });
		const b = new UniformBuffer({ dataType: "f32" });
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
			bindingLayouts: [
				{
					primary: [{ type: "uniform", name: "u", binding: a }],
					secondary: [{ type: "uniform", name: "u", binding: b }],
				},
			],
		});

		shader.dispatch({ bindGroups: { 0: "secondary" } });
		const pass = device._lastComputePass!;
		const setBindGroup = pass.setBindGroup.mock.calls[0];
		expect(setBindGroup[0]).toBe(0);
		expect(setBindGroup[1]).toMatchObject({
			desc: expect.objectContaining({
				entries: [
					expect.objectContaining({
						resource: expect.objectContaining({ buffer: b.buffer }),
					}),
				],
			}),
		});
	});
});
