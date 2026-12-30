/**
 * Core benchmark contracts, iteration bounds, pure summary statistics,
 * metric formatters, and scenario registry for the live WebGPU Benchmarks page.
 */

import { bufferReadbackScenario } from "./buffer-readback";
import { bufferUploadScenario } from "./buffer-upload";
import { computeDispatchScenario } from "./compute-dispatch";
import { computeToRenderChainScenario } from "./compute-to-render-chain";
import { texturePingPongScenario } from "./texture-ping-pong";

export {
	bufferUploadScenario,
	bufferReadbackScenario,
	computeDispatchScenario,
	computeToRenderChainScenario,
	texturePingPongScenario,
};

export const BENCH_LIBRARY_VERSION = "0.3.2" as const;
export const DEFAULT_SCENARIO_ID = "buffer-upload" as const;

export const DEFAULT_WARMUP_ITERATIONS = 5;
export const DEFAULT_MEASURED_ITERATIONS = 15;
export const MIN_WARMUP_ITERATIONS = 1;
export const MIN_MEASURED_ITERATIONS = 5; // Strictly enforced >= 5 per §8.4

export const WARMUP_OPTIONS: readonly number[] = [3, 5, 10];
export const MEASURED_OPTIONS: readonly number[] = [5, 15, 30];

export type BenchUnit = "ms" | "GB/s" | "dispatch/s";

export type BenchSecondaryMetric = {
	label: string;
	value: string;
};

export type BenchComparisonConfig = {
	pathALabel: string;
	pathACsvKey: string;
	pathBLabel: string;
	pathBCsvKey: string;
	runPathBIteration: () => Promise<number>;
};

export type BenchScenario = {
	id: string;
	name: string;
	help: string; // Full methodology disclosure shown in sidebar tooltip & stage panel
	setup: () => Promise<void>;
	runIteration: () => Promise<number>; // Primary metric (ms unless noted)
	teardown: () => void;
	unit: BenchUnit;
	lowerIsBetter: boolean;

	// Optional extensions used by the runner, UI, chart, and CSV exporter
	workloadLabel?: string;
	defaultWarmup?: number; // Default: 5
	defaultIterations?: number; // Default: 15 (enforced >= 5)
	supportsGpuTimestampProbe?: boolean;
	runGpuTimestampProbe?: () => Promise<number | null>;
	comparison?: BenchComparisonConfig;
	deriveMetrics?: (
		primaryMedian: number,
		samples: readonly number[],
		comparisonMedian?: number,
	) => BenchSecondaryMetric[];
};

export type BenchSummaryStats = {
	count: number;
	median: number;
	min: number;
	max: number;
	mean: number;
	p95: number;
};

/**
 * Normalizes a requested warm-up iteration count to an integer >= MIN_WARMUP_ITERATIONS.
 * Falls back to DEFAULT_WARMUP_ITERATIONS for non-finite inputs.
 */
export function normalizeWarmupCount(value: number): number {
	if (!Number.isFinite(value)) {
		return DEFAULT_WARMUP_ITERATIONS;
	}
	return Math.max(MIN_WARMUP_ITERATIONS, Math.floor(value));
}

/**
 * Normalizes a requested measured iteration count to an integer >= MIN_MEASURED_ITERATIONS (5).
 * Falls back to DEFAULT_MEASURED_ITERATIONS for non-finite inputs.
 */
export function normalizeMeasuredCount(value: number): number {
	if (!Number.isFinite(value)) {
		return DEFAULT_MEASURED_ITERATIONS;
	}
	return Math.max(MIN_MEASURED_ITERATIONS, Math.floor(value));
}

function extractSortedFinite(samples: readonly number[]): number[] {
	const finite: number[] = [];
	for (let i = 0; i < samples.length; i += 1) {
		const value = samples[i];
		if (Number.isFinite(value)) {
			finite.push(value);
		}
	}
	finite.sort((a, b) => a - b);
	return finite;
}

