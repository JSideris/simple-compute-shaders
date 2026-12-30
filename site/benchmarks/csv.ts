/**
 * RFC-4180 compliant CSV serializer and browser download helper for the live
 * WebGPU Benchmarks page. Emits full methodology, timing, summary statistics,
 * and WebGPU environment disclosure `#` headers plus exact columnar rows for
 * single-series and dual-path (`compute-to-render-chain`) benchmark runs.
 */

import {
	type BenchEnvironmentInfo,
	TIMESTAMP_STATUS_UNAVAILABLE,
} from "./env";
import {
	BENCH_LIBRARY_VERSION,
	type BenchScenario,
	computeBenchStats,
	normalizeMeasuredCount,
	normalizeWarmupCount,
} from "./scenarios";

export type BenchCsvExportInput = {
	scenario: Pick<
		BenchScenario,
		| "id"
		| "name"
		| "help"
		| "unit"
		| "lowerIsBetter"
		| "supportsGpuTimestampProbe"
		| "comparison"
	>;
	environment: BenchEnvironmentInfo;
	warmupIterations: number;
	measuredIterations: number;
	primarySamples: readonly number[];
	comparisonSamples?: readonly number[];
	gpuTimestampMs?: number | null;
};

export type BenchCsvExportResult = {
	filename: string;
	csv: string;
	rowCount: number;
};

const CRLF = "\r\n";

const SINGLE_SERIES_HEADERS = [
	"scenario_id",
	"iteration",
	"value_ms",
	"unit",
	"warmup_iterations",
	"measured_iterations",
	"browser",
	"adapter",
] as const;

const COMPARISON_HEADERS = [
	"scenario_id",
	"path",
	"iteration",
	"value_ms",
	"unit",
	"warmup_iterations",
	"measured_iterations",
	"browser",
	"adapter",
] as const;

/**
 * Escapes a single CSV field per RFC-4180: encloses values containing commas,
 * double quotes, CR, or LF in double quotes and doubles internal double quotes.
 */
