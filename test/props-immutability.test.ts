import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shader } from "../src/shader";
import ComputeShader from "../src/compute-shader";
import RenderShader2d from "../src/render-shader-2d";
import { StorageBuffer, UniformBuffer } from "../src/shader-buffer";
import {
	createMockCanvas,
	setupShaderWithMockDevice,
} from "./webgpu-mock";

/** Deep-freeze plain objects/arrays for immutability tests. Leaves class instances alone. */
function deepFreeze<T>(value: T): T {
	if (value === null || typeof value !== "object") return value;
	if (Object.isFrozen(value)) return value;

	if (Array.isArray(value)) {
		for (const item of value) deepFreeze(item);
		return Object.freeze(value);
	}

	// Skip typed arrays / buffers / DOM-like hosts (canvas, GPU buffers).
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

function snapshot<T>(value: T): T {
	return structuredClone(value);
}

describe("caller props immutability (PER-1837)", () => {
	beforeEach(async () => {
		await setupShaderWithMockDevice();
		vi.stubGlobal("performance", { now: () => 1000 });
	});

	afterEach(() => {
		Shader.resetForTests();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	describe("ComputeShader", () => {
		it("constructs with deeply frozen props when built-ins are enabled", () => {
			const codeLines = ["@compute @workgroup_size(1)", "fn main() {}"];
			const bindingLayouts: [] = [];
			const workgroupCount: [number, number, number] = [8, 4, 1];
			const props = deepFreeze({
				code: codeLines,
				workgroupCount,
				bindingLayouts,
			});
			const before = snapshot({
				code: [...codeLines],
				workgroupCount: [...workgroupCount],
				bindingLayouts: [...bindingLayouts],
			});

			let shader!: ComputeShader;
			expect(() => {
				shader = new ComputeShader(props);
			}).not.toThrow();

			expect(props).toEqual(before);
			expect(Object.isFrozen(props)).toBe(true);
			expect(shader.props.useTimeBuffer).toBe(true);
			expect(shader.props.useExecutionCountBuffer).toBe(true);
			expect(shader.props.bindingLayouts).toHaveLength(1);
			expect(props.bindingLayouts).toHaveLength(0);
			expect(props).not.toHaveProperty("useTimeBuffer");
			expect(props).not.toHaveProperty("timeBufferName");
		});

		it("constructs with deeply frozen props when built-ins are disabled", () => {
			const props = deepFreeze({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1] as [number, number],
				bindingLayouts: [],
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const before = snapshot(props);

			const shader = new ComputeShader(props);

			expect(props).toEqual(before);
			expect(shader.props.bindingLayouts).toHaveLength(0);
			expect(shader.timeBuffer).toBeUndefined();
			expect(shader.executionCountBuffer).toBeUndefined();
		});

		it("does not mutate caller bindingLayouts or custom storage bindings", () => {
			const storage = new StorageBuffer({
				dataType: "array<f32>",
				size: 4,
				canCopyDst: true,
			});
			const binding = deepFreeze({
				type: "storage" as const,
				name: "values",
				binding: storage,
			});
			const group = deepFreeze({ default: [binding] });
			const bindingLayouts = deepFreeze([group]);
			const props = deepFreeze({
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1] as [number, number, number],
				bindingLayouts,
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});
			const before = {
				bindingLayoutsLength: props.bindingLayouts.length,
				groupKeys: Object.keys(props.bindingLayouts[0]),
				bindingsLength: props.bindingLayouts[0].default.length,
			};

			const shader = new ComputeShader(props);

			expect(props.bindingLayouts).toHaveLength(before.bindingLayoutsLength);
			expect(Object.keys(props.bindingLayouts[0])).toEqual(before.groupKeys);
			expect(props.bindingLayouts[0].default).toHaveLength(before.bindingsLength);
			expect(shader.props.bindingLayouts[0].default[0].name).toBe("values");
		});

		it("reusing the same props across two shaders does not accumulate built-ins", () => {
			const props = {
				code: "@compute @workgroup_size(1) fn main() {}",
				workgroupCount: [1, 1, 1] as [number, number, number],
				bindingLayouts: [] as { default?: never[] }[],
			};
			const before = snapshot(props);

			const first = new ComputeShader(props);
			const second = new ComputeShader(props);

			expect(props).toEqual(before);
			expect(props.bindingLayouts).toHaveLength(0);
			expect(first.props.bindingLayouts).toHaveLength(1);
			expect(second.props.bindingLayouts).toHaveLength(1);
			expect(first.props.bindingLayouts).not.toBe(second.props.bindingLayouts);
			expect(first.timeBuffer).not.toBe(second.timeBuffer);
			expect(first.executionCountBuffer).not.toBe(second.executionCountBuffer);
		});
	});

	describe("RenderShader2d", () => {
		it("constructs with deeply frozen props and default float size buffers", () => {
			const canvas = createMockCanvas(64, 32);
			const props = deepFreeze({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas,
				bindingLayouts: [],
			});

			expect(() => new RenderShader2d(props)).not.toThrow();
			const shader = new RenderShader2d(props);

			expect(props.bindingLayouts).toHaveLength(0);
			expect(props).not.toHaveProperty("sizeBufferStyle");
			expect(props).not.toHaveProperty("canvasWidthName");
			expect(shader.props.sizeBufferStyle).toBe("floats");
			expect(shader.widthBuffer).toBeDefined();
			expect(shader.heightBuffer).toBeDefined();
			expect(shader.props.bindingLayouts.length).toBeGreaterThan(0);
		});

		it("constructs with deeply frozen props for vector and none sizeBufferStyle", () => {
			const vectorProps = deepFreeze({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas: createMockCanvas(),
				bindingLayouts: [],
				sizeBufferStyle: "vector" as const,
			});
			const noneProps = deepFreeze({
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas: createMockCanvas(),
				bindingLayouts: [],
				sizeBufferStyle: "none" as const,
				useTimeBuffer: false,
				useExecutionCountBuffer: false,
			});

			const vectorShader = new RenderShader2d(vectorProps);
			const noneShader = new RenderShader2d(noneProps);

			expect(vectorProps.bindingLayouts).toHaveLength(0);
			expect(noneProps.bindingLayouts).toHaveLength(0);
			expect(vectorShader.sizeVectorBuffer).toBeDefined();
			expect(noneShader.widthBuffer).toBeUndefined();
			expect(noneShader.sizeVectorBuffer).toBeUndefined();
			expect(noneShader.propsBuffer).toBeUndefined();
			expect(noneShader.props.bindingLayouts).toHaveLength(0);
		});

		it("reusing the same props across two render shaders does not leak built-ins", () => {
			const props = {
				code: "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
				canvas: createMockCanvas(),
				bindingLayouts: [] as Record<string, never>[],
			};
			const beforeLayouts = props.bindingLayouts.length;

			const first = new RenderShader2d(props);
			const second = new RenderShader2d(props);

			expect(props.bindingLayouts).toHaveLength(beforeLayouts);
			expect(first.props.bindingLayouts).toHaveLength(1);
			expect(second.props.bindingLayouts).toHaveLength(1);
			expect(first.widthBuffer).not.toBe(second.widthBuffer);
		});
	});

	describe("ShaderBuffer constructors", () => {
		it("UniformBuffer does not mutate frozen primitive props", () => {
			const props = deepFreeze({
				dataType: "f32" as const,
				canCopyDst: true,
				canCopySrc: false,
			});
			const before = snapshot(props);

			const buffer = new UniformBuffer(props);

			expect(props).toEqual(before);
			expect(buffer.props).not.toBe(props);
			expect(buffer.sizeBytes).toBe(4);
		});

		it("StorageBuffer does not mutate frozen array props", () => {
			const initialValue = Object.freeze([1, 2, 3, 4]);
			const props = deepFreeze({
				dataType: "array<f32>" as const,
				size: 4,
				canCopyDst: true,
				initialValue,
			});
			const before = snapshot({
				dataType: props.dataType,
				size: props.size,
				canCopyDst: props.canCopyDst,
				initialValue: [...initialValue],
			});

			expect(() => new StorageBuffer(props)).not.toThrow();
			expect({
				dataType: props.dataType,
				size: props.size,
				canCopyDst: props.canCopyDst,
				initialValue: [...props.initialValue!],
			}).toEqual(before);
		});

		it("UniformBuffer does not mutate frozen struct field layouts", () => {
			const fields = deepFreeze([
				{ name: "pos", dataType: "vec3<f32>" as const },
				{ name: "mass", dataType: "f32" as const },
			]);
			const props = deepFreeze({
				dataType: "struct" as const,
				structName: "Particle",
				fields,
				canCopyDst: true,
			});
			const before = snapshot({
				structName: props.structName,
				fields: props.fields.map((f) => ({ ...f })),
			});

			const buffer = new UniformBuffer(props);

			expect(props.structName).toBe(before.structName);
			expect(props.fields).toEqual(before.fields);
			expect(buffer.structFields).not.toBe(props.fields);
			expect(buffer.structName).toBe("Particle");
		});

		it("does not mutate nested frozen struct field trees", () => {
			const nestedFields = deepFreeze([
				{ name: "x", dataType: "f32" as const },
				{ name: "y", dataType: "f32" as const },
			]);
			const fields = deepFreeze([
				{
					name: "inner",
					dataType: "struct" as const,
					structName: "Inner",
					fields: nestedFields,
				},
				{ name: "w", dataType: "f32" as const },
			]);
			const props = deepFreeze({
				dataType: "struct" as const,
				structName: "Outer",
				fields,
			});
			const before = snapshot({
				fields: props.fields.map((f) => ({
					...f,
					fields: f.fields?.map((n) => ({ ...n })),
				})),
			});

			expect(() => new StorageBuffer(props)).not.toThrow();
			expect(
				props.fields.map((f) => ({
					...f,
					fields: f.fields?.map((n) => ({ ...n })),
				}))
			).toEqual(before.fields);
		});
	});
});
