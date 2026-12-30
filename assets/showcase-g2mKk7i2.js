import"./shell-DB_GN1pr.js";import{r as Jn,h as et}from"./markdown-CmkjFw5a.js";import{S as z,U as On,R as Z,a as N,C as he,d as Oe,c as Mn,b as nt,g as tt,i as at,p as rt,e as it}from"./webgpu-guard-D2_nXnGV.js";import{P as ot,s as lt}from"./shader-command-batch-C1L3bIBw.js";const st=`import {
	ComputeShader,
	RenderShader2d,
	Shader,
	StorageBuffer,
	submitPasses,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const FIELD_W = 512;
const FIELD_H = 288;
const FIELD_SIZE = FIELD_W * FIELD_H;
const WORKGROUP_SIZE: [number, number, number] = [16, 16, 1];
const WORKGROUP_COUNT: [number, number] = [32, 18];

const CHAIN_COMPUTE_WGSL = /* wgsl */ \`
const FIELD_W: u32 = 512u;
const FIELD_H: u32 = 288u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= FIELD_W || y >= FIELD_H) {
		return;
	}

	let aspect = f32(FIELD_W) / f32(FIELD_H);
	let uv = vec2<f32>(f32(x) / f32(FIELD_W - 1u), f32(y) / f32(FIELD_H - 1u));
	let p = vec2<f32>((uv.x - 0.5) * 2.0 * aspect, (uv.y - 0.5) * 2.0);

	let drift = time * 0.65 + f32(execution_count) * 0.0025;
	let s0 = vec2<f32>(sin(drift * 0.8) * 0.95, cos(drift * 0.6) * 0.45);
	let s1 = vec2<f32>(cos(drift * 0.7 + 2.1) * 0.85, sin(drift * 0.9 + 1.1) * 0.50);
	let s2 = vec2<f32>(sin(drift * 0.5 + 4.2) * 0.55, cos(drift * 0.85 + 3.0) * 0.58);

	let d0 = length(p - s0);
	let d1 = length(p - s1);
	let d2 = length(p - s2);

	let w0 = sin(d0 * 18.0 - time * 3.4) / (1.0 + d0 * 1.4);
	let w1 = sin(d1 * 15.0 - time * 2.8 + 1.0) / (1.0 + d1 * 1.4);
	let w2 = sin(d2 * 21.0 - time * 3.9 + 2.2) / (1.0 + d2 * 1.5);

	field[y * FIELD_W + x] = (w0 + w1 + w2) * 0.58;
}
\`;

const CHAIN_RENDER_WGSL = /* wgsl */ \`
const FIELD_W: u32 = 512u;
const FIELD_H: u32 = 288u;

fn sampleField(ix: u32, iy: u32) -> f32 {
	let cx = min(ix, FIELD_W - 1u);
	let cy = min(iy, FIELD_H - 1u);
	return field[cy * FIELD_W + cx];
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let fx = clamp(fragCoord.x / safeW, 0.0, 1.0) * f32(FIELD_W - 1u);
	let fy = clamp(fragCoord.y / safeH, 0.0, 1.0) * f32(FIELD_H - 1u);

	let x0 = u32(floor(fx));
	let y0 = u32(floor(fy));
	let x1 = min(x0 + 1u, FIELD_W - 1u);
	let y1 = min(y0 + 1u, FIELD_H - 1u);
	let tx = fx - f32(x0);
	let ty = fy - f32(y0);

	let v00 = sampleField(x0, y0);
	let v10 = sampleField(x1, y0);
	let v01 = sampleField(x0, y1);
	let v11 = sampleField(x1, y1);
	let value = mix(mix(v00, v10, tx), mix(v01, v11, tx), ty);

	let positive = clamp(value, 0.0, 1.0);
	let negative = clamp(-value, 0.0, 1.0);
	let iso = smoothstep(0.085, 0.015, abs(fract(value * 5.0 + 0.5) - 0.5));
	let peak = smoothstep(0.55, 1.05, abs(value));

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.460, 0.660);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.880, 0.992, 0.945);

	var color = mix(bgDeep, steel, negative * 0.72 + positive * 0.20);
	color = mix(color, mint, positive * 0.78);
	color = mix(color, highlight, clamp(iso * 0.42 + peak * 0.48, 0.0, 1.0));
	return vec4<f32>(color, 1.0);
}
\`;
// #endregion setup

let fieldBuffer: StorageBuffer | null = null;
let computeShader: ComputeShader | null = null;
let renderShader: RenderShader2d | null = null;

function cleanup(): void {
	if (renderShader) {
		renderShader.dispose();
		renderShader = null;
	}
	if (computeShader) {
		computeShader.dispose();
		computeShader = null;
	}
	if (fieldBuffer) {
		fieldBuffer.dispose();
		fieldBuffer = null;
	}
}

export const computeToRenderExample = new Example({
	key: "compute-to-render",
	name: "Compute-to-Render Chain",
	canvasAriaLabel:
		"Zero-copy WebGPU compute-to-render wave interference field chained in one submitPasses call",
	description: [
		"Chains a [\`ComputeShader\`](./documentation.html#compute-shaders) and [\`RenderShader2d\`](./documentation.html#render-shaders-2d) inside a single \`GPUCommandEncoder\` submission via [\`submitPasses()\`](./documentation.html#offscreen-chaining) with zero CPU readback.",
		"",
		"After awaiting \`Promise.all([computeShader.ready, renderShader.ready])\`, the compute pass writes a \`512 × 288\` \`array<f32>\` wave-interference scalar field into a shared [\`StorageBuffer\`](./documentation.html#buffers) (\`\\"storage\\"\`), and the fragment pass immediately samples that same buffer (\`\\"read-only-storage\\"\`) with bilinear filtering and contour isolines.",
	].join("\\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			fieldBuffer = new StorageBuffer({
				dataType: "array<f32>",
				size: FIELD_SIZE,
			});

			computeShader = new ComputeShader({
				label: "showcase-chain-compute",
				code: CHAIN_COMPUTE_WGSL,
				workgroupCount: WORKGROUP_COUNT,
				workgroupSize: WORKGROUP_SIZE,
				bindingLayouts: [
					{
						default: [
							{ type: "storage", name: "field", binding: fieldBuffer },
						],
					},
				],
			});

			renderShader = new RenderShader2d({
				label: "showcase-chain-render",
				canvas,
				code: CHAIN_RENDER_WGSL,
				bindingLayouts: [
					{
						default: [
							{ type: "read-only-storage", name: "field", binding: fieldBuffer },
						],
					},
				],
			});

			await Promise.all([computeShader.ready, renderShader.ready]);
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
		const compute = computeShader;
		const render = renderShader;
		// #region tick
		submitPasses((encoder) => {
			compute.encodePass(encoder);
			render.encodePass(encoder);
		});
		// #endregion tick
	},
	onCleanup(): void {
		cleanup();
	},
	getMetrics(): ExampleMetric[] {
		return [
			{ label: "Field", value: "512 × 288 f32" },
			{ label: "Workgroups", value: "32 × 18 @ 16×16" },
			{ label: "Queue submits", value: "1 / frame (zero CPU copy)" },
		];
	},
});
`,ct=`import { ComputeShader, RenderShader2d, Shader, StorageBuffer } from "simple-compute-shaders";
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

const GOL_COMPUTE_WGSL = /* wgsl */ \`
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
\`;

const GOL_RENDER_WGSL = /* wgsl */ \`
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
\`;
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
		"Conway's Game of Life running on a \`1024 × 1024\` (\`1,048,576\`-cell) toroidal grid with double-buffered [\`StorageBuffer\`](./documentation.html#buffers) ping-ponging.",
		"",
		"Named \`bindingLayouts\` (\`group1\` and \`group2\`) swap \`currentState\` and \`nextState\` across [\`ComputeShader\`](./documentation.html#compute-shaders) dispatches without recreating pipelines, while \`RenderShader2d\` samples the newly written generation via \`\\"read-only-storage\\"\`. Click the canvas or use **Reset** to re-seed.",
	].join("\\n"),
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
`,dt=`import { RenderShader2d, Shader, UniformBuffer } from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const HELLO_TRIANGLE_WGSL = /* wgsl */ \`
fn isPointInTriangle(
	p: vec2<f32>,
	v0: vec2<f32>,
	v1: vec2<f32>,
	v2: vec2<f32>,
) -> bool {
	let dX = p.x - v2.x;
	let dY = p.y - v2.y;
	let dX21 = v2.x - v1.x;
	let dY12 = v1.y - v2.y;
	let denom = dY12 * (v0.x - v2.x) + dX21 * (v0.y - v2.y);
	let s = dY12 * dX + dX21 * dY;
	let t = (v2.y - v0.y) * dX + (v0.x - v2.x) * dY;

	if (denom < 0.0) {
		return s <= 0.0 && t <= 0.0 && s + t >= denom;
	}
	return s >= 0.0 && t >= 0.0 && s + t <= denom;
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let w = max(canvas_width, 1.0);
	let h = max(canvas_height, 1.0);
	let center = vec2<f32>(0.5 * w, 0.5 * h);
	let pulse = 1.0 + 0.04 * sin(time * 1.4 + f32(execution_count) * 0.008);
	let radius = min(w, h) * 0.34 * pulse;
	let angle = sin(time * 0.55) * 0.14;
	let c = cos(angle);
	let s = sin(angle);

	let b0 = vec2<f32>(0.0, -radius);
	let b1 = vec2<f32>(radius * 0.8660254, radius * 0.5);
	let b2 = vec2<f32>(-radius * 0.8660254, radius * 0.5);

	let v0 = center + vec2<f32>(b0.x * c - b0.y * s, b0.x * s + b0.y * c);
	let v1 = center + vec2<f32>(b1.x * c - b1.y * s, b1.x * s + b1.y * c);
	let v2 = center + vec2<f32>(b2.x * c - b2.y * s, b2.x * s + b2.y * c);

	let p = fragCoord.xy;
	if (isPointInTriangle(p, v0, v1, v2)) {
		return color;
	}

	// Subtle graphite coordinate grid outside the triangle
	let cellSize = max(floor(min(w, h) / 14.0), 16.0);
	let gx = abs(fract(p.x / cellSize + 0.5) - 0.5) * cellSize;
	let gy = abs(fract(p.y / cellSize + 0.5) - 0.5) * cellSize;
	let minorLine = select(0.0, 1.0, min(gx, gy) < 1.0);

	let axisDist = min(abs(p.x - center.x), abs(p.y - center.y));
	let majorAxis = select(0.0, 1.0, axisDist < 1.0);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let gridMinor = vec3<f32>(0.078, 0.102, 0.133);
	let gridMajor = vec3<f32>(0.125, 0.165, 0.212);

	let bg = mix(mix(bgDeep, gridMinor, minorLine), gridMajor, majorAxis * 0.75);
	return vec4<f32>(bg, 1.0);
}
\`;
// #endregion setup

let colorBuffer: UniformBuffer | null = null;
let renderShader: RenderShader2d | null = null;
let elapsed = 0;
let framesRendered = 0;

function cleanup(): void {
	if (renderShader) {
		renderShader.dispose();
		renderShader = null;
	}
	if (colorBuffer) {
		colorBuffer.dispose();
		colorBuffer = null;
	}
	elapsed = 0;
	framesRendered = 0;
}

export const helloTriangleExample = new Example({
	key: "hello-triangle",
	name: "Hello Triangle",
	canvasAriaLabel: "Animated Hello Triangle WebGPU fragment shader demo",
	description: [
		"A minimal fullscreen-quad fragment shader powered by [\`RenderShader2d\`](./documentation.html#render-shaders-2d) and a [\`UniformBuffer\`](./documentation.html#buffers).",
		"",
		"Each frame uploads an animated \`vec4<f32>\` color via \`colorBuffer.write(...)\` while the shader reads auto-injected \`time\`, \`execution_count\`, \`canvas_width\`, and \`canvas_height\` built-in uniforms to center and gently breathe the triangle over a graphite coordinate grid.",
	].join("\\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			colorBuffer = new UniformBuffer({
				dataType: "vec4<f32>",
				canCopyDst: true,
				initialValue: [0.22, 0.95, 0.64, 1.0],
			});

			renderShader = new RenderShader2d({
				label: "showcase-hello-triangle",
				canvas,
				code: HELLO_TRIANGLE_WGSL,
				bindingLayouts: [
					{
						default: [
							{
								type: "uniform",
								name: "color",
								binding: colorBuffer,
							},
						],
					},
				],
			});

			await renderShader.ready;
			// #endregion init
		} catch (error) {
			cleanup();
			throw error;
		}
	},
	onFrame(dt: number): void {
		if (!renderShader || !colorBuffer) {
			return;
		}
		// #region tick
		elapsed += dt;

		colorBuffer.write(
			new Float32Array([
				0.28 + 0.34 * (Math.sin(elapsed * 0.9) * 0.5 + 0.5),
				0.68 + 0.28 * (Math.sin(elapsed * 1.3 + 1.2) * 0.5 + 0.5),
				0.58 + 0.34 * (Math.sin(elapsed * 1.7 + 2.4) * 0.5 + 0.5),
				1.0,
			]),
		);

		renderShader.pass();
		framesRendered += 1;
		// #endregion tick
	},
	onCleanup(): void {
		cleanup();
	},
	getMetrics(): ExampleMetric[] {
		return [
			{ label: "Pipeline", value: "RenderShader2d" },
			{ label: "Built-ins", value: "time, execution_count, canvas_width/height" },
			{ label: "Frames", value: framesRendered.toLocaleString() },
		];
	},
});
`,ut=`import {
	RenderShader2d,
	Shader,
	ShaderSampler,
	ShaderTexture,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const OFFSCREEN_W = 800;
const OFFSCREEN_H = 450;

const SCENE_PASS_WGSL = /* wgsl */ \`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let aspect = 800.0 / 450.0;
	let p = vec2<f32>((fragPosition.x - 0.5) * 2.0 * aspect, (fragPosition.y - 0.5) * 2.0);

	let c1 = vec2<f32>(sin(time * 0.55) * 0.65, cos(time * 0.42) * 0.36);
	let c2 = vec2<f32>(cos(time * 0.48 + 1.4) * 0.60, sin(time * 0.63 + 0.7) * 0.38);

	let d1 = length(p - c1);
	let d2 = length(p - c2);
	let r = length(p);

	let rings1 = sin(d1 * 22.0 - time * 3.1);
	let rings2 = sin(d2 * 19.0 - time * 2.6);
	let interference = 0.5 * (rings1 + rings2);

	let contour = smoothstep(0.09, 0.015, abs(fract(interference * 1.5 + 0.5) - 0.5));
	let angle = atan2(p.y, p.x);
	let spokes = smoothstep(0.06, 0.01, abs(fract((angle / 6.2831853) * 12.0 + time * 0.04) - 0.5));
	let reticle = smoothstep(0.014, 0.003, abs(fract(r * 3.5 - time * 0.15) - 0.5));

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.460, 0.660);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let bright = vec3<f32>(0.840, 0.985, 0.935);

	let glow = smoothstep(-0.2, 0.95, interference);
	var color = mix(bgDeep, steel, glow * 0.55);
	color = mix(color, mint, contour * 0.85);
	color = mix(color, bright, clamp(reticle * 0.55 + spokes * 0.18, 0.0, 1.0));
	return vec4<f32>(color, 1.0);
}
\`;

const POST_PASS_WGSL = /* wgsl */ \`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
	let centered = uv - vec2<f32>(0.5, 0.5);
	let dist = length(centered);
	let chromaOffset = centered * (0.008 + 0.014 * dist);

	let r = textureSample(sceneTex, sceneSampler, uv + chromaOffset).r;
	let g = textureSample(sceneTex, sceneSampler, uv).g;
	let b = textureSample(sceneTex, sceneSampler, uv - chromaOffset).b;

	let scanline = 0.94 + 0.06 * sin(uv.y * 450.0 * 3.14159265);
	let vignette = smoothstep(0.95, 0.22, dist * 1.32);

	let color = vec3<f32>(r, g, b) * scanline * (0.38 + 0.62 * vignette);
	return vec4<f32>(color, 1.0);
}
\`;
// #endregion setup

let offscreenTarget: ShaderTexture | null = null;
let sampler: ShaderSampler | null = null;
let scenePass: RenderShader2d | null = null;
let postPass: RenderShader2d | null = null;

function cleanup(): void {
	if (postPass) {
		postPass.dispose();
		postPass = null;
	}
	if (scenePass) {
		scenePass.dispose();
		scenePass = null;
	}
	if (sampler) {
		sampler.dispose();
		sampler = null;
	}
	if (offscreenTarget) {
		offscreenTarget.dispose();
		offscreenTarget = null;
	}
}

export const offscreenPostExample = new Example({
	key: "offscreen-post",
	name: "Offscreen Post-Process",
	canvasAriaLabel:
		"Two-pass offscreen WebGPU render target and chromatic post-process demo",
	description: [
		"A two-pass post-processing pipeline rendering into an offscreen \`800 × 450\` \`rgba8unorm\` [\`ShaderTexture\`](./documentation.html#textures-samplers-ping-pong) (\`canRenderAttachment: true\`) before presenting to the canvas.",
		"",
		"Pass 1 (\`RenderShader2d({ target })\`) synthesizes animated interference rings and vector contours directly into \`offscreenTarget\` without binding a canvas, as covered in [Offscreen Chaining](./documentation.html#offscreen-chaining). Pass 2 samples \`sceneTex\` with a linear \`clamp-to-edge\` \`ShaderSampler\` to apply radial chromatic offset, fine scanlines, and a smooth vignette.",
	].join("\\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			offscreenTarget = new ShaderTexture({
				dataType: "texture_2d<f32>",
				width: OFFSCREEN_W,
				height: OFFSCREEN_H,
				format: "rgba8unorm",
				canRenderAttachment: true,
				label: "showcase-offscreen-color",
			});

			sampler = new ShaderSampler({
				magFilter: "linear",
				minFilter: "linear",
				addressModeU: "clamp-to-edge",
				addressModeV: "clamp-to-edge",
				label: "showcase-offscreen-sampler",
			});

			scenePass = new RenderShader2d({
				label: "showcase-offscreen-scene",
				code: SCENE_PASS_WGSL,
				target: offscreenTarget,
				bindingLayouts: [],
			});

			postPass = new RenderShader2d({
				label: "showcase-offscreen-post",
				canvas,
				code: POST_PASS_WGSL,
				bindingLayouts: [
					{
						default: [
							{ type: "var", name: "sceneTex", binding: offscreenTarget },
							{ type: "var", name: "sceneSampler", binding: sampler },
						],
					},
				],
			});

			await Promise.all([scenePass.ready, postPass.ready]);
			// #endregion init
		} catch (error) {
			cleanup();
			throw error;
		}
	},
	onFrame(): void {
		if (!scenePass || !postPass) {
			return;
		}
		// #region tick
		scenePass.pass();
		postPass.pass();
		// #endregion tick
	},
	onCleanup(): void {
		cleanup();
	},
	getMetrics(): ExampleMetric[] {
		return [
			{ label: "Offscreen target", value: "800 × 450 rgba8unorm" },
			{ label: "Passes", value: "2 RenderShader2d passes" },
			{ label: "Filter", value: "linear clamp-to-edge" },
		];
	},
});
`,ft=`import {
	ComputeShader,
	PingPongTexturePair,
	RenderShader2d,
	Shader,
	ShaderSampler,
	dispatchSize,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const TEX_SIZE = 256;
const SUBSTEPS_PER_FRAME = 8;
const WORKGROUP_SIZE: [number, number, number] = [16, 16, 1];

// Exact IEEE-754 binary16 encodings for rgba16float texel uploads
const HALF_ZERO = 0x0000; // 0.0
const HALF_QUARTER = 0x3400; // 0.25
const HALF_HALF = 0x3800; // 0.5
const HALF_ONE = 0x3c00; // 1.0

function stampPatch(
	data: Uint16Array,
	centerX: number,
	centerY: number,
	halfSize: number,
): void {
	for (let dy = -halfSize; dy <= halfSize; dy++) {
		const y = ((centerY + dy) % TEX_SIZE + TEX_SIZE) % TEX_SIZE;
		for (let dx = -halfSize; dx <= halfSize; dx++) {
			const x = ((centerX + dx) % TEX_SIZE + TEX_SIZE) % TEX_SIZE;
			const offset = (y * TEX_SIZE + x) * 4;
			data[offset] = HALF_HALF;
			data[offset + 1] = HALF_QUARTER;
			data[offset + 2] = HALF_ZERO;
			data[offset + 3] = HALF_ONE;
		}
	}
}

function createSeedData(): Uint16Array {
	const data = new Uint16Array(TEX_SIZE * TEX_SIZE * 4);
	for (let i = 0; i < TEX_SIZE * TEX_SIZE; i++) {
		const offset = i * 4;
		data[offset] = HALF_ONE;
		data[offset + 1] = HALF_ZERO;
		data[offset + 2] = HALF_ZERO;
		data[offset + 3] = HALF_ONE;
	}

	// Central square plus lightly jittered satellite patches
	stampPatch(data, TEX_SIZE / 2, TEX_SIZE / 2, 10);

	const satellites: ReadonlyArray<readonly [number, number, number]> = [
		[64, 72, 6],
		[192, 84, 5],
		[80, 188, 6],
		[184, 180, 5],
		[128, 44, 4],
		[212, 132, 4],
	];
	for (const [cx, cy, radius] of satellites) {
		const jx = Math.round((Math.random() - 0.5) * 14);
		const jy = Math.round((Math.random() - 0.5) * 14);
		stampPatch(data, cx + jx, cy + jy, radius);
	}

	return data;
}

const RD_COMPUTE_WGSL = /* wgsl */ \`
const TEX_SIZE: u32 = 256u;
const DU: f32 = 0.16;
const DV: f32 = 0.08;
const FEED: f32 = 0.037;
const KILL: f32 = 0.060;
const DT: f32 = 1.0;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
	if (gid.x >= TEX_SIZE || gid.y >= TEX_SIZE) {
		return;
	}

	let texel = 1.0 / f32(TEX_SIZE);
	let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * texel;

	let center = textureSampleLevel(srcTex, fieldSampler, uv, 0.0).xy;
	let n = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(0.0, -texel), 0.0).xy;
	let s = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(0.0, texel), 0.0).xy;
	let e = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, 0.0), 0.0).xy;
	let w = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, 0.0), 0.0).xy;

	let ne = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, -texel), 0.0).xy;
	let nw = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, -texel), 0.0).xy;
	let se = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, texel), 0.0).xy;
	let sw = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, texel), 0.0).xy;

	let lap = (n + s + e + w) * 0.2 + (ne + nw + se + sw) * 0.05 - center;

	let u = center.x;
	let v = center.y;
	let reaction = u * v * v;
	let nextU = clamp(u + (DU * lap.x - reaction + FEED * (1.0 - u)) * DT, 0.0, 1.0);
	let nextV = clamp(v + (DV * lap.y + reaction - (FEED + KILL) * v) * DT, 0.0, 1.0);

	textureStore(dstTex, vec2<i32>(gid.xy), vec4<f32>(nextU, nextV, 0.0, 1.0));
}
\`;

const RD_RENDER_WGSL = /* wgsl */ \`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
	let state = textureSample(fieldTex, fieldSampler, uv);
	let v = clamp(state.y, 0.0, 1.0);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.435, 0.620);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.880, 0.992, 0.945);

	var color = mix(bgDeep, steel, smoothstep(0.04, 0.20, v));
	color = mix(color, mint, smoothstep(0.18, 0.34, v));
	color = mix(color, highlight, smoothstep(0.32, 0.48, v));
	return vec4<f32>(color, 1.0);
}
\`;
// #endregion setup

let pair: PingPongTexturePair | null = null;
let sampler: ShaderSampler | null = null;
let simShader: ComputeShader | null = null;
let renderShader: RenderShader2d | null = null;
let boundCanvas: HTMLCanvasElement | null = null;

function handleReset(): void {
	if (!pair) {
		return;
	}
	pair.read.write(createSeedData());
	renderShader?.setBinding("fieldTex", pair.read);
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
	if (simShader) {
		simShader.dispose();
		simShader = null;
	}
	if (sampler) {
		sampler.dispose();
		sampler = null;
	}
	if (pair) {
		pair.dispose();
		pair = null;
	}
}

export const reactionDiffusionExample = new Example({
	key: "reaction-diffusion",
	name: "Reaction-Diffusion (Ping-Pong)",
	canvasAriaLabel:
		"Gray-Scott reaction-diffusion 256 by 256 WebGPU texture ping-pong simulation; click canvas to re-seed",
	description: [
		"Gray-Scott reaction-diffusion running on a \`256 × 256\` \`rgba16float\` [\`PingPongTexturePair\`](./documentation.html#textures-samplers-ping-pong) with a repeating linear \`ShaderSampler\`.",
		"",
		"Each frame advances \`8\` compute substeps using \`pair.swapAndBind(simShader, \\"srcTex\\", \\"dstTex\\")\` to alternate sampled and write-only storage slots without recreating pipelines, then updates [\`RenderShader2d\`](./documentation.html#render-shaders-2d) via \`renderShader.setBinding(\\"fieldTex\\", pair.read)\`. Click the canvas or use **Reset** to re-seed.",
	].join("\\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			pair = new PingPongTexturePair({
				format: "rgba16float",
				width: TEX_SIZE,
				height: TEX_SIZE,
				canCopyDst: true,
				label: "showcase-rd-pair",
			});
			pair.read.write(createSeedData());

			sampler = new ShaderSampler({
				magFilter: "linear",
				minFilter: "linear",
				addressModeU: "repeat",
				addressModeV: "repeat",
				label: "showcase-rd-sampler",
			});

			simShader = new ComputeShader({
				label: "showcase-rd-compute",
				code: RD_COMPUTE_WGSL,
				workgroupCount: dispatchSize([TEX_SIZE, TEX_SIZE], [16, 16]),
				workgroupSize: WORKGROUP_SIZE,
				bindingLayouts: [
					{
						default: [
							{ type: "var", name: "srcTex", binding: pair.read },
							{ type: "var", name: "fieldSampler", binding: sampler },
							{ type: "write-only-texture", name: "dstTex", binding: pair.write },
						],
					},
				],
			});

			renderShader = new RenderShader2d({
				label: "showcase-rd-render",
				canvas,
				code: RD_RENDER_WGSL,
				bindingLayouts: [
					{
						default: [
							{ type: "var", name: "fieldTex", binding: pair.read },
							{ type: "var", name: "fieldSampler", binding: sampler },
						],
					},
				],
			});

			await Promise.all([simShader.ready, renderShader.ready]);

			canvas.addEventListener("click", handleReset);
			boundCanvas = canvas;
			// #endregion init
		} catch (error) {
			cleanup();
			throw error;
		}
	},
	onFrame(): void {
		if (!simShader || !renderShader || !pair) {
			return;
		}
		// #region tick
		for (let i = 0; i < SUBSTEPS_PER_FRAME; i++) {
			simShader.dispatchFor(TEX_SIZE, TEX_SIZE);
			pair.swapAndBind(simShader, "srcTex", "dstTex");
		}
		renderShader.setBinding("fieldTex", pair.read);
		renderShader.pass();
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
			{ label: "Texture", value: "256 × 256 rgba16float" },
			{ label: "Substeps / frame", value: "8" },
			{ label: "Swap", value: "PingPongTexturePair.swapAndBind" },
		];
	},
});
`,pt=`import {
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

const RPS_COMPUTE_WGSL = /* wgsl */ \`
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
\`;

const RPS_RENDER_WGSL = /* wgsl */ \`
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
\`;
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
		"A full-HD \`1920 × 1080\` (\`2,073,600\`-cell) 9-species cyclic cellular automaton computed every frame via [\`ComputeShader\`](./documentation.html#compute-shaders) and displayed with [\`RenderShader2d\`](./documentation.html#render-shaders-2d).",
		"",
		"Species \`t\` beats \`current\` whenever \`(t + 9 - current) % 9\` is in \`{1..4}\`, transforming a cell when at least \`3\` beating neighbors surround it. Workgroup counts are derived via \`dispatchSize([1920, 1080], [16, 16])\` (\`120 × 68\`), and named bind groups (\`group1\` / \`group2\`) ping-pong the two state buffers. Click the canvas or use **Reset** to re-seed.",
	].join("\\n"),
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
`,mt=`import {
	ComputeShader,
	RenderShader2d,
	Shader,
	StorageBuffer,
	UniformBuffer,
	dispatchSize,
	type StructField,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const PARTICLE_COUNT = 16_384;
const FIELD_W = 256;
const FIELD_H = 256;
const FIELD_CELLS = FIELD_W * FIELD_H;
const PARTICLE_WG = 64;
const FIELD_WG = 16;

const PARTICLE_FIELDS: StructField[] = [
	{ name: "position", dataType: "vec2<f32>" },
	{ name: "velocity", dataType: "vec2<f32>" },
];

function createParticleSeed(): Float32Array {
	const data = new Float32Array(PARTICLE_COUNT * 4);
	for (let i = 0; i < PARTICLE_COUNT; i++) {
		const angle = (i / PARTICLE_COUNT) * Math.PI * 2 * 13 + Math.random() * 0.4;
		const radius = 0.08 + Math.sqrt(Math.random()) * 0.84;
		const x = Math.cos(angle) * radius;
		const y = Math.sin(angle) * radius;
		const speed = 0.18 + Math.random() * 0.24;
		const vx = -Math.sin(angle) * speed;
		const vy = Math.cos(angle) * speed;

		const base = i * 4;
		data[base] = x;
		data[base + 1] = y;
		data[base + 2] = vx;
		data[base + 3] = vy;
	}
	return data;
}

const INTEGRATE_WGSL = /* wgsl */ \`
struct Particle {
	position: vec2<f32>,
	velocity: vec2<f32>,
}

const PARTICLE_COUNT: u32 = 16384u;
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let idx = id.x;
	if (idx >= PARTICLE_COUNT) {
		return;
	}

	var p = particles[idx];
	let phase = time * 0.45;
	let px = p.position.x * 2.6;
	let py = p.position.y * 2.6;

	let swirl = vec2<f32>(
		sin(py + phase) - cos(px * 0.85 - phase * 0.7) * 0.65,
		cos(px - phase * 0.8) + sin(py * 0.85 + phase * 0.6) * 0.65,
	);
	let orbital = vec2<f32>(-p.position.y, p.position.x) * 0.55;
	let accel = (swirl + orbital) * 0.85;

	var vel = p.velocity * 0.94 + accel * dt;
	let speed = length(vel);
	if (speed > 1.4) {
		vel = (vel / speed) * 1.4;
	}

	var pos = p.position + vel * dt;
	pos = pos - 2.0 * floor((pos + vec2<f32>(1.0, 1.0)) * 0.5);

	p.position = pos;
	p.velocity = vel;
	particles[idx] = p;

	let uv = (pos + vec2<f32>(1.0, 1.0)) * 0.5;
	let gx = min(u32(max(uv.x * f32(FIELD_W), 0.0)), FIELD_W - 1u);
	let gy = min(u32(max((1.0 - uv.y) * f32(FIELD_H), 0.0)), FIELD_H - 1u);
	atomicAdd(&densityAtomic[gy * FIELD_W + gx], 1u);
}
\`;

const RESOLVE_WGSL = /* wgsl */ \`
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= FIELD_W || y >= FIELD_H) {
		return;
	}

	let idx = y * FIELD_W + x;
	let hits = atomicExchange(&densityAtomic[idx], 0u);
	densityField[idx] = min(densityField[idx] * 0.88 + f32(hits) * 0.35, 16.0);
}
\`;

const RENDER_FIELD_WGSL = /* wgsl */ \`
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

fn sampleBin(ix: u32, iy: u32) -> f32 {
	let cx = min(ix, FIELD_W - 1u);
	let cy = min(iy, FIELD_H - 1u);
	return densityField[cy * FIELD_W + cx];
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let fx = clamp(fragCoord.x / safeW, 0.0, 1.0) * f32(FIELD_W - 1u);
	let fy = clamp(fragCoord.y / safeH, 0.0, 1.0) * f32(FIELD_H - 1u);

	let x0 = u32(floor(fx));
	let y0 = u32(floor(fy));
	let x1 = min(x0 + 1u, FIELD_W - 1u);
	let y1 = min(y0 + 1u, FIELD_H - 1u);
	let tx = fx - f32(x0);
	let ty = fy - f32(y0);

	let v00 = sampleBin(x0, y0);
	let v10 = sampleBin(x1, y0);
	let v01 = sampleBin(x0, y1);
	let v11 = sampleBin(x1, y1);
	let density = mix(mix(v00, v10, tx), mix(v01, v11, tx), ty);

	let energy = 1.0 - exp(-density * 0.85);
	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.282, 0.494, 0.686);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.855, 0.988, 0.933);

	var color = mix(bgDeep, steel, smoothstep(0.02, 0.45, energy));
	color = mix(color, mint, smoothstep(0.32, 0.82, energy));
	color = mix(color, highlight, smoothstep(0.78, 0.99, energy));
	return vec4<f32>(color, 1.0);
}
\`;
// #endregion setup

let particlesBuffer: StorageBuffer | null = null;
let dtBuffer: UniformBuffer | null = null;
let densityAtomic: StorageBuffer | null = null;
let densityField: StorageBuffer | null = null;
let integrateShader: ComputeShader | null = null;
let resolveShader: ComputeShader | null = null;
let renderShader: RenderShader2d | null = null;

function cleanup(): void {
	if (renderShader) {
		renderShader.dispose();
		renderShader = null;
	}
	if (resolveShader) {
		resolveShader.dispose();
		resolveShader = null;
	}
	if (integrateShader) {
		integrateShader.dispose();
		integrateShader = null;
	}
	if (densityField) {
		densityField.dispose();
		densityField = null;
	}
	if (densityAtomic) {
		densityAtomic.dispose();
		densityAtomic = null;
	}
	if (dtBuffer) {
		dtBuffer.dispose();
		dtBuffer = null;
	}
	if (particlesBuffer) {
		particlesBuffer.dispose();
		particlesBuffer = null;
	}
}

export const vectorParticlesExample = new Example({
	key: "vector-particles",
	name: "Vector Particles",
	canvasAriaLabel:
		"16,384 GPU vector particles integrated via AoS struct StorageBuffer and rendered as a density field",
	description: [
		"Integrates \`16,384\` GPU particles stored in an AoS \`struct Particle\` [\`StorageBuffer\`](./documentation.html#buffers) (\`position: vec2<f32>\`, \`velocity: vec2<f32>\`) using [\`ComputeShader.dispatchFor()\`](./documentation.html#compute-shaders).",
		"",
		"The integration pass advances particles through a curl/swirl vector field and splats counts into an \`array<atomic<u32>>\` bin buffer. A second compute pass atomically clears each bin via \`atomicExchange\` and blends exponential trails into a plain \`array<f32>\` field, which [\`RenderShader2d\`](./documentation.html#render-shaders-2d) visualizes fullscreen with bilinear filtering.",
	].join("\\n"),
	async onInit(canvas: HTMLCanvasElement): Promise<void> {
		cleanup();
		try {
			// #region init
			await Shader.initialize();

			particlesBuffer = new StorageBuffer({
				dataType: "struct",
				structName: "Particle",
				size: PARTICLE_COUNT,
				fields: PARTICLE_FIELDS,
				initialValue: createParticleSeed(),
				canCopyDst: true,
			});

			dtBuffer = new UniformBuffer({
				dataType: "f32",
				canCopyDst: true,
				initialValue: [1 / 60],
			});

			densityAtomic = new StorageBuffer({
				dataType: "array<atomic<u32>>",
				size: FIELD_CELLS,
			});

			densityField = new StorageBuffer({
				dataType: "array<f32>",
				size: FIELD_CELLS,
				canCopyDst: true,
			});

			integrateShader = new ComputeShader({
				label: "showcase-particles-integrate",
				code: INTEGRATE_WGSL,
				workgroupCount: dispatchSize(PARTICLE_COUNT, PARTICLE_WG),
				workgroupSize: [PARTICLE_WG, 1, 1],
				bindingLayouts: [
					{
						default: [
							{ type: "storage", name: "particles", binding: particlesBuffer },
							{ type: "uniform", name: "dt", binding: dtBuffer },
							{ type: "storage", name: "densityAtomic", binding: densityAtomic },
						],
					},
				],
			});

			resolveShader = new ComputeShader({
				label: "showcase-particles-resolve",
				code: RESOLVE_WGSL,
				workgroupCount: dispatchSize([FIELD_W, FIELD_H], [FIELD_WG, FIELD_WG]),
				workgroupSize: [FIELD_WG, FIELD_WG, 1],
				bindingLayouts: [
					{
						default: [
							{ type: "storage", name: "densityAtomic", binding: densityAtomic },
							{ type: "storage", name: "densityField", binding: densityField },
						],
					},
				],
			});

			renderShader = new RenderShader2d({
				label: "showcase-particles-render",
				canvas,
				code: RENDER_FIELD_WGSL,
				bindingLayouts: [
					{
						default: [
							{ type: "read-only-storage", name: "densityField", binding: densityField },
						],
					},
				],
			});

			await Promise.all([
				integrateShader.ready,
				resolveShader.ready,
				renderShader.ready,
			]);
			// #endregion init
		} catch (error) {
			cleanup();
			throw error;
		}
	},
	onFrame(dt: number): void {
		if (!integrateShader || !resolveShader || !renderShader || !dtBuffer) {
			return;
		}
		// #region tick
		dtBuffer.write(new Float32Array([Math.min(Math.max(dt, 0.004), 0.033)]));
		integrateShader.dispatchFor(PARTICLE_COUNT);
		resolveShader.dispatchFor(FIELD_W, FIELD_H);
		renderShader.pass();
		// #endregion tick
	},
	onReset(): void {
		if (!particlesBuffer || !densityField) {
			return;
		}
		particlesBuffer.write(createParticleSeed());
		densityField.write(new Float32Array(FIELD_CELLS));
	},
	onCleanup(): void {
		cleanup();
	},
	getMetrics(): ExampleMetric[] {
		return [
			{ label: "Particles", value: "16,384 AoS structs" },
			{ label: "Dispatch", value: "dispatchFor(16384) → 256 WGs @ 64" },
			{ label: "Density field", value: "256 × 256" },
		];
	},
});
`;class le{constructor(t){this.name=t.name,this.key=t.key,this.description=t.description,this.onInit=t.onInit,this.onFrame=t.onFrame,this.onCleanup=t.onCleanup,this.getMetrics=t.getMetrics,this.onReset=t.onReset,this.canvasAriaLabel=t.canvasAriaLabel}}const gt=/^\s*\/\/\s*#region\s+(setup|init|tick)\b.*$/i,ht=/^\s*\/\/\s*#endregion(?:\s+(setup|init|tick)\b.*|\s*)$/i;function vt(e){let t=null;for(const a of e){if(!/\S/.test(a))continue;const i=a.match(/^[ \t]*/)?.[0]??"";if(t===null)t=i;else{let o=0;const c=Math.min(t.length,i.length);for(;o<c&&t.charCodeAt(o)===i.charCodeAt(o);)o+=1;t=t.slice(0,o)}if(t.length===0)break}return t??""}function yt(e){let t=0,a=e.length;for(;t<a&&!/\S/.test(e[t]);)t+=1;for(;a>t&&!/\S/.test(e[a-1]);)a-=1;if(t>=a)return"";const i=e.slice(t,a),o=vt(i);return i.map(c=>/\S/.test(c)?o.length>0&&c.startsWith(o)?c.slice(o.length):c:"").join(`
`)}function xt(e){const t={setup:[],init:[],tick:[]};if(!e)return{setup:"",init:"",tick:""};const a=e.replace(/\r\n?/g,`
`).split(`
`);let i=null,o=[];const c=()=>{if(i===null)return;const l=yt(o);l.length>0&&t[i].push(l),o=[],i=null};for(const l of a){const u=l.match(gt);if(u){c(),i=u[1].toLowerCase();continue}const f=l.match(ht);if(f){if(i!==null){const g=f[1]?.toLowerCase();(!g||g===i)&&c()}continue}i!==null&&o.push(l)}return c(),{setup:t.setup.join(`

