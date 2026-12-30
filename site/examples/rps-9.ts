import {
	ComputeShader,
	RenderShader2d,
	Shader,
	StorageBuffer,
	dispatchSize,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const WIDTH = 1920;
const HEIGHT = 1080;
const GRID_SIZE = WIDTH * HEIGHT;
const SPECIES_COUNT = 9;
const WORKGROUP_SIZE: [number, number, number] = [16, 16, 1];
const WORKGROUP_COUNT = dispatchSize([WIDTH, HEIGHT], [16, 16]);

function createSeedGrid(): Uint32Array {
	const grid = new Uint32Array(GRID_SIZE);
	for (let i = 0; i < GRID_SIZE; i++) {
		grid[i] = Math.floor(Math.random() * SPECIES_COUNT);
	}
	return grid;
}

const RPS_COMPUTE_WGSL = /* wgsl */ `
const WIDTH: u32 = 1920u;
const HEIGHT: u32 = 1080u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) globalID: vec3<u32>) {
	let x = globalID.x;
	let y = globalID.y;
	if (x >= WIDTH || y >= HEIGHT) {
		return;
	}

	let cellIndex = y * WIDTH + x;
	let currentType = currentState[cellIndex];

	var counts = array<u32, 9>(0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u);
	for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
		for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
			if (dx == 0 && dy == 0) {
				continue;
			}
			let nx = u32((i32(x) + dx + i32(WIDTH)) % i32(WIDTH));
			let ny = u32((i32(y) + dy + i32(HEIGHT)) % i32(HEIGHT));
			let neighborType = currentState[ny * WIDTH + nx];
			if (neighborType < 9u) {
				counts[neighborType] = counts[neighborType] + 1u;
			}
		}
	}

	var nextType = currentType;
	var maxBeatingCount: u32 = 0u;
	var winningType = currentType;

	for (var t: u32 = 0u; t < 9u; t = t + 1u) {
		if (t == currentType) {
			continue;
		}
		let diff = (t + 9u - currentType) % 9u;
		if (diff >= 1u && diff <= 4u) {
			if (counts[t] > maxBeatingCount) {
				maxBeatingCount = counts[t];
				winningType = t;
			}
		}
	}

	if (maxBeatingCount >= 3u) {
		nextType = winningType;
	}

	nextState[cellIndex] = nextType;
}
`;

const RPS_RENDER_WGSL = /* wgsl */ `
const WIDTH: u32 = 1920u;
const HEIGHT: u32 = 1080u;

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let gx = fragCoord.x * (f32(WIDTH) / safeW);
	let gy = fragCoord.y * (f32(HEIGHT) / safeH);

	let x = min(u32(max(gx, 0.0)), WIDTH - 1u);
	let y = min(u32(max(gy, 0.0)), HEIGHT - 1u);
	let value = data[y * WIDTH + x];

	var color = vec3<f32>(0.043, 0.055, 0.071);
	if (value == 0u) {
		color = vec3<f32>(0.44, 0.50, 0.56);
	} else if (value == 1u) {
		color = vec3<f32>(0.94, 0.96, 0.98);
	} else if (value == 2u) {
		color = vec3<f32>(0.22, 0.95, 0.64);
	} else if (value == 3u) {
		color = vec3<f32>(0.13, 0.78, 0.34);
	} else if (value == 4u) {
		color = vec3<f32>(0.18, 0.80, 0.96);
	} else if (value == 5u) {
		color = vec3<f32>(0.95, 0.29, 0.35);
	} else if (value == 6u) {
		color = vec3<f32>(0.11, 0.14, 0.20);
	} else if (value == 7u) {
		color = vec3<f32>(0.68, 0.36, 0.94);
	} else if (value == 8u) {
		color = vec3<f32>(0.98, 0.76, 0.18);
	}

	return vec4<f32>(color, 1.0);
}
`;
// #endregion setup

let bufferA: StorageBuffer | null = null;
let bufferB: StorageBuffer | null = null;
let computeShader: ComputeShader | null = null;
let renderShader: RenderShader2d | null = null;
let boundCanvas: HTMLCanvasElement | null = null;
let swapState: 0 | 1 = 0;
let generation = 0;

function handleReset(): void {
	if (!bufferA || !bufferB) {
		return;
	}
	bufferA.write(createSeedGrid());
	bufferB.write(new Uint32Array(GRID_SIZE));
	swapState = 0;
	generation = 0;
}

function cleanup(): void {
	if (boundCanvas) {
		boundCanvas.removeEventListener("click", handleReset);
		boundCanvas = null;
	}
	if (renderShader) {
		renderShader.dispose();
		renderShader = null;
	}
	if (computeShader) {
		computeShader.dispose();
		computeShader = null;
	}
	if (bufferA) {
		bufferA.dispose();
		bufferA = null;
	}
	if (bufferB) {
		bufferB.dispose();
		bufferB = null;
	}
	swapState = 0;
	generation = 0;
}

export const rps9Example = new Example({
	key: "rps-9",
	name: "RPS-9 Cellular Automaton",
	canvasAriaLabel:
		"RPS-9 1920 by 1080 nine-species WebGPU cellular automaton; click canvas to re-seed",
	description: [
		"A full-HD `1920 × 1080` (`2,073,600`-cell) 9-species cyclic cellular automaton computed every frame via [`ComputeShader`](./documentation.html#compute-shaders) and displayed with [`RenderShader2d`](./documentation.html#render-shaders-2d).",
		"",
		"Species `t` beats `current` whenever `(t + 9 - current) % 9` is in `{1..4}`, transforming a cell when at least `3` beating neighbors surround it. Workgroup counts are derived via `dispatchSize([1920, 1080], [16, 16])` (`120 × 68`), and named bind groups (`group1` / `group2`) ping-pong the two state buffers. Click the canvas or use **Reset** to re-seed.",
	].join("\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			bufferA = new StorageBuffer({
				dataType: "array<u32>",
				size: GRID_SIZE,
				canCopyDst: true,
				initialValue: createSeedGrid(),
			});

			bufferB = new StorageBuffer({
				dataType: "array<u32>",
				size: GRID_SIZE,
				canCopyDst: true,
			});

			computeShader = new ComputeShader({
				label: "showcase-rps9-compute",
				code: RPS_COMPUTE_WGSL,
				workgroupCount: WORKGROUP_COUNT,
				workgroupSize: WORKGROUP_SIZE,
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
				label: "showcase-rps9-render",
				canvas,
				code: RPS_RENDER_WGSL,
				bindingLayouts: [
					{
						group1: [{ type: "read-only-storage", name: "data", binding: bufferB }],
						group2: [{ type: "read-only-storage", name: "data", binding: bufferA }],
					},
				],
			});

			await Promise.all([computeShader.ready, renderShader.ready]);

			canvas.addEventListener("click", handleReset);
			boundCanvas = canvas;
			// #endregion init
		} catch (error) {
			cleanup();
			throw error;
		}
	},
	onFrame(): void {
		if (!computeShader || !renderShader) {
			return;
		}
		// #region tick
		const group = swapState === 0 ? "group1" : "group2";
		computeShader.dispatch({ bindGroups: { 0: group } });
		renderShader.pass({ bindGroups: { 0: group } });
		swapState = swapState === 0 ? 1 : 0;
		generation += 1;
		// #endregion tick
	},
	onReset(): void {
		handleReset();
	},
	onCleanup(): void {
		cleanup();
	},
	getMetrics(): ExampleMetric[] {
		return [
			{ label: "Grid", value: "1920 × 1080 (2.07M cells)" },
			{ label: "Workgroups", value: "120 × 68 @ 16×16" },
			{ label: "Species", value: "9" },
		];
	},
});
