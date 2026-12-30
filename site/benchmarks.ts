/**
 * Interactive entry point and top-level coordinator for the live, reproducible
 * WebGPU Benchmarks page.
 *
 * Delegates stage rendering to `./benchmarks/view`, scenario navigation &
 * accessible tooltips/mobile drawer to `./benchmarks/sidebar`, serialized
 * benchmark execution to `./benchmarks/runner`, and CSV export to
 * `./benchmarks/csv`.
 */

import { Shader } from "simple-compute-shaders";
import { exportBenchCsv } from "./benchmarks/csv";
import { collectBenchEnvironment, ensureBenchDevice } from "./benchmarks/env";
import { type BenchRunResult, createBenchRunner } from "./benchmarks/runner";
import {
	BENCH_SCENARIOS,
	type BenchScenario,
	DEFAULT_MEASURED_ITERATIONS,
	DEFAULT_SCENARIO_ID,
	DEFAULT_WARMUP_ITERATIONS,
	findScenarioById,
	normalizeMeasuredCount,
	normalizeWarmupCount,
} from "./benchmarks/scenarios";
import { createBenchSidebar } from "./benchmarks/sidebar";
import {
	DEVICE_LOST_STATUS_MESSAGE,
	IDLE_STATUS_MESSAGE,
	WEBGPU_UNAVAILABLE_STATUS,
	createBenchView,
} from "./benchmarks/view";
import { guardWebGpuContainer, isWebGpuSupported } from "./utils/webgpu-guard";

function resolveScenarioFromUrl(): BenchScenario {
	const params = new URLSearchParams(window.location.search);
	const requested = params.get("scenario");
	return (
		findScenarioById(requested) ??
		findScenarioById(DEFAULT_SCENARIO_ID) ??
		BENCH_SCENARIOS[0]
	);
}