`),init:t.init.join(`

`),tick:t.tick.join(`

`)}}const St=`
fn isPointInTriangle(
	p: vec2<f32>,
	v0: vec2<f32>,
	v1: vec2<f32>,
	v2: vec2<f32>,
) -> bool {
	let dX = p.x - v2.x;
	let dY = p.y - v2.y;
	let dX21 = v2.x - v1.x;
	let dY12 = v1.y - v2.y;
	let denom = dY12 * (v0.x - v2.x) + dX21 * (v0.y - v2.y);
	let s = dY12 * dX + dX21 * dY;
	let t = (v2.y - v0.y) * dX + (v0.x - v2.x) * dY;

	if (denom < 0.0) {
		return s <= 0.0 && t <= 0.0 && s + t >= denom;
	}
	return s >= 0.0 && t >= 0.0 && s + t <= denom;
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let w = max(canvas_width, 1.0);
	let h = max(canvas_height, 1.0);
	let center = vec2<f32>(0.5 * w, 0.5 * h);
	let pulse = 1.0 + 0.04 * sin(time * 1.4 + f32(execution_count) * 0.008);
	let radius = min(w, h) * 0.34 * pulse;
	let angle = sin(time * 0.55) * 0.14;
	let c = cos(angle);
	let s = sin(angle);

	let b0 = vec2<f32>(0.0, -radius);
	let b1 = vec2<f32>(radius * 0.8660254, radius * 0.5);
	let b2 = vec2<f32>(-radius * 0.8660254, radius * 0.5);

	let v0 = center + vec2<f32>(b0.x * c - b0.y * s, b0.x * s + b0.y * c);
	let v1 = center + vec2<f32>(b1.x * c - b1.y * s, b1.x * s + b1.y * c);
	let v2 = center + vec2<f32>(b2.x * c - b2.y * s, b2.x * s + b2.y * c);

	let p = fragCoord.xy;
	if (isPointInTriangle(p, v0, v1, v2)) {
		return color;
	}

	// Subtle graphite coordinate grid outside the triangle
	let cellSize = max(floor(min(w, h) / 14.0), 16.0);
	let gx = abs(fract(p.x / cellSize + 0.5) - 0.5) * cellSize;
	let gy = abs(fract(p.y / cellSize + 0.5) - 0.5) * cellSize;
	let minorLine = select(0.0, 1.0, min(gx, gy) < 1.0);

	let axisDist = min(abs(p.x - center.x), abs(p.y - center.y));
	let majorAxis = select(0.0, 1.0, axisDist < 1.0);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let gridMinor = vec3<f32>(0.078, 0.102, 0.133);
	let gridMajor = vec3<f32>(0.125, 0.165, 0.212);

	let bg = mix(mix(bgDeep, gridMinor, minorLine), gridMajor, majorAxis * 0.75);
	return vec4<f32>(bg, 1.0);
}
`;let V=null,K=null,be=0,rn=0;function Ye(){K&&(K.dispose(),K=null),V&&(V.dispose(),V=null),be=0,rn=0}const bt=new le({key:"hello-triangle",name:"Hello Triangle",canvasAriaLabel:"Animated Hello Triangle WebGPU fragment shader demo",description:["A minimal fullscreen-quad fragment shader powered by [`RenderShader2d`](./documentation.html#render-shaders-2d) and a [`UniformBuffer`](./documentation.html#buffers).","","Each frame uploads an animated `vec4<f32>` color via `colorBuffer.write(...)` while the shader reads auto-injected `time`, `execution_count`, `canvas_width`, and `canvas_height` built-in uniforms to center and gently breathe the triangle over a graphite coordinate grid."].join(`
`),async onInit(e){Ye();try{await z.initialize(),V=new On({dataType:"vec4<f32>",canCopyDst:!0,initialValue:[.22,.95,.64,1]}),K=new Z({label:"showcase-hello-triangle",canvas:e,code:St,bindingLayouts:[{default:[{type:"uniform",name:"color",binding:V}]}]}),await K.ready}catch(t){throw Ye(),t}},onFrame(e){!K||!V||(be+=e,V.write(new Float32Array([.28+.34*(Math.sin(be*.9)*.5+.5),.68+.28*(Math.sin(be*1.3+1.2)*.5+.5),.58+.34*(Math.sin(be*1.7+2.4)*.5+.5),1])),K.pass(),rn+=1)},onCleanup(){Ye()},getMetrics(){return[{label:"Pipeline",value:"RenderShader2d"},{label:"Built-ins",value:"time, execution_count, canvas_width/height"},{label:"Frames",value:rn.toLocaleString()}]}}),F=1024,Ie=F*F,Fn=16,Et=[Fn,Fn,1],_t=[64,64],wt=[[1,0],[2,1],[0,2],[1,2],[2,2]],It=[[1,0],[2,0],[0,1],[1,1],[1,2]];function Lt(e,t,a,i){for(const[o,c]of i){const l=((t+o)%F+F)%F,u=((a+c)%F+F)%F;e[u*F+l]=1}}function kn(){const e=new Uint32Array(Ie);for(let a=0;a<Ie;a++)e[a]=Math.random()<.28?1:0;const t=[[192,192],[512,320],[768,512],[320,768],[704,256]];for(let a=0;a<t.length;a++){const[i,o]=t[a];Lt(e,i,o,a%2===0?It:wt)}return e}const Tt=`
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
`,Rt=`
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
`;let A=null,W=null,$=null,j=null,We=null,Ee=0,Me=0;function on(){!A||!W||(A.write(kn()),W.write(new Uint32Array(Ie)),Ee=0,Me=0)}function qe(){We&&(We.removeEventListener("click",on),We=null),j&&(j.dispose(),j=null),$&&($.dispose(),$=null),A&&(A.dispose(),A=null),W&&(W.dispose(),W=null),Ee=0,Me=0}const Ct=new le({key:"game-of-life",name:"Game of Life",canvasAriaLabel:"Conway's Game of Life 1024 by 1024 WebGPU cellular automaton; click canvas to re-seed",description:["Conway's Game of Life running on a `1024 × 1024` (`1,048,576`-cell) toroidal grid with double-buffered [`StorageBuffer`](./documentation.html#buffers) ping-ponging.","",'Named `bindingLayouts` (`group1` and `group2`) swap `currentState` and `nextState` across [`ComputeShader`](./documentation.html#compute-shaders) dispatches without recreating pipelines, while `RenderShader2d` samples the newly written generation via `"read-only-storage"`. Click the canvas or use **Reset** to re-seed.'].join(`
`),async onInit(e){qe();try{await z.initialize(),A=new N({dataType:"array<u32>",size:Ie,canCopyDst:!0,initialValue:kn()}),W=new N({dataType:"array<u32>",size:Ie,canCopyDst:!0}),$=new he({label:"showcase-gol-compute",code:Tt,workgroupCount:_t,workgroupSize:Et,bindingLayouts:[{group1:[{binding:A,name:"currentState",type:"storage"},{binding:W,name:"nextState",type:"storage"}],group2:[{binding:W,name:"currentState",type:"storage"},{binding:A,name:"nextState",type:"storage"}]}]}),j=new Z({label:"showcase-gol-render",canvas:e,code:Rt,bindingLayouts:[{group1:[{type:"read-only-storage",name:"data",binding:W}],group2:[{type:"read-only-storage",name:"data",binding:A}]}]}),await Promise.all([$.ready,j.ready]),e.addEventListener("click",on),We=e}catch(t){throw qe(),t}},onFrame(){if(!$||!j)return;const e=Ee===0?"group1":"group2";$.dispatch({bindGroups:{0:e}}),j.pass({bindGroups:{0:e}}),Ee=Ee===0?1:0,Me+=1},onReset(){on()},onCleanup(){qe()},getMetrics(){return[{label:"Grid",value:"1024 × 1024 (1.05M cells)"},{label:"Workgroups",value:"64 × 64 @ 16×16"},{label:"Generation",value:Me.toLocaleString()}]}}),Dt={id:"getting-started",title:"Getting Started",examples:[bt,Ct]},ue=16384,ln=256,sn=256,Qe=ln*sn,Gn=64,Fe=16,Pt=[{name:"position",dataType:"vec2<f32>"},{name:"velocity",dataType:"vec2<f32>"}];function An(){const e=new Float32Array(ue*4);for(let t=0;t<ue;t++){const a=t/ue*Math.PI*2*13+Math.random()*.4,i=.08+Math.sqrt(Math.random())*.84,o=Math.cos(a)*i,c=Math.sin(a)*i,l=.18+Math.random()*.24,u=-Math.sin(a)*l,f=Math.cos(a)*l,g=t*4;e[g]=o,e[g+1]=c,e[g+2]=u,e[g+3]=f}return e}const Ft=`
struct Particle {
	position: vec2<f32>,
	velocity: vec2<f32>,
}

