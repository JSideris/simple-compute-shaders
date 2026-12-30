import {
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

const CHAIN_COMPUTE_WGSL = /* wgsl */ `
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
`;

const CHAIN_RENDER_WGSL = /* wgsl */ `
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
`;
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
		"Chains a [`ComputeShader`](./documentation.html#compute-shaders) and [`RenderShader2d`](./documentation.html#render-shaders-2d) inside a single `GPUCommandEncoder` submission via [`submitPasses()`](./documentation.html#offscreen-chaining) with zero CPU readback.",
		"",
		"After awaiting `Promise.all([computeShader.ready, renderShader.ready])`, the compute pass writes a `512 × 288` `array<f32>` wave-interference scalar field into a shared [`StorageBuffer`](./documentation.html#buffers) (`\"storage\"`), and the fragment pass immediately samples that same buffer (`\"read-only-storage\"`) with bilinear filtering and contour isolines.",
	].join("\n"),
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
