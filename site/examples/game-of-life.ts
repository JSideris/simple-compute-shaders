import { ComputeShader, RenderShader2d, Shader, StorageBuffer } from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const GRID_SIZE = 1024;
const CELL_COUNT = GRID_SIZE * GRID_SIZE;
const WORKGROUP = 16;
const WORKGROUP_SIZE: [number, number, number] = [WORKGROUP, WORKGROUP, 1];
const WORKGROUP_COUNT: [number, number] = [64, 64];

const GLIDER_PATTERN: ReadonlyArray<readonly [number, number]> = [
	[1, 0],
	[2, 1],
	[0, 2],
	[1, 2],
	[2, 2],
];

const R_PENTOMINO_PATTERN: ReadonlyArray<readonly [number, number]> = [
	[1, 0],
	[2, 0],
	[0, 1],
	[1, 1],
	[1, 2],
];

function stampPattern(
	grid: Uint32Array,
	originX: number,
	originY: number,
	cells: ReadonlyArray<readonly [number, number]>,
): void {
	for (const [dx, dy] of cells) {
		const x = ((originX + dx) % GRID_SIZE + GRID_SIZE) % GRID_SIZE;
		const y = ((originY + dy) % GRID_SIZE + GRID_SIZE) % GRID_SIZE;
		grid[y * GRID_SIZE + x] = 1;
	}
}

function createSeedGrid(): Uint32Array {
	const grid = new Uint32Array(CELL_COUNT);
	for (let i = 0; i < CELL_COUNT; i++) {
		grid[i] = Math.random() < 0.28 ? 1 : 0;
	}

	// Stamp glider and R-pentomino clusters using wrapped coordinates
	const clusters: ReadonlyArray<readonly [number, number]> = [
		[192, 192],
		[512, 320],
		[768, 512],
		[320, 768],
		[704, 256],
	];
	for (let i = 0; i < clusters.length; i++) {
		const [cx, cy] = clusters[i];
		stampPattern(grid, cx, cy, i % 2 === 0 ? R_PENTOMINO_PATTERN : GLIDER_PATTERN);
	}

	return grid;
}

const GOL_COMPUTE_WGSL = /* wgsl */ `
const GRID_SIZE: u32 = 1024u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) globalID: vec3<u32>) {
	let x = globalID.x;
	let y = globalID.y;
	if (x >= GRID_SIZE || y >= GRID_SIZE) {
		return;
	}

	let idx = y * GRID_SIZE + x;
	let cellValue = currentState[idx];

	var liveNeighbors: u32 = 0u;
	for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
		for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
			if (dx == 0 && dy == 0) {
				continue;
			}
			let nx = u32((i32(x) + dx + i32(GRID_SIZE)) % i32(GRID_SIZE));
			let ny = u32((i32(y) + dy + i32(GRID_SIZE)) % i32(GRID_SIZE));
			liveNeighbors = liveNeighbors + min(1u, currentState[ny * GRID_SIZE + nx]);
		}
	}

	var nextValue: u32 = 0u;
	if (cellValue == 1u) {
		if (liveNeighbors == 2u || liveNeighbors == 3u) {
			nextValue = 1u;
		}
	} else if (liveNeighbors == 3u) {
		nextValue = 1u;
	}

	nextState[idx] = nextValue;
}
`;

const GOL_RENDER_WGSL = /* wgsl */ `
const GRID_SIZE: u32 = 1024u;

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let gx = fragCoord.x * (f32(GRID_SIZE) / safeW);
	let gy = fragCoord.y * (f32(GRID_SIZE) / safeH);

	let x = min(u32(max(gx, 0.0)), GRID_SIZE - 1u);
	let y = min(u32(max(gy, 0.0)), GRID_SIZE - 1u);
	let alive = data[y * GRID_SIZE + x];

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	if (alive == 0u) {
		return vec4<f32>(bgDeep, 1.0);
	}

	let uv = vec2<f32>(f32(x) / f32(GRID_SIZE), f32(y) / f32(GRID_SIZE));
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let steel = vec3<f32>(0.541, 0.706, 0.847);
	let cellColor = mix(mint, steel, clamp(0.25 + 0.55 * uv.y, 0.0, 1.0));
	return vec4<f32>(cellColor, 1.0);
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
	bufferB.write(new Uint32Array(CELL_COUNT));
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

export const gameOfLifeExample = new Example({
	key: "game-of-life",
	name: "Game of Life",
	canvasAriaLabel:
		"Conway's Game of Life 1024 by 1024 WebGPU cellular automaton; click canvas to re-seed",
	description: [
		"Conway's Game of Life running on a `1024 × 1024` (`1,048,576`-cell) toroidal grid with double-buffered [`StorageBuffer`](./documentation.html#buffers) ping-ponging.",
		"",
		"Named `bindingLayouts` (`group1` and `group2`) swap `currentState` and `nextState` across [`ComputeShader`](./documentation.html#compute-shaders) dispatches without recreating pipelines, while `RenderShader2d` samples the newly written generation via `\"read-only-storage\"`. Click the canvas or use **Reset** to re-seed.",
	].join("\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			bufferA = new StorageBuffer({
				dataType: "array<u32>",
				size: CELL_COUNT,
				canCopyDst: true,
				initialValue: createSeedGrid(),
			});

			bufferB = new StorageBuffer({
				dataType: "array<u32>",
				size: CELL_COUNT,
				canCopyDst: true,
			});

			computeShader = new ComputeShader({
				label: "showcase-gol-compute",
				code: GOL_COMPUTE_WGSL,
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
				label: "showcase-gol-render",
				canvas,
				code: GOL_RENDER_WGSL,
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
			{ label: "Grid", value: "1024 × 1024 (1.05M cells)" },
			{ label: "Workgroups", value: "64 × 64 @ 16×16" },
			{ label: "Generation", value: generation.toLocaleString() },
		];
	},
});
