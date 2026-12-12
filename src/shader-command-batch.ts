import { Shader } from "./shader";
import { releasePassRecording } from "./pass-recording";

export { releasePassRecording, retainPassStaging } from "./pass-recording";

function assertDeviceReady(): GPUDevice {
	if (!Shader.isInitialized || !Shader.device) {
		throw new Error(
			"Call Shader.initialize() before recording or submitting shader passes."
		);
	}
	return Shader.device;
}

/**
 * Create a command encoder, run `record`, and return the unfinished encoder.
 * Does **not** call `finish()` or `queue.submit()`. Call those yourself, then
 * {@link releasePassRecording}.
 */
export function recordPasses(
	record: (encoder: GPUCommandEncoder) => void
): GPUCommandEncoder {
	const device = assertDeviceReady();
	const encoder = device.createCommandEncoder();
	record(encoder);
	return encoder;
}

/**
 * Create a command encoder, run `record`, finish, and submit once.
 * Releases any staging buffers retained during encoding.
 */
export function submitPasses(
	record: (encoder: GPUCommandEncoder) => void
): void {
	const device = assertDeviceReady();
	const encoder = device.createCommandEncoder();
	try {
		record(encoder);
		device.queue.submit([encoder.finish()]);
	} finally {
		releasePassRecording(encoder);
	}
}

/**
 * Lightweight helper for multi-pass compute/render recording on one encoder.
 *
 * - `new ShaderCommandBatch()` creates and owns an encoder; call {@link submit}.
 * - `new ShaderCommandBatch(existingEncoder)` wraps a caller-owned encoder —
 *   {@link submit} throws; finish/submit yourself, then {@link release}.
 */
export class ShaderCommandBatch {
	readonly encoder: GPUCommandEncoder;
	private readonly _ownsEncoder: boolean;
	private readonly _device: GPUDevice;
	private _submitted = false;
	private _released = false;

	constructor(encoder?: GPUCommandEncoder) {
		const device = assertDeviceReady();
		this._device = device;
		if (encoder) {
			this.encoder = encoder;
			this._ownsEncoder = false;
		} else {
			this.encoder = device.createCommandEncoder();
			this._ownsEncoder = true;
		}
	}

	/** Whether this batch created the encoder (and may finish/submit it). */
	get ownsEncoder(): boolean {
		return this._ownsEncoder;
	}

	/**
	 * Finish and submit the owned encoder once. Throws when wrapping a
	 * caller-supplied encoder — finish and submit that encoder yourself.
	 */
	submit(): void {
		if (!this._ownsEncoder) {
			throw new Error(
				"Cannot submit a caller-supplied encoder via ShaderCommandBatch; finish and submit it yourself, then call release()."
			);
		}
		if (this._submitted) {
			throw new Error("ShaderCommandBatch has already been submitted.");
		}
		const device = assertDeviceReady();
		if (device !== this._device) {
			throw new Error("Cannot submit a ShaderCommandBatch created on a previous device.");
		}
		device.queue.submit([this.encoder.finish()]);
		this._submitted = true;
		this.release();
	}

	/**
	 * Destroy staging buffers retained for this encoder. Call after an external
	 * submit when using a caller-supplied encoder. No-op after {@link submit}.
	 */
	release(): void {
		if (this._released) return;
		this._released = true;
		releasePassRecording(this.encoder);
	}

	/** Create a batch, run `record`, and submit once. */
	static run(record: (batch: ShaderCommandBatch) => void): void {
		const batch = new ShaderCommandBatch();
		try {
			record(batch);
			batch.submit();
		} catch (error) {
			batch.release();
			throw error;
		}
	}
}
