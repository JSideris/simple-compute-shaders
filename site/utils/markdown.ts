import hljs from "highlight.js/lib/core";
import type { HLJSApi, Language } from "highlight.js";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdownLang from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";

export interface RenderMarkdownOptions {
	/** Slug of the current doc page (e.g. "buffers"), used when rewriting intra-doc links. */
	currentSlug?: string;
}

const LANGUAGE_ALIASES: Record<string, string> = {
	ts: "typescript",
	js: "javascript",
	sh: "bash",
	shell: "bash",
	html: "xml",
	md: "markdown",
	txt: "plaintext",
	text: "plaintext",
};

function wgslLanguage(api: HLJSApi): Language {
	return {
		name: "WGSL",
		keywords: {
			keyword: [
				"fn",
				"var",
				"let",
				"const",
				"override",
				"struct",
				"alias",
				"return",
				"if",
				"else",
				"for",
				"while",
				"loop",
				"continuing",
				"break",
				"continue",
				"discard",
				"switch",
				"case",
				"default",
				"enable",
				"requires",
				"diagnostic",
				"storage",
				"uniform",
				"workgroup",
				"private",
				"function",
				"read",
				"write",
				"read_write",
			],
			literal: ["true", "false"],
			type: [
				"bool",
				"i32",
				"u32",
				"f32",
				"f16",
				"vec2",
				"vec3",
				"vec4",
				"vec2f",
				"vec3f",
				"vec4f",
				"vec2i",
				"vec3i",
				"vec4i",
				"vec2u",
				"vec3u",
				"vec4u",
				"vec2h",
				"vec3h",
				"vec4h",
				"mat2x2",
				"mat2x3",
				"mat2x4",
				"mat3x2",
				"mat3x3",
				"mat3x4",
				"mat4x2",
				"mat4x3",
				"mat4x4",
				"mat2x2f",
				"mat2x3f",
				"mat2x4f",
				"mat3x2f",
				"mat3x3f",
				"mat3x4f",
				"mat4x2f",
				"mat4x3f",
				"mat4x4f",
				"mat2x2h",
				"mat2x3h",
				"mat2x4h",
				"mat3x2h",
				"mat3x3h",
				"mat3x4h",
				"mat4x2h",
				"mat4x3h",
				"mat4x4h",
				"array",
				"atomic",
				"ptr",
				"sampler",
				"sampler_comparison",
				"texture_1d",
				"texture_2d",
				"texture_2d_array",
				"texture_3d",
				"texture_cube",
				"texture_cube_array",
				"texture_multisampled_2d",
				"texture_storage_1d",
				"texture_storage_2d",
				"texture_storage_2d_array",
				"texture_storage_3d",
				"texture_depth_2d",
				"texture_depth_2d_array",
				"texture_depth_cube",
				"texture_depth_cube_array",
				"texture_depth_multisampled_2d",
				"rgba8unorm",
				"rgba8snorm",
				"rgba8uint",
				"rgba8sint",
				"rgba16uint",
				"rgba16sint",
				"rgba16float",
				"r32uint",
				"r32sint",
				"r32float",
				"rg32uint",
				"rg32sint",
				"rg32float",
				"rgba32uint",
				"rgba32sint",
				"rgba32float",
				"bgra8unorm",
			],
			built_in: [
				"abs",
				"acos",
				"all",
				"any",
				"arrayLength",
				"asin",
				"atan",
				"atan2",
				"atomicAdd",
				"atomicAnd",
				"atomicCompareExchangeWeak",
				"atomicExchange",
				"atomicLoad",
				"atomicMax",
				"atomicMin",
				"atomicOr",
				"atomicStore",
				"atomicSub",
				"atomicXor",
				"ceil",
				"clamp",
				"cos",
				"cosh",
				"cross",
				"degrees",
				"determinant",
				"distance",
				"dot",
				"dpdx",
				"dpdy",
				"exp",
				"exp2",
				"faceForward",
				"floor",
				"fma",
				"fract",
				"fwidth",
				"inverseSqrt",
				"ldexp",
				"length",
				"log",
				"log2",
				"max",
				"min",
				"mix",
				"modf",
				"normalize",
				"pow",
				"radians",
				"reflect",
				"refract",
				"round",
				"saturate",
				"select",
				"sign",
				"sin",
				"sinh",
				"smoothstep",
				"sqrt",
				"step",
				"storageBarrier",
				"tan",
				"tanh",
				"textureDimensions",
				"textureGather",
				"textureLoad",
				"textureNumLayers",
				"textureNumLevels",
				"textureNumSamples",
				"textureSample",
				"textureSampleBias",
				"textureSampleCompare",
				"textureSampleCompareLevel",
				"textureSampleGrad",
				"textureSampleLevel",
				"textureStore",
				"transpose",
				"trunc",
				"workgroupBarrier",
				"workgroupUniformLoad",
				"global_invocation_id",
				"local_invocation_id",
				"local_invocation_index",
				"workgroup_id",
				"num_workgroups",
				"vertex_index",
				"instance_index",
				"position",
				"front_facing",
				"frag_depth",
				"sample_index",
				"sample_mask",
			],
		},
		contains: [
			api.C_LINE_COMMENT_MODE,
			api.C_BLOCK_COMMENT_MODE,
			{
				scope: "meta",
				begin: /@[a-zA-Z_][a-zA-Z0-9_]*/,
			},
			{
				match: [/\bfn\b/, /\s+/, /[a-zA-Z_][a-zA-Z0-9_]*/],
				scope: {
					1: "keyword",
					3: "title.function",
				},
			},
			{
				scope: "number",
				variants: [
					{ begin: /\b0[xX][0-9a-fA-F]+[iu]?\b/ },
					{ begin: /(?:\b\d+\.\d*|\B\.\d+)(?:[eE][+-]?\d+)?[fh]?/ },
					{ begin: /\b\d+[eE][+-]?\d+[fh]?\b/ },
					{ begin: /\b\d+[iufh]?\b/ },
				],
			},
		],
	};
}

