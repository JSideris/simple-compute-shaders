import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { UniformBuffer, StorageBuffer } from "../src/shader-buffer";
import { ShaderCompilationError, ShaderValidationError } from "../src/shader-helpers";
import {
	createMockCanvas,
	setupShaderWithMockDevice,
	type MockDevice,
} from "./webgpu-mock";

type CompilationMessage = {
	type: "error" | "warning" | "info";
	lineNum: number;
	linePos: number;
	message: string;
	offset?: number;
	length?: number;
};

function mockModuleWithMessages(
	device: MockDevice,
	messagesForModule: (desc: {
		code: string;
		label?: string;
	}) => CompilationMessage[]
) {
	device.createShaderModule.mockImplementation((desc: { code: string; label?: string }) => ({
		__type: "ShaderModule",
		code: desc.code,
		label: desc.label,
		getCompilationInfo: vi.fn(async () => ({
			messages: messagesForModule(desc).map((m) => ({
				offset: 0,
				length: 0,
				...m,
			})),
		})),
	}));
}

describe("shader compilation errors and labels", () => {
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

	it("rejects ready with a remapped user-line ShaderCompilationError", async () => {
		// With builtins off and one uniform binding: 1 binding line + blank = 2 prelude lines.
		// GPU line 4 => user line 2.
		mockModuleWithMessages(device, () => [
			{
				type: "error",
				lineNum: 4,
				linePos: 7,
				message: "unresolved value 'oops'",
			},
		]);

		const buffer = new UniformBuffer({ dataType: "f32" });
		const shader = new ComputeShader({
			code: [
				"@compute @workgroup_size(1)",
				"fn main() { let x = oops; }",
			],
			workgroupCount: [1, 1, 1],
			label: "particle-update",
			bindingLayouts: [
				{
					default: [{ type: "uniform", name: "u", binding: buffer }],
				},
			],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		await expect(shader.ready).rejects.toBeInstanceOf(ShaderCompilationError);
		await expect(shader.ready).rejects.toThrow(/particle-update/);
		await expect(shader.ready).rejects.toThrow(/line 2/);
		await expect(shader.ready).rejects.toThrow(/column 7/);
		await expect(shader.ready).rejects.toThrow(/unresolved value 'oops'/);
	});

	it("marks errors that fall inside the generated prelude", async () => {
		mockModuleWithMessages(device, () => [
			{
				type: "error",
				lineNum: 1,
				linePos: 1,
				message: "invalid @binding",
			},
		]);

		const buffer = new UniformBuffer({ dataType: "f32" });
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			label: "prelude-fail",
			bindingLayouts: [
				{
					default: [{ type: "uniform", name: "u", binding: buffer }],
				},
			],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		await expect(shader.ready).rejects.toThrow(/prelude-fail/);
		await expect(shader.ready).rejects.toThrow(/prelude/i);
		await expect(shader.ready).rejects.not.toThrow(/line -/);
	});

	it("does not reject ready for warning or info compilation messages", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		mockModuleWithMessages(device, () => [
			{
				type: "warning",
				lineNum: 3,
				linePos: 1,
				message: "unused variable",
			},
			{
				type: "info",
				lineNum: 3,
				linePos: 1,
				message: "note about something",
			},
		]);

		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		await expect(shader.ready).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalled();
		expect(String(warn.mock.calls[0][0])).toMatch(/unused variable/);
		warn.mockRestore();
	});

	it("surfaces pipeline validation errors from error scopes with labels", async () => {
		device.popErrorScope.mockResolvedValue({
			message: "Invalid compute pipeline entry point",
		});

		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			label: "bad-pipeline",
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		expect(device.pushErrorScope).toHaveBeenCalledWith("validation");
		expect(device.popErrorScope).toHaveBeenCalled();
		await expect(shader.ready).rejects.toBeInstanceOf(ShaderValidationError);
		await expect(shader.ready).rejects.toThrow(/bad-pipeline/);
		await expect(shader.ready).rejects.toThrow(/Invalid compute pipeline entry point/);
	});

	it("pops the validation scope when render setup throws", () => {
		const canvas = createMockCanvas();
		vi.mocked(canvas.getContext).mockReturnValue(null);

		expect(() => new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas,
			label: "no-context",
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		})).toThrow(/webgpu canvas context/);
		expect(device.pushErrorScope).toHaveBeenCalledWith("validation");
		expect(device.pushErrorScope).toHaveBeenCalledTimes(1);
		expect(device.popErrorScope).toHaveBeenCalledTimes(1);
	});

	it("passes labels through to modules, pipelines, layouts, and bind groups", () => {
		const buffer = new UniformBuffer({ dataType: "f32" });
		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			label: "my-compute",
			bindingLayouts: [
				{
					primary: [{ type: "uniform", name: "u", binding: buffer }],
				},
			],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		expect(device.createShaderModule.mock.calls[0][0].label).toBe("my-compute");
		expect(device.createComputePipeline.mock.calls[0][0].label).toBe("my-compute");
		expect(device.createPipelineLayout.mock.calls[0][0].label).toContain("my-compute");
		expect(device.createBindGroupLayout.mock.calls[0][0].label).toContain("my-compute");
		expect(device.createBindGroup.mock.calls[0][0].label).toContain("my-compute");
	});

	it("uses sensible default labels when label is omitted", () => {
		new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		expect(device.createShaderModule.mock.calls[0][0].label).toBe("ComputeShader");
		expect(device.createComputePipeline.mock.calls[0][0].label).toBe("ComputeShader");

		new RenderShader2d({
			code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
			canvas: createMockCanvas(),
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		const renderModuleLabels = device.createShaderModule.mock.calls
			.slice(1)
			.map((call) => call[0].label as string);
		expect(renderModuleLabels.some((l) => l.includes("RenderShader2d"))).toBe(true);
		expect(device.createRenderPipeline.mock.calls[0][0].label).toBe("RenderShader2d");
	});

	it("subtracts exact prelude offsets for 0, 1, and multiple compute bindings", async () => {
		const cases: Array<{
			bindings: number;
			gpuLine: number;
			userLine: number;
		}> = [
			// trailing blank only => offset 1; GPU line 2 => user line 1
			{ bindings: 0, gpuLine: 2, userLine: 1 },
			// 1 binding + blank => offset 2; GPU line 3 => user line 1
			{ bindings: 1, gpuLine: 3, userLine: 1 },
			// 3 bindings + blank => offset 4; GPU line 6 => user line 2
			{ bindings: 3, gpuLine: 6, userLine: 2 },
		];

		for (const { bindings, gpuLine, userLine } of cases) {
			Shader.resetForTests();
			device = await setupShaderWithMockDevice();
			mockModuleWithMessages(device, () => [
				{
					type: "error",
					lineNum: gpuLine,
					linePos: 1,
					message: `err-bindings-${bindings}`,
				},
			]);

			const layoutBindings = Array.from({ length: bindings }, (_, i) => {
				const buf =
					i % 2 === 0
						? new UniformBuffer({ dataType: "f32" })
						: new StorageBuffer({ dataType: "f32" });
				return {
					type: (i % 2 === 0 ? "uniform" : "storage") as "uniform" | "storage",
					name: `b${i}`,
					binding: buf,
				};
			});

			const shader = new ComputeShader({
				code: [
					"@compute @workgroup_size(1)",
					"fn main() { let x = missing; }",
				],
				workgroupCount: [1, 1, 1],
				label: `offset-${bindings}`,
				bindingLayouts:
					bindings === 0
						? []
						: [{ default: layoutBindings }],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			await expect(shader.ready).rejects.toThrow(new RegExp(`line ${userLine}`));
			await expect(shader.ready).rejects.toThrow(new RegExp(`err-bindings-${bindings}`));
		}
	});

	it("subtracts fragment prelude offsets for RenderShader2d with injected bindings", async () => {
		// builtins off, one uniform => offset 2; GPU line 4 on fragment module => user line 2.
		// Match on the fragment module label — NOT a substring like "frag", which also
		// hits `fragPosition` in the default vertex shader.
		mockModuleWithMessages(device, ({ label }) => {
			if (label?.endsWith(":fragment")) {
				return [
					{
						type: "error",
						lineNum: 4,
						linePos: 3,
						message: "fragment boom",
					},
				];
			}
			return [];
		});

		const buffer = new UniformBuffer({ dataType: "f32" });
		const shader = new RenderShader2d({
			code: [
				"@fragment",
				"fn main() -> @location(0) vec4f { return missing; }",
			],
			canvas: createMockCanvas(),
			label: "quad-frag",
			bindingLayouts: [
				{
					default: [{ type: "uniform", name: "color", binding: buffer }],
				},
			],
			// Keep size built-ins off so prelude offset is driven only by the
			// explicit user binding under test.
			sizeBufferStyle: "none",
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		let caught: unknown;
		try {
			await shader.ready;
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(ShaderCompilationError);
		expect(caught).toMatchObject({ label: "quad-frag:fragment" });
		expect(String(caught)).toContain("line 2");
		expect(String(caught)).toContain("column 3");
		expect(String(caught)).toContain("fragment boom");
		expect(String(caught)).toContain("quad-frag:fragment");
		expect(String(caught)).not.toContain("quad-frag:vertex");
	});

	it("throws a sync error on dispatch after ready rejected, without unhandled rejection", async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on("unhandledRejection", onUnhandled);

		mockModuleWithMessages(device, () => [
			{
				type: "error",
				lineNum: 2,
				linePos: 1,
				message: "bad wgsl",
			},
		]);

		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			label: "late-throw",
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});

		// Allow microtasks to settle without awaiting ready.
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(unhandled).toHaveLength(0);

		expect(() => shader.dispatch()).toThrow(/late-throw/);
		expect(() => shader.dispatch()).toThrow(/bad wgsl/);

		process.off("unhandledRejection", onUnhandled);
	});

	it("exposes ready that resolves for valid shaders so callers can await safely", async () => {
		const shader = new ComputeShader({
			code: "@compute @workgroup_size(1) fn main() {}",
			workgroupCount: [1, 1, 1],
			bindingLayouts: [],
			useTimeBuffer: false,
			useExecutionCountBuffer: false,
		});
		await expect(shader.ready).resolves.toBeUndefined();
		expect(() => shader.dispatch()).not.toThrow();
	});
});
