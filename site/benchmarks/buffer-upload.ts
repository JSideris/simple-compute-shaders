/**
 * Benchmark Scenario 1: Buffer Upload & Staging Reuse
 *
 * Measures sustained CPU-to-GPU upload latency and effective SI bandwidth (GB/s)
 * when writing an 8 MiB Float32Array into a single reused StorageBuffer via
 * `StorageBuffer.write` (`queue.writeBuffer`) with `canCopyDst: true`.
 */

import { StorageBuffer, measurePass } from "simple-compute-shaders";
import { ensureBenchDevice } from "./env";
import {
	type BenchScenario,
	type BenchSecondaryMetric,
	formatBandwidthGBs,
} from "./scenarios";

export const BUFFER_UPLOAD_ELEMENTS = 2_097_152;
export const BUFFER_UPLOAD_BYTES =
	BUFFER_UPLOAD_ELEMENTS * Float32Array.BYTES_PER_ELEMENT; // 8,388,608 bytes (8 MiB)

let buffer: StorageBuffer | null = null;
let payload: Float32Array | null = null;

function teardown(): void {
	const activeBuffer = buffer;
	buffer = null;
	payload = null;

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
		await ensureBenchDevice();

		buffer = new StorageBuffer({
			dataType: "array<f32>",
			size: BUFFER_UPLOAD_ELEMENTS,
			canCopyDst: true,
		});

		const hostPayload = new Float32Array(BUFFER_UPLOAD_ELEMENTS);
		for (let i = 0; i < BUFFER_UPLOAD_ELEMENTS; i += 1) {
			hostPayload[i] = (i & 1023) / 1024;
		}
		payload = hostPayload;
	} catch (error) {
		teardown();
		throw error;
	}
}

async function runIteration(): Promise<number> {
	if (!buffer || !payload) {
		throw new Error(
			"buffer-upload scenario is not initialized. Call setup() first.",
		);
	}
	const activeBuffer = buffer;
	const activePayload = payload;
	const { cpuMs } = await measurePass(() => {
		activeBuffer.write(activePayload);
	});
	return cpuMs;
}

function deriveMetrics(primaryMedian: number): BenchSecondaryMetric[] {
	return [
		{
			label: "Effective Upload Bandwidth",
			value: formatBandwidthGBs(BUFFER_UPLOAD_BYTES, primaryMedian),
		},
	];
}

export const bufferUploadScenario: BenchScenario = {
	id: "buffer-upload",
	name: "Buffer Upload & Staging Reuse",
	workloadLabel: "2,097,152 f32 (8 MiB) · reused StorageBuffer",
	help: [
		"Uploads N = 2,097,152 f32 elements (8 MiB / 8,388,608 bytes) from a pre-populated Float32Array into a single reused StorageBuffer created with canCopyDst: true.",
		"Uses StorageBuffer.write (backed by queue.writeBuffer) rather than user-managed MAP_WRITE staging buffers, excluding host array allocation from the timed loop.",
		"Runs W = 5 warm-up iterations and K = 15 measured iterations by default (configurable; measured minimum 5). Each iteration is timed with measurePass spanning buffer.write(payload) through queue.onSubmittedWorkDone().",
		"Derived effective upload bandwidth is reported in SI GB/s (8,388,608 / (medianMs * 1e6)).",
	].join(" "),
	setup,
	runIteration,
	teardown,
	unit: "ms",
	lowerIsBetter: true,
	defaultWarmup: 5,
	defaultIterations: 15,
	supportsGpuTimestampProbe: false,
	deriveMetrics,
};
