import { ComputeShader, RenderShader2d, Shader, StorageBuffer } from "simple-compute-shaders";
import { INSTALL_COMMAND, wireCopyInstallButton } from "./utils/copy-install";
import { highlightCode } from "./utils/markdown";
import {
	guardWebGpuContainer,
	prefersReducedMotion,
	renderWebGpuFallback,
	type WebGpuFallbackOptions,
} from "./utils/webgpu-guard";

const GRID_WIDTH = 512;
const GRID_HEIGHT = 288;
const WORKGROUP_X = 16;
const WORKGROUP_Y = 16;
const WORKGROUP_COUNT: [number, number] = [GRID_WIDTH / WORKGROUP_X, GRID_HEIGHT / WORKGROUP_Y];
const STEP_INTERVAL_MS = 55;

const HERO_FALLBACK_OPTIONS: WebGpuFallbackOptions = {
	title: "Live WebGPU hero demo unavailable",
	message:
		"Simple Compute Shaders runs directly on WebGPU. Your current browser or context does not expose a WebGPU adapter.",
	docsHref: "./documentation.html#installation",
	contextLabel: "WebGPU hero fallback",
};

const GOL_COMPUTE_WGSL = /* wgsl */ `
const GRID_W: u32 = ${GRID_WIDTH}u;
const GRID_H: u32 = ${GRID_HEIGHT}u;

@compute @workgroup_size(${WORKGROUP_X}, ${WORKGROUP_Y})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= GRID_W || y >= GRID_H) {
		return;
	}

	let idx = y * GRID_W + x;
	let age = currentState[idx];

	var neighbors: u32 = 0u;
	for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
		for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
			if (dx == 0 && dy == 0) {
				continue;
			}
			let nx = u32((i32(x) + dx + i32(GRID_W)) % i32(GRID_W));
			let ny = u32((i32(y) + dy + i32(GRID_H)) % i32(GRID_H));
			neighbors = neighbors + min(1u, currentState[ny * GRID_W + nx]);
		}
	}

	var nextAge: u32 = 0u;
	if (age > 0u) {
		if (neighbors == 2u || neighbors == 3u) {
			nextAge = min(age + 1u, 24u);
		}
	} else if (neighbors == 3u) {
		nextAge = 1u;
	}

	nextState[idx] = nextAge;
}
`;

const GOL_RENDER_WGSL = /* wgsl */ `
const GRID_W: u32 = ${GRID_WIDTH}u;
const GRID_H: u32 = ${GRID_HEIGHT}u;

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let gx = fragCoord.x * (f32(GRID_W) / safeW);
	let gy = fragCoord.y * (f32(GRID_H) / safeH);

	let x = min(u32(max(gx, 0.0)), GRID_W - 1u);
	let y = min(u32(max(gy, 0.0)), GRID_H - 1u);
	let age = data[y * GRID_W + x];

	let fx = fract(gx);
	let fy = fract(gy);
	let gridMask = select(1.0, 0.86, fx < 0.08 || fy < 0.08);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let bgGrid = vec3<f32>(0.072, 0.094, 0.122);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let steel = vec3<f32>(0.541, 0.706, 0.847);
	let slate = vec3<f32>(0.155, 0.235, 0.325);

	if (age == 0u) {
		let base = mix(bgGrid, bgDeep, gridMask);
		return vec4<f32>(base, 1.0);
	}

	let t = clamp(f32(age - 1u) / 23.0, 0.0, 1.0);
	let alive = mix(mint, mix(steel, slate, smoothstep(0.25, 1.0, t)), smoothstep(0.0, 0.55, t));
	return vec4<f32>(alive * gridMask, 1.0);
}
`;

function stampPattern(
	grid: Uint32Array,
	originX: number,
	originY: number,
	cells: ReadonlyArray<readonly [number, number]>,
): void {
	for (const [dx, dy] of cells) {
		const x = ((originX + dx) % GRID_WIDTH + GRID_WIDTH) % GRID_WIDTH;
		const y = ((originY + dy) % GRID_HEIGHT + GRID_HEIGHT) % GRID_HEIGHT;
		grid[y * GRID_WIDTH + x] = 1;
	}
}

