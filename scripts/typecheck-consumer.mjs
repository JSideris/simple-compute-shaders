#!/usr/bin/env node
/**
 * Type-check a downstream consumer against built dist/ declarations.
 * Consumer tsconfigs set `"types": []` so WebGPU globals must come from the
 * package's emitted `/// <reference types="@webgpu/types" />`, not from the fixture.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const consumerDir = path.join(root, "test", "consumer");
const tsc = path.join(root, "node_modules", ".bin", "tsc");

const configs = [
	"tsconfig.esnext.skipLibCheck-false.json",
	"tsconfig.esnext.skipLibCheck-true.json",
	"tsconfig.cjs.skipLibCheck-false.json",
	"tsconfig.cjs.skipLibCheck-true.json",
];

for (const distRoot of ["esnext", "cjs"]) {
	const indexDts = path.join(root, "dist", distRoot, "index.d.ts");
	if (!existsSync(indexDts)) {
		console.error(`Missing built types at ${indexDts}. Run the package build first.`);
		process.exit(1);
	}
}

let failed = false;

for (const config of configs) {
	const configPath = path.join(consumerDir, config);
	console.log(`\n[typecheck:consumer] tsc -p test/consumer/${config}`);
	const result = spawnSync(tsc, ["-p", configPath], {
		cwd: root,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});

	if (result.stdout) process.stdout.write(result.stdout);
	if (result.stderr) process.stderr.write(result.stderr);

	if (result.status !== 0) {
		failed = true;
		console.error(`[typecheck:consumer] FAILED: ${config}`);
	} else {
		console.log(`[typecheck:consumer] OK: ${config}`);
	}
}

if (failed) {
	process.exit(1);
}

console.log("\n[typecheck:consumer] All consumer type-checks passed.");
