import { describe, expect, it, vi } from "vitest";
import {
	advanceBuiltinTime,
	buildBuiltinUniformBindings,
	nextExecutionCount,
	resolveBindGroupKey,
	selectBindGroup,
} from "../src/shader-helpers";
import type { BindingDef } from "../src/shader-types";

describe("advanceBuiltinTime", () => {
	it("initializes lastTime on first call and leaves time at 0", () => {
		const state = { time: 0, lastTime: 0, executionCount: 0 };
		const value = advanceBuiltinTime(state, 10);
		expect(value).toBe(0);
		expect(state.time).toBe(0);
		expect(state.lastTime).toBe(10);
	});

	it("accumulates elapsed seconds across calls", () => {
		const state = { time: 0, lastTime: 0, executionCount: 0 };
		advanceBuiltinTime(state, 1);
		const value = advanceBuiltinTime(state, 1.5);
		expect(value).toBeCloseTo(0.5);
		expect(state.time).toBeCloseTo(0.5);
		expect(state.lastTime).toBe(1.5);
	});
});

describe("nextExecutionCount", () => {
	it("returns the current count then increments", () => {
		const state = { time: 0, lastTime: 0, executionCount: 0 };
		expect(nextExecutionCount(state)).toBe(0);
		expect(nextExecutionCount(state)).toBe(1);
		expect(state.executionCount).toBe(2);
	});
});

describe("resolveBindGroupKey", () => {
	it("returns the requested name when provided", () => {
		expect(resolveBindGroupKey({ a: 1, b: 2 }, "b")).toBe("b");
	});

	it("falls back to the first key when no request is provided", () => {
		expect(resolveBindGroupKey({ first: 1, second: 2 })).toBe("first");
	});
});

describe("selectBindGroup", () => {
	it("returns the matching bind group", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const groups = { default: { id: "default" }, alt: { id: "alt" } };
		expect(selectBindGroup(groups, 0, { 0: "alt" })).toEqual({ id: "alt" });
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it("falls back to the first group and warns when missing", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const groups = { default: { id: "default" } };
		expect(selectBindGroup(groups, 2, { 2: "missing" })).toBeUndefined();
		expect(warn).toHaveBeenCalledOnce();
		expect(String(warn.mock.calls[0][0])).toContain("missing");
		warn.mockRestore();
	});
});

describe("buildBuiltinUniformBindings", () => {
	it("returns null when neither time nor execution buffers exist", () => {
		expect(buildBuiltinUniformBindings({})).toBeNull();
	});

	it("builds time and execution-count bindings with extras", () => {
		const timeBuffer = { kind: "time" } as unknown as BindingDef["binding"];
		const countBuffer = { kind: "count" } as unknown as BindingDef["binding"];
		const extra: BindingDef = {
			type: "uniform",
			name: "canvas_width",
			binding: { kind: "width" } as unknown as BindingDef["binding"],
		};

		const bindings = buildBuiltinUniformBindings({
			timeBuffer,
			executionCountBuffer: countBuffer,
			timeBufferName: "time",
			executionCountBufferName: "execution_count",
			extraBindings: [extra],
		});

		expect(bindings).toEqual([
			{ type: "uniform", name: "time", binding: timeBuffer },
			{ type: "uniform", name: "execution_count", binding: countBuffer },
			extra,
		]);
	});

	it("omits missing built-in buffers while keeping extras", () => {
		const timeBuffer = { kind: "time" } as unknown as BindingDef["binding"];
		const bindings = buildBuiltinUniformBindings({
			timeBuffer,
			timeBufferName: "t",
			extraBindings: [],
		});
		expect(bindings).toEqual([
			{ type: "uniform", name: "t", binding: timeBuffer },
		]);
	});

	it("keeps canvas-size extras when time and execution-count buffers are absent (PER-1836)", () => {
		const width: BindingDef = {
			type: "uniform",
			name: "canvas_width",
			binding: { kind: "width" } as unknown as BindingDef["binding"],
		};
		const height: BindingDef = {
			type: "uniform",
			name: "canvas_height",
			binding: { kind: "height" } as unknown as BindingDef["binding"],
		};

		expect(
			buildBuiltinUniformBindings({
				extraBindings: [width, height],
			})
		).toEqual([width, height]);
	});
});
