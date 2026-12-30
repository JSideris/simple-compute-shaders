import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_DIR = path.join(REPO_ROOT, "site");
const PUBLIC_DIR = path.join(SITE_DIR, "public");
const DOCS_DIR = path.join(REPO_ROOT, "docs");
const SRC_INDEX_PATH = path.join(REPO_ROOT, "src", "index.ts");

const HTML_ENTRIES = [
	"index.html",
	"documentation.html",
	"showcase.html",
	"benchmarks.html",
] as const;

const REQUIRED_SHOWCASE_KEYS = [
	"hello-triangle",
	"game-of-life",
	"vector-particles",
	"rps-9",
	"reaction-diffusion",
	"offscreen-post",
	"compute-to-render",
] as const;

const REQUIRED_BENCH_IDS = [
	"buffer-upload",
	"buffer-readback",
	"compute-dispatch",
	"compute-to-render-chain",
	"texture-ping-pong",
] as const;

function readSiteFile(...segments: string[]): string {
	return fs.readFileSync(path.join(SITE_DIR, ...segments), "utf8");
}

function getTagAttribute(tag: string, attrName: string): string | null {
	const pattern = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
	const match = pattern.exec(tag);
	if (!match) {
		return null;
	}
	return (match[1] ?? match[2] ?? "").trim();
}

function getMetaContent(
	html: string,
	keyAttr: "name" | "property",
	keyValue: string,
): string | null {
	const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
	for (const tag of metaTags) {
		if (getTagAttribute(tag, keyAttr) === keyValue) {
			return getTagAttribute(tag, "content");
		}
	}
	return null;
}

function getLinkTags(html: string): string[] {
	return html.match(/<link\b[^>]*>/gi) ?? [];
}

function hasLink(html: string, rel: string, href: string): boolean {
	for (const tag of getLinkTags(html)) {
		if (
			getTagAttribute(tag, "rel") === rel &&
			getTagAttribute(tag, "href") === href
		) {
			return true;
		}
	}
	return false;
}

function readPngDimensions(filePath: string): { width: number; height: number } {
	const buf = fs.readFileSync(filePath);
	expect(buf.length, `${path.basename(filePath)} is too short to be a PNG`).toBeGreaterThanOrEqual(24);
	const expectedSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	expect(
		buf.subarray(0, 8).equals(expectedSig),
		`${path.basename(filePath)} does not start with valid PNG signature`,
	).toBe(true);
	expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
	return {
		width: buf.readUInt32BE(16),
		height: buf.readUInt32BE(20),
	};
}

function hexToRelativeLuminance(hex: string): number {
	const cleaned = hex.replace(/^#/, "");
	if (!/^[0-9a-f]{6}$/i.test(cleaned)) {
		throw new Error(`Expected 6-digit hex color, got "${hex}"`);
	}
	const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
	const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
	const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
	const toLinear = (c: number): number =>
		c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
	const lumA = hexToRelativeLuminance(hexA);
	const lumB = hexToRelativeLuminance(hexB);
	const lighter = Math.max(lumA, lumB);
	const darker = Math.min(lumA, lumB);
	return (lighter + 0.05) / (darker + 0.05);
}

function extractCssHexVars(css: string): Map<string, string> {
	const vars = new Map<string, string>();
	const pattern = /(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\b/gi;
	for (const match of css.matchAll(pattern)) {
		vars.set(match[1], match[2].toLowerCase());
	}
	return vars;
}

function collectTsFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...collectTsFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".ts")) {
			results.push(fullPath);
		}
	}
	return results;
}

function parsePublicExportsFromSrcIndex(source: string): Set<string> {
	const exportsSet = new Set<string>();
	const exportBlockRe = /export\s+(?:type\s+)?\{([\s\S]*?)\}\s+from\s+['"][^'"]+['"]/g;
	for (const match of source.matchAll(exportBlockRe)) {
		const body = match[1];
		for (const rawItem of body.split(",")) {
			const item = rawItem.trim().replace(/^type\s+/, "");
			if (!item) {
				continue;
			}
			const aliasMatch = /\bas\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(item);
			const exportedName = aliasMatch ? aliasMatch[1] : item;
			exportsSet.add(exportedName);
		}
	}
	return exportsSet;
}

