import { describe, expect, it } from "vitest";
import {
	countPreludeLines,
	formatCompilationMessage,
	mapShaderLine,
} from "../src/shader-helpers";

describe("countPreludeLines", () => {
	it("counts a trailing blank prelude as one line", () => {
		expect(countPreludeLines("\r\n")).toBe(1);
	});

	it("counts one binding plus trailing blank as two lines", () => {
		const prelude =
			"@group(0) @binding(0) var<uniform> u: f32;\r\n" + "\r\n";
		expect(countPreludeLines(prelude)).toBe(2);
	});

	it("counts multiple bindings plus trailing blank", () => {
		const prelude =
			"@group(0) @binding(0) var<storage, read_write> a: f32;\r\n" +
			"@group(0) @binding(1) var<uniform> b: f32;\r\n" +
			"@group(1) @binding(0) var<uniform> time: f32;\r\n" +
			"\r\n";
		expect(countPreludeLines(prelude)).toBe(4);
	});

	it("returns 0 for an empty prelude", () => {
		expect(countPreludeLines("")).toBe(0);
	});
});

describe("mapShaderLine", () => {
	it("maps user lines by subtracting the prelude offset", () => {
		expect(mapShaderLine(5, 3)).toEqual({ kind: "user", line: 2 });
		expect(mapShaderLine(4, 3)).toEqual({ kind: "user", line: 1 });
		expect(mapShaderLine(1, 0)).toEqual({ kind: "user", line: 1 });
	});

	it("marks lines that fall inside the generated prelude", () => {
		expect(mapShaderLine(1, 3)).toEqual({ kind: "prelude", line: 1 });
		expect(mapShaderLine(3, 3)).toEqual({ kind: "prelude", line: 3 });
	});
});

describe("formatCompilationMessage", () => {
	it("includes label, remapped user line/column, and WGSL message", () => {
		const text = formatCompilationMessage(
			{
				type: "error",
				lineNum: 5,
				linePos: 12,
				message: "unresolved value 'foo'",
			},
			{ label: "blur-pass", preludeLineCount: 3 }
		);
		expect(text).toContain("blur-pass");
		expect(text).toContain("line 2");
		expect(text).toContain("column 12");
		expect(text).toContain("unresolved value 'foo'");
		expect(text).not.toMatch(/line 5\b/);
	});

	it("clearly marks generated prelude lines instead of negative numbers", () => {
		const text = formatCompilationMessage(
			{
				type: "error",
				lineNum: 2,
				linePos: 1,
				message: "invalid binding",
			},
			{ label: "mine", preludeLineCount: 4 }
		);
		expect(text.toLowerCase()).toMatch(/generated prelude|prelude/);
		expect(text).toContain("line 2");
		expect(text).not.toContain("line -");
		expect(text).toContain("invalid binding");
	});
});
