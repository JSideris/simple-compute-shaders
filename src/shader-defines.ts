import { isValidWebGpuVarName } from "./util";

export type ShaderDefineValue = number | boolean | string;

/**
 * Build WGSL `const` declarations for shader `defines`.
 * Each declaration is terminated with `\r\n` so {@link countPreludeLines}
 * stays accurate for compile-error remapping.
 */
export function buildDefinesPrelude(
	defines?: Record<string, ShaderDefineValue>
): string {
	if (!defines) return "";

	let prelude = "";
	for (const [name, value] of Object.entries(defines)) {
		if (!isValidWebGpuVarName(name)) {
			throw new Error(
				`Invalid define identifier "${name}". Define names must be valid WGSL identifiers (not reserved keywords).`
			);
		}
		prelude += `const ${name} = ${formatDefineValue(value)};\r\n`;
	}
	return prelude;
}

function formatDefineValue(value: ShaderDefineValue): string {
	if (typeof value === "boolean") {
		return value ? "true" : "false";
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value)) {
			throw new Error(`Define values must be finite numbers (got ${value}).`);
		}
		return String(value);
	}
	// Strings are treated as raw WGSL expressions (e.g. "vec3(1.0, 0.0, 0.0)").
	return value;
}
