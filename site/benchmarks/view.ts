/**
 * Stage DOM view controller and pure summary-metric card builders for the
 * live WebGPU Benchmarks page.
 */

import { Shader } from "simple-compute-shaders";
import { type BenchChartModel, renderBenchChart } from "./chart";
import {
	type BenchEnvironmentInfo,
	TIMESTAMP_STATUS_ACTIVE,
	hasDeviceTimestampQuery,
} from "./env";
import {
	BENCH_LIBRARY_VERSION,
	type BenchScenario,
	MIN_MEASURED_ITERATIONS,
	computeBenchStats,
	formatMs,
} from "./scenarios";

export type StatusState = "idle" | "running" | "completed" | "error";

export type MetricCard = {
	label: string;
	value: string;
	emphasis?: "primary" | "secondary";
};

export const RECOVER_BTN_DEFAULT_LABEL = "Re-initialize WebGPU";
export const IDLE_STATUS_MESSAGE =
	"Idle \u2014 select a scenario and press Run benchmark.";
export const WEBGPU_UNAVAILABLE_STATUS =
	"WebGPU unavailable \u2014 benchmarks require a WebGPU-capable browser.";
export const DEVICE_LOST_STATUS_MESSAGE =
	"WebGPU device lost \u2014 click Re-initialize WebGPU to recover.";

export type BenchViewElements = {
	titleEl: HTMLElement | null;
	workloadEl: HTMLElement | null;
	warmupSelect: HTMLSelectElement | null;
	iterationsSelect: HTMLSelectElement | null;
	runBtn: HTMLButtonElement | null;
	stopBtn: HTMLButtonElement | null;
	exportBtn: HTMLButtonElement | null;
	deviceLostEl: HTMLElement | null;
	deviceLostMessageEl: HTMLElement | null;
	recoverBtn: HTMLButtonElement | null;
	errorEl: HTMLElement | null;
	errorMessageEl: HTMLElement | null;
	statusEl: HTMLElement | null;
	progressEl: HTMLElement | null;
	progressFillEl: HTMLElement | null;
	summaryEl: HTMLElement | null;
	chartContainerEl: HTMLElement | null;
	methodologyTextEl: HTMLElement | null;
	methodologyMetaEl: HTMLElement | null;
	envGridEl: HTMLElement | null;
};

export type BenchControlsState = {
	webGpuSupported: boolean;
	deviceLost: boolean;
	running: boolean;
	abortRequested: boolean;
	hasCompletedResult: boolean;
};

export type BenchView = {
	setScenarioHeading: (scenario: BenchScenario) => void;
	setProgress: (percent: number, message: string, state?: StatusState) => void;
	setStatusText: (message: string, state: StatusState) => void;
	syncControls: (state: BenchControlsState) => void;
	showErrorBanner: (message: string) => void;
	hideErrorBanner: () => void;
	showDeviceLostBanner: (
		message: string,
		options?: { recovering?: boolean },
	) => void;
	hideDeviceLostBanner: () => void;
	setRecoverButtonState: (recovering: boolean) => void;
	renderEnvironment: (env: BenchEnvironmentInfo) => void;
	renderMethodology: (
		scenario: BenchScenario,
		warmup: number,
		measured: number,
	) => void;
	renderSummaryMetrics: (
		scenario: BenchScenario,
		primarySamples: readonly number[],
		comparisonSamples: readonly number[],
		gpuTimestampMs: number | null,
		environment: BenchEnvironmentInfo,
		hasCompletedRun: boolean,
	) => void;
	renderChart: (
		scenario: BenchScenario,
		primarySamples: readonly number[],
		comparisonSamples: readonly number[],
	) => void;
};

/**
 * Formats the display string for the optional GPU timestamp summary card
 * without touching the DOM.
 */