function medianOfSorted(sorted: readonly number[]): number {
	const count = sorted.length;
	if (count === 0) {
		return Number.NaN;
	}
	if (count % 2 === 1) {
		return sorted[(count - 1) / 2];
	}
	return (sorted[count / 2 - 1] + sorted[count / 2]) / 2;
}

/**
 * Computes the median of finite samples without mutating the input array.
 * Returns NaN when no finite samples are present.
 */
export function computeMedian(samples: readonly number[]): number {
	const sorted = extractSortedFinite(samples);
	return medianOfSorted(sorted);
}

/**
 * Computes non-mutating summary statistics (count, median, min, max, mean, nearest-rank p95)
 * across finite samples. Returns null when no finite samples are present.
 */
export function computeBenchStats(
	samples: readonly number[],
): BenchSummaryStats | null {
	const sorted = extractSortedFinite(samples);
	const count = sorted.length;
	if (count === 0) {
		return null;
	}

	let sum = 0;
	for (let i = 0; i < count; i += 1) {
		sum += sorted[i];
	}

	const p95Index = Math.min(count - 1, Math.ceil(0.95 * count) - 1);

	return {
		count,
		median: medianOfSorted(sorted),
		min: sorted[0],
		max: sorted[count - 1],
		mean: sum / count,
		p95: sorted[p95Index],
	};
}

/**
 * Formats a duration in milliseconds with adaptive precision.
 */
export function formatMs(ms: number): string {
	if (!Number.isFinite(ms)) {
		return "—";
	}
	const abs = Math.abs(ms);
	let decimals = 1;
	if (abs < 0.01) {
		decimals = 4;
	} else if (abs < 1) {
		decimals = 3;
	} else if (abs < 100) {
		decimals = 2;
	}
	return `${ms.toFixed(decimals)} ms`;
}

/**
 * Formats effective SI bandwidth in GB/s (bytes / (medianMs * 1e6)).
 */
export function formatBandwidthGBs(bytes: number, medianMs: number): string {
	if (
		!Number.isFinite(bytes) ||
		bytes < 0 ||
		!Number.isFinite(medianMs) ||
		medianMs <= 0
	) {
		return "—";
	}
	const gbs = bytes / (medianMs * 1e6);
	return `${gbs.toFixed(2)} GB/s`;
}

/**
 * Formats an event/element rate per second with SI magnitude scaling (K, M, G).
 */
export function formatRatePerSecond(
	count: number,
	medianMs: number,
	unitSuffix: string,
): string {
	if (
		!Number.isFinite(count) ||
		count < 0 ||
		!Number.isFinite(medianMs) ||
		medianMs <= 0
	) {
		return "—";
	}
	const rate = count / (medianMs / 1000);
	if (rate >= 1e9) {
		return `${(rate / 1e9).toFixed(2)} G ${unitSuffix}`;
	}
	if (rate >= 1e6) {
		return `${(rate / 1e6).toFixed(2)} M ${unitSuffix}`;
	}
	if (rate >= 1e3) {
		return `${(rate / 1e3).toFixed(2)} K ${unitSuffix}`;
	}
	return `${rate.toFixed(1)} ${unitSuffix}`;
}

/**
 * Ordered registry of all five benchmark scenarios in canonical §8.3 order:
 * buffer-upload, buffer-readback, compute-dispatch, compute-to-render-chain,
 * and texture-ping-pong.
 */
export const BENCH_SCENARIOS: readonly BenchScenario[] = [
	bufferUploadScenario,
	bufferReadbackScenario,
	computeDispatchScenario,
	computeToRenderChainScenario,
	texturePingPongScenario,
];

/**
 * Looks up a registered benchmark scenario by its exact trimmed ID.
 */
export function findScenarioById(
	id: string | null | undefined,
): BenchScenario | undefined {
	if (!id) {
		return undefined;
	}
	const trimmed = id.trim();
	if (!trimmed) {
		return undefined;
	}
	return BENCH_SCENARIOS.find((scenario) => scenario.id === trimmed);
}
