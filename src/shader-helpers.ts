import type { ShaderBuffer } from "./shader-buffer";
import type { BindingDef } from "./shader-types";
import { getCurrentTime } from "./util";

export type BuiltinClockState = {
	time: number;
	lastTime: number;
	executionCount: number;
};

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
