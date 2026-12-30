/**
 * Benchmark Scenario 3: Compute Dispatch Throughput
 *
 * Measures end-to-end `ComputeShader.dispatchFor` execution time across
 * 4,194,304 f32 elements (16 MiB) with `@workgroup_size(256)` (`16,384` workgroups),
 * plus an optional post-measurement GPU timestamp probe via `encodePassFor`.
 */

import {
	ComputeShader,
	StorageBuffer,
	dispatchSize,
	measurePass,
} from "simple-compute-shaders";
import { ensureBenchDevice, probeGpuPassTimestampMs } from "./env";
import {
	type BenchScenario,
	type BenchSecondaryMetric,
	formatRatePerSecond,
} from "./scenarios";

export const COMPUTE_DISPATCH_ELEMENTS = 4_194_304;
export const COMPUTE_WORKGROUP_SIZE_X = 256;
export const COMPUTE_WORKGROUP_SIZE: [number, number, number] = [
	COMPUTE_WORKGROUP_SIZE_X,
	1,
	1,
];

const COMPUTE_DISPATCH_WGSL = /* wgsl */ `
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	if (id.x >= 4194304u) {
		return;
	}
	data[id.x] = data[id.x] * 0.9999 + 0.0001;
}
`;

let buffer: StorageBuffer | null = null;
let shader: ComputeShader | null = null;

function teardown(): void {
	const activeShader = shader;
	const activeBuffer = buffer;
	shader = null;
	buffer = null;

	if (activeShader) {
		try {
			activeShader.dispose();
		} catch {
			// Ignore disposal errors (e.g. after WebGPU device loss) to keep teardown idempotent.
		}
	}
	if (activeBuffer) {
		try {
			activeBuffer.dispose();
		} catch {
			// Ignore disposal errors (e.g. after WebGPU device loss) to keep teardown idempotent.
		}
	}
}

async function setup(): Promise<void> {
	teardown();
	try {
		const { device } = await ensureBenchDevice();

		buffer = new StorageBuffer({
			dataType: "array<f32>",
			size: COMPUTE_DISPATCH_ELEMENTS,
			canCopyDst: true,
		});

		const seedData = new Float32Array(COMPUTE_DISPATCH_ELEMENTS);
		for (let i = 0; i < COMPUTE_DISPATCH_ELEMENTS; i += 1) {
			seedData[i] = ((i & 1023) + 1) / 1024;
		}
		buffer.write(seedData);
		await device.queue.onSubmittedWorkDone();

		shader = new ComputeShader({
			code: COMPUTE_DISPATCH_WGSL,
			workgroupCount: dispatchSize(
				COMPUTE_DISPATCH_ELEMENTS,
				COMPUTE_WORKGROUP_SIZE,
			),
			workgroupSize: COMPUTE_WORKGROUP_SIZE,
			label: "bench-compute-dispatch",
			bindingLayouts: [
				{
					default: [
						{
							type: "storage",
							name: "data",
							binding: buffer,
						},
					],
				},
			],
		});
		await shader.ready;
	} catch (error) {
		teardown();
		throw error;
	}
}

async function runIteration(): Promise<number> {
	if (!shader) {
		throw new Error(
			"compute-dispatch scenario is not initialized. Call setup() first.",
		);
	}
	const activeShader = shader;
	const { cpuMs } = await measurePass(() => {
		activeShader.dispatchFor(COMPUTE_DISPATCH_ELEMENTS);
	});
	return cpuMs;
}

async function runGpuTimestampProbe(): Promise<number | null> {
	if (!shader) {
		return null;
	}
	const activeShader = shader;
	return probeGpuPassTimestampMs((encoder) => {
		activeShader.encodePassFor(encoder, COMPUTE_DISPATCH_ELEMENTS);
	});
}

function deriveMetrics(primaryMedian: number): BenchSecondaryMetric[] {
	return [
		{
			label: "Element Throughput",
			value: formatRatePerSecond(
				COMPUTE_DISPATCH_ELEMENTS,
				primaryMedian,
				"elem/s",
			),
		},
		{
			label: "Dispatch Rate",
			value: formatRatePerSecond(1, primaryMedian, "dispatches/s"),
		},
	];
}

export const computeDispatchScenario: BenchScenario = {
	id: "compute-dispatch",
	name: "Compute Dispatch Throughput",
	workloadLabel:
		"4,194,304 f32 (16 MiB) · @workgroup_size(256) · 16,384 workgroups",
	help: [
		"Dispatches a trivial elementwise ALU compute kernel (data[id.x] = data[id.x] * 0.9999 + 0.0001) over N = 4,194,304 f32 elements (16 MiB) seeded once with normalized floats.",
		"Uses @workgroup_size(256) matched to workgroupSize: [256, 1, 1] and dispatchSize / dispatchFor (16,384 workgroups, below WebGPU's 65,535 per-dimension limit).",
		"Runs W = 5 warm-up iterations and K = 15 measured iterations by default (configurable; measured minimum 5). Primary timing uses measurePass reporting median ms plus derived elements/s and dispatches/s.",
		"When the device exposes timestamp-query, runs a supplemental post-measurement GPU timestamp probe via createTimestampProfiler({ count: 2 }) around shader.encodePassFor(encoder, 4_194_304) with zero overhead added to the primary loop; skipped otherwise.",
	].join(" "),
	setup,
	runIteration,
	teardown,
	unit: "ms",
	lowerIsBetter: true,
	defaultWarmup: 5,
	defaultIterations: 15,
	supportsGpuTimestampProbe: true,
	runGpuTimestampProbe,
	deriveMetrics,
};
