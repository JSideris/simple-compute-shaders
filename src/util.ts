/**
 * WGSL keywords from the spec keyword summary
 * (https://www.w3.org/TR/WGSL/#keyword-summary).
 */
const wgslKeywords = [
	"alias",
	"break",
	"case",
	"const",
	"const_assert",
	"continue",
	"continuing",
	"default",
	"diagnostic",
	"discard",
	"else",
	"enable",
	"false",
	"fn",
	"for",
	"if",
	"let",
	"loop",
	"override",
	"requires",
	"return",
	"struct",
	"switch",
	"true",
	"var",
	"while",
] as const;

/**
 * WGSL reserved words from the spec
 * (https://www.w3.org/TR/WGSL/#reserved-words).
 */
const wgslReservedWords = [
	"NULL",
	"Self",
	"abstract",
	"active",
	"alignas",
	"alignof",
	"as",
	"asm",
	"asm_fragment",
	"async",
	"attribute",
	"auto",
	"await",
	"become",
	"binding_array",
	"cast",
	"catch",
	"class",
	"co_await",
	"co_return",
	"co_yield",
	"coherent",
	"column_major",
	"common",
	"compile",
	"compile_fragment",
	"concept",
	"const_cast",
	"consteval",
	"constexpr",
	"constinit",
	"crate",
	"debugger",
	"decltype",
	"delete",
	"demote",
	"demote_to_helper",
	"do",
	"dynamic_cast",
	"enum",
	"explicit",
	"export",
	"extends",
	"extern",
	"external",
	"fallthrough",
	"filter",
	"final",
	"finally",
	"friend",
	"from",
	"fxgroup",
	"get",
	"goto",
	"groupshared",
	"highp",
	"impl",
	"implements",
	"import",
	"inline",
	"instanceof",
	"interface",
	"layout",
	"lowp",
	"macro",
	"macro_rules",
	"match",
	"mediump",
	"meta",
	"mod",
	"module",
	"move",
	"mut",
	"mutable",
	"namespace",
	"new",
	"nil",
	"noexcept",
	"noinline",
	"nointerpolation",
	"non_coherent",
	"noncoherent",
	"noperspective",
	"null",
	"nullptr",
	"of",
	"operator",
	"package",
	"packoffset",
	"partition",
	"pass",
	"patch",
	"pixelfragment",
	"precise",
	"precision",
	"premerge",
	"priv",
	"protected",
	"pub",
	"public",
	"readonly",
	"ref",
	"regardless",
	"register",
	"reinterpret_cast",
	"require",
	"resource",
	"restrict",
	"self",
	"set",
	"shared",
	"sizeof",
	"smooth",
	"snorm",
	"static",
	"static_assert",
	"static_cast",
	"std",
	"subroutine",
	"super",
	"target",
	"template",
	"this",
	"thread_local",
	"throw",
	"trait",
	"try",
	"type",
	"typedef",
	"typeid",
	"typename",
	"typeof",
	"union",
	"unless",
	"unorm",
	"unsafe",
	"unsized",
	"use",
	"using",
	"varying",
	"virtual",
	"volatile",
	"wgsl",
	"where",
	"with",
	"writeonly",
	"yield",
] as const;

/**
 * Additional predeclared / address-space names that are unsafe as user
 * identifiers for bindings and entry points (kept from earlier validation).
 */
const wgslUnsafePredeclared = [
	"void",
	"uniform",
	"storage",
	"workgroup",
	"texture",
	"sampler",
	"array",
	"atomic",
	"bool",
	"f32",
	"i32",
	"u32",
] as const;

const wgslReservedKeywords = new Set<string>([
	...wgslKeywords,
	...wgslReservedWords,
	...wgslUnsafePredeclared,
]);

export function isValidWebGpuVarName(name: string): boolean {
	// WGSL: ident must match [_a-zA-Z][_0-9a-zA-Z]*, must not be `_`,
	// and must not start with `__` (https://www.w3.org/TR/WGSL/#identifiers).
	if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
		return false;
	}
	if (name === "_" || name.startsWith("__")) {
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
