import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
	root: "site",
	base: "./",
	build: {
		rollupOptions: {
			input: {
				main: resolve(__dirname, "site/index.html"),
				showcase: resolve(__dirname, "site/showcase.html"),
				documentation: resolve(__dirname, "site/documentation.html"),
				benchmarks: resolve(__dirname, "site/benchmarks.html"),
			},
		},
		outDir: "../dist/site",
		emptyOutDir: true,
	},
	resolve: {
		alias: {
			"simple-compute-shaders": resolve(__dirname, "src/index.ts"),
		},
	},
	server: {
		open: true,
	},
});
