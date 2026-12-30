import type { ExampleCategory } from "../example";
import { vectorParticlesExample } from "../vector-particles";
import { rps9Example } from "../rps-9";

export const computeCategory: ExampleCategory = {
	id: "compute",
	title: "Compute",
	examples: [vectorParticlesExample, rps9Example],
};
