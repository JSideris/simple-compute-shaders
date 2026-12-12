function assertPositiveInteger(value: number, label: string): void {
	if (!Number.isInteger(value) || value <= 0) {
		throw new Error(`${label} must be a positive integer (got ${value}).`);
	}
}

function assertNonNegativeInteger(value: number, label: string): void {
	if (!Number.isInteger(value) || value < 0) {
		throw new Error(`${label} must be a non-negative integer (got ${value}).`);
	}
}

/**
 * Ceil-divide a 1D element count by a workgroup size.
 * Equivalent to `Math.ceil(count / workgroupSize)` with validation.
 */
export function calcWorkgroups(count: number, workgroupSize: number): number {
	assertNonNegativeInteger(count, "Element count");
	assertPositiveInteger(workgroupSize, "Workgroup size");
	if (count === 0) return 0;
	return Math.ceil(count / workgroupSize);
}

type Dim1 = number;
type Dim2 = [number, number];
type Dim3 = [number, number, number];
type Dim = Dim1 | Dim2 | Dim3;

/** Element counts: a bare number is 1D (`[n, 1, 1]`). */
function normalizeElementDims(value: Dim): [number, number, number] {
	if (typeof value === "number") {
		return [value, 1, 1];
	}
	if (value.length === 2) {
		return [value[0], value[1], 1];
	}
	return [value[0], value[1], value[2]];
}

/**
 * Workgroup sizes: a bare number applies uniformly to all axes
 * (`[n, n, n]`). Tuples pad missing axes with `1`.
 */
function normalizeWorkgroupDims(value: Dim): [number, number, number] {
	if (typeof value === "number") {
		return [value, value, value];
	}
	if (value.length === 2) {
		return [value[0], value[1], 1];
	}
	return [value[0], value[1], value[2]];
}

/**
 * Compute 3D dispatch workgroup counts from problem dimensions and workgroup
 * sizes. Accepts 1D/2D/3D inputs. A scalar workgroup size applies to every
 * axis; a scalar element count is treated as 1D.
 */
export function dispatchSize(
	elements: Dim,
	workgroupSize: Dim
): [number, number, number] {
	const counts = normalizeElementDims(elements);
	const sizes = normalizeWorkgroupDims(workgroupSize);
	return [
		calcWorkgroups(counts[0], sizes[0]),
		calcWorkgroups(counts[1], sizes[1]),
		calcWorkgroups(counts[2], sizes[2]),
	];
}

/** Normalize a workgroup-size prop to a 3-tuple, validating each dimension. */
export function normalizeWorkgroupSize(
	workgroupSize?: number | [number, number] | [number, number, number]
): [number, number, number] {
	if (workgroupSize === undefined) {
		return [1, 1, 1];
	}
	const sizes = normalizeWorkgroupDims(workgroupSize);
	assertPositiveInteger(sizes[0], "Workgroup size x");
	assertPositiveInteger(sizes[1], "Workgroup size y");
	assertPositiveInteger(sizes[2], "Workgroup size z");
	return sizes;
}