function parseLibraryImports(source: string): string[] {
	const imported: string[] = [];
	const importRe = /import\s+(?:type\s+)?\{([\s\S]*?)\}\s+from\s+["']simple-compute-shaders["']/g;
	for (const match of source.matchAll(importRe)) {
		const body = match[1];
		for (const rawItem of body.split(",")) {
			const item = rawItem.trim().replace(/^type\s+/, "");
			if (!item) {
				continue;
			}
			const baseName = item.split(/\s+as\s+/)[0].trim();
			if (baseName) {
				imported.push(baseName);
			}
		}
	}
	return imported;
}

function parseStructureFiles(): string[] {
	const content = fs.readFileSync(path.join(DOCS_DIR, "structure.md"), "utf8");
	const files: string[] = [];
	for (const rawLine of content.split(/\r?\n/)) {
		const match = /^-\s+`([^`]+\.md)`:\s*(.+)$/.exec(rawLine.trim());
		if (match) {
			files.push(match[1].trim());
		}
	}
	return files;
}

describe("MPA entry pages, Vite config, and package.json prerequisites", () => {
	it("has all four HTML entry files with lang='en', unique titles, and unique descriptions", () => {
		const titles = new Set<string>();
		const descriptions = new Set<string>();

		for (const file of HTML_ENTRIES) {
			const fullPath = path.join(SITE_DIR, file);
			expect(fs.existsSync(fullPath), `Missing HTML entry: site/${file}`).toBe(true);

			const html = fs.readFileSync(fullPath, "utf8");
			expect(html, `site/${file} must declare <html lang="en">`).toMatch(/<html\b[^>]*\blang="en"[^>]*>/i);

			const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(html);
			expect(titleMatch, `site/${file} missing <title>`).not.toBeNull();
			const title = (titleMatch?.[1] ?? "").trim();
			expect(title.length, `site/${file} has empty <title>`).toBeGreaterThan(0);
			titles.add(title);

			const description = getMetaContent(html, "name", "description");
			expect(description, `site/${file} missing meta description`).toBeTruthy();
			descriptions.add(description!);
		}

		expect(titles.size).toBe(HTML_ENTRIES.length);
		expect(descriptions.size).toBe(HTML_ENTRIES.length);
	});

	it("configures vite.config.ts with root 'site', base './', all four HTML inputs, outDir '../dist/site', and library source alias", () => {
		const viteConfig = fs.readFileSync(path.join(REPO_ROOT, "vite.config.ts"), "utf8");
		expect(viteConfig).toMatch(/root\s*:\s*["']site["']/);
		expect(viteConfig).toMatch(/base\s*:\s*["']\.\/["']/);
		expect(viteConfig).toMatch(/outDir\s*:\s*["']\.\.\/dist\/site["']/);
		expect(viteConfig).toMatch(/["']simple-compute-shaders["']\s*:\s*resolve\(__dirname,\s*["']src\/index\.ts["']\)/);

		for (const file of HTML_ENTRIES) {
			expect(viteConfig, `vite.config.ts missing input site/${file}`).toContain(`site/${file}`);
		}
	});

	it("keeps package.json free of SPA/CSS-in-JS/MDX frameworks and defines version 0.3.2 and site scripts", () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
			version: string;
			scripts: Record<string, string>;
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};

		expect(pkg.version).toBe("0.3.2");
		expect(pkg.scripts.site).toBe("vite");
		expect(pkg.scripts["site:build"]).toMatch(/generate-llms-txt\.js[\s\S]*&&[\s\S]*vite build/);
		expect(pkg.scripts.start).toBeTruthy();

		const allDeps = {
			...(pkg.dependencies ?? {}),
			...(pkg.devDependencies ?? {}),
		};
		const forbiddenDeps = [
			"react",
			"react-dom",
			"vue",
			"svelte",
			"next",
			"styled-components",
			"@emotion/react",
			"@mdx-js/mdx",
		];

		for (const dep of forbiddenDeps) {
			expect(allDeps[dep], `Forbidden dependency "${dep}" found in package.json`).toBeUndefined();
		}
	});
});

describe("SEO, Open Graph, Twitter Card, PWA & relative asset portability (§4.4, §11)", () => {
	it("defines complete OG, Twitter, favicon, manifest, and llms tags with unique og:url on every page", () => {
		const ogUrls = new Set<string>();

		for (const file of HTML_ENTRIES) {
			const html = readSiteFile(file);

			expect(getMetaContent(html, "property", "og:type")).toBe("website");
			expect(getMetaContent(html, "property", "og:site_name")).toBe("Simple Compute Shaders");

			const ogUrl = getMetaContent(html, "property", "og:url");
			expect(ogUrl, `site/${file} missing og:url`).toMatch(
				/^https:\/\/jsideris\.github\.io\/simple-compute-shaders\//,
			);
			ogUrls.add(ogUrl!);

			expect(getMetaContent(html, "property", "og:title")).toBeTruthy();
			expect(getMetaContent(html, "property", "og:description")).toBeTruthy();
			expect(getMetaContent(html, "property", "og:image")).toBe("./social-card.png");
			expect(getMetaContent(html, "property", "og:image:width")).toBe("1200");
			expect(getMetaContent(html, "property", "og:image:height")).toBe("630");
			expect(getMetaContent(html, "property", "og:image:alt")).toBeTruthy();

			expect(getMetaContent(html, "name", "twitter:card")).toBe("summary_large_image");
			expect(getMetaContent(html, "name", "twitter:title")).toBeTruthy();
			expect(getMetaContent(html, "name", "twitter:description")).toBeTruthy();
			expect(getMetaContent(html, "name", "twitter:image")).toBe("./social-card.png");
			expect(getMetaContent(html, "name", "twitter:image:alt")).toBeTruthy();

			expect(hasLink(html, "icon", "./favicon.svg"), `site/${file} missing favicon.svg`).toBe(true);
			expect(hasLink(html, "icon", "./favicon.ico"), `site/${file} missing favicon.ico`).toBe(true);
			expect(
				hasLink(html, "apple-touch-icon", "./apple-touch-icon.png"),
				`site/${file} missing apple-touch-icon.png`,
			).toBe(true);
			expect(
				hasLink(html, "manifest", "./site.webmanifest"),
				`site/${file} missing site.webmanifest`,
			).toBe(true);
			expect(hasLink(html, "llms", "./llms.txt"), `site/${file} missing rel="llms"`).toBe(true);
		}

		expect(ogUrls.size).toBe(HTML_ENTRIES.length);
	});

	it("contains zero absolute /assets/ or root-relative href/src URLs across HTML entries and webmanifest", () => {
		for (const file of HTML_ENTRIES) {
			const html = readSiteFile(file);
			expect(html, `site/${file} contains absolute /assets/ URL`).not.toMatch(/["']\/assets\//);
			expect(html, `site/${file} contains root-relative href="/..."`).not.toMatch(/\bhref="\/(?!\/)/);
			expect(html, `site/${file} contains root-relative src="/..."`).not.toMatch(/\bsrc="\/(?!\/)/);
		}

		const manifestRaw = fs.readFileSync(path.join(PUBLIC_DIR, "site.webmanifest"), "utf8");
		expect(manifestRaw).not.toMatch(/["']\/assets\//);
		const manifest = JSON.parse(manifestRaw) as {
			start_url: string;
			icons: Array<{ src: string; sizes: string; type: string }>;
		};
		expect(manifest.start_url.startsWith("./")).toBe(true);
		expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
		for (const icon of manifest.icons) {
			expect(icon.src.startsWith("./"), `Manifest icon ${icon.src} must be relative`).toBe(true);
		}
	});
});

describe("static public assets & PNG IHDR dimensions (§11)", () => {
	it("verifies social-card.png (1200x630) and all PWA/touch PNG icon dimensions", () => {
		expect(readPngDimensions(path.join(PUBLIC_DIR, "social-card.png"))).toEqual({
			width: 1200,
			height: 630,
		});
		expect(readPngDimensions(path.join(PUBLIC_DIR, "icon-192.png"))).toEqual({
			width: 192,
			height: 192,
		});
		expect(readPngDimensions(path.join(PUBLIC_DIR, "icon-512.png"))).toEqual({
			width: 512,
			height: 512,
		});
		expect(readPngDimensions(path.join(PUBLIC_DIR, "apple-touch-icon.png"))).toEqual({
			width: 180,
			height: 180,
		});
	});

	it("includes non-empty favicon.svg, favicon.ico, and valid JSON site.webmanifest", () => {
		const svg = fs.readFileSync(path.join(PUBLIC_DIR, "favicon.svg"), "utf8");
		expect(svg).toContain("<svg");

		const ico = fs.readFileSync(path.join(PUBLIC_DIR, "favicon.ico"));
		expect(ico.length).toBeGreaterThan(0);

		const manifest = JSON.parse(
			fs.readFileSync(path.join(PUBLIC_DIR, "site.webmanifest"), "utf8"),
		) as { name?: string };
		expect(manifest.name).toBe("Simple Compute Shaders");
	});
});

describe("primary nav, footer, licensing, and v0.3.2 consistency (§2, §9)", () => {
	it("renders identical primary navigation order across all four pages", () => {
		const expectedOrder = ["Home", "Docs", "Examples", "Benchmarks", "GitHub", "npm"];

		for (const file of HTML_ENTRIES) {
			const html = readSiteFile(file);
			const navMatch = /<nav\b[^>]*aria-label="Primary"[^>]*>([\s\S]*?)<\/nav>/i.exec(html);
			expect(navMatch, `site/${file} missing Primary nav`).not.toBeNull();
			const labels = [...(navMatch?.[1] ?? "").matchAll(/<a\b[^>]*>([^<]+)<\/a>/gi)].map((m) =>
				m[1].trim(),
			);
			expect(labels, `site/${file} primary nav order mismatch`).toEqual(expectedOrder);
		}
	});

	it("renders MIT License, copyright 2024 Joshua Sideris, GitHub, npm, llms.txt, and v0.3.2 in every footer", () => {
		for (const file of HTML_ENTRIES) {
			const html = readSiteFile(file);
			const footerMatch = /<footer\b[^>]*>([\s\S]*?)<\/footer>/i.exec(html);
			expect(footerMatch, `site/${file} missing <footer>`).not.toBeNull();
			const footer = footerMatch?.[1] ?? "";

			expect(footer).toContain("MIT License");
			expect(footer).toContain("https://github.com/JSideris/simple-compute-shaders/blob/master/LICENSE");
			expect(footer).toContain("2024 Joshua Sideris");
			expect(footer).toContain("https://github.com/JSideris/simple-compute-shaders");
			expect(footer).toContain("https://www.npmjs.com/package/simple-compute-shaders");
			expect(footer).toContain('href="./llms.txt"');
			expect(footer).toContain("0.3.2");
		}
	});
});

describe("accessibility, landmarks, responsive rules & WCAG AA contrast (§10.4, §12)", () => {
	it("provides semantic landmarks, skip-link target tabindex='-1', decorative SVG hiding, and labelled asides", () => {
		for (const file of HTML_ENTRIES) {
			const html = readSiteFile(file);

			expect(html).toContain('<a class="skip-link" href="#main-content">');
			expect(html).toContain("<header");
			expect(html).toContain("<nav");
			expect(html).toContain('<main id="main-content" tabindex="-1">');
			expect(html).toContain("<footer");
			expect(html).toMatch(/<svg\b[^>]*class="brand-mark"[^>]*aria-hidden="true"/i);

			const asides = html.match(/<aside\b[^>]*>/gi) ?? [];
			expect(asides.length, `site/${file} expected at least one <aside>`).toBeGreaterThan(0);
			for (const asideTag of asides) {
				expect(
					getTagAttribute(asideTag, "aria-label"),
					`site/${file} has <aside> without aria-label: ${asideTag}`,
				).toBeTruthy();
			}
		}
	});

	it("labels canvases, sets aria-pressed on toggles, aria-live='polite' on status, and tooltip ARIA in benchmarks", () => {
		for (const file of ["index.html", "showcase.html"] as const) {
			const html = readSiteFile(file);
			const canvases = html.match(/<canvas\b[^>]*>/gi) ?? [];
			expect(canvases.length).toBeGreaterThan(0);
			for (const canvasTag of canvases) {
				expect(getTagAttribute(canvasTag, "aria-label")).toBeTruthy();
			}
		}

		expect(readSiteFile("index.html")).toContain('aria-live="polite"');
		expect(readSiteFile("documentation.html")).toContain('aria-pressed="false"');
		expect(readSiteFile("showcase.html")).toContain('aria-pressed="false"');
		expect(readSiteFile("benchmarks.html")).toContain('aria-pressed="false"');
		expect(readSiteFile("benchmarks.html")).toContain('aria-live="polite"');

		const benchSidebarSource = readSiteFile("benchmarks", "sidebar.ts");
		expect(benchSidebarSource).toContain('setAttribute("role", "tooltip")');
		expect(benchSidebarSource).toContain('setAttribute("aria-describedby"');
		expect(benchSidebarSource).toContain('setAttribute("aria-pressed"');
	});

	it("defines :focus-visible, prefers-reduced-motion, and meets WCAG AA (>= 4.5:1) contrast on core palette pairs", () => {
		const tokensCss = readSiteFile("styles", "tokens.css");
		expect(tokensCss).toContain(":focus-visible");
		expect(tokensCss).toContain("var(--focus)");
		expect(tokensCss).toContain("@media (prefers-reduced-motion: reduce)");

		const vars = extractCssHexVars(tokensCss);
		const backgrounds = ["--bg-deep", "--bg-surface", "--bg-elevated"] as const;
		const foregrounds = [
			"--text",
			"--text-muted",
			"--accent",
			"--accent-2",
			"--danger",
			"--warning",
		] as const;

		for (const bgKey of backgrounds) {
			const bg = vars.get(bgKey);
			expect(bg, `Missing CSS variable ${bgKey}`).toBeDefined();
			for (const fgKey of foregrounds) {
				const fg = vars.get(fgKey);
				expect(fg, `Missing CSS variable ${fgKey}`).toBeDefined();
				const ratio = contrastRatio(fg!, bg!);
				expect(
					ratio,
					`WCAG AA contrast failed for ${fgKey} (${fg}) on ${bgKey} (${bg}): ${ratio.toFixed(2)}:1`,
				).toBeGreaterThanOrEqual(4.5);
			}
		}

		const accentInk = vars.get("--accent-ink");
		const accent = vars.get("--accent");
		expect(accentInk).toBeDefined();
		expect(accent).toBeDefined();
		expect(contrastRatio(accentInk!, accent!)).toBeGreaterThanOrEqual(4.5);
	});

	it("includes §10.4 responsive breakpoints (<=768px, <=400px) and prevents mobile tooltip clipping", () => {
		for (const relPath of [
			["styles", "shell.css"],
			["home.css"],
			["showcase.css"],
			["benchmarks.css"],
		] as const) {
			const css = readSiteFile(...relPath);
			expect(css, `${relPath.join("/")} missing <=768px media query`).toContain("max-width: 768px");
			expect(css, `${relPath.join("/")} missing <=400px media query`).toContain("max-width: 400px");
		}

		const benchCss = readSiteFile("benchmarks.css");
		expect(benchCss).not.toMatch(/@media\s*\(\s*min-width:\s*769px\s*\)\s*\{\s*#benchmarks-sidebar/);
		expect(benchCss).toMatch(/#benchmarks-sidebar\s*\{[\s\S]*?overflow:\s*visible;/);
	});
});

describe("llms corpus & GitHub Pages workflow contracts (§13.2, §13.3)", () => {
	it("emits site/public/llms.txt and site/public/llms-full.txt with v0.3.2, readme.md, and all 11 docs in structure order", () => {
		const llmsPath = path.join(PUBLIC_DIR, "llms.txt");
		const llmsFullPath = path.join(PUBLIC_DIR, "llms-full.txt");
		expect(fs.existsSync(llmsPath), "Missing site/public/llms.txt").toBe(true);
		expect(fs.existsSync(llmsFullPath), "Missing site/public/llms-full.txt").toBe(true);

		const llms = fs.readFileSync(llmsPath, "utf8");
		const llmsFull = fs.readFileSync(llmsFullPath, "utf8");

		expect(llms).toContain("0.3.2");
		expect(llmsFull).toContain("0.3.2");

		const readmeIdx = llmsFull.indexOf("<!-- Source: readme.md -->");
		expect(readmeIdx).toBeGreaterThan(-1);

		const structureFiles = parseStructureFiles();
		expect(structureFiles).toHaveLength(11);

		let lastIdx = readmeIdx;
		for (const docFile of structureFiles) {
			const marker = `<!-- Source: docs/${docFile} (`;
			const idx = llmsFull.indexOf(marker);
			expect(idx, `Missing ${marker} in site/public/llms-full.txt`).toBeGreaterThan(lastIdx);
			lastIdx = idx;
		}
	});

	it("fails fast in scripts/generate-llms-txt.js if docs/structure.md is missing", () => {
		const scriptSource = fs.readFileSync(
			path.join(REPO_ROOT, "scripts", "generate-llms-txt.js"),
			"utf8",
		);
		expect(scriptSource).toMatch(/if\s*\(!fs\.existsSync\(STRUCTURE_PATH\)\)/);
		expect(scriptSource).not.toContain("docs/structure.md not found yet");
	});

	it("configures .github/workflows/site.yml with read-only PR builds and deploy-scoped write permission after checkout", () => {
		const workflow = fs.readFileSync(
			path.join(REPO_ROOT, ".github", "workflows", "site.yml"),
			"utf8",
		);

		expect(workflow).toMatch(/branches:\s*\[.*main.*master.*\]|branches:\s*\[.*master.*main.*\]/);
		expect(workflow).toContain("pull_request:");
		expect(workflow).toMatch(/^permissions:\s*\n\s+contents:\s*read/m);
		expect(workflow).toContain("touch dist/site/.nojekyll");

		const deploySectionIdx = workflow.indexOf("deploy-site:");
		expect(deploySectionIdx).toBeGreaterThan(-1);
		const deploySection = workflow.slice(deploySectionIdx);

		expect(deploySection).toContain("needs: build-site");
		expect(deploySection).toContain("github.event_name == 'push'");
		expect(deploySection).toContain("refs/heads/master");
		expect(deploySection).toContain("refs/heads/main");
		expect(deploySection).toMatch(/permissions:\s*\n\s+contents:\s*write/);

		const checkoutIdx = deploySection.indexOf("actions/checkout@v4");
		const pagesDeployIdx = deploySection.indexOf("JamesIves/github-pages-deploy-action@v4");
		expect(checkoutIdx).toBeGreaterThan(-1);
		expect(pagesDeployIdx).toBeGreaterThan(checkoutIdx);
		expect(deploySection).toContain("folder: dist/site");
		expect(deploySection).toContain("branch: gh-pages");
	});
});

describe("§14 API accuracy & showcase/benchmark registration checks across site/**/*.ts", () => {
	it("imports only publicly exported symbols from src/index.ts across all site/**/*.ts modules", () => {
		const srcIndex = fs.readFileSync(SRC_INDEX_PATH, "utf8");
		const publicExports = parsePublicExportsFromSrcIndex(srcIndex);
		expect(publicExports.size).toBeGreaterThan(50);

		const siteTsFiles = collectTsFiles(SITE_DIR);
		expect(siteTsFiles.length).toBeGreaterThan(0);

		let totalCheckedImports = 0;
		for (const filePath of siteTsFiles) {
			const source = fs.readFileSync(filePath, "utf8");
			const importedSymbols = parseLibraryImports(source);
			for (const symbol of importedSymbols) {
				totalCheckedImports += 1;
				expect(
					publicExports.has(symbol),
					`Non-exported symbol "${symbol}" imported from "simple-compute-shaders" in ${path.relative(REPO_ROOT, filePath)}`,
				).toBe(true);
			}
		}

		expect(totalCheckedImports).toBeGreaterThan(0);
	});

	it("registers all 7 required showcase demos and all 5 required benchmark scenarios (with dual-path chain comparison)", () => {
		const showcaseTs = readSiteFile("showcase.ts");
		for (const key of REQUIRED_SHOWCASE_KEYS) {
			expect(showcaseTs, `Missing showcase demo glob for "${key}"`).toContain(`./examples/${key}.ts`);
			const demoPath = path.join(SITE_DIR, "examples", `${key}.ts`);
			expect(fs.existsSync(demoPath), `Missing showcase demo file: site/examples/${key}.ts`).toBe(true);
			const demoSource = fs.readFileSync(demoPath, "utf8");
			expect(demoSource, `Showcase demo ${key} missing key declaration`).toMatch(
				new RegExp(`key:\\s*["']${key}["']`),
			);
		}

		const scenariosTs = readSiteFile("benchmarks", "scenarios.ts");
		expect(scenariosTs).toContain('BENCH_LIBRARY_VERSION = "0.3.2"');
		for (const id of REQUIRED_BENCH_IDS) {
			const benchPath = path.join(SITE_DIR, "benchmarks", `${id}.ts`);
			expect(fs.existsSync(benchPath), `Missing benchmark file: site/benchmarks/${id}.ts`).toBe(true);
			const benchSource = fs.readFileSync(benchPath, "utf8");
			expect(benchSource, `Benchmark ${id} missing id declaration`).toMatch(
				new RegExp(`id:\\s*["']${id}["']`),
			);
		}

		const chainBenchSource = readSiteFile("benchmarks", "compute-to-render-chain.ts");
		expect(chainBenchSource).toContain("comparison:");
		expect(chainBenchSource).toContain("runPathBIteration");
		expect(chainBenchSource).toContain("submitPasses");
	});
});
