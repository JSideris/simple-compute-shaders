const stagingByEncoder = new WeakMap<GPUCommandEncoder, GPUBuffer[]>();

/**
 * Retain a transient staging buffer used for encoder-ordered uniform updates.
 * Buffers are destroyed by {@link releasePassRecording}.
 * @internal
 */
export function retainPassStaging(
	commandEncoder: GPUCommandEncoder,
	staging: GPUBuffer
): void {
	let list = stagingByEncoder.get(commandEncoder);
	if (!list) {
		list = [];
		stagingByEncoder.set(commandEncoder, list);
	}
	list.push(staging);
}

/**
 * Destroy staging buffers retained for a command encoder after it has been
 * submitted (or abandoned). Safe to call more than once.
 */
export function releasePassRecording(commandEncoder: GPUCommandEncoder): void {
	const list = stagingByEncoder.get(commandEncoder);
	if (!list) return;
	for (const buffer of list) {
		try {
			buffer.destroy();
		} catch {
			// Device may already be lost; ignore destroy failures during cleanup.
		}
	}
	stagingByEncoder.delete(commandEncoder);
}