export function formatGpuTimestampCardValue(
	scenario: BenchScenario,
	gpuTimestampMs: number | null,
	environment: BenchEnvironmentInfo,
	webGpuSupported: boolean,
	hasCompletedRun: boolean,
): string {
	if (!scenario.supportsGpuTimestampProbe) {
		return "N/A (host-side transfer)";
	}
	if (!webGpuSupported) {
		return "Unavailable";
	}
	if (gpuTimestampMs !== null && Number.isFinite(gpuTimestampMs)) {
		return formatMs(gpuTimestampMs);
	}
	if (Shader.isInitialized) {
		if (!environment.hasTimestampQuery) {
			return "Unavailable";
		}
		return hasCompletedRun ? "Unavailable" : "Pending";
	}
	return "Pending";
}

/**
 * Pure, DOM-free builder for the benchmark summary metric cards across both
 * single-series and dual-path comparison scenarios.
 */
export function buildSummaryCards(
	scenario: BenchScenario,
	primarySamples: readonly number[],
	comparisonSamples: readonly number[],
	gpuTimestampMs: number | null,
	environment: BenchEnvironmentInfo,
	webGpuSupported: boolean,
	hasCompletedRun: boolean,
): MetricCard[] {
	const gpuTimestampValue = formatGpuTimestampCardValue(
		scenario,
		gpuTimestampMs,
		environment,
		webGpuSupported,
		hasCompletedRun,
	);

	if (scenario.comparison) {
		const statsA = computeBenchStats(primarySamples);
		const statsB = computeBenchStats(comparisonSamples);
		const medianA = statsA ? statsA.median : Number.NaN;
		const medianB = statsB ? statsB.median : undefined;
		const derived = scenario.deriveMetrics
			? scenario.deriveMetrics(medianA, primarySamples, medianB)
			: [
					{ label: "Path A Zero-Copy Median", value: formatMs(medianA) },
					{
						label: "Path B CPU Round-Trip Median",
						value: medianB !== undefined ? formatMs(medianB) : "\u2014",
					},
				];

		const cards: MetricCard[] = derived.map((metric, index) => ({
			label: metric.label,
			value: metric.value,
			emphasis: index === 0 ? "primary" : index === 1 ? "secondary" : undefined,
		}));

		cards.push(
			{
				label: "Path A Min / Max",
				value: statsA
					? `${formatMs(statsA.min)} / ${formatMs(statsA.max)}`
					: "\u2014",
			},
			{
				label: "Path B Min / Max",
				value: statsB
					? `${formatMs(statsB.min)} / ${formatMs(statsB.max)}`
					: "\u2014",
			},
			{
				label: "P95 (A / B)",
				value:
					statsA || statsB
						? `${statsA ? formatMs(statsA.p95) : "\u2014"} / ${statsB ? formatMs(statsB.p95) : "\u2014"}`
						: "\u2014",
			},
			{
				label: "GPU Timestamp (Path A)",
				value: gpuTimestampValue,
			},
		);
		return cards;
	}

	const stats = computeBenchStats(primarySamples);
	const primaryMedian = stats ? stats.median : Number.NaN;
	const derived = scenario.deriveMetrics
		? scenario.deriveMetrics(primaryMedian, primarySamples)
		: [];

	const cards: MetricCard[] = [
		{
			label: "Median",
			value: stats ? formatMs(stats.median) : "\u2014",
			emphasis: "primary",
		},
		{
			label: "Min / Max",
			value: stats
				? `${formatMs(stats.min)} / ${formatMs(stats.max)}`
				: "\u2014",
		},
		{
			label: "P95",
			value: stats ? formatMs(stats.p95) : "\u2014",
		},
		...derived.map((metric) => ({
			label: metric.label,
			value: metric.value,
		})),
		{
			label: "GPU Timestamp",
			value: gpuTimestampValue,
		},
	];

	return cards;
}

function createMetaEntry(label: string, value: string): HTMLDivElement {
	const item = document.createElement("div");
	item.className = "bench-meta-item";

	const dt = document.createElement("dt");
	dt.textContent = label;

	const dd = document.createElement("dd");
	dd.textContent = value;

	item.append(dt, dd);
	return item;
}

function createMetricCard(card: MetricCard): HTMLDivElement {
	const item = document.createElement("div");
	item.className = "bench-metric";
	if (card.emphasis === "primary") {
		item.classList.add("bench-metric--primary");
	} else if (card.emphasis === "secondary") {
		item.classList.add("bench-metric--secondary");
	}

	const dt = document.createElement("dt");
	dt.textContent = card.label;

	const dd = document.createElement("dd");
	dd.textContent = card.value;

	item.append(dt, dd);
	return item;
}

