import type { ShaderBuffer } from "./shader-buffer";
import type { BindingDef } from "./shader-types";
import { getCurrentTime } from "./util";

export type BuiltinClockState = {
	time: number;
	lastTime: number;
	executionCount: number;
};

/** Counts WGSL lines in an injected prelude (newline-terminated lines). */
export function countPreludeLines(prelude: string): number {
	if (!prelude) return 0;
	const matches = prelude.match(/\r\n|\n|\r/g);
	return matches ? matches.length : 0;
}

export type MappedShaderLine =
	| { kind: "user"; line: number }
	| { kind: "prelude"; line: number };

/**
 * Maps a 1-based GPU compiler line number back to either user WGSL or the
 * generated @group/@binding prelude.
 */
export function mapShaderLine(
	reportedLine: number,
	preludeLineCount: number
): MappedShaderLine {
	if (reportedLine <= preludeLineCount) {
		return { kind: "prelude", line: reportedLine };
	}
	return { kind: "user", line: reportedLine - preludeLineCount };
}

export type CompilationMessageLike = {
	type: string;
	lineNum: number;
	linePos: number;
	message: string;
};

export type FormatCompilationMessageOptions = {
	label?: string;
	preludeLineCount: number;
};

/** Formats one GPUCompilationMessage with prelude-aware line numbers. */
export function formatCompilationMessage(
	message: CompilationMessageLike,
	options: FormatCompilationMessageOptions
): string {
	const mapped = mapShaderLine(message.lineNum, options.preludeLineCount);
	const location =
		mapped.kind === "user"
			? `line ${mapped.line}, column ${message.linePos}`
			: `generated prelude line ${mapped.line}, column ${message.linePos}`;
	const labelPrefix = options.label ? `[${options.label}] ` : "";
	return `${labelPrefix}${message.type} at ${location}: ${message.message}`;
}

export class ShaderCompilationError extends Error {
	readonly label?: string;
	readonly messages: readonly CompilationMessageLike[];

	constructor(
		message: string,
		options: { label?: string; messages: readonly CompilationMessageLike[] }
	) {
		super(message);
		this.name = "ShaderCompilationError";
		this.label = options.label;
		this.messages = options.messages;
	}
}

export class ShaderValidationError extends Error {
	readonly label?: string;

	constructor(message: string, options: { label?: string } = {}) {
		super(message);
		this.name = "ShaderValidationError";
		this.label = options.label;
	}
}

export type PendingShaderModule = {
	module: GPUShaderModule;
	label: string;
	preludeLineCount: number;
};

/**
 * Inspects getCompilationInfo() for each module. Throws ShaderCompilationError
 * when any message has type "error". Warnings/info are logged and do not fail.
 */
export async function assertShaderModulesCompiled(
	modules: readonly PendingShaderModule[]
): Promise<void> {
	const errorTexts: string[] = [];
	const errorMessages: CompilationMessageLike[] = [];
	let label: string | undefined;

	for (const pending of modules) {
		const info = await pending.module.getCompilationInfo();
		for (const message of info.messages) {
			const formatted = formatCompilationMessage(message, {
				label: pending.label,
				preludeLineCount: pending.preludeLineCount,
			});
			if (message.type === "error") {
				label = label ?? pending.label;
				errorTexts.push(formatted);
				errorMessages.push(message);
			} else if (message.type === "warning" || message.type === "info") {
				console.warn(formatted);
			}
		}
	}

	if (errorTexts.length > 0) {
		throw new ShaderCompilationError(errorTexts.join("\n"), {
			label,
			messages: errorMessages,
		});
	}
}

/**
 * Advances the built-in shader clock. On the first call, seeds lastTime and
 * returns 0. Later calls accumulate elapsed seconds.
 */
export function advanceBuiltinTime(
	state: BuiltinClockState,
	now: number = getCurrentTime()
): number {
	if (!state.lastTime) state.lastTime = now;
	state.time += now - state.lastTime;
	state.lastTime = now;
	return state.time;
}

/** Returns the current execution count, then increments it. */
export function nextExecutionCount(state: BuiltinClockState): number {
	return state.executionCount++;
}

/** Resolves which bind-group key to use for a layout index. */
export function resolveBindGroupKey(
	groups: Record<string, unknown>,
	requested?: string
): string {
	return requested ?? Object.keys(groups)[0];
}

/**
 * Selects a bind group for a layout, warning when the requested name is missing.
 */
export function selectBindGroup<T>(
	groups: Record<string, T>,
	layoutIndex: number,
	bindGroups?: Record<number, string>
): T | undefined {
	const key = resolveBindGroupKey(groups, bindGroups?.[layoutIndex]);
	const group = groups[key];
	if (!group) {
		console.warn(`Bind group ${key} not found for layout ${layoutIndex}.`);
		return undefined;
	}
	return group;
}

export type BuiltinUniformBindingOptions = {
	timeBuffer?: ShaderBuffer;
	executionCountBuffer?: ShaderBuffer;
	timeBufferName?: string;
	executionCountBufferName?: string;
	extraBindings?: BindingDef[];
};

/**
 * Builds the default built-in uniform binding list (time / execution count),
 * optionally appending extra bindings (e.g. canvas size). Returns null when
 * neither time nor execution-count buffers are present — matching existing
 * semantics where canvas-size uniforms are only attached alongside those.
 */
export function buildBuiltinUniformBindings(
	options: BuiltinUniformBindingOptions
): BindingDef[] | null {
	const {
		timeBuffer,
		executionCountBuffer,
		timeBufferName,
		executionCountBufferName,
		extraBindings = [],
	} = options;

	if (!timeBuffer && !executionCountBuffer) {
		return null;
	}

	const bindings: BindingDef[] = [];

	if (timeBuffer) {
		bindings.push({
			type: "uniform",
			name: timeBufferName as string,
			binding: timeBuffer,
		});
	}

	if (executionCountBuffer) {
		bindings.push({
			type: "uniform",
			name: executionCountBufferName as string,
			binding: executionCountBuffer,
		});
	}

	bindings.push(...extraBindings);
	return bindings;
}