const PARTICLE_COUNT: u32 = 16384u;
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let idx = id.x;
	if (idx >= PARTICLE_COUNT) {
		return;
	}

	var p = particles[idx];
	let phase = time * 0.45;
	let px = p.position.x * 2.6;
	let py = p.position.y * 2.6;

	let swirl = vec2<f32>(
		sin(py + phase) - cos(px * 0.85 - phase * 0.7) * 0.65,
		cos(px - phase * 0.8) + sin(py * 0.85 + phase * 0.6) * 0.65,
	);
	let orbital = vec2<f32>(-p.position.y, p.position.x) * 0.55;
	let accel = (swirl + orbital) * 0.85;

	var vel = p.velocity * 0.94 + accel * dt;
	let speed = length(vel);
	if (speed > 1.4) {
		vel = (vel / speed) * 1.4;
	}

	var pos = p.position + vel * dt;
	pos = pos - 2.0 * floor((pos + vec2<f32>(1.0, 1.0)) * 0.5);

	p.position = pos;
	p.velocity = vel;
	particles[idx] = p;

	let uv = (pos + vec2<f32>(1.0, 1.0)) * 0.5;
	let gx = min(u32(max(uv.x * f32(FIELD_W), 0.0)), FIELD_W - 1u);
	let gy = min(u32(max((1.0 - uv.y) * f32(FIELD_H), 0.0)), FIELD_H - 1u);
	atomicAdd(&densityAtomic[gy * FIELD_W + gx], 1u);
}
`,Gt=`
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= FIELD_W || y >= FIELD_H) {
		return;
	}

	let idx = y * FIELD_W + x;
	let hits = atomicExchange(&densityAtomic[idx], 0u);
	densityField[idx] = min(densityField[idx] * 0.88 + f32(hits) * 0.35, 16.0);
}
`,At=`
const FIELD_W: u32 = 256u;
const FIELD_H: u32 = 256u;

