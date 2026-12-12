export type BlendPreset =
	| "none"
	| "alpha"
	| "additive"
	| "multiply"
	| "premultiplied-alpha";

const ALPHA_BLEND: GPUBlendState = {
	color: {
		srcFactor: "src-alpha",
		dstFactor: "one-minus-src-alpha",
		operation: "add",
	},
	alpha: {
		srcFactor: "one",
		dstFactor: "one-minus-src-alpha",
		operation: "add",
	},
};

const ADDITIVE_BLEND: GPUBlendState = {
	color: {
		srcFactor: "src-alpha",
		dstFactor: "one",
		operation: "add",
	},
	alpha: {
		srcFactor: "one",
		dstFactor: "one",
		operation: "add",
	},
};

const MULTIPLY_BLEND: GPUBlendState = {
	color: {
		srcFactor: "dst",
		dstFactor: "zero",
		operation: "add",
	},
	alpha: {
		srcFactor: "dst-alpha",
		dstFactor: "zero",
		operation: "add",
	},
};

const PREMULTIPLIED_ALPHA_BLEND: GPUBlendState = {
	color: {
		srcFactor: "one",
		dstFactor: "one-minus-src-alpha",
		operation: "add",
	},
	alpha: {
		srcFactor: "one",
		dstFactor: "one-minus-src-alpha",
		operation: "add",
	},
};

const PRESET_MAP: Record<Exclude<BlendPreset, "none">, GPUBlendState> = {
	alpha: ALPHA_BLEND,
	additive: ADDITIVE_BLEND,
	multiply: MULTIPLY_BLEND,
	"premultiplied-alpha": PREMULTIPLIED_ALPHA_BLEND,
};

function isBlendPreset(value: string): value is BlendPreset {
	return (
		value === "none"
		|| value === "alpha"
		|| value === "additive"
		|| value === "multiply"
		|| value === "premultiplied-alpha"
	);
}

/**
 * Resolve a blend preset name or raw {@link GPUBlendState} into a pipeline
 * blend state. `"none"` (and omitting blend) yields `undefined`.
 */
export function resolveBlendState(
	blend?: GPUBlendState | BlendPreset
): GPUBlendState | undefined {
	if (blend === undefined || blend === "none") {
		return undefined;
	}
	if (typeof blend === "string") {
		if (!isBlendPreset(blend)) {
			throw new Error(
				`Unknown blend preset "${blend}". Expected one of: none, alpha, additive, multiply, premultiplied-alpha.`
			);
		}
		return PRESET_MAP[blend];
	}
	return blend;
}
