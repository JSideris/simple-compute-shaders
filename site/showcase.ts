import { Shader } from "simple-compute-shaders";
import { ALL_EXAMPLES, SHOWCASE_CATEGORIES } from "./examples/categories";
import { extractCodeSections, type ExampleCodeSections } from "./examples/example";
import { mountShowcase } from "./utils/showcase-controller";

const rawExampleModules = import.meta.glob(
	[
		"./examples/hello-triangle.ts",
		"./examples/game-of-life.ts",
		"./examples/vector-particles.ts",
		"./examples/rps-9.ts",
		"./examples/reaction-diffusion.ts",
		"./examples/offscreen-post.ts",
		"./examples/compute-to-render.ts",
	],
	{ query: "?raw", import: "default", eager: true },
) as Record<string, string>;

function buildCodeSectionsMap(
	modules: Record<string, string>,
): Map<string, ExampleCodeSections> {
	const map = new Map<string, ExampleCodeSections>();
	for (const [path, rawSource] of Object.entries(modules)) {
		const slashIdx = path.lastIndexOf("/");
		const basename = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;
		const key = basename.replace(/\.ts$/i, "");
		map.set(key, extractCodeSections(rawSource));
	}
	return map;
}

function initShowcase(): void {
	mountShowcase({
		categories: SHOWCASE_CATEGORIES,
		examples: ALL_EXAMPLES,
		shader: Shader,
		codeSectionsByKey: buildCodeSectionsMap(rawExampleModules),
	});
}

if (typeof document !== "undefined") {
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", initShowcase, { once: true });
	} else {
		initShowcase();
	}
}