let languagesRegistered = false;

function ensureLanguagesRegistered(): void {
	if (languagesRegistered) {
		return;
	}
	hljs.registerLanguage("typescript", typescript);
	hljs.registerLanguage("javascript", javascript);
	hljs.registerLanguage("bash", bash);
	hljs.registerLanguage("json", json);
	hljs.registerLanguage("xml", xml);
	hljs.registerLanguage("css", css);
	hljs.registerLanguage("markdown", markdownLang);
	hljs.registerLanguage("plaintext", plaintext);
	hljs.registerLanguage("wgsl", wgslLanguage);
	languagesRegistered = true;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export function escapeHtml(raw: string): string {
	return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function stripInlineMarkdown(text: string): string {
	let result = "";
	let i = 0;

	// Strip backtick code spans while keeping their inner text.
	while (i < text.length) {
		if (text[i] === "`") {
			let tickCount = 0;
			while (i + tickCount < text.length && text[i + tickCount] === "`") {
				tickCount++;
			}
			const closeIndex = findClosingBackticks(text, i + tickCount, tickCount);
			if (closeIndex !== -1) {
				let content = text.slice(i + tickCount, closeIndex);
				if (content.length >= 2 && content.startsWith(" ") && content.endsWith(" ") && /[^ ]/.test(content)) {
					content = content.slice(1, -1);
				}
				result += content;
				i = closeIndex + tickCount;
				continue;
			}
		}
		result += text[i];
		i++;
	}

	// Unwrap images ![alt](src) -> alt and links [label](href) -> label
	result = result.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
	result = result.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

	// Unescape backslash-escaped punctuation
	result = result.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, "$1");

	// Strip strong/emphasis/strikethrough delimiters
	result = result.replace(/\*\*(.+?)\*\*/g, "$1");
	result = result.replace(/~~(.+?)~~/g, "$1");
	result = result.replace(/(^|[^\w])__(.+?)__(?=$|[^\w])/g, "$1$2");
	result = result.replace(/\*(.+?)\*/g, "$1");
	result = result.replace(/(^|[^\w])_([^_]+?)_(?=$|[^\w])/g, "$1$2");

	return result;
}

export function slugifyHeading(text: string): string {
	const cleaned = stripInlineMarkdown(text)
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-+|-+$/g, "");

	return cleaned.length > 0 ? cleaned : "section";
}

function isExternalHttpUrl(href: string): boolean {
	return /^https?:\/\//i.test(href);
}

