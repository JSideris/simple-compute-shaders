export interface ExampleMetric {
	label: string;
	value: string;
}

export type ExampleHooks = {
	name: string;
	key: string; // URL hash (e.g. "game-of-life")
	description: string; // markdown rendered via renderMarkdown
	onInit: (canvas: HTMLCanvasElement) => Promise<void> | void;
	onFrame?: (dt: number) => void;
	onCleanup?: () => void;
	/** Optional live demo-specific telemetry (grid size, particle count, passes). */
	getMetrics?: () => ExampleMetric[];
	/** Optional user-triggered reset action (e.g. re-seed cellular automata / particles). */
	onReset?: () => void;
	/** Descriptive accessible label applied to the showcase <canvas>. */
	canvasAriaLabel?: string;
};

export class Example implements ExampleHooks {
	readonly name: string;
	readonly key: string;
	readonly description: string;
	readonly onInit: (canvas: HTMLCanvasElement) => Promise<void> | void;
	readonly onFrame?: (dt: number) => void;
	readonly onCleanup?: () => void;
	readonly getMetrics?: () => ExampleMetric[];
	readonly onReset?: () => void;
	readonly canvasAriaLabel?: string;

	constructor(hooks: ExampleHooks) {
		this.name = hooks.name;
		this.key = hooks.key;
		this.description = hooks.description;
		this.onInit = hooks.onInit;
		this.onFrame = hooks.onFrame;
		this.onCleanup = hooks.onCleanup;
		this.getMetrics = hooks.getMetrics;
		this.onReset = hooks.onReset;
		this.canvasAriaLabel = hooks.canvasAriaLabel;
	}
}

export interface ExampleCategory {
	id: string;
	title: string;
	examples: readonly Example[];
}

export type CodePanelKey = "setup" | "init" | "tick";

export interface ExampleCodeSections {
	setup: string;
	init: string;
	tick: string;
}

const REGION_START_RE = /^\s*\/\/\s*#region\s+(setup|init|tick)\b.*$/i;
const REGION_END_RE = /^\s*\/\/\s*#endregion(?:\s+(setup|init|tick)\b.*|\s*)$/i;

function commonLeadingWhitespace(lines: readonly string[]): string {
	let prefix: string | null = null;

	for (const line of lines) {
		if (!/\S/.test(line)) {
			continue;
		}
		const leading = line.match(/^[ \t]*/)?.[0] ?? "";
		if (prefix === null) {
			prefix = leading;
		} else {
			let i = 0;
			const max = Math.min(prefix.length, leading.length);
			while (i < max && prefix.charCodeAt(i) === leading.charCodeAt(i)) {
				i += 1;
			}
			prefix = prefix.slice(0, i);
		}
		if (prefix.length === 0) {
			break;
		}
	}

	return prefix ?? "";
}

function normalizeBlock(lines: readonly string[]): string {
	let start = 0;
	let end = lines.length;

	while (start < end && !/\S/.test(lines[start])) {
		start += 1;
	}
	while (end > start && !/\S/.test(lines[end - 1])) {
		end -= 1;
	}

	if (start >= end) {
		return "";
	}

	const trimmed = lines.slice(start, end);
	const prefix = commonLeadingWhitespace(trimmed);

	return trimmed
		.map((line) => {
			if (!/\S/.test(line)) {
				return "";
			}
			return prefix.length > 0 && line.startsWith(prefix)
				? line.slice(prefix.length)
				: line;
		})
		.join("\n");
}

/**
 * Extracts verbatim `setup`, `init`, and `tick` code blocks delimited by
 * `// #region <name>` ... `// #endregion` markers from a raw demo source string.
 */
export function extractCodeSections(rawSource: string): ExampleCodeSections {
	const blocks: Record<CodePanelKey, string[]> = {
		setup: [],
		init: [],
		tick: [],
	};

	if (!rawSource) {
		return { setup: "", init: "", tick: "" };
	}

	const lines = rawSource.replace(/\r\n?/g, "\n").split("\n");
	let activeRegion: CodePanelKey | null = null;
	let buffer: string[] = [];

	const flush = (): void => {
		if (activeRegion === null) {
			return;
		}
		const normalized = normalizeBlock(buffer);
		if (normalized.length > 0) {
			blocks[activeRegion].push(normalized);
		}
		buffer = [];
		activeRegion = null;
	};

	for (const line of lines) {
		const startMatch = line.match(REGION_START_RE);
		if (startMatch) {
			flush();
			activeRegion = startMatch[1].toLowerCase() as CodePanelKey;
			continue;
		}

		const endMatch = line.match(REGION_END_RE);
		if (endMatch) {
			if (activeRegion !== null) {
				const endKey = endMatch[1]?.toLowerCase() as CodePanelKey | undefined;
				if (!endKey || endKey === activeRegion) {
					flush();
				}
			}
			continue;
		}

		if (activeRegion !== null) {
			buffer.push(line);
		}
	}

	flush();

	return {
		setup: blocks.setup.join("\n\n"),
		init: blocks.init.join("\n\n"),
		tick: blocks.tick.join("\n\n"),
	};
}