fn sampleBin(ix: u32, iy: u32) -> f32 {
	let cx = min(ix, FIELD_W - 1u);
	let cy = min(iy, FIELD_H - 1u);
	return densityField[cy * FIELD_W + cx];
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let fx = clamp(fragCoord.x / safeW, 0.0, 1.0) * f32(FIELD_W - 1u);
	let fy = clamp(fragCoord.y / safeH, 0.0, 1.0) * f32(FIELD_H - 1u);

	let x0 = u32(floor(fx));
	let y0 = u32(floor(fy));
	let x1 = min(x0 + 1u, FIELD_W - 1u);
	let y1 = min(y0 + 1u, FIELD_H - 1u);
	let tx = fx - f32(x0);
	let ty = fy - f32(y0);

	let v00 = sampleBin(x0, y0);
	let v10 = sampleBin(x1, y0);
	let v01 = sampleBin(x0, y1);
	let v11 = sampleBin(x1, y1);
	let density = mix(mix(v00, v10, tx), mix(v01, v11, tx), ty);

	let energy = 1.0 - exp(-density * 0.85);
	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.282, 0.494, 0.686);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.855, 0.988, 0.933);

	var color = mix(bgDeep, steel, smoothstep(0.02, 0.45, energy));
	color = mix(color, mint, smoothstep(0.32, 0.82, energy));
	color = mix(color, highlight, smoothstep(0.78, 0.99, energy));
	return vec4<f32>(color, 1.0);
}
`;let Y=null,q=null,fe=null,k=null,Q=null,J=null,ee=null;function Je(){ee&&(ee.dispose(),ee=null),J&&(J.dispose(),J=null),Q&&(Q.dispose(),Q=null),k&&(k.dispose(),k=null),fe&&(fe.dispose(),fe=null),q&&(q.dispose(),q=null),Y&&(Y.dispose(),Y=null)}const Wt=new le({key:"vector-particles",name:"Vector Particles",canvasAriaLabel:"16,384 GPU vector particles integrated via AoS struct StorageBuffer and rendered as a density field",description:["Integrates `16,384` GPU particles stored in an AoS `struct Particle` [`StorageBuffer`](./documentation.html#buffers) (`position: vec2<f32>`, `velocity: vec2<f32>`) using [`ComputeShader.dispatchFor()`](./documentation.html#compute-shaders).","","The integration pass advances particles through a curl/swirl vector field and splats counts into an `array<atomic<u32>>` bin buffer. A second compute pass atomically clears each bin via `atomicExchange` and blends exponential trails into a plain `array<f32>` field, which [`RenderShader2d`](./documentation.html#render-shaders-2d) visualizes fullscreen with bilinear filtering."].join(`
`),async onInit(e){Je();try{await z.initialize(),Y=new N({dataType:"struct",structName:"Particle",size:ue,fields:Pt,initialValue:An(),canCopyDst:!0}),q=new On({dataType:"f32",canCopyDst:!0,initialValue:[1/60]}),fe=new N({dataType:"array<atomic<u32>>",size:Qe}),k=new N({dataType:"array<f32>",size:Qe,canCopyDst:!0}),Q=new he({label:"showcase-particles-integrate",code:Ft,workgroupCount:Oe(ue,Gn),workgroupSize:[Gn,1,1],bindingLayouts:[{default:[{type:"storage",name:"particles",binding:Y},{type:"uniform",name:"dt",binding:q},{type:"storage",name:"densityAtomic",binding:fe}]}]}),J=new he({label:"showcase-particles-resolve",code:Gt,workgroupCount:Oe([ln,sn],[Fe,Fe]),workgroupSize:[Fe,Fe,1],bindingLayouts:[{default:[{type:"storage",name:"densityAtomic",binding:fe},{type:"storage",name:"densityField",binding:k}]}]}),ee=new Z({label:"showcase-particles-render",canvas:e,code:At,bindingLayouts:[{default:[{type:"read-only-storage",name:"densityField",binding:k}]}]}),await Promise.all([Q.ready,J.ready,ee.ready])}catch(t){throw Je(),t}},onFrame(e){!Q||!J||!ee||!q||(q.write(new Float32Array([Math.min(Math.max(e,.004),.033)])),Q.dispatchFor(ue),J.dispatchFor(ln,sn),ee.pass())},onReset(){!Y||!k||(Y.write(An()),k.write(new Float32Array(Qe)))},onCleanup(){Je()},getMetrics(){return[{label:"Particles",value:"16,384 AoS structs"},{label:"Dispatch",value:"dispatchFor(16384) → 256 WGs @ 64"},{label:"Density field",value:"256 × 256"}]}}),Un=1920,Nn=1080,Le=Un*Nn,Bt=9,Ht=[16,16,1],Ot=Oe([Un,Nn],[16,16]);function Zn(){const e=new Uint32Array(Le);for(let t=0;t<Le;t++)e[t]=Math.floor(Math.random()*Bt);return e}const Mt=`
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
`,kt=`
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
`;let B=null,H=null,ne=null,te=null,Be=null,_e=0;function cn(){!B||!H||(B.write(Zn()),H.write(new Uint32Array(Le)),_e=0)}function en(){Be&&(Be.removeEventListener("click",cn),Be=null),te&&(te.dispose(),te=null),ne&&(ne.dispose(),ne=null),B&&(B.dispose(),B=null),H&&(H.dispose(),H=null),_e=0}const Ut=new le({key:"rps-9",name:"RPS-9 Cellular Automaton",canvasAriaLabel:"RPS-9 1920 by 1080 nine-species WebGPU cellular automaton; click canvas to re-seed",description:["A full-HD `1920 × 1080` (`2,073,600`-cell) 9-species cyclic cellular automaton computed every frame via [`ComputeShader`](./documentation.html#compute-shaders) and displayed with [`RenderShader2d`](./documentation.html#render-shaders-2d).","","Species `t` beats `current` whenever `(t + 9 - current) % 9` is in `{1..4}`, transforming a cell when at least `3` beating neighbors surround it. Workgroup counts are derived via `dispatchSize([1920, 1080], [16, 16])` (`120 × 68`), and named bind groups (`group1` / `group2`) ping-pong the two state buffers. Click the canvas or use **Reset** to re-seed."].join(`
`),async onInit(e){en();try{await z.initialize(),B=new N({dataType:"array<u32>",size:Le,canCopyDst:!0,initialValue:Zn()}),H=new N({dataType:"array<u32>",size:Le,canCopyDst:!0}),ne=new he({label:"showcase-rps9-compute",code:Mt,workgroupCount:Ot,workgroupSize:Ht,bindingLayouts:[{group1:[{binding:B,name:"currentState",type:"storage"},{binding:H,name:"nextState",type:"storage"}],group2:[{binding:H,name:"currentState",type:"storage"},{binding:B,name:"nextState",type:"storage"}]}]}),te=new Z({label:"showcase-rps9-render",canvas:e,code:kt,bindingLayouts:[{group1:[{type:"read-only-storage",name:"data",binding:H}],group2:[{type:"read-only-storage",name:"data",binding:B}]}]}),await Promise.all([ne.ready,te.ready]),e.addEventListener("click",cn),Be=e}catch(t){throw en(),t}},onFrame(){if(!ne||!te)return;const e=_e===0?"group1":"group2";ne.dispatch({bindGroups:{0:e}}),te.pass({bindGroups:{0:e}}),_e=_e===0?1:0},onReset(){cn()},onCleanup(){en()},getMetrics(){return[{label:"Grid",value:"1920 × 1080 (2.07M cells)"},{label:"Workgroups",value:"120 × 68 @ 16×16"},{label:"Species",value:"9"}]}}),Nt={id:"compute",title:"Compute",examples:[Wt,Ut]},m=256,Zt=8,zt=[16,16,1],dn=0,Xt=13312,Vt=14336,un=15360;function Wn(e,t,a,i){for(let o=-i;o<=i;o++){const c=((a+o)%m+m)%m;for(let l=-i;l<=i;l++){const u=((t+l)%m+m)%m,f=(c*m+u)*4;e[f]=Vt,e[f+1]=Xt,e[f+2]=dn,e[f+3]=un}}}function zn(){const e=new Uint16Array(m*m*4);for(let a=0;a<m*m;a++){const i=a*4;e[i]=un,e[i+1]=dn,e[i+2]=dn,e[i+3]=un}Wn(e,m/2,m/2,10);const t=[[64,72,6],[192,84,5],[80,188,6],[184,180,5],[128,44,4],[212,132,4]];for(const[a,i,o]of t){const c=Math.round((Math.random()-.5)*14),l=Math.round((Math.random()-.5)*14);Wn(e,a+c,i+l,o)}return e}const Kt=`
const TEX_SIZE: u32 = 256u;
const DU: f32 = 0.16;
const DV: f32 = 0.08;
const FEED: f32 = 0.037;
const KILL: f32 = 0.060;
const DT: f32 = 1.0;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
	if (gid.x >= TEX_SIZE || gid.y >= TEX_SIZE) {
		return;
	}

	let texel = 1.0 / f32(TEX_SIZE);
	let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * texel;

	let center = textureSampleLevel(srcTex, fieldSampler, uv, 0.0).xy;
	let n = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(0.0, -texel), 0.0).xy;
	let s = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(0.0, texel), 0.0).xy;
	let e = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, 0.0), 0.0).xy;
	let w = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, 0.0), 0.0).xy;

	let ne = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, -texel), 0.0).xy;
	let nw = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, -texel), 0.0).xy;
	let se = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(texel, texel), 0.0).xy;
	let sw = textureSampleLevel(srcTex, fieldSampler, uv + vec2<f32>(-texel, texel), 0.0).xy;

	let lap = (n + s + e + w) * 0.2 + (ne + nw + se + sw) * 0.05 - center;

	let u = center.x;
	let v = center.y;
	let reaction = u * v * v;
	let nextU = clamp(u + (DU * lap.x - reaction + FEED * (1.0 - u)) * DT, 0.0, 1.0);
	let nextV = clamp(v + (DV * lap.y + reaction - (FEED + KILL) * v) * DT, 0.0, 1.0);

	textureStore(dstTex, vec2<i32>(gid.xy), vec4<f32>(nextU, nextV, 0.0, 1.0));
}
`,$t=`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
	let state = textureSample(fieldTex, fieldSampler, uv);
	let v = clamp(state.y, 0.0, 1.0);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.435, 0.620);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.880, 0.992, 0.945);

	var color = mix(bgDeep, steel, smoothstep(0.04, 0.20, v));
	color = mix(color, mint, smoothstep(0.18, 0.34, v));
	color = mix(color, highlight, smoothstep(0.32, 0.48, v));
	return vec4<f32>(color, 1.0);
}
`;let S=null,pe=null,U=null,G=null,He=null;function fn(){S&&(S.read.write(zn()),G?.setBinding("fieldTex",S.read))}function nn(){He&&(He.removeEventListener("click",fn),He=null),G&&(G.dispose(),G=null),U&&(U.dispose(),U=null),pe&&(pe.dispose(),pe=null),S&&(S.dispose(),S=null)}const jt=new le({key:"reaction-diffusion",name:"Reaction-Diffusion (Ping-Pong)",canvasAriaLabel:"Gray-Scott reaction-diffusion 256 by 256 WebGPU texture ping-pong simulation; click canvas to re-seed",description:["Gray-Scott reaction-diffusion running on a `256 × 256` `rgba16float` [`PingPongTexturePair`](./documentation.html#textures-samplers-ping-pong) with a repeating linear `ShaderSampler`.","",'Each frame advances `8` compute substeps using `pair.swapAndBind(simShader, "srcTex", "dstTex")` to alternate sampled and write-only storage slots without recreating pipelines, then updates [`RenderShader2d`](./documentation.html#render-shaders-2d) via `renderShader.setBinding("fieldTex", pair.read)`. Click the canvas or use **Reset** to re-seed.'].join(`
`),async onInit(e){nn();try{await z.initialize(),S=new ot({format:"rgba16float",width:m,height:m,canCopyDst:!0,label:"showcase-rd-pair"}),S.read.write(zn()),pe=new Mn({magFilter:"linear",minFilter:"linear",addressModeU:"repeat",addressModeV:"repeat",label:"showcase-rd-sampler"}),U=new he({label:"showcase-rd-compute",code:Kt,workgroupCount:Oe([m,m],[16,16]),workgroupSize:zt,bindingLayouts:[{default:[{type:"var",name:"srcTex",binding:S.read},{type:"var",name:"fieldSampler",binding:pe},{type:"write-only-texture",name:"dstTex",binding:S.write}]}]}),G=new Z({label:"showcase-rd-render",canvas:e,code:$t,bindingLayouts:[{default:[{type:"var",name:"fieldTex",binding:S.read},{type:"var",name:"fieldSampler",binding:pe}]}]}),await Promise.all([U.ready,G.ready]),e.addEventListener("click",fn),He=e}catch(t){throw nn(),t}},onFrame(){if(!(!U||!G||!S)){for(let e=0;e<Zt;e++)U.dispatchFor(m,m),S.swapAndBind(U,"srcTex","dstTex");G.setBinding("fieldTex",S.read),G.pass()}},onReset(){fn()},onCleanup(){nn()},getMetrics(){return[{label:"Texture",value:"256 × 256 rgba16float"},{label:"Substeps / frame",value:"8"},{label:"Swap",value:"PingPongTexturePair.swapAndBind"}]}}),Yt=800,qt=450,Qt=`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let aspect = 800.0 / 450.0;
	let p = vec2<f32>((fragPosition.x - 0.5) * 2.0 * aspect, (fragPosition.y - 0.5) * 2.0);

	let c1 = vec2<f32>(sin(time * 0.55) * 0.65, cos(time * 0.42) * 0.36);
	let c2 = vec2<f32>(cos(time * 0.48 + 1.4) * 0.60, sin(time * 0.63 + 0.7) * 0.38);

	let d1 = length(p - c1);
	let d2 = length(p - c2);
	let r = length(p);

	let rings1 = sin(d1 * 22.0 - time * 3.1);
	let rings2 = sin(d2 * 19.0 - time * 2.6);
	let interference = 0.5 * (rings1 + rings2);

	let contour = smoothstep(0.09, 0.015, abs(fract(interference * 1.5 + 0.5) - 0.5));
	let angle = atan2(p.y, p.x);
	let spokes = smoothstep(0.06, 0.01, abs(fract((angle / 6.2831853) * 12.0 + time * 0.04) - 0.5));
	let reticle = smoothstep(0.014, 0.003, abs(fract(r * 3.5 - time * 0.15) - 0.5));

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.460, 0.660);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let bright = vec3<f32>(0.840, 0.985, 0.935);

	let glow = smoothstep(-0.2, 0.95, interference);
	var color = mix(bgDeep, steel, glow * 0.55);
	color = mix(color, mint, contour * 0.85);
	color = mix(color, bright, clamp(reticle * 0.55 + spokes * 0.18, 0.0, 1.0));
	return vec4<f32>(color, 1.0);
}
`,Jt=`
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
	let centered = uv - vec2<f32>(0.5, 0.5);
	let dist = length(centered);
	let chromaOffset = centered * (0.008 + 0.014 * dist);

	let r = textureSample(sceneTex, sceneSampler, uv + chromaOffset).r;
	let g = textureSample(sceneTex, sceneSampler, uv).g;
	let b = textureSample(sceneTex, sceneSampler, uv - chromaOffset).b;

	let scanline = 0.94 + 0.06 * sin(uv.y * 450.0 * 3.14159265);
	let vignette = smoothstep(0.95, 0.22, dist * 1.32);

	let color = vec3<f32>(r, g, b) * scanline * (0.38 + 0.62 * vignette);
	return vec4<f32>(color, 1.0);
}
`;let me=null,we=null,ae=null,re=null;function tn(){re&&(re.dispose(),re=null),ae&&(ae.dispose(),ae=null),we&&(we.dispose(),we=null),me&&(me.dispose(),me=null)}const ea=new le({key:"offscreen-post",name:"Offscreen Post-Process",canvasAriaLabel:"Two-pass offscreen WebGPU render target and chromatic post-process demo",description:["A two-pass post-processing pipeline rendering into an offscreen `800 × 450` `rgba8unorm` [`ShaderTexture`](./documentation.html#textures-samplers-ping-pong) (`canRenderAttachment: true`) before presenting to the canvas.","","Pass 1 (`RenderShader2d({ target })`) synthesizes animated interference rings and vector contours directly into `offscreenTarget` without binding a canvas, as covered in [Offscreen Chaining](./documentation.html#offscreen-chaining). Pass 2 samples `sceneTex` with a linear `clamp-to-edge` `ShaderSampler` to apply radial chromatic offset, fine scanlines, and a smooth vignette."].join(`
`),async onInit(e){tn();try{await z.initialize(),me=new nt({dataType:"texture_2d<f32>",width:Yt,height:qt,format:"rgba8unorm",canRenderAttachment:!0,label:"showcase-offscreen-color"}),we=new Mn({magFilter:"linear",minFilter:"linear",addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",label:"showcase-offscreen-sampler"}),ae=new Z({label:"showcase-offscreen-scene",code:Qt,target:me,bindingLayouts:[]}),re=new Z({label:"showcase-offscreen-post",canvas:e,code:Jt,bindingLayouts:[{default:[{type:"var",name:"sceneTex",binding:me},{type:"var",name:"sceneSampler",binding:we}]}]}),await Promise.all([ae.ready,re.ready])}catch(t){throw tn(),t}},onFrame(){!ae||!re||(ae.pass(),re.pass())},onCleanup(){tn()},getMetrics(){return[{label:"Offscreen target",value:"800 × 450 rgba8unorm"},{label:"Passes",value:"2 RenderShader2d passes"},{label:"Filter",value:"linear clamp-to-edge"}]}}),na=512,ta=288,aa=na*ta,ra=[16,16,1],ia=[32,18],oa=`
const FIELD_W: u32 = 512u;
const FIELD_H: u32 = 288u;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= FIELD_W || y >= FIELD_H) {
		return;
	}

	let aspect = f32(FIELD_W) / f32(FIELD_H);
	let uv = vec2<f32>(f32(x) / f32(FIELD_W - 1u), f32(y) / f32(FIELD_H - 1u));
	let p = vec2<f32>((uv.x - 0.5) * 2.0 * aspect, (uv.y - 0.5) * 2.0);

	let drift = time * 0.65 + f32(execution_count) * 0.0025;
	let s0 = vec2<f32>(sin(drift * 0.8) * 0.95, cos(drift * 0.6) * 0.45);
	let s1 = vec2<f32>(cos(drift * 0.7 + 2.1) * 0.85, sin(drift * 0.9 + 1.1) * 0.50);
	let s2 = vec2<f32>(sin(drift * 0.5 + 4.2) * 0.55, cos(drift * 0.85 + 3.0) * 0.58);

	let d0 = length(p - s0);
	let d1 = length(p - s1);
	let d2 = length(p - s2);

	let w0 = sin(d0 * 18.0 - time * 3.4) / (1.0 + d0 * 1.4);
	let w1 = sin(d1 * 15.0 - time * 2.8 + 1.0) / (1.0 + d1 * 1.4);
	let w2 = sin(d2 * 21.0 - time * 3.9 + 2.2) / (1.0 + d2 * 1.5);

	field[y * FIELD_W + x] = (w0 + w1 + w2) * 0.58;
}
`,la=`
const FIELD_W: u32 = 512u;
const FIELD_H: u32 = 288u;