export function rewriteDocHref(href: string, _currentSlug?: string): string {
	const trimmed = href.trim();
	if (!trimmed) {
		return "#";
	}

	// Neutralize dangerous URI schemes even when obfuscated with control chars or whitespace.
	const schemeProbe = trimmed.replace(/[\u0000-\u0020]+/g, "");
	if (/^(?:javascript|vbscript|data):/i.test(schemeProbe)) {
		return "#";
	}

	// Preserve external URLs and mailto links.
	if (/^(?:https?:\/\/|mailto:)/i.test(trimmed)) {
		return trimmed;
	}

	// Preserve same-page fragment links.
	if (trimmed.startsWith("#")) {
		return trimmed;
	}

	// Preserve protocol-relative or other explicit URI schemes.
	if (trimmed.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
		return trimmed;
	}

	// Rewrite relative .md links (with optional leading ./ or relative directories and optional #anchor).
	const mdMatch = /^(?:\.\/)?(?:[^?#]*\/)?([^/?#]+)\.md(?:#([^#]*))?$/i.exec(trimmed);
	if (mdMatch) {
		const slug = mdMatch[1];
		const anchor = mdMatch[2];
		if (anchor && anchor.length > 0) {
			return `#${slug}/${anchor}`;
		}
		return `#${slug}`;
	}

	return trimmed;
}

export function highlightCode(code: string, lang?: string): { html: string; language: string } {
	ensureLanguagesRegistered();

	const rawToken = (lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
	const aliased = LANGUAGE_ALIASES[rawToken] ?? rawToken;
	const safeLanguage = aliased.replace(/[^a-z0-9_-]/g, "") || "plaintext";

	if (safeLanguage !== "plaintext" && hljs.getLanguage(safeLanguage)) {
		try {
			const highlighted = hljs.highlight(code, {
				language: safeLanguage,
				ignoreIllegals: true,
			});
			return { html: highlighted.value, language: safeLanguage };
		} catch {
			return { html: escapeHtml(code), language: safeLanguage };
		}
	}

	return { html: escapeHtml(code), language: safeLanguage };
}

function findClosingBackticks(text: string, start: number, count: number): number {
	let i = start;
	while (i < text.length) {
		if (text[i] === "`") {
			let run = 0;
			while (i + run < text.length && text[i + run] === "`") {
				run++;
			}
			if (run === count) {
				return i;
			}
			i += run;
		} else {
			i++;
		}
	}
	return -1;
}

function readBracketedText(text: string, openBracketIndex: number): { content: string; endIndex: number } | null {
	let depth = 0;
	for (let i = openBracketIndex; i < text.length; i++) {
		const ch = text[i];
		if (ch === "\\") {
			i++;
			continue;
		}
		if (ch === "[") {
			depth++;
		} else if (ch === "]") {
			depth--;
			if (depth === 0) {
				return {
					content: text.slice(openBracketIndex + 1, i),
					endIndex: i,
				};
			}
		}
	}
	return null;
}

function readParenthesizedDest(text: string, openParenIndex: number): { dest: string; endIndex: number } | null {
	if (text[openParenIndex] !== "(") {
		return null;
	}
	let depth = 0;
	for (let i = openParenIndex; i < text.length; i++) {
		const ch = text[i];
		if (ch === "\\") {
			i++;
			continue;
		}
		if (ch === "(") {
			depth++;
		} else if (ch === ")") {
			depth--;
			if (depth === 0) {
				const raw = text.slice(openParenIndex + 1, i).trim();
				// Strip optional angle-bracket wrapper <url>
				const dest = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1).trim() : raw;
				return { dest, endIndex: i };
			}
		}
	}
	return null;
}

function restorePlaceholders(text: string, placeholders: string[]): string {
	let result = text;
	// Restore iteratively in case a stashed construct (like a link) contains another placeholder.
	while (result.includes("\uE000")) {
		const next = result.replace(/\uE000(\d+)\uE001/g, (_, idx: string) => placeholders[Number(idx)] ?? "");
		if (next === result) {
			break;
		}
		result = next;
	}
	return result;
}

function applyEmphasisAndFormatting(escapedText: string): string {
	let out = escapedText;

	// Strong: **...** and word-boundary __...__
	out = out.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>");
	out = out.replace(/(^|[^\w])__(?=\S)(.+?)(?<=\S)__(?=$|[^\w])/g, "$1<strong>$2</strong>");

	// Strikethrough: ~~...~~
	out = out.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<del>$1</del>");

	// Emphasis: *...* and word-boundary _..._ (preserves snake_case identifiers like execution_count)
	out = out.replace(/(?<!\*)\*(?!\*)(?=\S)(.+?)(?<=\S)(?<!\*)\*(?!\*)/g, "<em>$1</em>");
	out = out.replace(/(^|[^\w])_(?=\S)([^_]+?)(?<=\S)_(?=$|[^\w])/g, "$1<em>$2</em>");

	return out;
}

function renderInline(text: string, options?: RenderMarkdownOptions, allowLinks = true): string {
	const placeholders: string[] = [];
	const stash = (html: string): string => {
		const token = `\uE000${placeholders.length}\uE001`;
		placeholders.push(html);
		return token;
	};

	// 1. Extract inline code spans first (single and multi-backtick).
	let stage1 = "";
	let i = 0;
	while (i < text.length) {
		if (text[i] === "`") {
			let tickCount = 0;
			while (i + tickCount < text.length && text[i + tickCount] === "`") {
				tickCount++;
			}
			const closeIdx = findClosingBackticks(text, i + tickCount, tickCount);
			if (closeIdx !== -1) {
				let content = text.slice(i + tickCount, closeIdx);
				if (content.length >= 2 && content.startsWith(" ") && content.endsWith(" ") && /[^ ]/.test(content)) {
					content = content.slice(1, -1);
				}
				stage1 += stash(`<code>${escapeHtml(content)}</code>`);
				i = closeIdx + tickCount;
				continue;
			}
			stage1 += text.slice(i, i + tickCount);
			i += tickCount;
			continue;
		}
		if (text[i] === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|<>~]/.test(text[i + 1])) {
			// 2. Backslash-escaped ASCII punctuation outside code spans.
			stage1 += stash(escapeHtml(text[i + 1]));
			i += 2;
			continue;
		}
		stage1 += text[i];
		i++;
	}

	// 3. Extract images ![alt](src) and links [label](href).
	let stage2 = "";
	let j = 0;
	while (j < stage1.length) {
		if (stage1[j] === "!" && stage1[j + 1] === "[") {
			const bracket = readBracketedText(stage1, j + 1);
			if (bracket && stage1[bracket.endIndex + 1] === "(") {
				const paren = readParenthesizedDest(stage1, bracket.endIndex + 1);
				if (paren) {
					const safeSrc = rewriteDocHref(paren.dest, options?.currentSlug);
					const altText = restorePlaceholders(bracket.content, placeholders).replace(/<[^>]+>/g, "");
					stage2 += stash(`<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(altText)}" />`);
					j = paren.endIndex + 1;
					continue;
				}
			}
		}

		if (allowLinks && stage1[j] === "[") {
			const bracket = readBracketedText(stage1, j);
			if (bracket && stage1[bracket.endIndex + 1] === "(") {
				const paren = readParenthesizedDest(stage1, bracket.endIndex + 1);
				if (paren) {
					const rewritten = rewriteDocHref(paren.dest, options?.currentSlug);
					const externalAttrs = isExternalHttpUrl(rewritten)
						? ' target="_blank" rel="noopener noreferrer"'
						: "";
					const labelHtml = restorePlaceholders(
						applyEmphasisAndFormatting(escapeHtml(bracket.content)),
						placeholders,
					);
					stage2 += stash(`<a href="${escapeHtml(rewritten)}"${externalAttrs}>${labelHtml}</a>`);
					j = paren.endIndex + 1;
					continue;
				}
			}
		}

		stage2 += stage1[j];
		j++;
	}

	// 4. Escape remaining prose text, apply strong/emphasis/strikethrough, then restore placeholders.
	const formatted = applyEmphasisAndFormatting(escapeHtml(stage2));
	return restorePlaceholders(formatted, placeholders);
}

interface FenceMatch {
	char: "`" | "~";
	length: number;
	info: string;
}

function matchFenceStart(line: string): FenceMatch | null {
	const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
	if (!match) {
		return null;
	}
	const fence = match[1];
	const info = match[2].trim();
	const char = fence[0] as "`" | "~";
	// Per CommonMark, backtick fence info strings cannot contain backticks.
	if (char === "`" && info.includes("`")) {
		return null;
	}
	return { char, length: fence.length, info };
}

function isFenceEnd(line: string, fence: FenceMatch): boolean {
	const pattern = fence.char === "`" ? /^\s{0,3}(`{3,})\s*$/ : /^\s{0,3}(~{3,})\s*$/;
	const match = pattern.exec(line);
	return match !== null && match[1].length >= fence.length;
}

function matchHeading(line: string): { level: number; text: string } | null {
	const match = /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/.exec(line);
	if (!match) {
		return null;
	}
	return { level: match[1].length, text: match[2].trim() };
}

function isHorizontalRule(line: string): boolean {
	return /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function isBlockquoteLine(line: string): boolean {
	return /^\s{0,3}>/.test(line);
}

interface ListItemMatch {
	indent: number;
	ordered: boolean;
	start: number;
	content: string;
}

function measureIndent(prefix: string): number {
	let width = 0;
	for (const ch of prefix) {
		width += ch === "\t" ? 2 : 1;
	}
	return width;
}

function matchListItem(line: string): ListItemMatch | null {
	const unordered = /^(\s*)[-*+]\s+(.*)$/.exec(line);
	if (unordered) {
		return {
			indent: measureIndent(unordered[1]),
			ordered: false,
			start: 1,
			content: unordered[2],
		};
	}

	const ordered = /^(\s*)(\d+)\.\s+(.*)$/.exec(line);
	if (ordered) {
		return {
			indent: measureIndent(ordered[1]),
			ordered: true,
			start: Number(ordered[2]),
			content: ordered[3],
		};
	}

	return null;
}

function splitTableCells(line: string): string[] {
	let trimmed = line.trim();
	if (trimmed.startsWith("|")) {
		trimmed = trimmed.slice(1);
	}
	if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
		trimmed = trimmed.slice(0, -1);
	}

	const cells: string[] = [];
	let current = "";
	let i = 0;

	while (i < trimmed.length) {
		const ch = trimmed[i];

		// Respect inline code spans so pipes inside `...` do not split table cells.
		if (ch === "`") {
			let tickCount = 0;
			while (i + tickCount < trimmed.length && trimmed[i + tickCount] === "`") {
				tickCount++;
			}
			const closeIdx = findClosingBackticks(trimmed, i + tickCount, tickCount);
			if (closeIdx !== -1) {
				current += trimmed.slice(i, closeIdx + tickCount);
				i = closeIdx + tickCount;
				continue;
			}
			current += trimmed.slice(i, i + tickCount);
			i += tickCount;
			continue;
		}

		// Respect escaped pipes \|
		if (ch === "\\" && trimmed[i + 1] === "|") {
			current += "|";
			i += 2;
			continue;
		}

		if (ch === "|") {
			cells.push(current.trim());
			current = "";
			i++;
			continue;
		}

		current += ch;
		i++;
	}

	cells.push(current.trim());
	return cells;
}

