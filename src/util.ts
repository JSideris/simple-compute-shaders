
const wgslReservedKeywords = new Set([
	'var', 'let', 'const', 'if', 'else', 'for', 'while', 'return', 'true', 'false',
	'void', 'fn', 'struct', 'uniform', 'storage', 'workgroup', 'texture', 'sampler',
	'array', 'atomic', 'bool', 'f32', 'i32', 'u32'
]);

export function isValidWebGpuVarName(name: string): boolean {
	if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
		return false;
	}
	return !wgslReservedKeywords.has(name);
}

export function getCurrentTime(): number {
	return performance ? (performance.now() / 1000) : (Date.now() / 1000);
}

/** Shallow-clone a record whose values are arrays (e.g. bind-group layouts). */
export function cloneRecordOfArrays<T>(
	record: Record<string, T[]>
): Record<string, T[]> {
	const next: Record<string, T[]> = {};
	for (const key of Object.keys(record)) {
		next[key] = [...record[key]];
	}
	return next;
}

/**
 * Clone binding-layout records and each BindingDef object so shaders own their
 * definitions and {@link import("./shader").Shader.setBinding} cannot mutate
 * caller-supplied or shared BindingDef instances.
 */
export function cloneBindingLayouts<T extends Record<string, Array<{ type: unknown; name: string; binding: unknown }>>>(
	layouts: T[]
): T[] {
	return layouts.map((layout) => {
		const next = {} as T;
		for (const key of Object.keys(layout)) {
			(next as Record<string, unknown>)[key] = layout[key].map((def) => ({ ...def }));
		}
		return next;
	});
}