/**
 * Creates the Benchmarks stage view controller encapsulating DOM updates for
 * scenario headers, controls, progress/status, error and device-loss banners,
 * environment honesty disclosures, methodology metadata, summary metric cards,
 * and inline SVG charts.
 */
export function createBenchView(
	elements: BenchViewElements,
	options: { webGpuSupported: boolean },
): BenchView {
	const {
		titleEl,
		workloadEl,
		warmupSelect,
		iterationsSelect,
		runBtn,
		stopBtn,
		exportBtn,
		deviceLostEl,
		deviceLostMessageEl,
		recoverBtn,
		errorEl,
		errorMessageEl,
		statusEl,
		progressEl,
		progressFillEl,
		summaryEl,
		chartContainerEl,
		methodologyTextEl,
		methodologyMetaEl,
		envGridEl,
	} = elements;
	const { webGpuSupported } = options;

	const setScenarioHeading = (scenario: BenchScenario): void => {
		if (titleEl) {
			titleEl.textContent = scenario.name;
		}
		if (workloadEl) {
			workloadEl.textContent = scenario.workloadLabel ?? "";
		}
		document.title = `${scenario.name} \u2014 Benchmarks \u2014 Simple Compute Shaders`;
	};

	const setProgress = (
		percent: number,
		message: string,
		state: StatusState = "idle",
	): void => {
		const clamped = Math.max(
			0,
			Math.min(100, Math.round(Number.isFinite(percent) ? percent : 0)),
		);
		if (statusEl) {
			statusEl.textContent = message;
			statusEl.dataset.state = state;
		}
		if (progressEl) {
			progressEl.setAttribute("aria-valuenow", String(clamped));
		}
		if (progressFillEl) {
			progressFillEl.style.width = `${clamped}%`;
		}
	};

	const setStatusText = (message: string, state: StatusState): void => {
		if (statusEl) {
			statusEl.textContent = message;
			statusEl.dataset.state = state;
		}
	};

	const syncControls = (state: BenchControlsState): void => {
		if (runBtn) {
			runBtn.disabled =
				!state.webGpuSupported || state.deviceLost || state.running;
		}
		if (stopBtn) {
			stopBtn.disabled = !state.running || state.abortRequested;
		}
		if (warmupSelect) {
			warmupSelect.disabled = state.running;
		}
		if (iterationsSelect) {
			iterationsSelect.disabled = state.running;
		}
		if (exportBtn) {
			exportBtn.disabled = state.running || !state.hasCompletedResult;
		}
	};

	const showErrorBanner = (message: string): void => {
		if (errorMessageEl) {
			errorMessageEl.textContent = message;
		}
		if (errorEl) {
			errorEl.hidden = false;
		}
	};

	const hideErrorBanner = (): void => {
		if (errorEl) {
			errorEl.hidden = true;
		}
	};

	const setRecoverButtonState = (recovering: boolean): void => {
		if (!recoverBtn) {
			return;
		}
		recoverBtn.disabled = recovering;
		recoverBtn.textContent = recovering
			? "Re-initializing\u2026"
			: RECOVER_BTN_DEFAULT_LABEL;
	};

	const showDeviceLostBanner = (
		message: string,
		bannerOptions?: { recovering?: boolean },
	): void => {
		if (deviceLostMessageEl) {
			deviceLostMessageEl.textContent = message;
		}
		if (bannerOptions?.recovering !== undefined) {
			setRecoverButtonState(bannerOptions.recovering);
		}
		if (deviceLostEl) {
			deviceLostEl.hidden = false;
		}
	};

	const hideDeviceLostBanner = (): void => {
		if (deviceLostEl) {
			deviceLostEl.hidden = true;
		}
	};

	const renderEnvironment = (env: BenchEnvironmentInfo): void => {
		if (!envGridEl) {
			return;
		}
		const fragment = document.createDocumentFragment();
		fragment.append(
			createMetaEntry(
				"Library Version",
				`simple-compute-shaders v${env.libraryVersion}`,
			),
			createMetaEntry("Browser", env.browser),
			createMetaEntry("OS", env.os),
			createMetaEntry("WebGPU Adapter", env.adapter),
			createMetaEntry("timestamp-query Status", env.timestampQueryStatus),
			createMetaEntry("Date (UTC)", env.dateIso),
		);
		envGridEl.replaceChildren(fragment);
	};

	const renderMethodology = (
		scenario: BenchScenario,
		warmup: number,
		measured: number,
	): void => {
		if (methodologyTextEl) {
			methodologyTextEl.textContent = scenario.help;
		}
		if (!methodologyMetaEl) {
			return;
		}

		let timestampProbeSummary: string;
		if (!scenario.supportsGpuTimestampProbe) {
			timestampProbeSummary =
				"Not applicable (host-side buffer transfer; measurePass CPU wall-clock only)";
		} else if (!webGpuSupported) {
			timestampProbeSummary = "Unavailable (WebGPU not supported)";
		} else if (Shader.isInitialized) {
			timestampProbeSummary = hasDeviceTimestampQuery()
				? `${TIMESTAMP_STATUS_ACTIVE} via createTimestampProfiler({ count: 2 })`
				: "Skipped — adapter/device does not expose timestamp-query";
		} else {
			timestampProbeSummary =
				"Supplemental createTimestampProfiler({ count: 2 }) post-measurement when timestamp-query is exposed; skipped otherwise";
		}

		const fragment = document.createDocumentFragment();
		fragment.append(
			createMetaEntry(
				"Warm-up (W)",
				`${warmup} iterations${scenario.comparison ? " per path" : ""} (discarded)`,
			),
			createMetaEntry(
				"Measured (K)",
				`${measured} iterations${scenario.comparison ? " per path" : ""} (min ${MIN_MEASURED_ITERATIONS})`,
			),
			createMetaEntry(
				"Primary Timing",
				"measurePass CPU wall-clock through queue.onSubmittedWorkDone()",
			),
			createMetaEntry("Optional GPU Timestamp Probe", timestampProbeSummary),
			createMetaEntry(
				"Scope Disclosure",
				`WebGPU wrapper overhead & GPU execution patterns in v${BENCH_LIBRARY_VERSION} (not CPU/WASM physics)`,
			),
		);
		methodologyMetaEl.replaceChildren(fragment);
	};

	const renderSummaryMetrics = (
		scenario: BenchScenario,
		primarySamples: readonly number[],
		comparisonSamples: readonly number[],
		gpuTimestampMs: number | null,
		environment: BenchEnvironmentInfo,
		hasCompletedRun: boolean,
	): void => {
		if (!summaryEl) {
			return;
		}
		const cards = buildSummaryCards(
			scenario,
			primarySamples,
			comparisonSamples,
			gpuTimestampMs,
			environment,
			webGpuSupported,
			hasCompletedRun,
		);
		const fragment = document.createDocumentFragment();
		for (const card of cards) {
			fragment.appendChild(createMetricCard(card));
		}
		summaryEl.replaceChildren(fragment);
	};

	const renderChart = (
		scenario: BenchScenario,
		primarySamples: readonly number[],
		comparisonSamples: readonly number[],
	): void => {
		if (!chartContainerEl) {
			return;
		}
		const model: BenchChartModel = {
			scenarioId: scenario.id,
			scenarioName: scenario.name,
			unit: scenario.unit,
			lowerIsBetter: scenario.lowerIsBetter,
			primary: {
				label: scenario.comparison?.pathALabel ?? scenario.name,
				samples: primarySamples,
			},
			comparison: scenario.comparison
				? {
						label: scenario.comparison.pathBLabel,
						samples: comparisonSamples,
					}
				: undefined,
		};
		renderBenchChart(chartContainerEl, model);
	};

	return {
		setScenarioHeading,
		setProgress,
		setStatusText,
		syncControls,
		showErrorBanner,
		hideErrorBanner,
		showDeviceLostBanner,
		hideDeviceLostBanner,
		setRecoverButtonState,
		renderEnvironment,
		renderMethodology,
		renderSummaryMetrics,
		renderChart,
	};
}