type TableAlign = "left" | "center" | "right" | null;

function parseTableSeparator(line: string): TableAlign[] | null {
	const trimmed = line.trim();
	if (!trimmed.includes("-")) {
		return null;
	}
	if (!/^[\s|:-]+$/.test(trimmed)) {
		return null;
	}

	const cells = splitTableCells(trimmed);
	if (cells.length === 0) {
		return null;
	}
	if (!trimmed.includes("|") && cells.length < 2) {
		return null;
	}

	const alignments: TableAlign[] = [];
	for (const cell of cells) {
		if (!/^:?-+:?$/.test(cell)) {
			return null;
		}
		const startsColon = cell.startsWith(":");
		const endsColon = cell.endsWith(":");
		if (startsColon && endsColon) {
			alignments.push("center");
		} else if (endsColon) {
			alignments.push("right");
		} else if (startsColon) {
			alignments.push("left");
		} else {
			alignments.push(null);
		}
	}

	return alignments;
}

function isTableStart(lines: string[], index: number): boolean {
	if (index + 1 >= lines.length) {
		return false;
	}
	const headerLine = lines[index];
	const separatorLine = lines[index + 1];
	if (!headerLine.includes("|")) {
		return false;
	}
	const alignments = parseTableSeparator(separatorLine);
	if (!alignments) {
		return false;
	}
	const headerCells = splitTableCells(headerLine);
	return headerCells.length > 0 && headerCells.length === alignments.length;
}

