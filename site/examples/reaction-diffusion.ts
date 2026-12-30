import {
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

const RD_COMPUTE_WGSL = /* wgsl */ `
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
`;

const RD_RENDER_WGSL = /* wgsl */ `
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
`;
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
		"Gray-Scott reaction-diffusion running on a `256 × 256` `rgba16float` [`PingPongTexturePair`](./documentation.html#textures-samplers-ping-pong) with a repeating linear `ShaderSampler`.",
		"",
		"Each frame advances `8` compute substeps using `pair.swapAndBind(simShader, \"srcTex\", \"dstTex\")` to alternate sampled and write-only storage slots without recreating pipelines, then updates [`RenderShader2d`](./documentation.html#render-shaders-2d) via `renderShader.setBinding(\"fieldTex\", pair.read)`. Click the canvas or use **Reset** to re-seed.",
	].join("\n"),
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
