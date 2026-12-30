import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	escapeHtml,
	slugifyHeading,
	rewriteDocHref,
	highlightCode,
	renderMarkdown,
} from "../site/utils/markdown";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS_DIR = path.join(REPO_ROOT, "docs");
const SITE_DIR = path.join(REPO_ROOT, "site");

const EXPECTED_SECTIONS = [
	"Getting Started",
	"Core Pipelines",
	"GPU Resources & Pipelines",
	"Diagnostics & Reference",
] as const;

const EXPECTED_DOC_FILES = [
	"introduction.md",
	"installation.md",
	"initialization.md",
	"compute-shaders.md",
	"buffers.md",
	"render-shaders-2d.md",
	"textures-samplers-ping-pong.md",
	"offscreen-chaining.md",
	"error-diagnostics.md",
	"api-reference.md",
	"ai-agent-docs.md",
] as const;

const STRUCTURE_ENTRY_PATTERN = /^-\s+`([^`]+\.md)`:\s*(.+)$/;

function readDoc(filename: string): string {
	return fs.readFileSync(path.join(DOCS_DIR, filename), "utf8");
}

describe("docs/structure.md contract & corpus completeness", () => {
	it("exists, is non-empty, and defines the 4 expected sections in order", () => {
		const structurePath = path.join(DOCS_DIR, "structure.md");
		expect(fs.existsSync(structurePath)).toBe(true);

		const content = fs.readFileSync(structurePath, "utf8");
		expect(content.trim().length).toBeGreaterThan(0);

		const sections = content
			.split(/\r?\n/)
			.map((line) => line.trim())
			.map((line) => /^##\s+(.+)$/.exec(line)?.[1]?.trim())
			.filter((heading): heading is string => Boolean(heading));

		expect(sections).toEqual([...EXPECTED_SECTIONS]);
	});

	it("parses to the exact 11 documentation files in §6.2 order using generate-llms-txt.js syntax", () => {
		const content = readDoc("structure.md");
		const entries: Array<{ file: string; title: string }> = [];

		for (const rawLine of content.split(/\r?\n/)) {
			const match = STRUCTURE_ENTRY_PATTERN.exec(rawLine.trim());
			if (match) {
				entries.push({
					file: match[1].trim(),
					title: match[2].trim(),
				});
			}
		}

		expect(entries.map((entry) => entry.file)).toEqual([...EXPECTED_DOC_FILES]);
		for (const entry of entries) {
			expect(entry.title.length).toBeGreaterThan(0);
		}
	});

	it("has every listed documentation file present and non-empty under docs/", () => {
		for (const file of EXPECTED_DOC_FILES) {
			const fullPath = path.join(DOCS_DIR, file);
			expect(fs.existsSync(fullPath), `Missing docs file: docs/${file}`).toBe(true);
			const content = fs.readFileSync(fullPath, "utf8");
			expect(content.trim().length, `Empty docs file: docs/${file}`).toBeGreaterThan(0);
		}
	});
});

describe("stale identifier & @internal / unexported symbol guards", () => {
	const corpusFiles = ["structure.md", ...EXPECTED_DOC_FILES];

	const staleIdentifiers = [
		"bindLayouts",
		"BindingLayoutDef",
		"execution_counter",
	] as const;

	const internalOrUnexportedSymbols = [
		"resetForTests",
		"deviceLostListenerCountForTests",
		"ownsDeviceForTests",
		"VertexBuffer",
		"IndexBuffer",
		"retainPassStaging",
	] as const;

	it("contains zero stale identifiers across docs/structure.md and all 11 docs pages", () => {
		for (const file of corpusFiles) {
			const content = readDoc(file);
			for (const identifier of staleIdentifiers) {
				const pattern = new RegExp(`\\b${identifier}\\b`);
				expect(
					pattern.test(content),
					`Found stale identifier "${identifier}" in docs/${file}`,
				).toBe(false);
			}
		}
	});

	it("contains zero @internal or unexported symbols across docs/structure.md and all 11 docs pages", () => {
		for (const file of corpusFiles) {
			const content = readDoc(file);
			for (const symbol of internalOrUnexportedSymbols) {
				const pattern = new RegExp(`\\b${symbol}\\b`);
				expect(
					pattern.test(content),
					`Found @internal/unexported symbol "${symbol}" in docs/${file}`,
				).toBe(false);
			}
		}
	});
});

describe("key API accuracy & public export coverage", () => {
	it("documents initialization lifecycle, BYO device/adapter, and 0.3.1 vs 0.3.2 Shader.adapter nuance", () => {
		const content = readDoc("initialization.md");
		expect(content).toContain("Shader.dispose");
		expect(content).toContain("Shader.destroy");
		expect(content).toContain("onDeviceLost");
		expect(content).toContain("presentationFormat");
		expect(content).toContain("Shader.adapter");
		expect(content).toContain("0.3.1");
		expect(content).toContain("0.3.2");
	});

	it("documents compute shader bindings, swapping, read-only-storage, and workgroup props", () => {
		const content = readDoc("compute-shaders.md");
		expect(content).toContain("setBinding");
		expect(content).toContain("swapBindings");
		expect(content).toContain("read-only-storage");
		expect(content).toContain("bindingLayouts");
		expect(content).toContain("workgroupCount");
		expect(content).toContain("workgroupSize");
	});

	it("documents bool -> u32 host mapping, internal staging reads, and unsupported user MAP_READ / MAP_WRITE", () => {
		const content = readDoc("buffers.md");
		expect(content).toMatch(/\bbool\b[\s\S]*\bu32\b/);
		expect(content).toContain("canCopySrc");
		expect(content).toMatch(/staging/i);
		expect(content).toContain("MAP_READ");
		expect(content).toContain("MAP_WRITE");
	});

	it("documents the fullscreen-quad rendering limitation in both introduction.md and render-shaders-2d.md", () => {
		for (const file of ["introduction.md", "render-shaders-2d.md"]) {
			const content = readDoc(file);
			expect(content, `Expected fullscreen quad note in docs/${file}`).toMatch(/fullscreen quad/i);
			expect(content, `Expected custom vertex buffer limitation in docs/${file}`).toMatch(/vertex buffer/i);
		}
	});

	it("documents awaiting ready before encodePass and command-batch chaining helpers", () => {
		const content = readDoc("offscreen-chaining.md");
		expect(content).toMatch(/ready/);
		expect(content).toContain("encodePass");
		expect(content).toContain("submitPasses");
		expect(content).toContain("recordPasses");
		expect(content).toContain("releasePassRecording");
		expect(content).toContain("ShaderCommandBatch");
	});

	it("documents every public export from src/index.ts in docs/api-reference.md", () => {
		const content = readDoc("api-reference.md");

		expect(content).toContain("setBinding");
		expect(content).toContain("swapBindings");
		expect(content).toContain("read-only-storage");
		expect(content).toMatch(/\bbool\b[\s\S]*\bu32\b/);

		const publicCoreClasses = [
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
		] as const;

		const publicErrorClasses = [
			"ShaderCompilationError",
			"ShaderValidationError",
		] as const;

		const publicFunctions = [
			"recordPasses",
			"submitPasses",
			"releasePassRecording",
			"calcWorkgroups",
			"dispatchSize",
			"normalizeWorkgroupSize",
			"resolveBlendState",
			"measurePass",
			"createTimestampProfiler",
			"countPreludeLines",
			"mapShaderLine",
			"formatCompilationMessage",
		] as const;

		const publicTypes = [
			"DeviceLostListener",
			"InitializeOptions",
			"BlendPreset",
			"MeasurePassResult",
			"TimestampProfiler",
			"BaseShaderProps",
			"BindingDef",
			"BindingGroupDef",
			"BindingType",
			"ShaderDefineValue",
			"ComputeShaderProps",
			"ComputePassOptions",
			"RenderShader2dProps",
			"RenderPassOptions",
			"ShaderBindingResource",
			"BufferProps",
			"StructField",
			"WgslPrimative",
			"WgslAtomic",
			"WgslVec",
			"WgslMatrix",
			"WgslArray",
			"WgslStruct",
			"WgslTexture",
			"WgslStorageFormat",
			"WgslSampler",
			"Usage",
			"TextureProps",
			"StorageTextureAccess",
			"GpuStorageTextureAccess",
			"TextureBindingRole",
			"ShaderTextureRenderViewMeta",
			"PingPongTexturePairProps",
			"SamplerProps",
			"MappedShaderLine",
			"CompilationMessageLike",
		] as const;

		const allPublicExports = [
			...publicCoreClasses,
			...publicErrorClasses,
			...publicFunctions,
			...publicTypes,
		];

		expect(allPublicExports).toHaveLength(61);

		for (const symbol of allPublicExports) {
			const pattern = new RegExp(`\\b${symbol}\\b`);
			expect(
				pattern.test(content),
				`Missing public export "${symbol}" in docs/api-reference.md`,
			).toBe(true);
		}
	});
});

describe("loader glob ownership boundary & HTML wiring", () => {
	it("keeps both ../docs Vite globs exclusively in site/documentation.ts", () => {
		const loaderSource = fs.readFileSync(path.join(SITE_DIR, "documentation.ts"), "utf8");
		expect(loaderSource).toContain('import.meta.glob("../docs/structure.md"');
		expect(loaderSource).toContain('import.meta.glob("../docs/*.md"');
	});

	it("keeps site/utils/markdown.ts free of import.meta.glob and DOM globals", () => {
		const rendererSource = fs.readFileSync(path.join(SITE_DIR, "utils", "markdown.ts"), "utf8");
		expect(rendererSource).not.toContain("import.meta.glob");
		expect(rendererSource).not.toMatch(/\b(?:document|window|DOMParser)\b/);
	});

	it("wires site/documentation.html to ./documentation.ts and preserves Phase 1 invariants", () => {
		const html = fs.readFileSync(path.join(SITE_DIR, "documentation.html"), "utf8");
		expect(html).toContain('<script type="module" src="./documentation.ts"></script>');
		expect(html).toContain('<link rel="llms" href="./llms.txt" />');
		expect(html).toContain('id="docs-sidebar"');
		expect(html).toContain('id="docs-sidebar-toggle"');
		expect(html).toContain('id="docs-sidebar-body"');
		expect(html).toContain('id="docs-nav"');
		expect(html).toContain('id="docs-content"');
		expect(html).toContain("0.3.2");
		expect(html).toContain("MIT License");
		expect(html).toContain("2024 Joshua Sideris");
		expect(html).not.toMatch(/["']\/assets\//);
	});
});

describe("markdown renderer unit tests & real-corpus render checks", () => {
	describe("rewriteDocHref & link rendering", () => {
		it("rewrites relative .md links and fragments to hash routes", () => {
			expect(rewriteDocHref("buffers.md")).toBe("#buffers");
			expect(rewriteDocHref("./installation.md")).toBe("#installation");
			expect(rewriteDocHref("buffers.md#struct-buffers")).toBe("#buffers/struct-buffers");
			expect(rewriteDocHref("./buffers.md#struct-buffers")).toBe("#buffers/struct-buffers");
		});

		it("preserves same-page fragments, non-.md relative links, and external links", () => {
			expect(rewriteDocHref("#overview")).toBe("#overview");
			expect(rewriteDocHref("./showcase.html")).toBe("./showcase.html");
			expect(rewriteDocHref("./llms.txt")).toBe("./llms.txt");
			expect(rewriteDocHref("https://github.com/JSideris/simple-compute-shaders")).toBe(
				"https://github.com/JSideris/simple-compute-shaders",
			);
			expect(rewriteDocHref("http://example.com")).toBe("http://example.com");

			const html = renderMarkdown(
				[
					"[Buffers](buffers.md#struct-buffers)",
					"[Showcase](./showcase.html)",
					"[LLMs](./llms.txt)",
					"[GitHub](https://github.com/JSideris/simple-compute-shaders)",
					"[Example](http://example.com)",
				].join(" | "),
			);

			expect(html).toContain('<a href="#buffers/struct-buffers">Buffers</a>');
			expect(html).toContain('<a href="./showcase.html">Showcase</a>');
			expect(html).toContain('<a href="./llms.txt">LLMs</a>');
			expect(html).not.toContain('href="./showcase.html" target="_blank"');
			expect(html).not.toContain('href="./llms.txt" target="_blank"');
			expect(html).toContain(
				'<a href="https://github.com/JSideris/simple-compute-shaders" target="_blank" rel="noopener noreferrer">GitHub</a>',
			);
			expect(html).toContain(
				'<a href="http://example.com" target="_blank" rel="noopener noreferrer">Example</a>',
			);
		});

		it("neutralizes dangerous URI schemes in rewriteDocHref, links, and images", () => {
			const dangerous = [
				"javascript:alert(1)",
				"JaVaScRiPt:alert(1)",
				"java\tscript:alert(1)",
				"vbscript:msgbox(1)",
				"data:text/html,<script>alert(1)</script>",
			];

			for (const uri of dangerous) {
				expect(rewriteDocHref(uri), `Expected "${uri}" to be neutralized`).toBe("#");
			}

			const html = renderMarkdown(
				[
					"[bad1](javascript:alert(1))",
					"[bad2](JaVaScRiPt:alert(1))",
					"[bad3](vbscript:msgbox(1))",
					"![badimg](data:text/html,<script>alert(1)</script>)",
				].join("\n\n"),
			);

			expect(html).toContain('<a href="#">bad1</a>');
			expect(html).toContain('<a href="#">bad2</a>');
			expect(html).toContain('<a href="#">bad3</a>');
			expect(html).toContain('<img src="#" alt="badimg" />');
			expect(html).not.toContain("javascript:");
			expect(html).not.toContain("vbscript:");
			expect(html).not.toContain("data:text/html");
		});
	});

	describe("HTML escaping & WGSL angle-bracket safety", () => {
		it("escapes all 5 HTML special characters", () => {
			expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
		});

		it("escapes WGSL generic angle brackets and HTML tags across prose, inline code, and fenced code", () => {
			const md = [
				'Prose: array<f32>, vec3<u32>, texture_storage_2d<rgba8unorm, write>, <link rel="llms" href="./llms.txt" />.',
				"",
				'Inline: `array<f32>`, `vec3<u32>`, `texture_storage_2d<rgba8unorm, write>`, `<link rel="llms" href="./llms.txt" />`.',
				"",
				"```wgsl",
				"var<storage, read_write> data: array<f32>;",
				"var output: texture_storage_2d<rgba8unorm, write>;",
				"fn main(@builtin(global_invocation_id) id: vec3<u32>) {}",
				"```",
			].join("\n");

			const html = renderMarkdown(md);
			expect(html).toContain("array&lt;f32&gt;");
			expect(html).toContain("vec3&lt;u32&gt;");
			expect(html).toContain("texture_storage_2d&lt;rgba8unorm, write&gt;");
			expect(html).toContain("&lt;link rel=&quot;llms&quot; href=&quot;./llms.txt&quot; /&gt;");
			expect(html).not.toContain("<f32>");
			expect(html).not.toContain("<u32>");
			expect(html).not.toContain("<rgba8unorm");
			expect(html).not.toContain("<link ");
		});
	});

	describe("headings & deterministic deduplicated IDs", () => {
		it("deduplicates repeated headings with -1, -2 suffixes", () => {
			const html = renderMarkdown("# Next Steps\n\n## Next Steps\n\n### Next Steps");
			expect(html).toContain('<h1 id="next-steps">Next Steps</h1>');
			expect(html).toContain('<h2 id="next-steps-1">Next Steps</h2>');
			expect(html).toContain('<h3 id="next-steps-2">Next Steps</h3>');
		});

		it("strips inline markdown when slugifying headings", () => {
			expect(slugifyHeading("`Shader.initialize()` & Lifecycle")).toBe(
				"shader-initialize-lifecycle",
			);
			const html = renderMarkdown("## `Shader.initialize()` & Lifecycle");
			expect(html).toContain(
				'<h2 id="shader-initialize-lifecycle"><code>Shader.initialize()</code> &amp; Lifecycle</h2>',
			);
		});
	});

	describe("block & inline constructs", () => {
		it("renders GFM pipe tables inside .table-wrap with alignments and preserves pipes in inline code", () => {
			const md = [
				"| Prop | Type | Default |",
				"| :--- | :---: | ---: |",
				"| `code` | `string | string[]` | required |",
			].join("\n");

			const html = renderMarkdown(md);
			expect(html).toContain('<div class="table-wrap"><table><thead>');
			expect(html).toContain('<th style="text-align:left">Prop</th>');
			expect(html).toContain('<th style="text-align:center">Type</th>');
			expect(html).toContain('<th style="text-align:right">Default</th>');
			expect(html).toContain('<td style="text-align:center"><code>string | string[]</code></td>');
			expect(html).toContain("</tbody></table></div>");
		});

		it("renders nested unordered/ordered lists, blockquotes, and horizontal rules", () => {
			const md = [
				"- outer",
				"  - inner",
				"",
				"3. third",
				"4. fourth",
				"",
				"> Quote paragraph",
				">",
				"> - quoted item",
				"",
				"---",
			].join("\n");

			const html = renderMarkdown(md);
			expect(html).toContain("<ul>\n<li>outer\n<ul>\n<li>inner</li>\n</ul></li>\n</ul>");
			expect(html).toContain('<ol start="3">\n<li>third</li>\n<li>fourth</li>\n</ol>');
			expect(html).toContain(
				"<blockquote>\n<p>Quote paragraph</p>\n<ul>\n<li>quoted item</li>\n</ul>\n</blockquote>",
			);
			expect(html).toContain("<hr />");
		});

		it("parses single/multi-backtick code spans before emphasis and preserves snake_case identifiers", () => {
			const md =
				"Use `` `file.md` ``, `execution_count`, read_write, **bold**, *italic*, _word_, and ~~old~~.";
			const html = renderMarkdown(md);

			expect(html).toContain("<code>`file.md`</code>");
			expect(html).toContain("<code>execution_count</code>");
			expect(html).toContain("read_write");
			expect(html).not.toContain("read<em>write</em>");
			expect(html).toContain("<strong>bold</strong>");
			expect(html).toContain("<em>italic</em>");
			expect(html).toContain("<em>word</em>");
			expect(html).toContain("<del>old</del>");
		});
	});

	describe("syntax highlighting & fenced code blocks", () => {
		it("highlights TypeScript and ts alias with hljs token spans", () => {
			const tsRes = highlightCode('const msg = "hello";', "ts");
			expect(tsRes.language).toBe("typescript");
			expect(tsRes.html).toContain("hljs-keyword");
			expect(tsRes.html).toContain("hljs-string");

			const html = renderMarkdown('```typescript\nconst x = "ok";\n```');
			expect(html).toContain('<pre><code class="hljs language-typescript">');
			expect(html).toContain("hljs-keyword");
			expect(html).toContain("hljs-string");
		});

		it("highlights WGSL with custom grammar spans and escaped generics", () => {
			const wgsl = [
				"// compute kernel",
				"@compute @workgroup_size(64)",
				"fn main(@builtin(global_invocation_id) id: vec3<u32>) {",
				"\tlet v: f32 = 1.0;",
				"}",
			].join("\n");

			const html = renderMarkdown(`\`\`\`wgsl\n${wgsl}\n\`\`\``);
			expect(html).toContain('<pre><code class="hljs language-wgsl">');
			expect(html).toContain("hljs-comment");
			expect(html).toContain("hljs-meta");
			expect(html).toContain("hljs-keyword");
			expect(html).toContain("hljs-type");
			expect(html).toContain("hljs-built_in");
			expect(html).toContain("&lt;");
			expect(html).toContain("&gt;");
			expect(html).not.toContain("<u32>");
		});

		it("supports tilde fences, normalizes language aliases, and falls back safely for unknown languages", () => {
			const tildeHtml = renderMarkdown("~~~sh\nnpm test\n~~~");
			expect(tildeHtml).toContain('<pre><code class="hljs language-bash">');

			expect(highlightCode("<div>ok</div>", "html").language).toBe("xml");
			expect(highlightCode("# title", "md").language).toBe("markdown");
			expect(highlightCode("plain", "txt").language).toBe("plaintext");

			const unknown = highlightCode("a < b && c > d", "unknownlang");
			expect(unknown.language).toBe("unknownlang");
			expect(unknown.html).toBe("a &lt; b &amp;&amp; c &gt; d");
		});
	});

	describe("real-corpus render smoke pass", () => {
		it("renders all 11 docs pages cleanly with h1 IDs, rewritten .md links, and wrapped tables", () => {
			for (const file of EXPECTED_DOC_FILES) {
				const slug = file.replace(/\.md$/i, "");
				const raw = readDoc(file);
				const html = renderMarkdown(raw, { currentSlug: slug });

				expect(html.trim().length, `Empty rendered HTML for docs/${file}`).toBeGreaterThan(0);
				expect(html, `Missing <h1 id="..."> in rendered docs/${file}`).toContain('<h1 id="');

				// Zero unrewritten relative .md links (ignore external http(s)://...md links).
				const hrefMatches = html.matchAll(/href="([^"]+)"/g);
				for (const match of hrefMatches) {
					const href = match[1];
					if (/^https?:\/\//i.test(href)) {
						continue;
					}
					expect(
						/\.md(?:#[^"]*)?$/i.test(href),
						`Unrewritten relative .md href "${href}" in docs/${file}`,
					).toBe(false);
				}

				const tableCount = (html.match(/<table>/g) ?? []).length;
				const wrappedTableCount = (html.match(/<div class="table-wrap"><table>/g) ?? []).length;
				expect(
					wrappedTableCount,
					`Unwrapped <table> found in rendered docs/${file}`,
				).toBe(tableCount);
			}
		});
	});
});
