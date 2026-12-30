import type { Example, ExampleCategory } from "../example";
import { gettingStartedCategory } from "./getting-started";
import { computeCategory } from "./compute";
import { renderPipelineCategory } from "./render-pipeline";

export const SHOWCASE_CATEGORIES: readonly ExampleCategory[] = [
	gettingStartedCategory,
	computeCategory,
	renderPipelineCategory,
];

export const ALL_EXAMPLES: readonly Example[] = SHOWCASE_CATEGORIES.flatMap(
	(category) => category.examples,
);

const EXAMPLES_BY_KEY = new Map<string, Example>(
	ALL_EXAMPLES.map((example) => [example.key, example]),
);

export function findExampleByKey(key: string): Example | undefined {
	return EXAMPLES_BY_KEY.get(key);
}
