/**
 * Benchmark Scenario 4: Zero-Copy Compute→Render vs CPU Round-Trip
 *
 * Compares a zero-copy GPU-chained `ComputeShader` → `RenderShader2d` pipeline
 * (`submitPasses` + `encodePass`) against a CPU round-trip
 * (`dispatch` → `await read` → deterministic host touch → `write` → `pass`)
 * over an identical 512 × 512 f32 scalar field (1 MiB) rendered into an
 * offscreen 512 × 512 rgba8unorm `ShaderTexture` (`canRenderAttachment: true`).
 */

import {
	ComputeShader,
	RenderShader2d,
	ShaderTexture,
	StorageBuffer,
	dispatchSize,
	measurePass,
	submitPasses,
} from "simple-compute-shaders";
import { ensureBenchDevice, probeGpuPassTimestampMs } from "./env";
import {
	type BenchScenario,
	type BenchSecondaryMetric,
	formatMs,
} from "./scenarios";

export const CHAIN_GRID_WIDTH = 512;
export const CHAIN_GRID_HEIGHT = 512;
export const CHAIN_FIELD_ELEMENTS = CHAIN_GRID_WIDTH * CHAIN_GRID_HEIGHT;
export const CHAIN_FIELD_BYTES =
	CHAIN_FIELD_ELEMENTS * Float32Array.BYTES_PER_ELEMENT;
export const CHAIN_WORKGROUP_SIZE: [number, number, number] = [16, 16, 1];

const CHAIN_COMPUTE_WGSL = /* wgsl */ `
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
	if (gid.x >= 512u || gid.y >= 512u) {
		return;
	}
	let fx = f32(gid.x) * 0.024543693;
	let fy = f32(gid.y) * 0.024543693;
	let phase = f32(execution_count % 1024u) * 0.03125;
	let wave = 0.5 + 0.25 * sin(fx + phase) + 0.25 * cos(fy - phase * 0.5);
	field[gid.y * 512u + gid.x] = clamp(wave, 0.0, 1.0);
}
`;

const CHAIN_RENDER_WGSL = /* wgsl */ `
@fragment
fn main(@location(0) fragPosition: vec4<f32>) -> @location(0) vec4<f32> {
	let x = min(u32(clamp(fragPosition.x, 0.0, 0.999999) * 512.0), 511u);
	let y = min(u32(clamp(fragPosition.y, 0.0, 0.999999) * 512.0), 511u);
	let v = clamp(field[y * 512u + x], 0.0, 1.0);
	return vec4<f32>(v * 0.22, v * 0.95, v * 0.64, 1.0);
}
`;

let fieldBuf: StorageBuffer | null = null;
let cpuUploadBuf: StorageBuffer | null = null;
let renderTarget: ShaderTexture | null = null;
let compute: ComputeShader | null = null;
let renderA: RenderShader2d | null = null;
let renderB: RenderShader2d | null = null;

function teardown(): void {
	const activeRenderB = renderB;
	const activeRenderA = renderA;
	const activeCompute = compute;
	const activeRenderTarget = renderTarget;
	const activeCpuUploadBuf = cpuUploadBuf;
	const activeFieldBuf = fieldBuf;

	renderB = null;
	renderA = null;
	compute = null;
	renderTarget = null;
	cpuUploadBuf = null;
	fieldBuf = null;

	const resources: Array<{ dispose(): void } | null> = [
		activeRenderB,
		activeRenderA,
		activeCompute,
		activeRenderTarget,
		activeCpuUploadBuf,
		activeFieldBuf,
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
		await ensureBenchDevice();

		fieldBuf = new StorageBuffer({
			dataType: "array<f32>",
			size: CHAIN_FIELD_ELEMENTS,
			canCopySrc: true,
		});

		cpuUploadBuf = new StorageBuffer({
			dataType: "array<f32>",
			size: CHAIN_FIELD_ELEMENTS,
			canCopyDst: true,
		});

		renderTarget = new ShaderTexture({
			dataType: "texture_2d<f32>",
			format: "rgba8unorm",
			width: CHAIN_GRID_WIDTH,
			height: CHAIN_GRID_HEIGHT,
			canRenderAttachment: true,
			label: "bench-chain-target",
		});

		compute = new ComputeShader({
			label: "bench-chain-compute",
			code: CHAIN_COMPUTE_WGSL,
			workgroupCount: dispatchSize(
				[CHAIN_GRID_WIDTH, CHAIN_GRID_HEIGHT],
				CHAIN_WORKGROUP_SIZE,
			),
			workgroupSize: CHAIN_WORKGROUP_SIZE,
			bindingLayouts: [
				{
					default: [
						{
							type: "storage",
							name: "field",
							binding: fieldBuf,
						},
					],
				},
			],
		});

		renderA = new RenderShader2d({
			label: "bench-chain-render-a",
			target: renderTarget,
			code: CHAIN_RENDER_WGSL,
			bindingLayouts: [
				{
					default: [
						{
							type: "read-only-storage",
							name: "field",
							binding: fieldBuf,
						},
					],
				},
			],
		});

		renderB = new RenderShader2d({
			label: "bench-chain-render-b",
			target: renderTarget,
			code: CHAIN_RENDER_WGSL,
			bindingLayouts: [
				{
					default: [
						{
							type: "read-only-storage",
							name: "field",
							binding: cpuUploadBuf,
						},
					],
				},
			],
		});

		await Promise.all([compute.ready, renderA.ready, renderB.ready]);
	} catch (error) {
		teardown();
		throw error;
	}
}

