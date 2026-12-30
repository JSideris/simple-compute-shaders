import { RenderShader2d, Shader, UniformBuffer } from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const HELLO_TRIANGLE_WGSL = /* wgsl */ `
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
`;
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
		"A minimal fullscreen-quad fragment shader powered by [`RenderShader2d`](./documentation.html#render-shaders-2d) and a [`UniformBuffer`](./documentation.html#buffers).",
		"",
		"Each frame uploads an animated `vec4<f32>` color via `colorBuffer.write(...)` while the shader reads auto-injected `time`, `execution_count`, `canvas_width`, and `canvas_height` built-in uniforms to center and gently breathe the triangle over a graphite coordinate grid.",
	].join("\n"),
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
