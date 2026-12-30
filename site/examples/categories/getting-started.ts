import type { ExampleCategory } from "../example";
import { helloTriangleExample } from "../hello-triangle";
import { gameOfLifeExample } from "../game-of-life";

export const gettingStartedCategory: ExampleCategory = {
	id: "getting-started",
	title: "Getting Started",
	examples: [helloTriangleExample, gameOfLifeExample],
};
