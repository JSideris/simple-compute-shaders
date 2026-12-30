import type {
	CodePanelKey,
	Example,
	ExampleCategory,
	ExampleCodeSections,
	ExampleMetric,
} from "../examples/example";
import { highlightCode, renderMarkdown } from "./markdown";
import {
	guardWebGpuContainer,
	isWebGpuSupported,
	prefersReducedMotion,
	renderWebGpuFallback,
	type WebGpuFallbackOptions,
} from "./webgpu-guard";

const MAX_DT_SECONDS = 0.1;
const METRICS_UPDATE_INTERVAL_MS = 250;
const CODE_PANEL_KEYS: readonly CodePanelKey[] = ["setup", "init", "tick"];
const RECOVER_BTN_DEFAULT_LABEL = "Recover & restart demo";

const EMPTY_CODE_SECTIONS: ExampleCodeSections = {
	setup: "",
	init: "",
	tick: "",
};

export const SHOWCASE_FALLBACK_OPTIONS: WebGpuFallbackOptions = {
	title: "WebGPU is not available in this browser",
	message:
		"Interactive GPU demos require a WebGPU-capable browser running in a secure context. You can still browse every demo's description, metrics, and Setup / Init / Tick source code below.",
	docsHref: "./documentation.html#installation",
	contextLabel: "WebGPU showcase fallback",
};

export interface ShowcaseShaderApi {
	initialize: () => Promise<unknown>;
	onDeviceLost: (
		listener: (info: { reason?: string; message?: string }) => void,
	) => () => void;
}

export interface ShowcaseMountOptions {
	categories: readonly ExampleCategory[];
	examples: readonly Example[];
	shader: ShowcaseShaderApi;
	codeSectionsByKey?: ReadonlyMap<string, ExampleCodeSections>;
}

export interface ShowcaseControllerHandle {
	selectExample: (example: Example) => void;
	startExample: (example: Example) => Promise<void>;
	waitForIdle: () => Promise<void>;
	dispose: () => void;
}

function isButtonElement(el: HTMLElement | null): el is HTMLButtonElement {
	if (!el) {
		return false;
	}
	if (typeof HTMLButtonElement !== "undefined") {
		return el instanceof HTMLButtonElement;
	}
	return el.tagName?.toUpperCase() === "BUTTON";
}

function isCanvasElement(el: HTMLElement | null): el is HTMLCanvasElement {
	if (!el) {
		return false;
	}
	if (typeof HTMLCanvasElement !== "undefined") {
		return el instanceof HTMLCanvasElement;
	}
	return el.tagName?.toUpperCase() === "CANVAS";
}

function hasClosestMethod(target: EventTarget | null): target is Element {
	if (typeof Element !== "undefined") {
		return target instanceof Element;
	}
	return (
		typeof target === "object" &&
		target !== null &&
		"closest" in target &&
		typeof (target as { closest?: unknown }).closest === "function"
	);
}

function buildCategoryByExampleKey(
	categories: readonly ExampleCategory[],
): Map<string, ExampleCategory> {
	const map = new Map<string, ExampleCategory>();
	for (const category of categories) {
		for (const example of category.examples) {
			map.set(example.key, category);
		}
	}
	return map;
}

function parseExampleHash(rawHash: string): string {
	const stripped = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
	let decoded: string;
	try {
		decoded = decodeURIComponent(stripped);
	} catch {
		decoded = stripped;
	}
	return decoded.trim();
}

function buildSidebar(
	navEl: HTMLElement,
	categories: readonly ExampleCategory[],
): void {
	const fragment = document.createDocumentFragment();

	for (const category of categories) {
		if (category.examples.length === 0) {
			continue;
		}

		const sectionEl = document.createElement("section");
		sectionEl.className = "shell-sidebar-section";

		const headingEl = document.createElement("h3");
		headingEl.className = "shell-sidebar-section-title";
		headingEl.textContent = category.title;
		sectionEl.appendChild(headingEl);

		const listEl = document.createElement("ul");
		listEl.className = "shell-sidebar-list";

		for (const example of category.examples) {
			const itemEl = document.createElement("li");
			const linkEl = document.createElement("a");
			linkEl.href = `#${example.key}`;
			linkEl.dataset.exampleKey = example.key;
			linkEl.textContent = example.name;
			itemEl.appendChild(linkEl);
			listEl.appendChild(itemEl);
		}

		sectionEl.appendChild(listEl);
		fragment.appendChild(sectionEl);
	}

	navEl.textContent = "";
	navEl.appendChild(fragment);
}