export function escapeCsvField(
	value: string | number | boolean | null | undefined,
): string {
	if (value === null || value === undefined) {
		return "";
	}
	const raw = String(value);
	if (/[",\r\n]/.test(raw)) {
		return `"${raw.replace(/"/g, '""')}"`;
	}
	return raw;
}

/**
 * Formats an array of CSV fields into a single RFC-4180 comma-separated row
 * (without line terminator).
 */
export function formatCsvRow(
	fields: readonly (string | number | boolean | null | undefined)[],
): string {
	return fields.map((field) => escapeCsvField(field)).join(",");
}

function sanitizeMetaValue(
	value: string | number | boolean | null | undefined,
): string {
	if (value === null || value === undefined) {
		return "";
	}
	return String(value).replace(/[\r\n]+/g, " ").trim();
}

function formatMetaLine(
	key: string,
	value: string | number | boolean | null | undefined,
): string {
	return `# ${key},${escapeCsvField(sanitizeMetaValue(value))}`;
}

function formatCsvSample(value: number): string {
	if (!Number.isFinite(value)) {
		return "";
	}
	return value.toFixed(6);
}

function formatMetaMetric(value: number | undefined, decimals: number): string {
	if (value === undefined || !Number.isFinite(value)) {
		return "N/A";
	}
	return value.toFixed(decimals);
}

function describeTimingMethod(
	environment: BenchEnvironmentInfo,
	supportsGpuTimestampProbe: boolean | undefined,
	gpuTimestampMs: number | null | undefined,
): string {
	if (!environment.hasTimestampQuery) {
		return "measurePass CPU wall-clock (queue.onSubmittedWorkDone()); createTimestampProfiler skipped (timestamp-query unavailable)";
	}
	if (
		gpuTimestampMs !== null &&
		gpuTimestampMs !== undefined &&
		Number.isFinite(gpuTimestampMs)
	) {
		return "measurePass CPU wall-clock (queue.onSubmittedWorkDone()) + supplemental createTimestampProfiler GPU pass probe";
	}
	if (!supportsGpuTimestampProbe) {
		return "measurePass CPU wall-clock (queue.onSubmittedWorkDone()); supplemental createTimestampProfiler not applicable for this scenario";
	}
	return "measurePass CPU wall-clock (queue.onSubmittedWorkDone()); supplemental createTimestampProfiler probe unavailable";
}

function describeGpuTimestampStatus(
	environment: BenchEnvironmentInfo,
	supportsGpuTimestampProbe: boolean | undefined,
	gpuTimestampMs: number | null | undefined,
): string {
	if (!environment.hasTimestampQuery) {
		return TIMESTAMP_STATUS_UNAVAILABLE;
	}
	if (
		gpuTimestampMs !== null &&
		gpuTimestampMs !== undefined &&
		Number.isFinite(gpuTimestampMs)
	) {
		return `active (${gpuTimestampMs.toFixed(4)} ms median supplemental GPU probe)`;
	}
	return `active (${supportsGpuTimestampProbe ? "probe unavailable" : "not applicable for this scenario"})`;
}

/**
 * Pure, DOM-free RFC-4180 CSV serializer returning the full benchmark report
 * (metadata `#` headers + exact columnar rows) with `\r\n` CRLF line endings
 * and a trailing `\r\n`. Never mutates caller-provided inputs or sample arrays.
 */
export function serializeBenchCsv(input: BenchCsvExportInput): string {
	const { scenario, environment, primarySamples, comparisonSamples } = input;

	const warmupIterations = normalizeWarmupCount(input.warmupIterations);
	const measuredIterations = normalizeMeasuredCount(input.measuredIterations);
	const libraryVersion =
		environment.libraryVersion?.trim() || BENCH_LIBRARY_VERSION;

	const lines: string[] = [
		formatMetaLine("library_version", libraryVersion),
		formatMetaLine("scenario_id", scenario.id),
		formatMetaLine("scenario_name", scenario.name),
		formatMetaLine("unit", scenario.unit),
		formatMetaLine("lower_is_better", String(scenario.lowerIsBetter)),
		formatMetaLine("warmup_iterations", warmupIterations),
		formatMetaLine("measured_iterations", measuredIterations),
		formatMetaLine(
			"timing_method",
			describeTimingMethod(
				environment,
				scenario.supportsGpuTimestampProbe,
				input.gpuTimestampMs,
			),
		),
		formatMetaLine(
			"gpu_timestamp_query",
			describeGpuTimestampStatus(
				environment,
				scenario.supportsGpuTimestampProbe,
				input.gpuTimestampMs,
			),
		),
	];

	if (scenario.comparison) {
		const statsA = computeBenchStats(primarySamples);
		const statsB = computeBenchStats(comparisonSamples ?? []);
		const hasBothMedians =
			statsA !== null &&
			statsB !== null &&
			Number.isFinite(statsA.median) &&
			Number.isFinite(statsB.median);
		const speedupText =
			hasBothMedians && statsA.median > 0
				? `${(statsB.median / statsA.median).toFixed(2)}x`
				: "N/A";
		const savedLatencyText = hasBothMedians
			? (statsB.median - statsA.median).toFixed(4)
			: "N/A";

		lines.push(
			formatMetaLine("path_a_label", scenario.comparison.pathALabel),
			formatMetaLine("path_a_median_ms", formatMetaMetric(statsA?.median, 4)),
			formatMetaLine("path_a_p95_ms", formatMetaMetric(statsA?.p95, 4)),
			formatMetaLine("path_b_label", scenario.comparison.pathBLabel),
			formatMetaLine("path_b_median_ms", formatMetaMetric(statsB?.median, 4)),
			formatMetaLine("path_b_p95_ms", formatMetaMetric(statsB?.p95, 4)),
			formatMetaLine("speedup_factor", speedupText),
			formatMetaLine("saved_latency_ms", savedLatencyText),
		);
	} else {
		const stats = computeBenchStats(primarySamples);
		lines.push(
			formatMetaLine("median_ms", formatMetaMetric(stats?.median, 4)),
			formatMetaLine("min_ms", formatMetaMetric(stats?.min, 4)),
			formatMetaLine("max_ms", formatMetaMetric(stats?.max, 4)),
			formatMetaLine("mean_ms", formatMetaMetric(stats?.mean, 4)),
			formatMetaLine("p95_ms", formatMetaMetric(stats?.p95, 4)),
		);
	}

	lines.push(
		formatMetaLine("browser", environment.browser),
		formatMetaLine("os", environment.os),
		formatMetaLine("adapter", environment.adapter),
		formatMetaLine("date_iso", environment.dateIso),
		formatMetaLine("methodology", scenario.help),
	);

	if (scenario.comparison) {
		lines.push(formatCsvRow(COMPARISON_HEADERS));
		for (let i = 0; i < primarySamples.length; i += 1) {
			lines.push(
				formatCsvRow([
					scenario.id,
					scenario.comparison.pathACsvKey,
					i + 1,
					formatCsvSample(primarySamples[i]),
					scenario.unit,
					warmupIterations,
					measuredIterations,
					environment.browser,
					environment.adapter,
				]),
			);
		}
		const pathBSamples = comparisonSamples ?? [];
		for (let i = 0; i < pathBSamples.length; i += 1) {
			lines.push(
				formatCsvRow([
					scenario.id,
					scenario.comparison.pathBCsvKey,
					i + 1,
					formatCsvSample(pathBSamples[i]),
					scenario.unit,
					warmupIterations,
					measuredIterations,
					environment.browser,
					environment.adapter,
				]),
			);
		}
	} else {
		lines.push(formatCsvRow(SINGLE_SERIES_HEADERS));
		for (let i = 0; i < primarySamples.length; i += 1) {
			lines.push(
				formatCsvRow([
					scenario.id,
					i + 1,
					formatCsvSample(primarySamples[i]),
					scenario.unit,
					warmupIterations,
					measuredIterations,
					environment.browser,
					environment.adapter,
				]),
			);
		}
	}

	return `${lines.join(CRLF)}${CRLF}`;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

/**
 * Generates a deterministic, filesystem-safe CSV filename:
 * `scs-bench-<safeId>-<YYYYMMDD-HHMMSS>.csv` (UTC timestamp).
 */
export function buildBenchCsvFilename(
	scenarioId: string,
	dateIso?: string,
): string {
	const safeId =
		scenarioId
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "-")
			.replace(/-+/g, "-")
			.replace(/^-|-$/g, "") || "benchmark";

	let date = dateIso ? new Date(dateIso) : new Date();
	if (Number.isNaN(date.getTime())) {
		date = new Date();
	}

	const stamp =
		`${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-` +
		`${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}`;

	return `scs-bench-${safeId}-${stamp}.csv`;
}

/**
 * Triggers a client-side CSV file download using `Blob` + `URL.createObjectURL`
 * + a temporary `<a download>` element. Returns `false` safely when browser DOM
 * or Blob APIs are unavailable.
 */
export function downloadBenchCsv(
	csvContent: string,
	filename: string,
): boolean {
	if (
		typeof document === "undefined" ||
		!document.body ||
		typeof Blob === "undefined" ||
		typeof URL === "undefined" ||
		typeof URL.createObjectURL !== "function"
	) {
		return false;
	}

	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const objectUrl = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = objectUrl;
	anchor.download = filename;
	anchor.rel = "noopener";
	anchor.style.display = "none";

	document.body.appendChild(anchor);
	try {
		anchor.click();
	} finally {
		if (anchor.parentNode) {
			anchor.parentNode.removeChild(anchor);
		}
		if (typeof URL.revokeObjectURL === "function") {
			if (typeof setTimeout === "function") {
				setTimeout(() => {
					URL.revokeObjectURL(objectUrl);
				}, 0);
			} else {
				URL.revokeObjectURL(objectUrl);
			}
		}
	}

	return true;
}

/**
 * Convenience helper combining `serializeBenchCsv`, `buildBenchCsvFilename`,
 * and `downloadBenchCsv` for UI export button handlers.
 */
export function exportBenchCsv(
	input: BenchCsvExportInput,
): BenchCsvExportResult & { downloaded: boolean } {
	const csv = serializeBenchCsv(input);
	const filename = buildBenchCsvFilename(
		input.scenario.id,
		input.environment.dateIso,
	);
	const rowCount = input.scenario.comparison
		? input.primarySamples.length + (input.comparisonSamples?.length ?? 0)
		: input.primarySamples.length;
	const downloaded = downloadBenchCsv(csv, filename);

	return {
		filename,
		csv,
		rowCount,
		downloaded,
	};
}
