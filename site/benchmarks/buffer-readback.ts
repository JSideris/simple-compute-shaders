/**
 * Benchmark Scenario 2: Buffer Readback
 *
 * Measures GPU-to-CPU readback latency and effective SI throughput (GB/s)
 * when reading an 8 MiB StorageBuffer via `StorageBuffer.read()`, which copies
 * into an internal reusable staging buffer and maps it with `mapAsync(GPUMapMode.READ)`.
 */

import { StorageBuffer, measurePass } from "simple-compute-shaders";
import { ensureBenchDevice } from "./env";
import {
	type BenchScenario,
	type BenchSecondaryMetric,
	formatBandwidthGBs,
} from "./scenarios";

export const BUFFER_READBACK_ELEMENTS = 2_097_152;
export const BUFFER_READBACK_BYTES =
	BUFFER_READBACK_ELEMENTS * Float32Array.BYTES_PER_ELEMENT; // 8,388,608 bytes (8 MiB)

let buffer: StorageBuffer | null = null;

function teardown(): void {
	const activeBuffer = buffer;
	buffer = null;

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
			size: BUFFER_READBACK_ELEMENTS,
			canCopyDst: true,
			canCopySrc: true,
		});

		const seedData = new Float32Array(BUFFER_READBACK_ELEMENTS);
		for (let i = 0; i < BUFFER_READBACK_ELEMENTS; i += 1) {
			seedData[i] = ((i & 1023) + 1) / 1024;
		}
		buffer.write(seedData);
		await device.queue.onSubmittedWorkDone();
	} catch (error) {
		teardown();
		throw error;
	}
}

async function runIteration(): Promise<number> {
	if (!buffer) {
		throw new Error(
			"buffer-readback scenario is not initialized. Call setup() first.",
		);
	}
	const activeBuffer = buffer;
	const { cpuMs } = await measurePass(async () => {
		await activeBuffer.read();
	});
	return cpuMs;
}

function deriveMetrics(primaryMedian: number): BenchSecondaryMetric[] {
	return [
		{
			label: "Effective Readback Throughput",
			value: formatBandwidthGBs(BUFFER_READBACK_BYTES, primaryMedian),
		},
	];
}

export const bufferReadbackScenario: BenchScenario = {
	id: "buffer-readback",
	name: "Buffer Readback",
	workloadLabel: "2,097,152 f32 (8 MiB) · internal staging readback",
	help: [
		"Reads back N = 2,097,152 f32 elements (8 MiB / 8,388,608 bytes) from a StorageBuffer created with canCopyDst: true (one-time seed before timing) and canCopySrc: true (readback).",
		"Emphasizes that StorageBuffer.read() performs a GPU copy into an internal reusable staging buffer followed by mapAsync(GPUMapMode.READ) rather than exposing user-facing MAP_READ buffers.",
		"Runs W = 5 warm-up iterations and K = 15 measured iterations by default (configurable; measured minimum 5). Each iteration is timed with measurePass spanning await buffer.read() through queue.onSubmittedWorkDone().",
		"Derived effective readback throughput is reported in SI GB/s (8,388,608 / (medianMs * 1e6)).",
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