fn sampleField(ix: u32, iy: u32) -> f32 {
	let cx = min(ix, FIELD_W - 1u);
	let cy = min(iy, FIELD_H - 1u);
	return field[cy * FIELD_W + cx];
}

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let fx = clamp(fragCoord.x / safeW, 0.0, 1.0) * f32(FIELD_W - 1u);
	let fy = clamp(fragCoord.y / safeH, 0.0, 1.0) * f32(FIELD_H - 1u);

	let x0 = u32(floor(fx));
	let y0 = u32(floor(fy));
	let x1 = min(x0 + 1u, FIELD_W - 1u);
	let y1 = min(y0 + 1u, FIELD_H - 1u);
	let tx = fx - f32(x0);
	let ty = fy - f32(y0);

	let v00 = sampleField(x0, y0);
	let v10 = sampleField(x1, y0);
	let v01 = sampleField(x0, y1);
	let v11 = sampleField(x1, y1);
	let value = mix(mix(v00, v10, tx), mix(v01, v11, tx), ty);

	let positive = clamp(value, 0.0, 1.0);
	let negative = clamp(-value, 0.0, 1.0);
	let iso = smoothstep(0.085, 0.015, abs(fract(value * 5.0 + 0.5) - 0.5));
	let peak = smoothstep(0.55, 1.05, abs(value));

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let steel = vec3<f32>(0.240, 0.460, 0.660);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let highlight = vec3<f32>(0.880, 0.992, 0.945);

	var color = mix(bgDeep, steel, negative * 0.72 + positive * 0.20);
	color = mix(color, mint, positive * 0.78);
	color = mix(color, highlight, clamp(iso * 0.42 + peak * 0.48, 0.0, 1.0));
	return vec4<f32>(color, 1.0);
}
`;let ge=null,ie=null,oe=null;function an(){oe&&(oe.dispose(),oe=null),ie&&(ie.dispose(),ie=null),ge&&(ge.dispose(),ge=null)}const sa=new le({key:"compute-to-render",name:"Compute-to-Render Chain",canvasAriaLabel:"Zero-copy WebGPU compute-to-render wave interference field chained in one submitPasses call",description:["Chains a [`ComputeShader`](./documentation.html#compute-shaders) and [`RenderShader2d`](./documentation.html#render-shaders-2d) inside a single `GPUCommandEncoder` submission via [`submitPasses()`](./documentation.html#offscreen-chaining) with zero CPU readback.","",'After awaiting `Promise.all([computeShader.ready, renderShader.ready])`, the compute pass writes a `512 × 288` `array<f32>` wave-interference scalar field into a shared [`StorageBuffer`](./documentation.html#buffers) (`"storage"`), and the fragment pass immediately samples that same buffer (`"read-only-storage"`) with bilinear filtering and contour isolines.'].join(`
`),async onInit(e){an();try{await z.initialize(),ge=new N({dataType:"array<f32>",size:aa}),ie=new he({label:"showcase-chain-compute",code:oa,workgroupCount:ia,workgroupSize:ra,bindingLayouts:[{default:[{type:"storage",name:"field",binding:ge}]}]}),oe=new Z({label:"showcase-chain-render",canvas:e,code:la,bindingLayouts:[{default:[{type:"read-only-storage",name:"field",binding:ge}]}]}),await Promise.all([ie.ready,oe.ready])}catch(t){throw an(),t}},onFrame(){if(!ie||!oe)return;const e=ie,t=oe;lt(a=>{e.encodePass(a),t.encodePass(a)})},onCleanup(){an()},getMetrics(){return[{label:"Field",value:"512 × 288 f32"},{label:"Workgroups",value:"32 × 18 @ 16×16"},{label:"Queue submits",value:"1 / frame (zero CPU copy)"}]}}),ca={id:"render-pipeline",title:"Render Pipeline",examples:[jt,ea,sa]},Xn=[Dt,Nt,ca],Vn=Xn.flatMap(e=>e.examples);new Map(Vn.map(e=>[e.key,e]));const da=.1,ua=250,fa=["setup","init","tick"],Ge="Recover & restart demo",pa={setup:"",init:"",tick:""},Bn={title:"WebGPU is not available in this browser",message:"Interactive GPU demos require a WebGPU-capable browser running in a secure context. You can still browse every demo's description, metrics, and Setup / Init / Tick source code below.",docsHref:"./documentation.html#installation",contextLabel:"WebGPU showcase fallback"};function Ae(e){return e?typeof HTMLButtonElement<"u"?e instanceof HTMLButtonElement:e.tagName?.toUpperCase()==="BUTTON":!1}function ma(e){return e?typeof HTMLCanvasElement<"u"?e instanceof HTMLCanvasElement:e.tagName?.toUpperCase()==="CANVAS":!1}function ga(e){return typeof Element<"u"?e instanceof Element:typeof e=="object"&&e!==null&&"closest"in e&&typeof e.closest=="function"}function ha(e){const t=new Map;for(const a of e)for(const i of a.examples)t.set(i.key,a);return t}function va(e){const t=e.startsWith("#")?e.slice(1):e;let a;try{a=decodeURIComponent(t)}catch{a=t}return a.trim()}function ya(e,t){const a=document.createDocumentFragment();for(const i of t){if(i.examples.length===0)continue;const o=document.createElement("section");o.className="shell-sidebar-section";const c=document.createElement("h3");c.className="shell-sidebar-section-title",c.textContent=i.title,o.appendChild(c);const l=document.createElement("ul");l.className="shell-sidebar-list";for(const u of i.examples){const f=document.createElement("li"),g=document.createElement("a");g.href=`#${u.key}`,g.dataset.exampleKey=u.key,g.textContent=u.name,f.appendChild(g),l.appendChild(f)}o.appendChild(l),a.appendChild(o)}e.textContent="",e.appendChild(a)}function xa(e){const{categories:t,examples:a,shader:i,codeSectionsByKey:o=new Map}=e,c=document.getElementById("showcase-nav"),l=document.getElementById("showcase-canvas-frame");if(!c||!l||a.length===0)return null;const u=document.getElementById("showcase-sidebar"),f=document.getElementById("showcase-sidebar-toggle"),g=document.getElementById("showcase-category-label"),pn=document.getElementById("showcase-title"),mn=document.getElementById("showcase-toggle-btn"),gn=document.getElementById("showcase-reset-btn"),hn=document.getElementById("showcase-canvas"),b=document.getElementById("showcase-reduced-motion-gate"),vn=document.getElementById("showcase-start-btn"),E=document.getElementById("showcase-recovery"),Te=document.getElementById("showcase-recovery-message"),yn=document.getElementById("showcase-recover-btn"),C=document.getElementById("showcase-error"),xn=document.getElementById("showcase-error-message"),Sn=document.getElementById("showcase-metrics"),bn=document.getElementById("showcase-description"),X=Ae(mn)?mn:null,se=Ae(gn)?gn:null,h=ma(hn)?hn:null,En=Ae(vn)?vn:null,y=Ae(yn)?yn:null,ke=[h,b,E,C].filter(n=>n!==null),Kn={setup:document.getElementById("showcase-code-setup"),init:document.getElementById("showcase-code-init"),tick:document.getElementById("showcase-code-tick")},$n=ha(t),jn=n=>a.find(r=>r.key===n);ya(c,t);const Yn=n=>{const r=c.querySelectorAll("a[data-example-key]");for(const s of r)s.dataset.exampleKey===n?(s.setAttribute("aria-current","page"),s.classList.add("active")):(s.removeAttribute("aria-current"),s.classList.remove("active"))},qn=n=>{const r=o.get(n)??pa;for(const s of fa){const v=Kn[s];if(!v)continue;const R=r[s],{html:M}=et(R||"// Not applicable","typescript");v.innerHTML=M}},_=(n,r)=>{if(!Sn)return;const s=[r,...n.getMetrics?.()??[]],v=document.createDocumentFragment();for(const R of s){const M=document.createElement("div");M.className="showcase-metric";const Dn=document.createElement("dt");Dn.textContent=R.label;const Pn=document.createElement("dd");Pn.textContent=R.value,M.append(Dn,Pn),v.appendChild(M)}Sn.replaceChildren(v)};let ve=null;if(u&&f){const n=()=>u.getAttribute("data-open")==="true"||u.classList.contains("is-open"),r=s=>{s?(u.setAttribute("data-open","true"),u.classList.add("is-open"),f.setAttribute("aria-expanded","true"),f.setAttribute("aria-pressed","true")):(u.removeAttribute("data-open"),u.classList.remove("is-open"),f.setAttribute("aria-expanded","false"),f.setAttribute("aria-pressed","false"))};f.addEventListener("click",()=>{r(!n())}),c.addEventListener("click",s=>{const v=s.target;ga(v)&&v.closest("a[data-example-key]")&&r(!1)}),ve=s=>{s.key==="Escape"&&n()&&(r(!1),f.focus())},document.addEventListener("keydown",ve)}const L=(n,r)=>{X&&(X.disabled=n,X.setAttribute("aria-pressed",String(r)),X.textContent=r?"Resume":"Pause")},D=(n,r)=>{se&&(se.hidden=!n,se.disabled=r)},Ue=()=>{b&&(b.hidden=!0),E&&(E.hidden=!0),C&&(C.hidden=!0)},ye=()=>{if(!h||ke.length===0)return;ke.some(r=>!l.contains(r))&&l.replaceChildren(...ke)},_n=n=>{h&&h.setAttribute("aria-label",n.canvasAriaLabel??`${n.name} interactive WebGPU demo`)},wn=at()&&h!==null;let I=0,T=null,d=null,O=null,w=!1,x=!1,ce=!1,p=!1,In=Promise.resolve(),Ne=0,Ze=0,Re=0,de="—",xe=null,Ce=null;const ze=new Set,Ln=n=>(In=n.catch(()=>{}),n),Xe=()=>{O!==null&&(window.cancelAnimationFrame(O),O=null)},P=()=>{Xe();const n=d;if(d=null,!!n)try{n.onCleanup?.()}catch(r){console.error(`Cleanup failed for example "${n.key}":`,r)}},Qn=n=>{P(),Ue(),L(!0,!1),D(!1,!0),it(l,Bn),_(n,{label:"Status",value:"WebGPU unavailable"})},Ve=(n,r)=>{ye(),b&&(b.hidden=!0),E&&(E.hidden=!0),L(!0,!1),D(!1,!0),xn&&(xn.textContent=r instanceof Error&&r.message?r.message:"An unexpected WebGPU error occurred while initializing this demo."),C&&(C.hidden=!1),_(n,{label:"Status",value:"Error"})},De=()=>{if(!h||!l.contains(h))return;const n=l.getBoundingClientRect(),r=Math.min(window.devicePixelRatio||1,2),s=n.width>0?n.width:h.clientWidth||1280,v=n.height>0?n.height:h.clientHeight||720,R=Math.max(1,Math.floor(s*r)),M=Math.max(1,Math.floor(v*r));(h.width!==R||h.height!==M)&&(h.width=R,h.height=M)},Ke=n=>{Ne=n,Ze=n,Re=0},Tn=n=>{if(p||w||document.hidden||x||!d){O=null;return}const r=Math.min(Math.max((n-Ne)/1e3,0),da);Ne=n;const s=d;try{s.onFrame?.(r)}catch(R){P(),Ve(s,R);return}Re+=1;const v=n-Ze;v>=ua&&(de=`${(Re*1e3/v).toFixed(1)} fps`,Ze=n,Re=0,_(s,{label:"FPS",value:de})),!p&&!w&&!document.hidden&&!x&&d===s?O=window.requestAnimationFrame(Tn):O=null},$e=()=>{p||w||document.hidden||x||!d||O!==null||(Ke(performance.now()),O=window.requestAnimationFrame(Tn))},Pe=n=>Ln((async()=>{if(!h||p)return;const r=++I;P(),w=!1,ye(),Ue(),_n(n),L(!0,!1),D(!!n.onReset,!0),De(),d=n,_(n,{label:"FPS",value:"…"});try{await i.initialize()}catch{if(r!==I||p||x){d===n&&(d=null);return}Qn(n);return}if(r!==I||p||x){d===n&&(d=null);return}try{await n.onInit(h)}catch(s){if(r!==I||p||x){d===n&&(d=null);try{n.onCleanup?.()}catch(v){console.error(`Stale error cleanup failed for example "${n.key}":`,v)}return}P(),Ve(n,s);return}if(r!==I||p||x){d===n&&(d=null);try{n.onCleanup?.()}catch(s){console.error(`Stale cleanup failed for example "${n.key}":`,s)}return}L(!1,!1),D(!!n.onReset,!1),de="—",Ke(performance.now()),_(n,{label:"FPS",value:de}),$e()})()),Rn=n=>{T=n;const r=$n.get(n.key);if(g&&(g.textContent=r?.title??"Examples"),pn&&(pn.textContent=n.name),document.title=`${n.name} — Examples — Simple Compute Shaders`,Yn(n.key),bn&&(bn.innerHTML=Jn(n.description)),qn(n.key),_n(n),!wn){L(!0,!1),D(!1,!0),_(n,{label:"Status",value:"WebGPU unavailable"});return}if(x){I+=1,P(),w=!1,ce=!1,ye(),b&&(b.hidden=!0),C&&(C.hidden=!0),y&&(y.disabled=!1,y.textContent=Ge),E&&(E.hidden=!1),L(!0,!1),D(!1,!0),_(n,{label:"Status",value:"Device lost"});return}if(rt()&&!ze.has(n.key)){I+=1,P(),w=!1,ye(),Ue(),b&&(b.hidden=!1),L(!0,!1),D(!1,!0),_(n,{label:"FPS",value:"Paused"});return}Pe(n)},je=()=>{if(p)return;const n=va(window.location.hash);if(n==="main-content"&&T!==null)return;const r=jn(n)??a[0];!r||r===T||Rn(r)},Cn=()=>{document.hidden?Xe():!p&&!w&&!x&&d&&$e()};wn?(Ce=i.onDeviceLost(n=>{p||(x=!0,w=!1,ce=!1,I+=1,P(),ye(),b&&(b.hidden=!0),C&&(C.hidden=!0),L(!0,!1),D(!1,!0),Te&&(Te.textContent=n?.message?`The GPU device became unavailable (${n.message}). Re-initialize WebGPU to restart the active demo.`:"The GPU device became unavailable. Re-initialize WebGPU to restart the active demo."),y&&(y.disabled=!1,y.textContent=Ge),E&&(E.hidden=!1),T&&_(T,{label:"Status",value:"Device lost"}))}),En&&En.addEventListener("click",()=>{!T||p||x||(ze.add(T.key),b&&(b.hidden=!0),Pe(T))}),X&&X.addEventListener("click",()=>{!d||x||p||X.disabled||(w=!w,L(!1,w),w?(Xe(),_(d,{label:"FPS",value:"Paused"})):(Ke(performance.now()),_(d,{label:"FPS",value:de}),$e()))}),se&&se.addEventListener("click",()=>{if(!d?.onReset||x||p||se.disabled)return;const n=d;try{n.onReset?.(),w?(n.onFrame?.(0),_(n,{label:"FPS",value:"Paused"})):_(n,{label:"FPS",value:de})}catch(r){P(),Ve(n,r)}}),y&&y.addEventListener("click",()=>{Ln((async()=>{if(ce||p||!T)return;ce=!0,y.disabled=!0,y.textContent="Recovering…";const n=T,r=++I;try{if(await i.initialize(),r!==I||p)return;x=!1,ce=!1,y.disabled=!1,y.textContent=Ge,E&&(E.hidden=!0),ze.add(n.key),await Pe(n)}catch(s){if(r!==I||p)return;ce=!1,y.disabled=!1,y.textContent=Ge,Te&&(Te.textContent=s instanceof Error&&s.message?`Recovery failed: ${s.message}. Try again or check device lifecycle docs.`:"Recovery failed. Try again or check device lifecycle docs."),E&&(E.hidden=!1)}})())}),typeof ResizeObserver<"u"&&(xe=new ResizeObserver(()=>{De()}),xe.observe(l)),window.addEventListener("resize",De),document.addEventListener("visibilitychange",Cn)):(tt(l,Bn),L(!0,!1),D(!1,!0));const Se=()=>{p||(p=!0,I+=1,P(),Ce&&(Ce(),Ce=null),xe&&(xe.disconnect(),xe=null),window.removeEventListener("resize",De),window.removeEventListener("hashchange",je),window.removeEventListener("pagehide",Se),window.removeEventListener("beforeunload",Se),document.removeEventListener("visibilitychange",Cn),ve&&(document.removeEventListener("keydown",ve),ve=null))};return window.addEventListener("hashchange",je),window.addEventListener("pagehide",Se),window.addEventListener("beforeunload",Se),je(),{selectExample:Rn,startExample:Pe,waitForIdle:async()=>{await In},dispose:Se}}const Sa=Object.assign({"./examples/compute-to-render.ts":st,"./examples/game-of-life.ts":ct,"./examples/hello-triangle.ts":dt,"./examples/offscreen-post.ts":ut,"./examples/reaction-diffusion.ts":ft,"./examples/rps-9.ts":pt,"./examples/vector-particles.ts":mt});function ba(e){const t=new Map;for(const[a,i]of Object.entries(e)){const o=a.lastIndexOf("/"),l=(o>=0?a.slice(o+1):a).replace(/\.ts$/i,"");t.set(l,xt(i))}return t}function Hn(){xa({categories:Xn,examples:Vn,shader:z,codeSectionsByKey:ba(Sa)})}typeof document<"u"&&(document.readyState==="loading"?document.addEventListener("DOMContentLoaded",Hn,{once:!0}):Hn());