async function runIteration(): Promise<number> {
	if (!compute || !renderA) {
		throw new Error(
			"compute-to-render-chain scenario is not initialized. Call setup() first.",
		);
	}
	const activeCompute = compute;
	const activeRenderA = renderA;
	const { cpuMs } = await measurePass(() => {
		submitPasses((encoder) => {
			activeCompute.encodePass(encoder);
			activeRenderA.encodePass(encoder);
		});
	});
	return cpuMs;
}

async function runPathBIteration(): Promise<number> {
	if (!compute || !fieldBuf || !cpuUploadBuf || !renderB) {
		throw new Error(
			"compute-to-render-chain scenario is not initialized. Call setup() first.",
		);
	}
	const activeCompute = compute;
	const activeFieldBuf = fieldBuf;
	const activeCpuUploadBuf = cpuUploadBuf;
	const activeRenderB = renderB;
	const { cpuMs } = await measurePass(async () => {
		activeCompute.dispatch();
		const host = (await activeFieldBuf.read()) as Float32Array;
		// Deterministic lightweight CPU touch verifying host access
		for (let i = 0; i < host.length; i += 64) {
			host[i] = host[i] * 0.999 + 0.001;
		}
		activeCpuUploadBuf.write(host);
		activeRenderB.pass();
	});
	return cpuMs;
}

async function runGpuTimestampProbe(): Promise<number | null> {
	if (!compute || !renderA) {
		return null;
	}
	const activeCompute = compute;
	const activeRenderA = renderA;
	return probeGpuPassTimestampMs((encoder) => {
		activeCompute.encodePass(encoder);
		activeRenderA.encodePass(encoder);
	});
}

function deriveMetrics(
	primaryMedian: number,
	_samples: readonly number[],
	comparisonMedian?: number,
): BenchSecondaryMetric[] {
	const hasComparison =
		comparisonMedian !== undefined && Number.isFinite(comparisonMedian);
	const hasPrimary = Number.isFinite(primaryMedian);

	return [
		{
			label: "Path A Zero-Copy Median",
			value: formatMs(primaryMedian),
		},
		{
			label: "Path B CPU Round-Trip Median",
			value: hasComparison ? formatMs(comparisonMedian) : "—",
		},
		{
			label: "Speedup (B / A)",
			value:
				hasComparison && hasPrimary && primaryMedian > 0
					? `${(comparisonMedian / primaryMedian).toFixed(2)}×`
					: "—",
		},
		{
			label: "Saved Latency",
			value:
				hasComparison && hasPrimary
					? `${(comparisonMedian - primaryMedian).toFixed(2)} ms`
					: "—",
		},
	];
}

export const computeToRenderChainScenario: BenchScenario = {
	id: "compute-to-render-chain",
	name: "Zero-Copy Compute→Render vs CPU Round-Trip",
	workloadLabel:
		"512 × 512 f32 (1 MiB) · @workgroup_size(16, 16) · offscreen rgba8unorm",
	help: [
		"Compares two GPU execution patterns over a fixed 512 × 512 (262,144 f32 / 1 MiB) scalar field using @workgroup_size(16, 16) matched to workgroupSize: [16, 16, 1] (32 × 32 workgroups).",
		"Runs W = 5 warm-up iterations and K = 15 measured iterations by default (configurable; measured minimum 5) for both paths (Path A executes W + K first, followed by Path B W + K).",
		"Path A (Zero-Copy GPU Chain) submits compute.encodePass(encoder) and renderA.encodePass(encoder) in a single submitPasses call with zero host copies. Path B (CPU Round-Trip) runs compute.dispatch(), awaits fieldBuf.read(), performs a deterministic stride-64 CPU touch, uploads via cpuUploadBuf.write(host), and executes renderB.pass().",
		"Disclosure: RenderShader2d rendering cost into a fixed 512 × 512 rgba8unorm offscreen ShaderTexture (canRenderAttachment: true) is included identically in both paths; rendering offscreen avoids compositor vsync clamping.",
		"Primary timing uses measurePass for both paths. When the device exposes timestamp-query, runs a supplemental post-measurement GPU timestamp probe on Path A via createTimestampProfiler({ count: 2 }) with zero overhead added to the primary loops; skipped otherwise.",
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
	comparison: {
		pathALabel: "Zero-Copy GPU Chain (submitPasses)",
		pathACsvKey: "zero_copy_submit_passes",
		pathBLabel: "CPU Round-Trip (dispatch→read→write→pass)",
		pathBCsvKey: "cpu_roundtrip",
		runPathBIteration,
	},
	deriveMetrics,
};