function seedGrid(): Uint32Array {
	const grid = new Uint32Array(GRID_WIDTH * GRID_HEIGHT);
	for (let i = 0; i < grid.length; i++) {
		grid[i] = Math.random() < 0.26 ? 1 : 0;
	}

	// Seed R-pentomino and glider clusters across the right/open hero region for lively evolution.
	const rPentomino: ReadonlyArray<readonly [number, number]> = [
		[1, 0],
		[2, 0],
		[0, 1],
		[1, 1],
		[1, 2],
	];
	const glider: ReadonlyArray<readonly [number, number]> = [
		[1, 0],
		[2, 1],
		[0, 2],
		[1, 2],
		[2, 2],
	];

	stampPattern(grid, Math.floor(GRID_WIDTH * 0.68), Math.floor(GRID_HEIGHT * 0.35), rPentomino);
	stampPattern(grid, Math.floor(GRID_WIDTH * 0.78), Math.floor(GRID_HEIGHT * 0.62), rPentomino);
	stampPattern(grid, Math.floor(GRID_WIDTH * 0.56), Math.floor(GRID_HEIGHT * 0.25), glider);
	stampPattern(grid, Math.floor(GRID_WIDTH * 0.85), Math.floor(GRID_HEIGHT * 0.22), glider);

	return grid;
}

function highlightQuickStartSnippet(): void {
	const codeEl = document.getElementById("quick-start-code");
	if (!codeEl) {
		return;
	}
	const raw = codeEl.textContent ?? "";
	const { html } = highlightCode(raw, "typescript");
	codeEl.innerHTML = html;
}

function wireInstallButtons(): void {
	const pairs: ReadonlyArray<readonly [string, string]> = [
		["copy-install-btn", "copy-install-status"],
		["copy-install-btn-cta", "copy-install-status-cta"],
	];

	for (const [buttonId, statusId] of pairs) {
		const button = document.getElementById(buttonId);
		const statusElement = document.getElementById(statusId);
		if (button instanceof HTMLButtonElement) {
			wireCopyInstallButton(button, {
				command: INSTALL_COMMAND,
				statusElement,
			});
		}
	}
}

