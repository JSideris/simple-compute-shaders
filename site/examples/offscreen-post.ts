import {
	RenderShader2d,
	Shader,
	ShaderSampler,
	ShaderTexture,
} from "simple-compute-shaders";
import { Example, type ExampleMetric } from "./example";

// #region setup
const OFFSCREEN_W = 800;
const OFFSCREEN_H = 450;

const SCENE_PASS_WGSL = /* wgsl */ `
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
`;

const POST_PASS_WGSL = /* wgsl */ `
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
`;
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
		"A two-pass post-processing pipeline rendering into an offscreen `800 × 450` `rgba8unorm` [`ShaderTexture`](./documentation.html#textures-samplers-ping-pong) (`canRenderAttachment: true`) before presenting to the canvas.",
		"",
		"Pass 1 (`RenderShader2d({ target })`) synthesizes animated interference rings and vector contours directly into `offscreenTarget` without binding a canvas, as covered in [Offscreen Chaining](./documentation.html#offscreen-chaining). Pass 2 samples `sceneTex` with a linear `clamp-to-edge` `ShaderSampler` to apply radial chromatic offset, fine scanlines, and a smooth vignette.",
	].join("\n"),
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
