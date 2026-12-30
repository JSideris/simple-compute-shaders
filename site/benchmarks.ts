/**
 * Interactive controller for the live, reproducible WebGPU Benchmarks page.
 *
 * Manages scenario navigation & accessible methodology tooltips, mobile drawer
 * sync, `?scenario=<id>` URL state, WebGPU feature gating & device-loss
 * recovery, cooperatively cancellable benchmark execution with guaranteed
 * resource teardown, live summary metrics & inline SVG charting, methodology
 * & environment honesty disclosures, and RFC-4180 CSV export.
 */

import { Shader } from "simple-compute-shaders";
import { type BenchChartModel, renderBenchChart } from "./benchmarks/chart";
import { exportBenchCsv } from "./benchmarks/csv";
import {
	type BenchEnvironmentInfo,
	TIMESTAMP_STATUS_ACTIVE,
	collectBenchEnvironment,
	ensureBenchDevice,
	hasDeviceTimestampQuery,
} from "./benchmarks/env";
import {
	BENCH_LIBRARY_VERSION,
	BENCH_SCENARIOS,
	type BenchScenario,
	DEFAULT_MEASURED_ITERATIONS,
	DEFAULT_SCENARIO_ID,
	DEFAULT_WARMUP_ITERATIONS,
	MIN_MEASURED_ITERATIONS,
	computeBenchStats,
	findScenarioById,
	formatMs,
	normalizeMeasuredCount,
	normalizeWarmupCount,
} from "./benchmarks/scenarios";
import { guardWebGpuContainer, isWebGpuSupported } from "./utils/webgpu-guard";

type BenchRunResult = {
	scenarioId: string;
	warmupIterations: number;
	measuredIterations: number;
	primarySamples: number[];
	comparisonSamples: number[];
	gpuTimestampMs: number | null;
	environment: BenchEnvironmentInfo;
	completed: boolean;
};

type TooltipEntry = {
	id: string;
	anchor: HTMLElement;
	button: HTMLButtonElement;
	tooltip: HTMLElement;
};

type StatusState = "idle" | "running" | "completed" | "error";

type MetricCard = {
	label: string;
	value: string;
	emphasis?: "primary" | "secondary";
};

const RECOVER_BTN_DEFAULT_LABEL = "Re-initialize WebGPU";
const IDLE_STATUS_MESSAGE =
	"Idle \u2014 select a scenario and press Run benchmark.";
const WEBGPU_UNAVAILABLE_STATUS =
	"WebGPU unavailable \u2014 benchmarks require a WebGPU-capable browser.";

function yieldToUi(): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, 0);
	});
}