function initHeroDemo(): void {
	const heroEl = document.getElementById("hero");
	const stageEl = document.getElementById("hero-stage");
	const canvasEl = document.getElementById("hero-canvas");
	const reducedMotionGate = document.getElementById("hero-reduced-motion-gate");
	const startBtn = document.getElementById("hero-start-btn");

	if (!heroEl || !stageEl || !(canvasEl instanceof HTMLCanvasElement)) {
		return;
	}

	if (!guardWebGpuContainer(stageEl, HERO_FALLBACK_OPTIONS)) {
		heroEl.dataset.demoState = "fallback";
		return;
	}

	let started = false;
	let disposed = false;
	let rafId: number | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let unsubscribeDeviceLost: (() => void) | null = null;
	let dataBuffers: StorageBuffer[] = [];
	let computeShader: ComputeShader | null = null;
	let renderShader: RenderShader2d | null = null;
	let swapState: 0 | 1 = 0;
	let lastStepTime = 0;

	const syncCanvasSize = (): void => {
		const rect = canvasEl.getBoundingClientRect();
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

	const stepAndRender = (): void => {
		if (disposed || !computeShader || !renderShader) {
			return;
		}
		const group = swapState === 0 ? "group1" : "group2";
		computeShader.dispatch({ bindGroups: { 0: group } });
		renderShader.pass({ bindGroups: { 0: group } });
		swapState = swapState === 0 ? 1 : 0;
	};

	const tick = (now: number): void => {
		if (disposed || document.hidden) {
			rafId = null;
			return;
		}

		if (now - lastStepTime >= STEP_INTERVAL_MS) {
			lastStepTime = now;
			stepAndRender();
		}

		rafId = window.requestAnimationFrame(tick);
	};

	const scheduleLoop = (): void => {
		if (disposed || document.hidden || rafId !== null) {
			return;
		}
		lastStepTime = performance.now();
		rafId = window.requestAnimationFrame(tick);
	};

	const handleVisibilityChange = (): void => {
		if (document.hidden) {
			if (rafId !== null) {
				window.cancelAnimationFrame(rafId);
				rafId = null;
			}
		} else {
			scheduleLoop();
		}
	};

	const handleCanvasClick = (): void => {
		if (disposed || dataBuffers.length < 2) {
			return;
		}
		dataBuffers[0].write(seedGrid());
		dataBuffers[1].write(new Uint32Array(GRID_WIDTH * GRID_HEIGHT));
		swapState = 0;
		stepAndRender();
	};

	const disposeHeroDemo = (): void => {
		if (disposed) {
			return;
		}
		disposed = true;

		if (rafId !== null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}

		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}

		window.removeEventListener("resize", syncCanvasSize);
		window.removeEventListener("pagehide", disposeHeroDemo);
		window.removeEventListener("beforeunload", disposeHeroDemo);
		document.removeEventListener("visibilitychange", handleVisibilityChange);
		canvasEl.removeEventListener("click", handleCanvasClick);

		if (unsubscribeDeviceLost) {
			unsubscribeDeviceLost();
			unsubscribeDeviceLost = null;
		}

		if (renderShader) {
			renderShader.dispose();
			renderShader = null;
		}
		if (computeShader) {
			computeShader.dispose();
			computeShader = null;
		}
		for (const buffer of dataBuffers) {
			buffer.dispose();
		}
		dataBuffers = [];
	};

	const startHeroDemo = async (): Promise<void> => {
		if (started || disposed) {
			return;
		}
		started = true;

		try {
			syncCanvasSize();
			await Shader.initialize();
			if (disposed) {
				return;
			}

			const initialState = seedGrid();
			const bufferA = new StorageBuffer({
				dataType: "array<u32>",
				size: GRID_WIDTH * GRID_HEIGHT,
				canCopyDst: true,
				initialValue: initialState,
			});
			dataBuffers.push(bufferA);

			const bufferB = new StorageBuffer({
				dataType: "array<u32>",
				size: GRID_WIDTH * GRID_HEIGHT,
				canCopyDst: true,
			});
			dataBuffers.push(bufferB);

			computeShader = new ComputeShader({
				label: "hero-gol-compute",
				code: GOL_COMPUTE_WGSL,
				workgroupCount: WORKGROUP_COUNT,
				workgroupSize: [WORKGROUP_X, WORKGROUP_Y, 1],
				bindingLayouts: [
					{
						group1: [
							{ binding: bufferA, name: "currentState", type: "storage" },
							{ binding: bufferB, name: "nextState", type: "storage" },
						],
						group2: [
							{ binding: bufferB, name: "currentState", type: "storage" },
							{ binding: bufferA, name: "nextState", type: "storage" },
						],
					},
				],
			});

			renderShader = new RenderShader2d({
				label: "hero-gol-render",
				canvas: canvasEl,
				code: GOL_RENDER_WGSL,
				bindingLayouts: [
					{
						group1: [{ type: "read-only-storage", name: "data", binding: bufferB }],
						group2: [{ type: "read-only-storage", name: "data", binding: bufferA }],
					},
				],
			});

			await Promise.all([computeShader.ready, renderShader.ready]);
			if (disposed) {
				renderShader?.dispose();
				computeShader?.dispose();
				bufferA.dispose();
				bufferB.dispose();
				renderShader = null;
				computeShader = null;
				dataBuffers = [];
				return;
			}

			unsubscribeDeviceLost = Shader.onDeviceLost((info) => {
				disposeHeroDemo();
				heroEl.dataset.demoState = "fallback";
				renderWebGpuFallback(stageEl, {
					title: "WebGPU device was lost",
					message: info.message
						? `The GPU device became unavailable (${info.message}). Reload the page to restart the live demo.`
						: "The GPU device became unavailable. Reload the page to restart the live demo.",
					docsHref: "./documentation.html#installation",
					contextLabel: "WebGPU device lost notice",
				});
			});

			if (typeof ResizeObserver !== "undefined") {
				resizeObserver = new ResizeObserver(() => {
					syncCanvasSize();
				});
				resizeObserver.observe(stageEl);
			}
			window.addEventListener("resize", syncCanvasSize);
			document.addEventListener("visibilitychange", handleVisibilityChange);
			canvasEl.addEventListener("click", handleCanvasClick);

			stepAndRender();
			scheduleLoop();
		} catch {
			disposeHeroDemo();
			heroEl.dataset.demoState = "fallback";
			renderWebGpuFallback(stageEl, HERO_FALLBACK_OPTIONS);
		}
	};

	window.addEventListener("pagehide", disposeHeroDemo);
	window.addEventListener("beforeunload", disposeHeroDemo);

	if (prefersReducedMotion()) {
		heroEl.dataset.demoState = "reduced-motion";
		if (reducedMotionGate) {
			reducedMotionGate.hidden = false;
		}
		if (startBtn instanceof HTMLButtonElement) {
			startBtn.addEventListener(
				"click",
				() => {
					if (reducedMotionGate) {
						reducedMotionGate.hidden = true;
					}
					heroEl.dataset.demoState = "running";
					void startHeroDemo();
				},
				{ once: true },
			);
		}
		return;
	}

	heroEl.dataset.demoState = "running";
	void startHeroDemo();
}

highlightQuickStartSnippet();
wireInstallButtons();
initHeroDemo();