interface RenderState {
	usedHeadingIds: Set<string>;
	options?: RenderMarkdownOptions;
}

function allocateHeadingId(text: string, state: RenderState): string {
	const base = slugifyHeading(text);
	if (!state.usedHeadingIds.has(base)) {
		state.usedHeadingIds.add(base);
		return base;
	}

	let suffix = 1;
	while (state.usedHeadingIds.has(`${base}-${suffix}`)) {
		suffix++;
	}
	const uniqueId = `${base}-${suffix}`;
	state.usedHeadingIds.add(uniqueId);
	return uniqueId;
}

function parseListBlock(lines: string[], startIndex: number, baseIndent: number, state: RenderState): { html: string; nextIndex: number } {
	const firstItem = matchListItem(lines[startIndex])!;
	const ordered = firstItem.ordered;
	const startNum = firstItem.start;
	const tag = ordered ? "ol" : "ul";
	const openTag = ordered && startNum !== 1 ? `<ol start="${startNum}">` : `<${tag}>`;

	const itemsHtml: string[] = [];
	let i = startIndex;

	while (i < lines.length) {
		const line = lines[i];
		if (line.trim() === "") {
			// Look ahead: if the next non-blank line continues this list at >= baseIndent, keep going.
			let lookahead = i + 1;
			while (lookahead < lines.length && lines[lookahead].trim() === "") {
				lookahead++;
			}
			if (lookahead >= lines.length) {
				i = lookahead;
				break;
			}
			const nextItem = matchListItem(lines[lookahead]);
			if (nextItem && nextItem.indent === baseIndent && nextItem.ordered === ordered) {
				i = lookahead;
				continue;
			}
			break;
		}

		const itemMatch = matchListItem(line);
		if (!itemMatch || itemMatch.indent !== baseIndent || itemMatch.ordered !== ordered) {
			break;
		}

		const textLines: string[] = [itemMatch.content.trim()];
		const childParts: string[] = [];
		i++;

		while (i < lines.length) {
			const nextLine = lines[i];
			if (nextLine.trim() === "") {
				// Check whether a nested list follows the blank line.
				let lookahead = i + 1;
				while (lookahead < lines.length && lines[lookahead].trim() === "") {
					lookahead++;
				}
				if (lookahead < lines.length) {
					const lookaheadItem = matchListItem(lines[lookahead]);
					if (lookaheadItem && lookaheadItem.indent > baseIndent) {
						i = lookahead;
						const nested = parseListBlock(lines, i, lookaheadItem.indent, state);
						childParts.push(nested.html);
						i = nested.nextIndex;
						continue;
					}
				}
				break;
			}

			const nextItem = matchListItem(nextLine);
			if (nextItem) {
				if (nextItem.indent > baseIndent) {
					const nested = parseListBlock(lines, i, nextItem.indent, state);
					childParts.push(nested.html);
					i = nested.nextIndex;
					continue;
				}
				// Sibling or ancestor list item ends this item.
				break;
			}

			// Stop on another top-level block construct at or below base indent.
			const lineIndent = measureIndent(/^(\s*)/.exec(nextLine)?.[1] ?? "");
			if (
				lineIndent <= baseIndent &&
				(matchFenceStart(nextLine) ||
					matchHeading(nextLine) ||
					isHorizontalRule(nextLine) ||
					isBlockquoteLine(nextLine) ||
					isTableStart(lines, i))
			) {
				break;
			}

			textLines.push(nextLine.trim());
			i++;
		}

		const itemInline = renderInline(textLines.join(" "), state.options);
		const nestedHtml = childParts.length > 0 ? `\n${childParts.join("\n")}` : "";
		itemsHtml.push(`<li>${itemInline}${nestedHtml}</li>`);
	}

	return {
		html: `${openTag}\n${itemsHtml.join("\n")}\n</${tag}>`,
		nextIndex: i,
	};
}

