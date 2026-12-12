import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pkgExports from "../src/index";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRoot(name: string): string {
	return readFileSync(path.join(root, name), "utf8");
}

function packageJson(): {
	files?: string[];
} {
	return JSON.parse(readRoot("package.json")) as { files?: string[] };
}

describe("PER-1841 doc and package hygiene", () => {
	it("ships llms.txt and readme.vibe.md at the repo root", () => {
		expect(existsSync(path.join(root, "llms.txt"))).toBe(true);
		expect(existsSync(path.join(root, "readme.vibe.md"))).toBe(true);
	});

	it("links readme.vibe.md and llms.txt from README.md", () => {
		const readme = readRoot("readme.md");
		expect(readme).toMatch(/readme\.vibe\.md/);
		expect(readme).toMatch(/llms\.txt/);
	});

	it("includes llms.txt and readme.vibe.md in package.json files when files is set", () => {
		const files = packageJson().files;
		expect(files).toBeDefined();
		expect(files).toEqual(expect.arrayContaining(["llms.txt", "readme.vibe.md"]));
	});

	it("rejects stale bindLayouts / BindingLayoutDef / execution_counter names in docs", () => {
		for (const name of ["readme.md", "readme.vibe.md", "llms.txt"] as const) {
			const text = readRoot(name);
			expect(text, `${name} must not mention bindLayouts`).not.toMatch(/\bbindLayouts\b/);
			expect(text, `${name} must not mention BindingLayoutDef`).not.toMatch(/\bBindingLayoutDef\b/);
			expect(text, `${name} must not mention execution_counter`).not.toMatch(/\bexecution_counter\b/);
		}
	});

	it("rejects removed Bitonic Sort / Audio Processor references in docs", () => {
		for (const name of ["readme.md", "readme.vibe.md", "llms.txt"] as const) {
			const text = readRoot(name);
			expect(text, `${name} must not mention Bitonic Sort`).not.toMatch(/Bitonic Sort/i);
			expect(text, `${name} must not mention Audio Processor`).not.toMatch(/Audio Processor/i);
			expect(text, `${name} must not mention bitonic-sort`).not.toMatch(/bitonic-sort/i);
			expect(text, `${name} must not mention audio-processor`).not.toMatch(/audio-processor/i);
		}
	});

	it("uses quoted wgsl-plus #binding syntax in docs", () => {
		for (const name of ["readme.md", "readme.vibe.md", "llms.txt"] as const) {
			const text = readRoot(name);
			const unquoted = text.match(/#binding\s+[A-Za-z_][\w]*/g) ?? [];
			expect(unquoted, `${name} must not use unquoted #binding names`).toEqual([]);
			if (text.includes("#binding")) {
				expect(text).toMatch(/#binding\s+"[^"]+"/);
			}
		}
	});

	it("documents bindingLayouts and execution_count with the real names", () => {
		for (const name of ["readme.md", "readme.vibe.md", "llms.txt"] as const) {
			const text = readRoot(name);
			expect(text).toMatch(/\bbindingLayouts\b/);
			expect(text).toMatch(/\bexecution_count\b/);
		}
	});

	it("exports the key documented public API from src/index.ts", () => {
		const required = [
			"Shader",
			"ComputeShader",
			"RenderShader2d",
			"ShaderBuffer",
			"StorageBuffer",
			"UniformBuffer",
			"IndirectBuffer",
			"ShaderTexture",
			"ShaderSampler",
			"PingPongTexturePair",
			"ShaderCommandBatch",
			"recordPasses",
			"submitPasses",
			"releasePassRecording",
			"calcWorkgroups",
			"dispatchSize",
			"normalizeWorkgroupSize",
			"resolveBlendState",
			"measurePass",
			"createTimestampProfiler",
			"ShaderCompilationError",
			"ShaderValidationError",
			"countPreludeLines",
			"mapShaderLine",
			"formatCompilationMessage",
		] as const;

		for (const name of required) {
			expect(pkgExports, `missing export ${name}`).toHaveProperty(name);
		}

		expect(typeof pkgExports.Shader.initialize).toBe("function");
		expect(typeof pkgExports.Shader.onDeviceLost).toBe("function");
		expect(typeof pkgExports.Shader.getDevice).toBe("function");
	});

	it("does not reintroduce removed gallery examples", () => {
		const galleryIndex = readFileSync(
			path.join(root, "examples/gallery/src/examples/index.ts"),
			"utf8"
		);
		expect(galleryIndex).not.toMatch(/bitonic/i);
		expect(galleryIndex).not.toMatch(/audio/i);
		expect(existsSync(path.join(root, "examples/gallery/src/examples/bitonic-sort.ts"))).toBe(false);
		expect(existsSync(path.join(root, "examples/gallery/src/examples/audio-processor.ts"))).toBe(false);
	});

	it("fixes JSDoc default for executionCountBufferName in source", () => {
		const types = readFileSync(path.join(root, "src/shader-types.ts"), "utf8");
		expect(types).not.toMatch(/@default\s+"execution_counter"/);
		expect(types).toMatch(/@default\s+"execution_count"/);
		expect(types).not.toMatch(/\bbindingGroups\b/);
	});
});
