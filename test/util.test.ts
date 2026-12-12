import { describe, expect, it, vi, afterEach } from "vitest";
import {
	cloneBindingLayouts,
	cloneRecordOfArrays,
	getCurrentTime,
	isValidWebGpuVarName,
} from "../src/util";

describe("isValidWebGpuVarName", () => {
	it("accepts typical WGSL identifiers", () => {
		expect(isValidWebGpuVarName("time")).toBe(true);
		expect(isValidWebGpuVarName("execution_count")).toBe(true);
		expect(isValidWebGpuVarName("_private")).toBe(true);
		expect(isValidWebGpuVarName("_foo")).toBe(true);
		expect(isValidWebGpuVarName("canvasWidth2")).toBe(true);
	});

	it("rejects invalid identifiers", () => {
		expect(isValidWebGpuVarName("")).toBe(false);
		expect(isValidWebGpuVarName("2bad")).toBe(false);
		expect(isValidWebGpuVarName("has-dash")).toBe(false);
		expect(isValidWebGpuVarName("has space")).toBe(false);
		expect(isValidWebGpuVarName("dot.name")).toBe(false);
	});

	it("rejects lone underscore and double-underscore prefixes per WGSL", () => {
		expect(isValidWebGpuVarName("_")).toBe(false);
		expect(isValidWebGpuVarName("__")).toBe(false);
		expect(isValidWebGpuVarName("__foo")).toBe(false);
		expect(isValidWebGpuVarName("___bar")).toBe(false);
	});

	it("rejects WGSL reserved keywords", () => {
		expect(isValidWebGpuVarName("var")).toBe(false);
		expect(isValidWebGpuVarName("fn")).toBe(false);
		expect(isValidWebGpuVarName("uniform")).toBe(false);
		expect(isValidWebGpuVarName("f32")).toBe(false);
		expect(isValidWebGpuVarName("array")).toBe(false);
		expect(isValidWebGpuVarName("override")).toBe(false);
		expect(isValidWebGpuVarName("alias")).toBe(false);
		expect(isValidWebGpuVarName("loop")).toBe(false);
		expect(isValidWebGpuVarName("switch")).toBe(false);
		expect(isValidWebGpuVarName("discard")).toBe(false);
		expect(isValidWebGpuVarName("diagnostic")).toBe(false);
		expect(isValidWebGpuVarName("requires")).toBe(false);
		expect(isValidWebGpuVarName("const")).toBe(false);
		expect(isValidWebGpuVarName("struct")).toBe(false);
		expect(isValidWebGpuVarName("const_assert")).toBe(false);
		// Spec reserved words (not keywords) must also be rejected.
		expect(isValidWebGpuVarName("NULL")).toBe(false);
		expect(isValidWebGpuVarName("co_await")).toBe(false);
		expect(isValidWebGpuVarName("writeonly")).toBe(false);
		expect(isValidWebGpuVarName("yield")).toBe(false);
	});
});

describe("cloneRecordOfArrays", () => {
	it("clones the record and each array value without sharing references", () => {
		const original = { a: [1, 2], b: [3] };
		const cloned = cloneRecordOfArrays(original);
		expect(cloned).toEqual(original);
		expect(cloned).not.toBe(original);
		expect(cloned.a).not.toBe(original.a);
		cloned.a.push(9);
		expect(original.a).toEqual([1, 2]);
	});
});

describe("cloneBindingLayouts", () => {
	it("deep-clones BindingDef objects so mutations stay local", () => {
		const def = { type: "var", name: "src", binding: { id: 1 } };
		const original = [{ default: [def] }];
		const cloned = cloneBindingLayouts(original);
		expect(cloned).toEqual(original);
		expect(cloned[0]).not.toBe(original[0]);
		expect(cloned[0].default[0]).not.toBe(def);
		cloned[0].default[0].binding = { id: 2 };
		expect(def.binding).toEqual({ id: 1 });
	});
});

describe("getCurrentTime", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("returns performance.now() / 1000 when performance is available", () => {
		vi.stubGlobal("performance", { now: () => 2500 });
		expect(getCurrentTime()).toBe(2.5);
	});

	it("falls back to Date.now() / 1000 when performance is missing", () => {
		vi.stubGlobal("performance", undefined);
		const spy = vi.spyOn(Date, "now").mockReturnValue(4000);
		expect(getCurrentTime()).toBe(4);
		spy.mockRestore();
	});
});
