import {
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

const INTEGRATE_WGSL = /* wgsl */ `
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
`;

const RESOLVE_WGSL = /* wgsl */ `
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
`;

const RENDER_FIELD_WGSL = /* wgsl */ `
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
`;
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
		"Integrates `16,384` GPU particles stored in an AoS `struct Particle` [`StorageBuffer`](./documentation.html#buffers) (`position: vec2<f32>`, `velocity: vec2<f32>`) using [`ComputeShader.dispatchFor()`](./documentation.html#compute-shaders).",
		"",
		"The integration pass advances particles through a curl/swirl vector field and splats counts into an `array<atomic<u32>>` bin buffer. A second compute pass atomically clears each bin via `atomicExchange` and blends exponential trails into a plain `array<f32>` field, which [`RenderShader2d`](./documentation.html#render-shaders-2d) visualizes fullscreen with bilinear filtering.",
	].join("\n"),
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
