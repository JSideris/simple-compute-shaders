/**
 * WebGPU device initialization with optional `"timestamp-query"` negotiation,
 * safe adapter/browser/OS environment collection, and supplemental GPU pass
 * timestamp probing for the Reproducible WebGPU Benchmarks page.
 */

import {
	Shader,
	createTimestampProfiler,
	recordPasses,
	releasePassRecording,
} from "simple-compute-shaders";
import { isWebGpuSupported } from "../utils/webgpu-guard";
import { BENCH_LIBRARY_VERSION, computeMedian } from "./scenarios";

export const ADAPTER_INFO_UNAVAILABLE =
	"Unavailable (browser did not expose adapter info)";
export const ADAPTER_WEBGPU_UNSUPPORTED =
	"Unavailable (WebGPU not supported)";
export const ADAPTER_PENDING_INIT =
	"Pending WebGPU initialization";

export const TIMESTAMP_STATUS_ACTIVE =
	"Active (timestamp-query enabled; supplemental GPU probe)";
export const TIMESTAMP_STATUS_UNAVAILABLE =
	"Unavailable (measurePass CPU wall-clock only)";
export const TIMESTAMP_STATUS_UNSUPPORTED =
	"Unavailable (WebGPU not supported)";
export const TIMESTAMP_STATUS_PENDING =
	"Pending WebGPU initialization";

export const DEFAULT_GPU_TIMESTAMP_PROBE_SAMPLES = 5;

export type BenchDeviceInfo = {
	device: GPUDevice;
	hasTimestampQuery: boolean;
	adapterLabel: string;
	isFallbackAdapter: boolean;
};

export type BenchEnvironmentInfo = {
	libraryVersion: string;
	browser: string;
	os: string;
	adapter: string;
	isFallbackAdapter: boolean;
	hasTimestampQuery: boolean;
	timestampQueryStatus: string;
	dateIso: string;
};

/**
 * Checks whether the given (or currently initialized) GPUDevice has the
 * `"timestamp-query"` feature enabled.
 */
export function hasDeviceTimestampQuery(device?: GPUDevice | null): boolean {
	const target = device ?? (Shader.isInitialized ? Shader.device : null);
	return Boolean(
		target?.features &&
			typeof target.features.has === "function" &&
			target.features.has("timestamp-query"),
	);
}

/**
 * Safely formats GPUAdapter metadata (`adapter.info` + `isFallbackAdapter`)
 * without assuming `Shader.adapter` or any individual info field is populated.
 */
export function formatAdapterInfo(adapter?: GPUAdapter | null): {
	label: string;
	isFallbackAdapter: boolean;
} {
	if (!adapter) {
		return {
			label: ADAPTER_INFO_UNAVAILABLE,
			isFallbackAdapter: false,
		};
	}

	let isFallbackAdapter = false;
	let vendor = "";
	let architecture = "";
	let device = "";
	let description = "";

	try {
		isFallbackAdapter = Boolean(adapter.isFallbackAdapter);
		const info = adapter.info;
		if (info) {
			vendor = typeof info.vendor === "string" ? info.vendor.trim() : "";
			architecture =
				typeof info.architecture === "string" ? info.architecture.trim() : "";
			device = typeof info.device === "string" ? info.device.trim() : "";
			description =
				typeof info.description === "string" ? info.description.trim() : "";
		}
	} catch {
		return {
			label: isFallbackAdapter
				? "Fallback adapter (no hardware details exposed)"
				: ADAPTER_INFO_UNAVAILABLE,
			isFallbackAdapter,
		};
	}

	const primary =
		description || [architecture, device].filter(Boolean).join(" ");

	let combined = "";
	if (primary) {
		if (vendor && !primary.toLowerCase().includes(vendor.toLowerCase())) {
			combined = `${vendor} ${primary}`;
		} else {
			combined = primary;
		}
	} else if (vendor) {
		combined = vendor;
	}

	if (isFallbackAdapter) {
		return {
			label: combined
				? `${combined} (fallback adapter)`
				: "Fallback adapter (no hardware details exposed)",
			isFallbackAdapter: true,
		};
	}

	return {
		label: combined || ADAPTER_INFO_UNAVAILABLE,
		isFallbackAdapter: false,
	};
}

