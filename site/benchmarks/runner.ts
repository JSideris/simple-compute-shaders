/**
 * Serialized, cooperatively cancellable benchmark execution engine with
 * post-measurement supplemental GPU timestamp probing and guaranteed
 * idempotent scenario teardown.
 */

import {
	type BenchEnvironmentInfo,
	collectBenchEnvironment,
	hasDeviceTimestampQuery,
} from "./env";
import type { BenchScenario } from "./scenarios";

export type BenchRunResult = {
	scenarioId: string;
	warmupIterations: number;
	measuredIterations: number;
	primarySamples: number[];
	comparisonSamples: number[];
	gpuTimestampMs: number | null;
	environment: BenchEnvironmentInfo;
	completed: boolean;
};

export type BenchRunnerCallbacks = {
	canStart: () => boolean;
	isExternallyCancelled: () => boolean;
	onRunStarted: (
		scenario: BenchScenario,
		warmup: number,
		measured: number,
	) => void;
	onEnvironment: (env: BenchEnvironmentInfo) => void;
	onResetLiveDisplay: (
		scenario: BenchScenario,
		warmup: number,
		measured: number,
		env: BenchEnvironmentInfo,
	) => void;
	onProgress: (
		percent: number,
		message: string,
		state: "idle" | "running" | "completed" | "error",
	) => void;
	onLiveSamples: (
		scenario: BenchScenario,
		primarySamples: readonly number[],
		comparisonSamples: readonly number[],
		env: BenchEnvironmentInfo,
	) => void;
	onComplete: (scenario: BenchScenario, result: BenchRunResult) => void;
	onStopped: (scenario: BenchScenario, percent: number) => void;
	onError: (
		scenario: BenchScenario,
		message: string,
		percent: number,
		hadPartialSamples: boolean,
	) => void;
	onFinally: () => void;
};

export type BenchRunner = {
	start: (scenario: BenchScenario, warmup: number, measured: number) => void;
	requestStop: () => boolean;
	cancel: () => void;
	waitForIdle: () => Promise<void>;
	isRunning: () => boolean;
	isAbortRequested: () => boolean;
	getActiveScenario: () => BenchScenario | null;
};

function yieldToUi(): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, 0);
	});
}

/**
 * Creates a serialized benchmark runner that executes at most one scenario at
 * a time, yields between iterations so Stop/navigation remains responsive,
 * probes GPU pass timestamps strictly post-measurement when supported, and
 * always tears down initialized scenario resources in `finally`.
 */
export function createBenchRunner(
	callbacks: BenchRunnerCallbacks,
): BenchRunner {
	let activeRunScenario: BenchScenario | null = null;
	let activeRunId = 0;
	let abortRequested = false;
	let running = false;
	let activeRunPromise: Promise<void> | null = null;

	const start = (
		scenario: BenchScenario,
		warmup: number,
		measured: number,
	): void => {
		if (running || !callbacks.canStart()) {
			return;
		}

		const runId = ++activeRunId;
		abortRequested = false;
		running = true;

		callbacks.onRunStarted(scenario, warmup, measured);

		const priorRun = activeRunPromise;
		const isCancelled = (): boolean =>
			abortRequested ||
			runId !== activeRunId ||
			callbacks.isExternallyCancelled();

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

			callbacks.onProgress(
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
				callbacks.onEnvironment(liveEnv);
				callbacks.onResetLiveDisplay(scenario, warmup, measured, liveEnv);

				const pathAPrefix = scenario.comparison ? "Path A " : "";

				// Path A warm-up
				for (let i = 1; i <= warmup; i += 1) {
					if (isCancelled()) {
						break;
					}
					callbacks.onProgress(
						(completedSteps / totalSteps) * 100,
						`${pathAPrefix}Warm-up ${i} / ${warmup}\u2026`,
						"running",
					);
					await scenario.runIteration();
					completedSteps += 1;
					if (!isCancelled()) {
						callbacks.onProgress(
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
					callbacks.onProgress(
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
					callbacks.onProgress(
						(completedSteps / totalSteps) * 100,
						`${pathAPrefix}Measured ${i} / ${measured}\u2026`,
						"running",
					);
					callbacks.onLiveSamples(
						scenario,
						primarySamples,
						comparisonSamples,
						liveEnv,
					);
					await yieldToUi();
				}

				// Path B (dual-path comparison scenarios only)
				if (scenario.comparison && !isCancelled()) {
					const { runPathBIteration } = scenario.comparison;

					for (let i = 1; i <= warmup; i += 1) {
						if (isCancelled()) {
							break;
						}
						callbacks.onProgress(
							(completedSteps / totalSteps) * 100,
							`Path B warm-up ${i} / ${warmup}\u2026`,
							"running",
						);
						await runPathBIteration();
						completedSteps += 1;
						if (!isCancelled()) {
							callbacks.onProgress(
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
						callbacks.onProgress(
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
						callbacks.onProgress(
							(completedSteps / totalSteps) * 100,
							`Path B measured ${i} / ${measured}\u2026`,
							"running",
						);
						callbacks.onLiveSamples(
							scenario,
							primarySamples,
							comparisonSamples,
							liveEnv,
						);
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
					callbacks.onProgress(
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
					if (runId === activeRunId && !callbacks.isExternallyCancelled()) {
						callbacks.onStopped(
							scenario,
							(completedSteps / totalSteps) * 100,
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
				callbacks.onComplete(scenario, result);
			} catch (error) {
				if (!isCancelled() && runId === activeRunId) {
					const message =
						error instanceof Error && error.message
							? error.message
							: "An unexpected WebGPU error occurred while running this benchmark.";
					callbacks.onError(
						scenario,
						message,
						(completedSteps / totalSteps) * 100,
						primarySamples.length > 0 || comparisonSamples.length > 0,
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
					callbacks.onFinally();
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

	const requestStop = (): boolean => {
		if (!running || abortRequested) {
			return false;
		}
		abortRequested = true;
		return true;
	};

	const cancel = (): void => {
		abortRequested = true;
		activeRunId += 1;
		running = false;
	};

	const waitForIdle = async (): Promise<void> => {
		const priorRun = activeRunPromise;
		if (priorRun) {
			try {
				await priorRun;
			} catch {
				// Ignore prior run error while waiting for teardown to finish.
			}
		}
	};

	return {
		start,
		requestStop,
		cancel,
		waitForIdle,
		isRunning: () => running,
		isAbortRequested: () => abortRequested,
		getActiveScenario: () => activeRunScenario,
	};
}