export function mountShowcase(
	options: ShowcaseMountOptions,
): ShowcaseControllerHandle | null {
	const { categories, examples, shader, codeSectionsByKey = new Map() } = options;

	const navEl = document.getElementById("showcase-nav");
	const canvasFrameEl = document.getElementById("showcase-canvas-frame");
	if (!navEl || !canvasFrameEl || examples.length === 0) {
		return null;
	}

	const sidebarEl = document.getElementById("showcase-sidebar");
	const sidebarToggleEl = document.getElementById("showcase-sidebar-toggle");
	const categoryLabelEl = document.getElementById("showcase-category-label");
	const titleEl = document.getElementById("showcase-title");
	const toggleBtnEl = document.getElementById("showcase-toggle-btn");
	const resetBtnEl = document.getElementById("showcase-reset-btn");
	const canvasNode = document.getElementById("showcase-canvas");
	const reducedMotionGateEl = document.getElementById("showcase-reduced-motion-gate");
	const startBtnEl = document.getElementById("showcase-start-btn");
	const recoveryEl = document.getElementById("showcase-recovery");
	const recoveryMessageEl = document.getElementById("showcase-recovery-message");
	const recoverBtnEl = document.getElementById("showcase-recover-btn");
	const errorEl = document.getElementById("showcase-error");
	const errorMessageEl = document.getElementById("showcase-error-message");
	const metricsEl = document.getElementById("showcase-metrics");
	const descriptionEl = document.getElementById("showcase-description");

	const toggleBtn = isButtonElement(toggleBtnEl) ? toggleBtnEl : null;
	const resetBtn = isButtonElement(resetBtnEl) ? resetBtnEl : null;
	const canvasEl = isCanvasElement(canvasNode) ? canvasNode : null;
	const startBtn = isButtonElement(startBtnEl) ? startBtnEl : null;
	const recoverBtn = isButtonElement(recoverBtnEl) ? recoverBtnEl : null;

	const initialFrameChildren: HTMLElement[] = [
		canvasEl,
		reducedMotionGateEl,
		recoveryEl,
		errorEl,
	].filter((el): el is HTMLElement => el !== null);

	const codeEls: Record<CodePanelKey, HTMLElement | null> = {
		setup: document.getElementById("showcase-code-setup"),
		init: document.getElementById("showcase-code-init"),
		tick: document.getElementById("showcase-code-tick"),
	};

	const categoryByExampleKey = buildCategoryByExampleKey(categories);
	const findExampleByKey = (key: string): Example | undefined =>
		examples.find((example) => example.key === key);

	buildSidebar(navEl, categories);

	const updateActiveNav = (activeKey: string): void => {
		const links = navEl.querySelectorAll<HTMLAnchorElement>("a[data-example-key]");
		for (const link of links) {
			if (link.dataset.exampleKey === activeKey) {
				link.setAttribute("aria-current", "page");
				link.classList.add("active");
			} else {
				link.removeAttribute("aria-current");
				link.classList.remove("active");
			}
		}
	};

	const renderCodePanels = (exampleKey: string): void => {
		const sections = codeSectionsByKey.get(exampleKey) ?? EMPTY_CODE_SECTIONS;
		for (const panelKey of CODE_PANEL_KEYS) {
			const codeEl = codeEls[panelKey];
			if (!codeEl) {
				continue;
			}
			const source = sections[panelKey];
			const { html } = highlightCode(source || "// Not applicable", "typescript");
			codeEl.innerHTML = html;
		}
	};

	const renderMetrics = (example: Example, primaryMetric: ExampleMetric): void => {
		if (!metricsEl) {
			return;
		}
		const items: ExampleMetric[] = [primaryMetric, ...(example.getMetrics?.() ?? [])];
		const fragment = document.createDocumentFragment();

		for (const metric of items) {
			const row = document.createElement("div");
			row.className = "showcase-metric";

			const term = document.createElement("dt");
			term.textContent = metric.label;

			const desc = document.createElement("dd");
			desc.textContent = metric.value;

			row.append(term, desc);
			fragment.appendChild(row);
		}

		metricsEl.replaceChildren(fragment);
	};

	// Mobile sidebar toggle synchronization
	let handleDocumentKeyDown: ((event: KeyboardEvent) => void) | null = null;
	if (sidebarEl && sidebarToggleEl) {
		const isSidebarOpen = (): boolean =>
			sidebarEl.getAttribute("data-open") === "true" ||
			sidebarEl.classList.contains("is-open");

		const setSidebarOpen = (open: boolean): void => {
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

		sidebarToggleEl.addEventListener("click", () => {
			setSidebarOpen(!isSidebarOpen());
		});

		navEl.addEventListener("click", (event: MouseEvent) => {
			const target = event.target;
			if (hasClosestMethod(target) && target.closest("a[data-example-key]")) {
				setSidebarOpen(false);
			}
		});

		handleDocumentKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape" && isSidebarOpen()) {
				setSidebarOpen(false);
				sidebarToggleEl.focus();
			}
		};
		document.addEventListener("keydown", handleDocumentKeyDown);
	}

	const setPauseButtonState = (disabled: boolean, isPaused: boolean): void => {
		if (!toggleBtn) {
			return;
		}
		toggleBtn.disabled = disabled;
		toggleBtn.setAttribute("aria-pressed", String(isPaused));
		toggleBtn.textContent = isPaused ? "Resume" : "Pause";
	};

	const setResetButtonState = (visible: boolean, disabled: boolean): void => {
		if (!resetBtn) {
			return;
		}
		resetBtn.hidden = !visible;
		resetBtn.disabled = disabled;
	};

	const hideOverlays = (): void => {
		if (reducedMotionGateEl) {
			reducedMotionGateEl.hidden = true;
		}
		if (recoveryEl) {
			recoveryEl.hidden = true;
		}
		if (errorEl) {
			errorEl.hidden = true;
		}
	};

	const restoreCanvasFrame = (): void => {
		if (!canvasEl || initialFrameChildren.length === 0) {
			return;
		}
		const missingAny = initialFrameChildren.some((el) => !canvasFrameEl.contains(el));
		if (missingAny) {
			canvasFrameEl.replaceChildren(...initialFrameChildren);
		}
	};

	const applyCanvasAriaLabel = (example: Example): void => {
		if (!canvasEl) {
			return;
		}
		canvasEl.setAttribute(
			"aria-label",
			example.canvasAriaLabel ?? `${example.name} interactive WebGPU demo`,
		);
	};

	const webGpuAvailable = isWebGpuSupported() && canvasEl !== null;

	let activeRunId = 0;
	let selectedExample: Example | null = null;
	let activeExample: Example | null = null;
	let rafId: number | null = null;
	let paused = false;
	let deviceLost = false;
	let recovering = false;
	let pageDisposed = false;
	let pendingWork: Promise<void> = Promise.resolve();

	let lastFrameTime = 0;
	let metricsWindowStart = 0;
	let framesInWindow = 0;
	let lastFpsText = "\u2014";

	let resizeObserver: ResizeObserver | null = null;
	let unsubscribeDeviceLost: (() => void) | null = null;

	const startedReducedMotionKeys = new Set<string>();

	const trackWork = (promise: Promise<void>): Promise<void> => {
		const settled = promise.catch(() => {});
		pendingWork = settled;
		return promise;
	};

	const cancelLoop = (): void => {
		if (rafId !== null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
	};

	const cleanupActiveExample = (): void => {
		cancelLoop();
		const current = activeExample;
		activeExample = null;
		if (!current) {
			return;
		}
		try {
			current.onCleanup?.();
		} catch (error) {
			console.error(`Cleanup failed for example "${current.key}":`, error);
		}
	};

	const showWebGpuUnavailableFallback = (example: Example): void => {
		cleanupActiveExample();
		hideOverlays();
		setPauseButtonState(true, false);
		setResetButtonState(false, true);
		renderWebGpuFallback(canvasFrameEl, SHOWCASE_FALLBACK_OPTIONS);
		renderMetrics(example, { label: "Status", value: "WebGPU unavailable" });
	};

	const showRuntimeError = (example: Example, error: unknown): void => {
		restoreCanvasFrame();
		if (reducedMotionGateEl) {
			reducedMotionGateEl.hidden = true;
		}
		if (recoveryEl) {
			recoveryEl.hidden = true;
		}
		setPauseButtonState(true, false);
		setResetButtonState(false, true);

		if (errorMessageEl) {
			errorMessageEl.textContent =
				error instanceof Error && error.message
					? error.message
					: "An unexpected WebGPU error occurred while initializing this demo.";
		}
		if (errorEl) {
			errorEl.hidden = false;
		}

		renderMetrics(example, { label: "Status", value: "Error" });
	};

	const syncCanvasSize = (): void => {
		if (!canvasEl || !canvasFrameEl.contains(canvasEl)) {
			return;
		}
		const rect = canvasFrameEl.getBoundingClientRect();
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const cssW = rect.width > 0 ? rect.width : canvasEl.clientWidth || 1280;
		const cssH = rect.height > 0 ? rect.height : canvasEl.clientHeight || 720;
		const width = Math.max(1, Math.floor(cssW * dpr));
		const height = Math.max(1, Math.floor(cssH * dpr));
		if (canvasEl.width !== width || canvasEl.height !== height) {
			canvasEl.width = width;
			canvasEl.height = height;
		}
	};

	const resetFpsWindow = (now: number): void => {
		lastFrameTime = now;
		metricsWindowStart = now;
		framesInWindow = 0;
	};

	const onAnimationFrame = (now: number): void => {
		if (pageDisposed || paused || document.hidden || deviceLost || !activeExample) {
			rafId = null;
			return;
		}

		const dt = Math.min(Math.max((now - lastFrameTime) / 1000, 0), MAX_DT_SECONDS);
		lastFrameTime = now;

		const current = activeExample;
		try {
			current.onFrame?.(dt);
		} catch (error) {
			cleanupActiveExample();
			showRuntimeError(current, error);
			return;
		}

		framesInWindow += 1;
		const elapsedMs = now - metricsWindowStart;
		if (elapsedMs >= METRICS_UPDATE_INTERVAL_MS) {
			const fps = (framesInWindow * 1000) / elapsedMs;
			lastFpsText = `${fps.toFixed(1)} fps`;
			metricsWindowStart = now;
			framesInWindow = 0;
			renderMetrics(current, { label: "FPS", value: lastFpsText });
		}

		if (!pageDisposed && !paused && !document.hidden && !deviceLost && activeExample === current) {
			rafId = window.requestAnimationFrame(onAnimationFrame);
		} else {
			rafId = null;
		}
	};

	const scheduleLoop = (): void => {
		if (
			pageDisposed ||
			paused ||
			document.hidden ||
			deviceLost ||
			!activeExample ||
			rafId !== null
		) {
			return;
		}
		resetFpsWindow(performance.now());
		rafId = window.requestAnimationFrame(onAnimationFrame);
	};

	const startExample = (example: Example): Promise<void> =>
		trackWork(
			(async () => {
				if (!canvasEl || pageDisposed) {
					return;
				}

				const runId = ++activeRunId;
				cleanupActiveExample();
				paused = false;
				restoreCanvasFrame();
				hideOverlays();
				applyCanvasAriaLabel(example);

				setPauseButtonState(true, false);
				setResetButtonState(Boolean(example.onReset), true);

				syncCanvasSize();
				activeExample = example;
				renderMetrics(example, { label: "FPS", value: "\u2026" });

				// Stage 1: WebGPU adapter and device initialization.
				// Classify strictly by stage rather than inspecting error messages.
				try {
					await shader.initialize();
				} catch {
					if (runId !== activeRunId || pageDisposed || deviceLost) {
						if (activeExample === example) {
							activeExample = null;
						}
						return;
					}
					showWebGpuUnavailableFallback(example);
					return;
				}

				if (runId !== activeRunId || pageDisposed || deviceLost) {
					if (activeExample === example) {
						activeExample = null;
					}
					return;
				}

				// Stage 2: Example setup, shader compilation, and readiness.
				try {
					await example.onInit(canvasEl);
				} catch (error) {
					if (runId !== activeRunId || pageDisposed || deviceLost) {
						if (activeExample === example) {
							activeExample = null;
						}
						try {
							example.onCleanup?.();
						} catch (cleanupError) {
							console.error(
								`Stale error cleanup failed for example "${example.key}":`,
								cleanupError,
							);
						}
						return;
					}
					cleanupActiveExample();
					showRuntimeError(example, error);
					return;
				}

				if (runId !== activeRunId || pageDisposed || deviceLost) {
					if (activeExample === example) {
						activeExample = null;
					}
					try {
						example.onCleanup?.();
					} catch (cleanupError) {
						console.error(
							`Stale cleanup failed for example "${example.key}":`,
							cleanupError,
						);
					}
					return;
				}

				setPauseButtonState(false, false);
				setResetButtonState(Boolean(example.onReset), false);

				lastFpsText = "\u2014";
				resetFpsWindow(performance.now());
				renderMetrics(example, { label: "FPS", value: lastFpsText });
				scheduleLoop();
			})(),
		);

	const selectExample = (example: Example): void => {
		selectedExample = example;

		const category = categoryByExampleKey.get(example.key);
		if (categoryLabelEl) {
			categoryLabelEl.textContent = category?.title ?? "Examples";
		}
		if (titleEl) {
			titleEl.textContent = example.name;
		}
		document.title = `${example.name} \u2014 Examples \u2014 Simple Compute Shaders`;
		updateActiveNav(example.key);

		if (descriptionEl) {
			descriptionEl.innerHTML = renderMarkdown(example.description);
		}
		renderCodePanels(example.key);
		applyCanvasAriaLabel(example);

		if (!webGpuAvailable) {
			setPauseButtonState(true, false);
			setResetButtonState(false, true);
			renderMetrics(example, { label: "Status", value: "WebGPU unavailable" });
			return;
		}

		if (deviceLost) {
			activeRunId += 1;
			cleanupActiveExample();
			paused = false;
			recovering = false;
			restoreCanvasFrame();
			if (reducedMotionGateEl) {
				reducedMotionGateEl.hidden = true;
			}
			if (errorEl) {
				errorEl.hidden = true;
			}
			if (recoverBtn) {
				recoverBtn.disabled = false;
				recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
			}
			if (recoveryEl) {
				recoveryEl.hidden = false;
			}
			setPauseButtonState(true, false);
			setResetButtonState(false, true);
			renderMetrics(example, { label: "Status", value: "Device lost" });
			return;
		}

		if (prefersReducedMotion() && !startedReducedMotionKeys.has(example.key)) {
			activeRunId += 1;
			cleanupActiveExample();
			paused = false;
			restoreCanvasFrame();
			hideOverlays();
			if (reducedMotionGateEl) {
				reducedMotionGateEl.hidden = false;
			}
			setPauseButtonState(true, false);
			setResetButtonState(false, true);
			renderMetrics(example, { label: "FPS", value: "Paused" });
			return;
		}

		void startExample(example);
	};

	const handleRoute = (): void => {
		if (pageDisposed) {
			return;
		}
		const decoded = parseExampleHash(window.location.hash);
		if (decoded === "main-content" && selectedExample !== null) {
			return;
		}
		const target = findExampleByKey(decoded) ?? examples[0];
		if (!target || target === selectedExample) {
			return;
		}
		selectExample(target);
	};

	const handleVisibilityChange = (): void => {
		if (document.hidden) {
			cancelLoop();
		} else if (!pageDisposed && !paused && !deviceLost && activeExample) {
			scheduleLoop();
		}
	};

	if (!webGpuAvailable) {
		guardWebGpuContainer(canvasFrameEl, SHOWCASE_FALLBACK_OPTIONS);
		setPauseButtonState(true, false);
		setResetButtonState(false, true);
	} else {
		unsubscribeDeviceLost = shader.onDeviceLost((info) => {
			if (pageDisposed) {
				return;
			}
			deviceLost = true;
			paused = false;
			recovering = false;
			activeRunId += 1;
			cleanupActiveExample();
			restoreCanvasFrame();

			if (reducedMotionGateEl) {
				reducedMotionGateEl.hidden = true;
			}
			if (errorEl) {
				errorEl.hidden = true;
			}
			setPauseButtonState(true, false);
			setResetButtonState(false, true);

			if (recoveryMessageEl) {
				recoveryMessageEl.textContent = info?.message
					? `The GPU device became unavailable (${info.message}). Re-initialize WebGPU to restart the active demo.`
					: "The GPU device became unavailable. Re-initialize WebGPU to restart the active demo.";
			}
			if (recoverBtn) {
				recoverBtn.disabled = false;
				recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
			}
			if (recoveryEl) {
				recoveryEl.hidden = false;
			}

			if (selectedExample) {
				renderMetrics(selectedExample, { label: "Status", value: "Device lost" });
			}
		});

		if (startBtn) {
			startBtn.addEventListener("click", () => {
				if (!selectedExample || pageDisposed || deviceLost) {
					return;
				}
				startedReducedMotionKeys.add(selectedExample.key);
				if (reducedMotionGateEl) {
					reducedMotionGateEl.hidden = true;
				}
				void startExample(selectedExample);
			});
		}

		if (toggleBtn) {
			toggleBtn.addEventListener("click", () => {
				if (!activeExample || deviceLost || pageDisposed || toggleBtn.disabled) {
					return;
				}
				paused = !paused;
				setPauseButtonState(false, paused);
				if (paused) {
					cancelLoop();
					renderMetrics(activeExample, { label: "FPS", value: "Paused" });
				} else {
					resetFpsWindow(performance.now());
					renderMetrics(activeExample, { label: "FPS", value: lastFpsText });
					scheduleLoop();
				}
			});
		}

		if (resetBtn) {
			resetBtn.addEventListener("click", () => {
				if (!activeExample?.onReset || deviceLost || pageDisposed || resetBtn.disabled) {
					return;
				}
				const current = activeExample;
				try {
					current.onReset?.();
					if (paused) {
						current.onFrame?.(0);
						renderMetrics(current, { label: "FPS", value: "Paused" });
					} else {
						renderMetrics(current, { label: "FPS", value: lastFpsText });
					}
				} catch (error) {
					cleanupActiveExample();
					showRuntimeError(current, error);
				}
			});
		}

		if (recoverBtn) {
			recoverBtn.addEventListener("click", () => {
				void trackWork(
					(async () => {
						if (recovering || pageDisposed || !selectedExample) {
							return;
						}
						recovering = true;
						recoverBtn.disabled = true;
						recoverBtn.textContent = "Recovering\u2026";

						const targetExample = selectedExample;
						const recoverRunId = ++activeRunId;

						try {
							await shader.initialize();
							if (recoverRunId !== activeRunId || pageDisposed) {
								return;
							}
							deviceLost = false;
							recovering = false;
							recoverBtn.disabled = false;
							recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
							if (recoveryEl) {
								recoveryEl.hidden = true;
							}
							startedReducedMotionKeys.add(targetExample.key);
							await startExample(targetExample);
						} catch (error) {
							if (recoverRunId !== activeRunId || pageDisposed) {
								return;
							}
							recovering = false;
							recoverBtn.disabled = false;
							recoverBtn.textContent = RECOVER_BTN_DEFAULT_LABEL;
							if (recoveryMessageEl) {
								recoveryMessageEl.textContent =
									error instanceof Error && error.message
										? `Recovery failed: ${error.message}. Try again or check device lifecycle docs.`
										: "Recovery failed. Try again or check device lifecycle docs.";
							}
							if (recoveryEl) {
								recoveryEl.hidden = false;
							}
						}
					})(),
				);
			});
		}

		if (typeof ResizeObserver !== "undefined") {
			resizeObserver = new ResizeObserver(() => {
				syncCanvasSize();
			});
			resizeObserver.observe(canvasFrameEl);
		}
		window.addEventListener("resize", syncCanvasSize);
		document.addEventListener("visibilitychange", handleVisibilityChange);
	}

	const disposeShowcase = (): void => {
		if (pageDisposed) {
			return;
		}
		pageDisposed = true;
		activeRunId += 1;

		cleanupActiveExample();

		if (unsubscribeDeviceLost) {
			unsubscribeDeviceLost();
			unsubscribeDeviceLost = null;
		}
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}
		window.removeEventListener("resize", syncCanvasSize);
		window.removeEventListener("hashchange", handleRoute);
		window.removeEventListener("pagehide", disposeShowcase);
		window.removeEventListener("beforeunload", disposeShowcase);
		document.removeEventListener("visibilitychange", handleVisibilityChange);
		if (handleDocumentKeyDown) {
			document.removeEventListener("keydown", handleDocumentKeyDown);
			handleDocumentKeyDown = null;
		}
	};

	window.addEventListener("hashchange", handleRoute);
	window.addEventListener("pagehide", disposeShowcase);
	window.addEventListener("beforeunload", disposeShowcase);

	handleRoute();

	return {
		selectExample,
		startExample,
		waitForIdle: async () => {
			await pendingWork;
		},
		dispose: disposeShowcase,
	};
}