function initBenchmarks(): void {
	const navEl = document.getElementById("benchmarks-nav");
	const stageEl = document.getElementById("benchmarks-stage");
	if (!navEl || !stageEl || BENCH_SCENARIOS.length === 0) {
		return;
	}

	const sidebarEl = document.getElementById("benchmarks-sidebar");
	const sidebarToggleEl = document.getElementById("benchmarks-sidebar-toggle");
	const fallbackHostEl = document.getElementById("bench-fallback-host");

	const warmupSelectNode = document.getElementById("bench-warmup-select");
	const iterationsSelectNode = document.getElementById(
		"bench-iterations-select",
	);
	const runBtnNode = document.getElementById("bench-run-btn");
	const stopBtnNode = document.getElementById("bench-stop-btn");
	const exportBtnNode = document.getElementById("bench-export-btn");
	const recoverBtnNode = document.getElementById("bench-recover-btn");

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
	let deviceLost = false;
	let recovering = false;
	let pageDisposed = false;
	const resultsByScenario = new Map<string, BenchRunResult>();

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

	const view = createBenchView(
		{
			titleEl: document.getElementById("bench-title"),
			workloadEl: document.getElementById("bench-workload"),
			warmupSelect,
			iterationsSelect,
			runBtn,
			stopBtn,
			exportBtn,
			deviceLostEl: document.getElementById("bench-device-lost"),
			deviceLostMessageEl: document.getElementById("bench-device-lost-message"),
			recoverBtn,
			errorEl: document.getElementById("bench-error"),
			errorMessageEl: document.getElementById("bench-error-message"),
			statusEl: document.getElementById("bench-status"),
			progressEl: document.getElementById("bench-progress"),
			progressFillEl: document.getElementById("bench-progress-fill"),
			summaryEl: document.getElementById("bench-summary"),
			chartContainerEl: document.getElementById("bench-chart-container"),
			methodologyTextEl: document.getElementById("bench-methodology-text"),
			methodologyMetaEl: document.getElementById("bench-methodology-meta"),
			envGridEl: document.getElementById("bench-env-grid"),
		},
		{ webGpuSupported },
	);

	const syncControls = (): void => {
		const saved = resultsByScenario.get(selectedScenario.id);
		view.syncControls({
			webGpuSupported,
			deviceLost,
			running: runner.isRunning(),
			abortRequested: runner.isAbortRequested(),
			hasCompletedResult: Boolean(saved?.completed),
		});
	};

	const runner = createBenchRunner({
		canStart: () => webGpuSupported && !deviceLost && !pageDisposed,
		isExternallyCancelled: () => deviceLost || pageDisposed,
		onRunStarted: (scenario, warmup, measured) => {
			view.hideErrorBanner();
			view.renderMethodology(scenario, warmup, measured);
			syncControls();
		},
		onEnvironment: (env) => {
			view.renderEnvironment(env);
		},
		onResetLiveDisplay: (scenario, warmup, measured, env) => {
			view.renderMethodology(scenario, warmup, measured);
			view.renderSummaryMetrics(scenario, [], [], null, env, false);
			view.renderChart(scenario, [], []);
		},
		onProgress: (percent, message, state) => {
			view.setProgress(percent, message, state);
		},
		onLiveSamples: (scenario, primarySamples, comparisonSamples, env) => {
			view.renderSummaryMetrics(
				scenario,
				primarySamples,
				comparisonSamples,
				null,
				env,
				false,
			);
			view.renderChart(scenario, primarySamples, comparisonSamples);
		},
		onComplete: (scenario, result) => {
			resultsByScenario.set(scenario.id, result);
			view.renderSummaryMetrics(
				scenario,
				result.primarySamples,
				result.comparisonSamples,
				result.gpuTimestampMs,
				result.environment,
				true,
			);
			view.renderChart(
				scenario,
				result.primarySamples,
				result.comparisonSamples,
			);
			view.renderEnvironment(result.environment);
			view.renderMethodology(
				scenario,
				result.warmupIterations,
				result.measuredIterations,
			);
			view.setProgress(
				100,
				`Completed (${result.measuredIterations} measured runs${scenario.comparison ? " per path" : ""})`,
				"completed",
			);
		},
		onStopped: (scenario, percent) => {
			resultsByScenario.delete(scenario.id);
			view.setProgress(percent, "Stopped", "idle");
		},
		onError: (scenario, message, percent, hadPartialSamples) => {
			if (hadPartialSamples) {
				resultsByScenario.delete(scenario.id);
			}
			view.showErrorBanner(message);
			view.setProgress(percent, "Error \u2014 benchmark failed.", "error");
		},
		onFinally: () => {
			syncControls();
		},
	});

	const renderScenarioState = (scenario: BenchScenario): void => {
		view.setScenarioHeading(scenario);
		sidebar.updateActive(scenario.id);

		const saved = resultsByScenario.get(scenario.id);
		const warmup = saved?.completed
			? saved.warmupIterations
			: getSelectedWarmup();
		const measured = saved?.completed
			? saved.measuredIterations
			: getSelectedMeasured();

		view.renderMethodology(scenario, warmup, measured);

		if (saved && saved.completed) {
			view.renderSummaryMetrics(
				scenario,
				saved.primarySamples,
				saved.comparisonSamples,
				saved.gpuTimestampMs,
				saved.environment,
				true,
			);
			view.renderChart(scenario, saved.primarySamples, saved.comparisonSamples);
			view.renderEnvironment(saved.environment);
			if (!webGpuSupported) {
				view.setProgress(0, WEBGPU_UNAVAILABLE_STATUS, "idle");
			} else if (deviceLost) {
				view.setProgress(100, DEVICE_LOST_STATUS_MESSAGE, "error");
			} else {
				view.setProgress(
					100,
					`Completed (${saved.measuredIterations} measured runs${scenario.comparison ? " per path" : ""})`,
					"completed",
				);
			}
		} else {
			const env = collectBenchEnvironment();
			view.renderEnvironment(env);
			view.renderSummaryMetrics(scenario, [], [], null, env, false);
			view.renderChart(scenario, [], []);
			if (!webGpuSupported) {
				view.setProgress(0, WEBGPU_UNAVAILABLE_STATUS, "idle");
			} else if (deviceLost) {
				view.setProgress(0, DEVICE_LOST_STATUS_MESSAGE, "error");
			} else {
				view.setProgress(0, IDLE_STATUS_MESSAGE, "idle");
			}
		}

		syncControls();
	};

	const selectScenario = (scenario: BenchScenario): void => {
		if (scenario.id !== selectedScenario.id && runner.isRunning()) {
			runner.cancel();
		}
		selectedScenario = scenario;
		view.hideErrorBanner();
		sidebar.closeTooltips(false);
		renderScenarioState(scenario);
	};

	const sidebar = createBenchSidebar({
		navEl,
		sidebarEl,
		sidebarToggleEl,
		scenarios: BENCH_SCENARIOS,
		onSelectScenario: selectScenario,
	});

	const handleControlConfigChange = (): void => {
		if (runner.isRunning()) {
			return;
		}
		view.renderMethodology(
			selectedScenario,
			getSelectedWarmup(),
			getSelectedMeasured(),
		);
	};

	if (warmupSelect) {
		warmupSelect.addEventListener("change", handleControlConfigChange);
	}
	if (iterationsSelect) {
		iterationsSelect.addEventListener("change", handleControlConfigChange);
	}

	if (runBtn) {
		runBtn.addEventListener("click", () => {
			runner.start(
				selectedScenario,
				getSelectedWarmup(),
				getSelectedMeasured(),
			);
		});
	}

	if (stopBtn) {
		stopBtn.addEventListener("click", () => {
			if (!runner.requestStop()) {
				return;
			}
			syncControls();
			view.setStatusText("Stopping after current iteration\u2026", "running");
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
			view.setStatusText(
				`Exported ${exported.filename} (${exported.rowCount} rows).`,
				"completed",
			);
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
			runner.cancel();
			recovering = false;

			view.hideErrorBanner();
			view.showDeviceLostBanner(
				info?.message
					? `The GPU device became unavailable (${info.message}). Re-initialize WebGPU to run benchmarks again.`
					: "The GPU device became unavailable. Re-initialize WebGPU to run benchmarks again.",
				{ recovering: false },
			);
			view.renderEnvironment(collectBenchEnvironment());
			syncControls();
			view.setProgress(0, DEVICE_LOST_STATUS_MESSAGE, "error");
		});

		if (recoverBtn) {
			recoverBtn.addEventListener("click", async () => {
				if (recovering || pageDisposed) {
					return;
				}
				recovering = true;
				view.setRecoverButtonState(true);

				await runner.waitForIdle();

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
					view.setRecoverButtonState(false);
					view.hideDeviceLostBanner();
					view.hideErrorBanner();

					const env = collectBenchEnvironment();
					view.renderEnvironment(env);
					view.renderMethodology(
						selectedScenario,
						getSelectedWarmup(),
						getSelectedMeasured(),
					);

					const saved = resultsByScenario.get(selectedScenario.id);
					if (!saved || !saved.completed) {
						view.renderSummaryMetrics(selectedScenario, [], [], null, env, false);
					}

					syncControls();
					view.setProgress(
						0,
						"WebGPU re-initialized \u2014 ready to run.",
						"idle",
					);
				} catch (error) {
					if (pageDisposed) {
						return;
					}
					recovering = false;
					view.showDeviceLostBanner(
						error instanceof Error && error.message
							? `Re-initialization failed: ${error.message}. Try again or check device lifecycle docs.`
							: "Re-initialization failed. Try again or check device lifecycle docs.",
						{ recovering: false },
					);
					syncControls();
				}
			});
		}
	}

	const handlePopState = (): void => {
		if (pageDisposed) {
			return;
		}
		const target = resolveScenarioFromUrl();
		if (target.id !== selectedScenario.id) {
			selectScenario(target);
		}
	};

	const disposePage = (): void => {
		if (pageDisposed) {
			return;
		}
		pageDisposed = true;
		const activeScenario = runner.getActiveScenario();
		runner.cancel();

		if (unsubscribeDeviceLost) {
			unsubscribeDeviceLost();
			unsubscribeDeviceLost = null;
		}

		sidebar.dispose();
		window.removeEventListener("popstate", handlePopState);
		window.removeEventListener("pagehide", disposePage);
		window.removeEventListener("beforeunload", disposePage);

		const toTeardown = new Set<BenchScenario>([selectedScenario]);
		if (activeScenario) {
			toTeardown.add(activeScenario);
		}
		for (const scenario of toTeardown) {
			try {
				scenario.teardown();
			} catch {
				// Ignore teardown errors during page unload.
			}
		}
	};

	window.addEventListener("popstate", handlePopState);
	window.addEventListener("pagehide", disposePage);
	window.addEventListener("beforeunload", disposePage);

	// Render initial scenario and environment honesty state
	view.renderEnvironment(collectBenchEnvironment());
	renderScenarioState(selectedScenario);
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initBenchmarks, { once: true });
} else {
	initBenchmarks();
}
