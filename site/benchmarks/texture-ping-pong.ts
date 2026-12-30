/**
 * Benchmark Scenario 5: Texture Ping-Pong Frame Time
 *
 * Measures sustained 1024 × 1024 rgba8unorm `PingPongTexturePair` frame time
 * combining a compute update pass (`dispatchFor`), in-place bind-group swap
 * (`pair.swapAndBind`), and an offscreen `RenderShader2d` present pass
 * (`setBinding` + `pass`).
 */

import {
	ComputeShader,
	PingPongTexturePair,
	RenderShader2d,
	ShaderSampler,
	ShaderTexture,
	dispatchSize,
	measurePass,
} from "simple-compute-shaders";
import { ensureBenchDevice, probeGpuPassTimestampMs } from "./env";
import {
	type BenchScenario,
	type BenchSecondaryMetric,
	formatRatePerSecond,
} from "./scenarios";

export const PING_PONG_WIDTH = 1024;
export const PING_PONG_HEIGHT = 1024;
export const PING_PONG_TEXELS = PING_PONG_WIDTH * PING_PONG_HEIGHT;
export const PING_PONG_BYTES = PING_PONG_TEXELS * 4;
export const PING_PONG_WORKGROUP_SIZE: [number, number, number] = [16, 16, 1];

const PING_PONG_COMPUTE_WGSL = /* wgsl */ `
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
	if (gid.x >= 1024u || gid.y >= 1024u) {
		return;
	}

	let texel = 1.0 / 1024.0;
	let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * texel;

	let center = textureSampleLevel(srcTex, texSampler, uv, 0.0);
	let north = textureSampleLevel(srcTex, texSampler, uv + vec2<f32>(0.0, -texel), 0.0);
	let south = textureSampleLevel(srcTex, texSampler, uv + vec2<f32>(0.0, texel), 0.0);
	let east = textureSampleLevel(srcTex, texSampler, uv + vec2<f32>(texel, 0.0), 0.0);
	let west = textureSampleLevel(srcTex, texSampler, uv + vec2<f32>(-texel, 0.0), 0.0);

	let avg = (center * 2.0 + north + south + east + west) / 6.0;
	let next = clamp(avg * 0.995 + vec4<f32>(0.002, 0.003, 0.001, 0.0), vec4<f32>(0.0), vec4<f32>(1.0));
	textureStore(dstTex, vec2<i32>(gid.xy), vec4<f32>(next.rgb, 1.0));
}
`;

const PING_PONG_PRESENT_WGSL = /* wgsl */ `
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let uv = vec2<f32>(fragPosition.x, 1.0 - fragPosition.y);
	let sampled = textureSample(fieldTex, texSampler, uv);
	return vec4<f32>(sampled.rgb, 1.0);
}
`;

let pair: PingPongTexturePair | null = null;
let sampler: ShaderSampler | null = null;
let presentTarget: ShaderTexture | null = null;
let compute: ComputeShader | null = null;
let present: RenderShader2d | null = null;

function createSeedRgbaBytes(): Uint8Array {
	const data = new Uint8Array(PING_PONG_BYTES);
	for (let y = 0; y < PING_PONG_HEIGHT; y += 1) {
		for (let x = 0; x < PING_PONG_WIDTH; x += 1) {
			const offset = (y * PING_PONG_WIDTH + x) * 4;
			data[offset] = (x * 255) / (PING_PONG_WIDTH - 1);
			data[offset + 1] = (y * 255) / (PING_PONG_HEIGHT - 1);
			data[offset + 2] = ((x ^ y) & 255);
			data[offset + 3] = 255;
		}
	}
	return data;
}

function teardown(): void {
	const activePresent = present;
	const activeCompute = compute;
	const activePresentTarget = presentTarget;
	const activeSampler = sampler;
	const activePair = pair;

	present = null;
	compute = null;
	presentTarget = null;
	sampler = null;
	pair = null;

	const resources: Array<{ dispose(): void } | null> = [
		activePresent,
		activeCompute,
		activePresentTarget,
		activeSampler,
		activePair,
	];

	for (const resource of resources) {
		if (!resource) {
			continue;
		}
		try {
			resource.dispose();
		} catch {
			// Ignore disposal errors (e.g. after WebGPU device loss) to keep teardown idempotent.
		}
	}
}