/**
 * Ensures the library's WebGPU device is initialized, attempting to enable
 * `"timestamp-query"` first and falling back cleanly when unsupported.
 * Never calls `Shader.initialize()` when `navigator.gpu` is unavailable.
 */
export async function ensureBenchDevice(): Promise<BenchDeviceInfo> {
	if (!isWebGpuSupported()) {
		throw new Error("WebGPU is not available in this browser or context.");
	}

	if (!Shader.isInitialized) {
		try {
			await Shader.initialize({
				deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
			});
		} catch {
			// src/shader.ts resets shaderInitialized = false on rejection;
			// fall back cleanly to standard WebGPU initialization without timestamp-query.
			await Shader.initialize();
		}
	}

	const device = Shader.device;
	if (!device) {
		throw new Error("WebGPU device initialization did not produce a GPUDevice.");
	}

	const hasTimestampQuery = hasDeviceTimestampQuery(device);
	const adapter = formatAdapterInfo(Shader.adapter);

	return {
		device,
		hasTimestampQuery,
		adapterLabel: adapter.label,
		isFallbackAdapter: adapter.isFallbackAdapter,
	};
}

function matchVersion(ua: string, pattern: RegExp): string {
	const match = ua.match(pattern);
	return match?.[1] ? ` ${match[1]}` : "";
}

/**
 * Parses a human-readable browser name (and version when available) from `navigator.userAgent`.
 */
export function detectBrowser(nav?: Navigator): string {
	const targetNav =
		nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
	const ua = targetNav?.userAgent ?? "";
	if (!ua) {
		return "Unknown browser";
	}

	if (/\bEdg(?:A|iOS)?\//.test(ua)) {
		return `Edge${matchVersion(ua, /\bEdg(?:A|iOS)?\/([\d.]+)/)}`;
	}
	if (/\bOPR\//.test(ua)) {
		return `Opera${matchVersion(ua, /\bOPR\/([\d.]+)/)}`;
	}
	if (/\bChromium\//.test(ua)) {
		return `Chromium${matchVersion(ua, /\bChromium\/([\d.]+)/)}`;
	}
	if (/\bChrome\//.test(ua)) {
		return `Chrome${matchVersion(ua, /\bChrome\/([\d.]+)/)}`;
	}
	if (/\bFirefox\//.test(ua)) {
		return `Firefox${matchVersion(ua, /\bFirefox\/([\d.]+)/)}`;
	}
	if (/\bSafari\//.test(ua)) {
		return `Safari${matchVersion(ua, /\bVersion\/([\d.]+)/)}`;
	}

	return "Unknown browser";
}

/**
 * Detects a human-readable operating system label from `navigator.userAgent`.
 */
export function detectOS(nav?: Navigator): string {
	const targetNav =
		nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
	const ua = targetNav?.userAgent ?? "";
	if (!ua) {
		return "Unknown OS";
	}

	if (/iPhone|iPad|iPod/i.test(ua)) {
		return "iOS";
	}
	if (/Android/i.test(ua)) {
		return "Android";
	}
	if (/\bCrOS\b/i.test(ua)) {
		return "ChromeOS";
	}
	if (/Windows/i.test(ua)) {
		return "Windows";
	}
	if (/Macintosh|Mac OS X/i.test(ua)) {
		return "macOS";
	}
	if (/Linux/i.test(ua)) {
		return "Linux";
	}

	return "Unknown OS";
}

/**
 * Collects environment and WebGPU capability metadata for the Environment Honesty block
 * and CSV export headers.
 */
