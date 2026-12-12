import { Shader } from "./shader";

export type MeasurePassResult = {
	/** Wall-clock milliseconds spanning the work callback through queue completion. */
	cpuMs: number;
};

/**
 * Measure CPU wall time for GPU work: runs `work`, then awaits
 * `device.queue.onSubmittedWorkDone()` so the timer includes submission latency.
 * Zero overhead when unused — call only when profiling.
 */
export async function measurePass(
	work: () => void | Promise<void>,
	options?: { device?: GPUDevice }
): Promise<MeasurePassResult> {
	const device = options?.device ?? Shader.device;
	if (!device) {
		throw new Error("No GPUDevice available. Call Shader.initialize() first, or pass { device }.");
	}
	if (typeof device.queue.onSubmittedWorkDone !== "function") {
		throw new Error(
			"GPUQueue.onSubmittedWorkDone is unavailable on this device/queue."
		);
	}

	const start = performance.now();
	await work();
	await device.queue.onSubmittedWorkDone();
	const cpuMs = performance.now() - start;
	return { cpuMs };
}

export type TimestampProfiler = {
	readonly querySet: GPUQuerySet;
	destroy(): void;
};

/**
 * Create a timestamp-query profiler when the device supports `"timestamp-query"`.
 * Throws a clear error when the feature is missing — never silently no-ops.
 */
export function createTimestampProfiler(
	options?: { device?: GPUDevice; count?: number }
): TimestampProfiler {
	const device = options?.device ?? Shader.device;
	if (!device) {
		throw new Error("No GPUDevice available. Call Shader.initialize() first, or pass { device }.");
	}

	const features = device.features;
	const hasFeature =
		features
		&& typeof (features as GPUSupportedFeatures).has === "function"
		&& (features as GPUSupportedFeatures).has("timestamp-query");

	if (!hasFeature) {
		throw new Error(
			'GPU timestamp profiling requires the "timestamp-query" feature. '
			+ "Request it via Shader.initialize({ deviceDescriptor: { requiredFeatures: [\"timestamp-query\"] } }) "
			+ "when the adapter supports it."
		);
	}

	const count = options?.count ?? 2;
	const querySet = device.createQuerySet({
		type: "timestamp",
		count,
	});

	return {
		querySet,
		destroy() {
			querySet.destroy();
		},
	};
}
