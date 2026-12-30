import type { ExampleCategory } from "../example";
import { reactionDiffusionExample } from "../reaction-diffusion";
import { offscreenPostExample } from "../offscreen-post";
import { computeToRenderExample } from "../compute-to-render";

export const renderPipelineCategory: ExampleCategory = {
	id: "render-pipeline",
	title: "Render Pipeline",
	examples: [
		reactionDiffusionExample,
		offscreenPostExample,
		computeToRenderExample,
	],
};