export function collectBenchEnvironment(options?: {
	libraryVersion?: string;
	now?: Date;
}): BenchEnvironmentInfo {
	const libraryVersion = options?.libraryVersion ?? BENCH_LIBRARY_VERSION;
	const dateIso = (options?.now ?? new Date()).toISOString();
	const browser = detectBrowser();
	const os = detectOS();

	if (!isWebGpuSupported()) {
		return {
			libraryVersion,
			browser,
			os,
			adapter: ADAPTER_WEBGPU_UNSUPPORTED,
			isFallbackAdapter: false,
			hasTimestampQuery: false,
			timestampQueryStatus: TIMESTAMP_STATUS_UNSUPPORTED,
			dateIso,
		};
	}

	if (!Shader.isInitialized) {
		return {
			libraryVersion,
			browser,
			os,
			adapter: ADAPTER_PENDING_INIT,
			isFallbackAdapter: false,
			hasTimestampQuery: false,
			timestampQueryStatus: TIMESTAMP_STATUS_PENDING,
			dateIso,
		};
	}

	const adapter = formatAdapterInfo(Shader.adapter);
	const hasTimestampQuery = hasDeviceTimestampQuery(Shader.device);

	return {
		libraryVersion,
		browser,
		os,
		adapter: adapter.label,
		isFallbackAdapter: adapter.isFallbackAdapter,
		hasTimestampQuery,
		timestampQueryStatus: hasTimestampQuery
			? TIMESTAMP_STATUS_ACTIVE
			: TIMESTAMP_STATUS_UNAVAILABLE,
		dateIso,
	};
}

/**
 * Runs a supplemental post-measurement GPU timestamp probe using `createTimestampProfiler`
 * and pass-level `timestampWrites` when `"timestamp-query"` is enabled on the device.
 * Returns the median GPU pass duration in milliseconds, or `null` when unavailable or if
 * the probe encounters a driver/validation error.
 */
export async function probeGpuPassTimestampMs(
	recordWork: (encoder: GPUCommandEncoder) => void,
	options?: {
		sampleCount?: number;
		device?: GPUDevice;
	},
): Promise<number | null> {
	const device =
		options?.device ?? (Shader.isInitialized ? Shader.device : undefined);
	if (!device || !hasDeviceTimestampQuery(device)) {
		return null;
	}

	try {
		const profiler = createTimestampProfiler({ device, count: 2 });
		const resolveBuffer = device.createBuffer({
			label: "bench-timestamp-resolve",
			size: 16,
			usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
		});
		const readbackBuffer = device.createBuffer({
			label: "bench-timestamp-readback",
			size: 16,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
		});

		const count = Math.max(
			1,
			Math.floor(options?.sampleCount ?? DEFAULT_GPU_TIMESTAMP_PROBE_SAMPLES),
		);
		const samples: number[] = [];

		try {
			const useRecordPasses =
				Shader.isInitialized && Shader.device === device;

			for (let i = 0; i < count; i += 1) {
				const encodeTimestampedWork = (enc: GPUCommandEncoder): void => {
					enc
						.beginComputePass({
							label: "bench-timestamp-begin",
							timestampWrites: {
								querySet: profiler.querySet,
								beginningOfPassWriteIndex: 0,
							},
						})
						.end();
					recordWork(enc);
					enc
						.beginComputePass({
							label: "bench-timestamp-end",
							timestampWrites: {
								querySet: profiler.querySet,
								endOfPassWriteIndex: 1,
							},
						})
						.end();
					enc.resolveQuerySet(profiler.querySet, 0, 2, resolveBuffer, 0);
					enc.copyBufferToBuffer(resolveBuffer, 0, readbackBuffer, 0, 16);
				};

				let encoder: GPUCommandEncoder | undefined;
				try {
					if (useRecordPasses) {
						encoder = recordPasses(encodeTimestampedWork);
					} else {
						encoder = device.createCommandEncoder();
						encodeTimestampedWork(encoder);
					}
					device.queue.submit([encoder.finish()]);
				} finally {
					if (encoder) {
						releasePassRecording(encoder);
					}
				}

				await readbackBuffer.mapAsync(GPUMapMode.READ);
				try {
					const timestamps = new BigUint64Array(
						readbackBuffer.getMappedRange(0, 16),
					);
					if (timestamps.length >= 2 && timestamps[1] >= timestamps[0]) {
						const deltaMs = Number(timestamps[1] - timestamps[0]) / 1e6;
						if (Number.isFinite(deltaMs) && deltaMs >= 0) {
							samples.push(deltaMs);
						}
					}
				} finally {
					readbackBuffer.unmap();
				}
			}
		} finally {
			profiler.destroy();
			resolveBuffer.destroy();
			readbackBuffer.destroy();
		}

		if (samples.length === 0) {
			return null;
		}
		return computeMedian(samples);
	} catch {
		return null;
	}
}