function renderBlocks(lines: string[], state: RenderState): string {
	const blocks: string[] = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i];

		// Skip blank lines.
		if (line.trim() === "") {
			i++;
			continue;
		}

		// 1. Fenced code block.
		const fence = matchFenceStart(line);
		if (fence) {
			const codeLines: string[] = [];
			i++;
			while (i < lines.length && !isFenceEnd(lines[i], fence)) {
				codeLines.push(lines[i]);
				i++;
			}
			if (i < lines.length) {
				i++; // consume closing fence
			}
			const { html, language } = highlightCode(codeLines.join("\n"), fence.info);
			blocks.push(`<pre><code class="hljs language-${escapeHtml(language)}">${html}</code></pre>`);
			continue;
		}

		// 2. ATX heading.
		const heading = matchHeading(line);
		if (heading) {
			const id = allocateHeadingId(heading.text, state);
			const inner = renderInline(heading.text, state.options);
			blocks.push(`<h${heading.level} id="${escapeHtml(id)}">${inner}</h${heading.level}>`);
			i++;
			continue;
		}

		// 3. Horizontal rule.
		if (isHorizontalRule(line)) {
			blocks.push("<hr />");
			i++;
			continue;
		}

		// 4. Blockquote.
		if (isBlockquoteLine(line)) {
			const quoteLines: string[] = [];
			while (i < lines.length && isBlockquoteLine(lines[i])) {
				quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
				i++;
			}
			const innerHtml = renderBlocks(quoteLines, state);
			blocks.push(`<blockquote>\n${innerHtml}\n</blockquote>`);
			continue;
		}

		// 5. GFM pipe table.
		if (isTableStart(lines, i)) {
			const headerCells = splitTableCells(lines[i]);
			const alignments = parseTableSeparator(lines[i + 1])!;
			i += 2;

			const bodyRows: string[][] = [];
			while (i < lines.length) {
				const rowLine = lines[i];
				if (
					rowLine.trim() === "" ||
					!rowLine.includes("|") ||
					matchFenceStart(rowLine) ||
					matchHeading(rowLine) ||
					isBlockquoteLine(rowLine) ||
					isHorizontalRule(rowLine)
				) {
					break;
				}
				bodyRows.push(splitTableCells(rowLine));
				i++;
			}

			const colCount = headerCells.length;
			const alignAttr = (idx: number): string => {
				const align = alignments[idx];
				return align ? ` style="text-align:${align}"` : "";
			};

			const theadCells = headerCells
				.map((cell, idx) => `<th${alignAttr(idx)}>${renderInline(cell, state.options)}</th>`)
				.join("");

			const tbodyHtml = bodyRows
				.map((row) => {
					const tds: string[] = [];
					for (let c = 0; c < colCount; c++) {
						const cellText = c < row.length ? row[c] : "";
						tds.push(`<td${alignAttr(c)}>${renderInline(cellText, state.options)}</td>`);
					}
					return `<tr>${tds.join("")}</tr>`;
				})
				.join("\n");

			blocks.push(
				`<div class="table-wrap"><table><thead><tr>${theadCells}</tr></thead><tbody>${tbodyHtml ? `\n${tbodyHtml}\n` : ""}</tbody></table></div>`,
			);
			continue;
		}

		// 6. Unordered or ordered list.
		const listStart = matchListItem(line);
		if (listStart) {
			const listResult = parseListBlock(lines, i, listStart.indent, state);
			blocks.push(listResult.html);
			i = listResult.nextIndex;
			continue;
		}

		// 7. Paragraph.
		const paraLines: string[] = [line.trim()];
		i++;
		while (i < lines.length) {
			const nextLine = lines[i];
			if (
				nextLine.trim() === "" ||
				matchFenceStart(nextLine) ||
				matchHeading(nextLine) ||
				isHorizontalRule(nextLine) ||
				isBlockquoteLine(nextLine) ||
				matchListItem(nextLine) ||
				isTableStart(lines, i)
			) {
				break;
			}
			paraLines.push(nextLine.trim());
			i++;
		}
		blocks.push(`<p>${renderInline(paraLines.join(" "), state.options)}</p>`);
	}

	return blocks.join("\n");
}

export function renderMarkdown(markdown: string, options?: RenderMarkdownOptions): string {
	const normalized = markdown.replace(/\r\n?/g, "\n");
	const lines = normalized.split("\n");
	const state: RenderState = {
		usedHeadingIds: new Set<string>(),
		options,
	};
	return renderBlocks(lines, state);
}