async function setup(): Promise<void> {
	teardown();
	try {
		const { device } = await ensureBenchDevice();

		pair = new PingPongTexturePair({
			format: "rgba8unorm",
			width: PING_PONG_WIDTH,
			height: PING_PONG_HEIGHT,
			canCopyDst: true,
			label: "bench-ping-pong",
		});

		pair.read.write(createSeedRgbaBytes());
		await device.queue.onSubmittedWorkDone();

		sampler = new ShaderSampler({
			magFilter: "linear",
			minFilter: "linear",
			addressModeU: "clamp-to-edge",
			addressModeV: "clamp-to-edge",
			label: "bench-ping-pong-sampler",
		});

		presentTarget = new ShaderTexture({
			dataType: "texture_2d<f32>",
			format: "rgba8unorm",
			width: PING_PONG_WIDTH,
			height: PING_PONG_HEIGHT,
			canRenderAttachment: true,
			label: "bench-ping-pong-present",
		});

		compute = new ComputeShader({
			label: "bench-ping-pong-compute",
			code: PING_PONG_COMPUTE_WGSL,
			workgroupCount: dispatchSize(
				[PING_PONG_WIDTH, PING_PONG_HEIGHT],
				PING_PONG_WORKGROUP_SIZE,
			),
			workgroupSize: PING_PONG_WORKGROUP_SIZE,
			bindingLayouts: [
				{
					default: [
						{
							type: "var",
							name: "srcTex",
							binding: pair.read,
						},
						{
							type: "var",
							name: "texSampler",
							binding: sampler,
						},
						{
							type: "write-only-texture",
							name: "dstTex",
							binding: pair.write,
						},
					],
				},
			],
		});

		present = new RenderShader2d({
			label: "bench-ping-pong-present-shader",
			target: presentTarget,
			code: PING_PONG_PRESENT_WGSL,
			bindingLayouts: [
				{
					default: [
						{
							type: "var",
							name: "fieldTex",
							binding: pair.read,
						},
						{
							type: "var",
							name: "texSampler",
							binding: sampler,
						},
					],
				},
			],
		});

		await Promise.all([compute.ready, present.ready]);
	} catch (error) {
		teardown();
		throw error;
	}
}

async function runIteration(): Promise<number> {
	if (!compute || !present || !pair) {
		throw new Error(
			"texture-ping-pong scenario is not initialized. Call setup() first.",
		);
	}
	const activeCompute = compute;
	const activePresent = present;
	const activePair = pair;
	const { cpuMs } = await measurePass(() => {
		activeCompute.dispatchFor(PING_PONG_WIDTH, PING_PONG_HEIGHT);
		activePair.swapAndBind(activeCompute, "srcTex", "dstTex");
		activePresent.setBinding("fieldTex", activePair.read);
		activePresent.pass();
	});
	return cpuMs;
}

async function runGpuTimestampProbe(): Promise<number | null> {
	if (!compute || !present || !pair) {
		return null;
	}
	const activeCompute = compute;
	const activePresent = present;
	const activePair = pair;
	return probeGpuPassTimestampMs((encoder) => {
		activeCompute.encodePassFor(encoder, PING_PONG_WIDTH, PING_PONG_HEIGHT);
		activePair.swapAndBind(activeCompute, "srcTex", "dstTex");
		activePresent.setBinding("fieldTex", activePair.read);
		activePresent.encodePass(encoder);
	});
}

function deriveMetrics(primaryMedian: number): BenchSecondaryMetric[] {
	return [
		{
			label: "Implied Frame Rate",
			value:
				Number.isFinite(primaryMedian) && primaryMedian > 0
					? `${(1000 / primaryMedian).toFixed(1)} fps`
					: "—",
		},
		{
			label: "Texel Throughput",
			value: formatRatePerSecond(PING_PONG_TEXELS, primaryMedian, "texels/s"),
		},
	];
}

export const texturePingPongScenario: BenchScenario = {
	id: "texture-ping-pong",
	name: "Texture Ping-Pong Frame Time",
	workloadLabel: "1024 × 1024 rgba8unorm · PingPongTexturePair + present",
	help: [
		"Measures sustained frame time at a fixed 1024 × 1024 rgba8unorm resolution (1,048,576 texels / 4 MiB per texture) using PingPongTexturePair (canCopyDst: true, seeded once before timing) and a linear clamp-to-edge ShaderSampler.",
		"Uses @workgroup_size(16, 16) matched to workgroupSize: [16, 16, 1] (64 × 64 workgroups) and runs W = 5 warm-up frames and K = 15 measured frames by default (configurable; measured minimum 5).",
		"Each frame executes 1 compute pass (compute.dispatchFor(1024, 1024)) sampling srcTex via a 5-tap textureSampleLevel stencil and writing dstTex via textureStore, swaps read/write slots via pair.swapAndBind(compute, \"srcTex\", \"dstTex\"), updates present.setBinding(\"fieldTex\", pair.read), and runs RenderShader2d.pass() into a 1024 × 1024 rgba8unorm offscreen ShaderTexture (canRenderAttachment: true, avoiding compositor vsync skew).",
		"Primary timing uses measurePass reporting median frame ms plus derived implied fps and texels/s. When the device exposes timestamp-query, runs a supplemental post-measurement GPU timestamp probe around one compute + present frame via createTimestampProfiler({ count: 2 }) with zero overhead added to the primary loop; skipped otherwise.",
	].join(" "),
	setup,
	runIteration,
	teardown,
	unit: "ms",
	lowerIsBetter: true,
	defaultWarmup: 5,
	defaultIterations: 15,
	supportsGpuTimestampProbe: true,
	runGpuTimestampProbe,
	deriveMetrics,
};