function resolveScenarioFromUrl(): BenchScenario {
	const params = new URLSearchParams(window.location.search);
	const requested = params.get("scenario");
	return (
		findScenarioById(requested) ??
		findScenarioById(DEFAULT_SCENARIO_ID) ??
		BENCH_SCENARIOS[0]
	);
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

function formatGpuTimestampCardValue(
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

function buildSummaryCards(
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

function initBenchmarks(): void {
	const navEl = document.getElementById("benchmarks-nav");
	const stageEl = document.getElementById("benchmarks-stage");
	if (!navEl || !stageEl || BENCH_SCENARIOS.length === 0) {
		return;
	}

	const sidebarEl = document.getElementById("benchmarks-sidebar");
	const sidebarToggleEl = document.getElementById("benchmarks-sidebar-toggle");
	const titleEl = document.getElementById("bench-title");
	const workloadEl = document.getElementById("bench-workload");
	const warmupSelectNode = document.getElementById("bench-warmup-select");
	const iterationsSelectNode = document.getElementById(
		"bench-iterations-select",
	);
	const runBtnNode = document.getElementById("bench-run-btn");
	const stopBtnNode = document.getElementById("bench-stop-btn");
	const exportBtnNode = document.getElementById("bench-export-btn");
	const fallbackHostEl = document.getElementById("bench-fallback-host");
	const deviceLostEl = document.getElementById("bench-device-lost");
	const deviceLostMessageEl = document.getElementById(
		"bench-device-lost-message",
	);
	const recoverBtnNode = document.getElementById("bench-recover-btn");
	const errorEl = document.getElementById("bench-error");
	const errorMessageEl = document.getElementById("bench-error-message");
	const statusEl = document.getElementById("bench-status");
	const progressEl = document.getElementById("bench-progress");
	const progressFillEl = document.getElementById("bench-progress-fill");
	const summaryEl = document.getElementById("bench-summary");
	const chartContainerEl = document.getElementById("bench-chart-container");
	const methodologyTextEl = document.getElementById("bench-methodology-text");
	const methodologyMetaEl = document.getElementById("bench-methodology-meta");
	const envGridEl = document.getElementById("bench-env-grid");

	const warmupSelect =
		warmupSelectNode instanceof HTMLSelectElement ? warmupSelectNode : null;
	const iterationsSelect =
		iterationsSelectNode instanceof HTMLSelectElement
			? iterationsSelectNode
			: null;
	const runBtn = runBtnNode instanceof HTMLButtonElement ? runBtnNode : null;
	const stopBtn = stopBtnNode instanceof HTMLButtonElement ? stopBtnNode : null;
	const exportBtn =
		exportBtnNode instanceof HTMLButtonElement ? exportBtnNode : null;
	const recoverBtn =
		recoverBtnNode instanceof HTMLButtonElement ? recoverBtnNode : null;

	const webGpuSupported = isWebGpuSupported();

	let selectedScenario: BenchScenario = resolveScenarioFromUrl();
	let activeRunScenario: BenchScenario | null = null;
	let activeRunId = 0;
	let abortRequested = false;
	let running = false;
	let activeRunPromise: Promise<void> | null = null;
	let deviceLost = false;
	let recovering = false;
	let pageDisposed = false;
	let latestEnvironment: BenchEnvironmentInfo = collectBenchEnvironment();

	const resultsByScenario = new Map<string, BenchRunResult>();
	const tooltipEntries = new Map<string, TooltipEntry>();
	let openTooltipId: string | null = null;
	let pinnedTooltipId: string | null = null;

	const getSelectedWarmup = (): number =>
		normalizeWarmupCount(
			warmupSelect ? Number(warmupSelect.value) : DEFAULT_WARMUP_ITERATIONS,
		);

	const getSelectedMeasured = (): number =>
		normalizeMeasuredCount(
			iterationsSelect
				? Number(iterationsSelect.value)
				: DEFAULT_MEASURED_ITERATIONS,
		);

	const syncTooltips = (): void => {
		for (const entry of tooltipEntries.values()) {
			const isPinned = entry.id === pinnedTooltipId;
			const isOpen = isPinned || entry.id === openTooltipId;
			entry.tooltip.hidden = !isOpen;
			entry.button.setAttribute("aria-expanded", String(isOpen));
			entry.button.setAttribute("aria-pressed", String(isPinned));
		}
	};

	const closeAllTooltips = (returnFocus = false): boolean => {
		const activeId = pinnedTooltipId ?? openTooltipId;
		if (!activeId) {
			return false;
		}
		const entry = tooltipEntries.get(activeId);
		const focusInsideAnchor = Boolean(
			entry &&
				document.activeElement instanceof Node &&
				entry.anchor.contains(document.activeElement),
		);
		openTooltipId = null;
		pinnedTooltipId = null;
		syncTooltips();
		if (returnFocus && focusInsideAnchor && entry) {
			entry.button.focus();
		}
		return true;
	};

	const isSidebarOpen = (): boolean =>
		Boolean(
			sidebarEl &&
				(sidebarEl.getAttribute("data-open") === "true" ||
					sidebarEl.classList.contains("is-open")),
		);

	const setSidebarOpen = (open: boolean): void => {
		if (!sidebarEl || !sidebarToggleEl) {
			return;
		}
		if (open) {
			sidebarEl.setAttribute("data-open", "true");
			sidebarEl.classList.add("is-open");
			sidebarToggleEl.setAttribute("aria-expanded", "true");
			sidebarToggleEl.setAttribute("aria-pressed", "true");
		} else {
			sidebarEl.removeAttribute("data-open");
			sidebarEl.classList.remove("is-open");
			sidebarToggleEl.setAttribute("aria-expanded", "false");
			sidebarToggleEl.setAttribute("aria-pressed", "false");
		}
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

	const syncExportButton = (): void => {
		if (!exportBtn) {
			return;
		}
		const saved = resultsByScenario.get(selectedScenario.id);
		exportBtn.disabled = running || !saved || !saved.completed;
	};

	const syncControls = (): void => {
		if (runBtn) {
			runBtn.disabled = !webGpuSupported || deviceLost || running;
		}
		if (stopBtn) {
			stopBtn.disabled = !running || abortRequested;
		}
		if (warmupSelect) {
			warmupSelect.disabled = running;
		}
		if (iterationsSelect) {
			iterationsSelect.disabled = running;
		}
		syncExportButton();
	};

	const hideErrorBanner = (): void => {
		if (errorEl) {
			errorEl.hidden = true;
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

	const renderEnvironment = (env: BenchEnvironmentInfo): void => {
		latestEnvironment = env;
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

	const updateActiveNav = (activeId: string): void => {
		const links = navEl.querySelectorAll<HTMLAnchorElement>(
			"a[data-scenario-id]",
		);
		for (const link of links) {
			if (link.dataset.scenarioId === activeId) {
				link.setAttribute("aria-current", "page");
				link.classList.add("active");
			} else {
				link.removeAttribute("aria-current");
				link.classList.remove("active");
			}
		}
	};

	const renderScenarioState = (scenario: BenchScenario): void => {
		if (titleEl) {
			titleEl.textContent = scenario.name;
		}
		if (workloadEl) {
			workloadEl.textContent = scenario.workloadLabel ?? "";
		}
		document.title = `${scenario.name} \u2014 Benchmarks \u2014 Simple Compute Shaders`;
		updateActiveNav(scenario.id);

		const saved = resultsByScenario.get(scenario.id);
		const warmup = saved?.completed
			? saved.warmupIterations
			: getSelectedWarmup();
		const measured = saved?.completed
			? saved.measuredIterations
			: getSelectedMeasured();

		renderMethodology(scenario, warmup, measured);

		if (saved && saved.completed) {
			renderSummaryMetrics(
				scenario,
				saved.primarySamples,
				saved.comparisonSamples,
				saved.gpuTimestampMs,
				saved.environment,
				true,
			);
			renderChart(scenario, saved.primarySamples, saved.comparisonSamples);
			renderEnvironment(saved.environment);
			if (!webGpuSupported) {
				setProgress(0, WEBGPU_UNAVAILABLE_STATUS, "idle");
			} else if (deviceLost) {
				setProgress(
					100,
					"WebGPU device lost \u2014 click Re-initialize WebGPU to recover.",
					"error",
				);
			} else {
				setProgress(
					100,
					`Completed (${saved.measuredIterations} measured runs${scenario.comparison ? " per path" : ""})`,
					"completed",
				);
			}
		} else {
			const env = collectBenchEnvironment();
			renderEnvironment(env);
			renderSummaryMetrics(scenario, [], [], null, env, false);
			renderChart(scenario, [], []);
			if (!webGpuSupported) {
				setProgress(0, WEBGPU_UNAVAILABLE_STATUS, "idle");
			} else if (deviceLost) {
				setProgress(
					0,
					"WebGPU device lost \u2014 click Re-initialize WebGPU to recover.",
					"error",
				);
			} else {
				setProgress(0, IDLE_STATUS_MESSAGE, "idle");
			}
		}

		syncControls();
	};

	const selectScenario = (scenario: BenchScenario): void => {
		const switching = scenario.id !== selectedScenario.id;
		if (switching && running) {
			abortRequested = true;
			activeRunId += 1;
			running = false;
		}
		selectedScenario = scenario;
		hideErrorBanner();
		closeAllTooltips(false);
		renderScenarioState(scenario);
	};

	const buildSidebar = (): void => {
		const listEl = document.createElement("ul");
		listEl.className = "shell-sidebar-list";

		for (const scenario of BENCH_SCENARIOS) {
			const rowEl = document.createElement("li");
			rowEl.className = "bench-sidebar-row";

			const linkEl = document.createElement("a");
			linkEl.href = `?scenario=${encodeURIComponent(scenario.id)}`;
			linkEl.dataset.scenarioId = scenario.id;

			const labelEl = document.createElement("span");
			labelEl.className = "bench-nav-label";
			labelEl.textContent = scenario.name;
			linkEl.appendChild(labelEl);

			const anchorEl = document.createElement("span");
			anchorEl.className = "tooltip-anchor";

			const tipId = `bench-tip-${scenario.id}`;
			const helpBtn = document.createElement("button");
			helpBtn.type = "button";
			helpBtn.className = "bench-help-btn";
			helpBtn.dataset.scenarioTip = scenario.id;
			helpBtn.setAttribute("aria-label", `Methodology for ${scenario.name}`);
			helpBtn.setAttribute("aria-describedby", tipId);
			helpBtn.setAttribute("aria-expanded", "false");
			helpBtn.setAttribute("aria-pressed", "false");
			helpBtn.textContent = "?";

			const tooltipEl = document.createElement("span");
			tooltipEl.id = tipId;
			tooltipEl.setAttribute("role", "tooltip");
			tooltipEl.hidden = true;
			tooltipEl.textContent = scenario.help;

			anchorEl.append(helpBtn, tooltipEl);
			rowEl.append(linkEl, anchorEl);
			listEl.appendChild(rowEl);

			const entry: TooltipEntry = {
				id: scenario.id,
				anchor: anchorEl,
				button: helpBtn,
				tooltip: tooltipEl,
			};
			tooltipEntries.set(scenario.id, entry);

			anchorEl.addEventListener("mouseenter", () => {
				if (pinnedTooltipId !== null && pinnedTooltipId !== scenario.id) {
					pinnedTooltipId = null;
				}
				openTooltipId = scenario.id;
				syncTooltips();
			});

			anchorEl.addEventListener("mouseleave", () => {
				if (pinnedTooltipId !== scenario.id && openTooltipId === scenario.id) {
					openTooltipId = null;
					syncTooltips();
				}
			});

			helpBtn.addEventListener("focusin", () => {
				if (pinnedTooltipId !== null && pinnedTooltipId !== scenario.id) {
					pinnedTooltipId = null;
				}
				openTooltipId = scenario.id;
				syncTooltips();
			});

			anchorEl.addEventListener("focusout", (event: FocusEvent) => {
				const next = event.relatedTarget;
				if (next instanceof Node && anchorEl.contains(next)) {
					return;
				}
				if (pinnedTooltipId !== scenario.id && openTooltipId === scenario.id) {
					openTooltipId = null;
					syncTooltips();
				}
			});

			helpBtn.addEventListener("click", (event: MouseEvent) => {
				event.stopPropagation();
				if (pinnedTooltipId === scenario.id) {
					pinnedTooltipId = null;
					openTooltipId = null;
				} else {
					pinnedTooltipId = scenario.id;
					openTooltipId = scenario.id;
				}
				syncTooltips();
			});

			linkEl.addEventListener("click", (event: MouseEvent) => {
				if (
					event.button !== 0 ||
					event.metaKey ||
					event.ctrlKey ||
					event.shiftKey ||
					event.altKey
				) {
					return;
				}
				event.preventDefault();
				const currentParam = new URLSearchParams(window.location.search).get(
					"scenario",
				);
				if (currentParam !== scenario.id) {
					window.history.pushState(
						{ scenario: scenario.id },
						"",
						`?scenario=${encodeURIComponent(scenario.id)}`,
					);
				}
				selectScenario(scenario);
				setSidebarOpen(false);
			});
		}

		navEl.replaceChildren(listEl);
	};

	const startBenchmark = (scenario: BenchScenario): void => {
		if (!webGpuSupported || deviceLost || pageDisposed || running) {
			return;
		}

		const warmup = getSelectedWarmup();
		const measured = getSelectedMeasured();
		const runId = ++activeRunId;
		abortRequested = false;
		running = true;

		hideErrorBanner();
		renderMethodology(scenario, warmup, measured);
		syncControls();

		const priorRun = activeRunPromise;
		const isCancelled = (): boolean =>
			abortRequested || runId !== activeRunId || deviceLost || pageDisposed;

		const totalSteps = scenario.comparison
			? (warmup + measured) * 2
			: warmup + measured;

		const primarySamples: number[] = [];
		const comparisonSamples: number[] = [];
		let gpuTimestampMs: number | null = null;
		let completedSteps = 0;

		const runPromise = (async (): Promise<void> => {
			if (priorRun) {
				try {
					await priorRun;
				} catch {
					// Prior run already handled or logged its own failure.
				}
			}

			if (isCancelled()) {
				return;
			}

			setProgress(
				0,
				"Initializing WebGPU & benchmark resources\u2026",
				"running",
			);
			activeRunScenario = scenario;

			let setupEntered = false;
			try {
				setupEntered = true;
				await scenario.setup();

				if (isCancelled()) {
					return;
				}

				const liveEnv = collectBenchEnvironment();
				renderEnvironment(liveEnv);
				renderMethodology(scenario, warmup, measured);
				renderSummaryMetrics(scenario, [], [], null, liveEnv, false);
				renderChart(scenario, [], []);

				const pathAPrefix = scenario.comparison ? "Path A " : "";

				// Path A warm-up
				for (let i = 1; i <= warmup; i += 1) {
					if (isCancelled()) {
						break;
					}
					setProgress(
						(completedSteps / totalSteps) * 100,
						`${pathAPrefix}Warm-up ${i} / ${warmup}\u2026`,
						"running",
					);
					await scenario.runIteration();
					completedSteps += 1;
					if (!isCancelled()) {
						setProgress(
							(completedSteps / totalSteps) * 100,
							`${pathAPrefix}Warm-up ${i} / ${warmup}\u2026`,
							"running",
						);
					}
					await yieldToUi();
				}

				// Path A measured
				for (let i = 1; i <= measured; i += 1) {
					if (isCancelled()) {
						break;
					}
					setProgress(
						(completedSteps / totalSteps) * 100,
						`${pathAPrefix}Measured ${i} / ${measured}\u2026`,
						"running",
					);
					const sample = await scenario.runIteration();
					if (isCancelled()) {
						break;
					}
					primarySamples.push(sample);
					completedSteps += 1;
					setProgress(
						(completedSteps / totalSteps) * 100,
						`${pathAPrefix}Measured ${i} / ${measured}\u2026`,
						"running",
					);
					renderSummaryMetrics(
						scenario,
						primarySamples,
						comparisonSamples,
						null,
						liveEnv,
						false,
					);
					renderChart(scenario, primarySamples, comparisonSamples);
					await yieldToUi();
				}

				// Path B (dual-path comparison scenarios only)
				if (scenario.comparison && !isCancelled()) {
					const { runPathBIteration } = scenario.comparison;

					for (let i = 1; i <= warmup; i += 1) {
						if (isCancelled()) {
							break;
						}
						setProgress(
							(completedSteps / totalSteps) * 100,
							`Path B warm-up ${i} / ${warmup}\u2026`,
							"running",
						);
						await runPathBIteration();
						completedSteps += 1;
						if (!isCancelled()) {
							setProgress(
								(completedSteps / totalSteps) * 100,
								`Path B warm-up ${i} / ${warmup}\u2026`,
								"running",
							);
						}
						await yieldToUi();
					}

					for (let i = 1; i <= measured; i += 1) {
						if (isCancelled()) {
							break;
						}
						setProgress(
							(completedSteps / totalSteps) * 100,
							`Path B measured ${i} / ${measured}\u2026`,
							"running",
						);
						const sample = await runPathBIteration();
						if (isCancelled()) {
							break;
						}
						comparisonSamples.push(sample);
						completedSteps += 1;
						setProgress(
							(completedSteps / totalSteps) * 100,
							`Path B measured ${i} / ${measured}\u2026`,
							"running",
						);
						renderSummaryMetrics(
							scenario,
							primarySamples,
							comparisonSamples,
							null,
							liveEnv,
							false,
						);
						renderChart(scenario, primarySamples, comparisonSamples);
						await yieldToUi();
					}
				}

				// Optional supplemental post-measurement GPU timestamp probe
				if (
					!isCancelled() &&
					scenario.supportsGpuTimestampProbe &&
					scenario.runGpuTimestampProbe &&
					hasDeviceTimestampQuery()
				) {
					setProgress(
						99,
						"Running supplemental GPU timestamp probe\u2026",
						"running",
					);
					await yieldToUi();
					if (!isCancelled()) {
						gpuTimestampMs = await scenario.runGpuTimestampProbe();
					}
				}

				if (isCancelled()) {
					if (runId === activeRunId && !deviceLost && !pageDisposed) {
						resultsByScenario.delete(scenario.id);
						setProgress(
							(completedSteps / totalSteps) * 100,
							"Stopped",
							"idle",
						);
					}
					return;
				}

				const finalEnvironment = collectBenchEnvironment();
				const result: BenchRunResult = {
					scenarioId: scenario.id,
					warmupIterations: warmup,
					measuredIterations: measured,
					primarySamples: primarySamples.slice(),
					comparisonSamples: comparisonSamples.slice(),
					gpuTimestampMs,
					environment: finalEnvironment,
					completed: true,
				};
				resultsByScenario.set(scenario.id, result);

				renderSummaryMetrics(
					scenario,
					result.primarySamples,
					result.comparisonSamples,
					result.gpuTimestampMs,
					result.environment,
					true,
				);
				renderChart(scenario, result.primarySamples, result.comparisonSamples);
				renderEnvironment(result.environment);
				renderMethodology(scenario, warmup, measured);
				setProgress(
					100,
					`Completed (${measured} measured runs${scenario.comparison ? " per path" : ""})`,
					"completed",
				);
			} catch (error) {
				if (!isCancelled() && runId === activeRunId) {
					if (primarySamples.length > 0 || comparisonSamples.length > 0) {
						resultsByScenario.delete(scenario.id);
					}
					const message =
						error instanceof Error && error.message
							? error.message
							: "An unexpected WebGPU error occurred while running this benchmark.";
					showErrorBanner(message);
					setProgress(
						(completedSteps / totalSteps) * 100,
						"Error \u2014 benchmark failed.",
						"error",
					);
				}
			} finally {
				if (setupEntered) {
					try {
						scenario.teardown();
					} catch {
						// Ignore disposal errors (e.g., after device loss) to keep teardown idempotent.
					}
				}
				if (activeRunScenario === scenario) {
					activeRunScenario = null;
				}
				if (runId === activeRunId) {
					running = false;
					abortRequested = false;
					syncControls();
				}
			}
		})();

		activeRunPromise = runPromise;
		void runPromise.finally(() => {
			if (activeRunPromise === runPromise) {
				activeRunPromise = null;
			}
		});
	};

	const handleDocumentClick = (event: MouseEvent): void => {
		const activeId = pinnedTooltipId ?? openTooltipId;
		if (!activeId) {
			return;
		}
		const entry = tooltipEntries.get(activeId);
		if (
			entry &&
			event.target instanceof Node &&
			entry.anchor.contains(event.target)
		) {
			return;
		}
		closeAllTooltips(false);
	};

	const handleDocumentKeyDown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") {
			return;
		}
		if (closeAllTooltips(true)) {
			return;
		}
		if (isSidebarOpen()) {
			setSidebarOpen(false);
			sidebarToggleEl?.focus();
		}
	};

	const handlePopState = (): void => {
		if (pageDisposed) {
			return;
		}
		const target = resolveScenarioFromUrl();
		if (target.id !== selectedScenario.id) {
			selectScenario(target);
		}
	};

	const handleControlConfigChange = (): void => {
		if (running) {
			return;
		}
		renderMethodology(
			selectedScenario,
			getSelectedWarmup(),
			getSelectedMeasured(),
		);
	};

	buildSidebar();

	if (sidebarToggleEl) {
		sidebarToggleEl.addEventListener("click", () => {
			setSidebarOpen(!isSidebarOpen());
		});
	}

	if (warmupSelect) {
		warmupSelect.addEventListener("change", handleControlConfigChange);
	}
	if (iterationsSelect) {
		iterationsSelect.addEventListener("change", handleControlConfigChange);
	}

	if (runBtn) {
		runBtn.addEventListener("click", () => {
			startBenchmark(selectedScenario);
		});
	}

	if (stopBtn) {
		stopBtn.addEventListener("click", () => {
			if (!running || abortRequested) {
				return;
			}
			abortRequested = true;
			stopBtn.disabled = true;
			if (statusEl) {
				statusEl.textContent = "Stopping after current iteration\u2026";
				statusEl.dataset.state = "running";
			}
		});
	}

	if (exportBtn) {
		exportBtn.addEventListener("click", () => {
			const saved = resultsByScenario.get(selectedScenario.id);
			if (!saved || !saved.completed) {
				return;
			}
			const exported = exportBenchCsv({
				scenario: selectedScenario,
				environment: saved.environment,
				warmupIterations: saved.warmupIterations,
				measuredIterations: saved.measuredIterations,
				primarySamples: saved.primarySamples,
				comparisonSamples: selectedScenario.comparison
					? saved.comparisonSamples
					: undefined,
				gpuTimestampMs: saved.gpuTimestampMs,
			});
			if (statusEl) {
				statusEl.textContent = `Exported ${exported.filename} (${exported.rowCount} rows).`;
				statusEl.dataset.state = "completed";
			}
		});
	}

	let unsubscribeDeviceLost: (() => void) | null = null;

	if (!webGpuSupported) {
		if (fallbackHostEl) {
			fallbackHostEl.hidden = false;
			guardWebGpuContainer(fallbackHostEl, {
				title: "WebGPU is required to run live benchmarks",
				message:
					"These benchmarks execute real WebGPU compute and render workloads directly on your GPU. Open this page in a WebGPU-capable browser over HTTPS or localhost to run them.",
				docsHref: "./documentation.html#installation",
				contextLabel: "WebGPU benchmarks unavailable notice",
			});
		}
	} else {
		unsubscribeDeviceLost = Shader.onDeviceLost((info) => {
			if (pageDisposed) {
				return;
			}
			deviceLost = true;
			abortRequested = true;
			activeRunId += 1;
			running = false;
			recovering = false;

			hideErrorBanner();

			if (deviceLostMessageEl) {
				deviceLostMessageEl.textContent = info?.message
					? `The GPU device became unavailable (${info.message}). Re-initialize WebGPU to run benchmarks again.`
					: "The GPU device became unavailable. Re-initialize WebGPU to run benchmarks again.";
			}
			if (recoverBtn) {
				recoverBtn.disabled = false;
				recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
			}
			if (deviceLostEl) {
				deviceLostEl.hidden = false;
			}

			renderEnvironment(collectBenchEnvironment());
			syncControls();
			setProgress(
				0,
				"WebGPU device lost \u2014 click Re-initialize WebGPU to recover.",
				"error",
			);
		});

		if (recoverBtn) {
			recoverBtn.addEventListener("click", async () => {
				if (recovering || pageDisposed) {
					return;
				}
				recovering = true;
				recoverBtn.disabled = true;
				recoverBtn.textContent = "Re-initializing\u2026";

				const priorRun = activeRunPromise;
				if (priorRun) {
					try {
						await priorRun;
					} catch {
						// Ignore prior run error during recovery.
					}
				}

				if (pageDisposed) {
					return;
				}

				try {
					await ensureBenchDevice();
					if (pageDisposed) {
						return;
					}
					deviceLost = false;
					recovering = false;
					recoverBtn.disabled = false;
					recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
					if (deviceLostEl) {
						deviceLostEl.hidden = true;
					}
					hideErrorBanner();

					const env = collectBenchEnvironment();
					renderEnvironment(env);
					renderMethodology(
						selectedScenario,
						getSelectedWarmup(),
						getSelectedMeasured(),
					);

					const saved = resultsByScenario.get(selectedScenario.id);
					if (!saved || !saved.completed) {
						renderSummaryMetrics(selectedScenario, [], [], null, env, false);
					}

					syncControls();
					setProgress(
						0,
						"WebGPU re-initialized \u2014 ready to run.",
						"idle",
					);
				} catch (error) {
					if (pageDisposed) {
						return;
					}
					recovering = false;
					recoverBtn.disabled = false;
					recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
					if (deviceLostMessageEl) {
						deviceLostMessageEl.textContent =
							error instanceof Error && error.message
								? `Re-initialization failed: ${error.message}. Try again or check device lifecycle docs.`
								: "Re-initialization failed. Try again or check device lifecycle docs.";
					}
					if (deviceLostEl) {
						deviceLostEl.hidden = false;
					}
					syncControls();
				}
			});
		}
	}

	const disposePage = (): void => {
		if (pageDisposed) {
			return;
		}
		pageDisposed = true;
		abortRequested = true;
		activeRunId += 1;
		running = false;

		if (unsubscribeDeviceLost) {
			unsubscribeDeviceLost();
			unsubscribeDeviceLost = null;
		}

		document.removeEventListener("click", handleDocumentClick);
		document.removeEventListener("keydown", handleDocumentKeyDown);
		window.removeEventListener("popstate", handlePopState);
		window.removeEventListener("pagehide", disposePage);
		window.removeEventListener("beforeunload", disposePage);

		const toTeardown = new Set<BenchScenario>([selectedScenario]);
		if (activeRunScenario) {
			toTeardown.add(activeRunScenario);
		}
		for (const scenario of toTeardown) {
			try {
				scenario.teardown();
			} catch {
				// Ignore teardown errors during page unload.
			}
		}
	};

	document.addEventListener("click", handleDocumentClick);
	document.addEventListener("keydown", handleDocumentKeyDown);
	window.addEventListener("popstate", handlePopState);
	window.addEventListener("pagehide", disposePage);
	window.addEventListener("beforeunload", disposePage);

	// Render initial scenario and environment honesty state
	renderEnvironment(latestEnvironment);
	renderScenarioState(selectedScenario);
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initBenchmarks, { once: true });
} else {
	initBenchmarks();
}
