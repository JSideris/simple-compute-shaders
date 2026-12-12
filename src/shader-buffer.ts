import { Shader } from "./shader";
import { retainPassStaging } from "./pass-recording";

export type WgslPrimative = `${"u" | "f" | "i"}32` | "bool";
export type WgslAtomic = `atomic<${"u32"|"i32"}>`;
export type WgslVec = `vec${2 | 3 | 4}<${WgslPrimative}>`;
export type WgslMatrix = `mat${2 | 3 | 4}x${2 | 3 | 4}<${WgslPrimative}>`;
export type WgslArray = `array<${WgslPrimative | WgslVec | WgslMatrix | WgslAtomic}>`;
export type WgslSampler = "sampler" | "sampler_comparison";
export type WgslStorageFormat = 
  | "rgba8unorm"      // 8-bit normalized (0.0-1.0)
  | "rgba8snorm"      // 8-bit signed normalized (-1.0-1.0)
  | "rgba8uint"       // 8-bit unsigned integer
  | "rgba8sint"       // 8-bit signed integer
  | "rgba16uint"      // 16-bit unsigned integer
  | "rgba16sint"      // 16-bit signed integer
  | "rgba16float"     // 16-bit float
  | "rgba32uint"      // 32-bit unsigned integer
  | "rgba32sint"      // 32-bit signed integer
  | "rgba32float"     // 32-bit float
export type WgslTexture = 
  | `texture_1d<${WgslPrimative}>`
  | `texture_2d<${WgslPrimative}>`
  | `texture_2d_array<${WgslPrimative}>`
  | `texture_3d<${WgslPrimative}>`
  | `texture_cube<${WgslPrimative}>`
  | `texture_cube_array<${WgslPrimative}>`
  | `texture_multisampled_2d<${WgslPrimative}>`
  | "texture_depth_2d"
  | "texture_depth_2d_array"
  | "texture_depth_cube"
  | "texture_depth_cube_array"
  | "texture_depth_multisampled_2d"
  | `texture_storage_1d<${WgslStorageFormat}, ${"read" | "write" | "read_write"}>`
  | `texture_storage_2d<${WgslStorageFormat}, ${"read" | "write" | "read_write"}>`
  | `texture_storage_2d_array<${WgslStorageFormat}, ${"read" | "write" | "read_write"}>`
  | `texture_storage_3d<${WgslStorageFormat}, ${"read" | "write" | "read_write"}>`
  | "texture_external";
export type WgslStruct = `struct`; // Special case.

/**
 * Describes the buffer usage configuration for a GPU buffer.
 */
export type Usage = {
	// /**
	//  * Whether the buffer can be mapped for reading.
	//  * This allows CPU access to the buffer data for reading purposes.
	//  */
	// canMapRead?: boolean;

	// /**
	//  * Whether the buffer can be mapped for writing.
	//  * This allows CPU access to the buffer data for writing purposes.
	//  */
	// canMapWrite?: boolean;

	/**
	 * Whether the buffer can be used as a source for copy operations.
	 * This allows the buffer data to be copied to other buffers or textures.
	 */
	canCopySrc?: boolean;

	/**
	 * Whether the buffer can be used as a destination for copy operations.
	 * This allows other buffers or textures to copy their data into this buffer.
	 */
	canCopyDst?: boolean;

	/**
	 * Whether the buffer can be used for query result resolution.
	 * Typically used for resolving the results of GPU queries.
	 */
	canQueryResolve?: boolean;
};

/**
 * A struct field descriptor. Nested structs set `dataType: "struct"` and provide `fields`.
 *
 * Note: WGSL `bool` is not host-shareable in uniform/storage buffers; this library maps
 * `bool` to a 4-byte `u32` (0/1) for JS ↔ GPU transfers.
 */
export type StructField = {
	name: string;
	dataType: WgslPrimative | WgslVec | WgslMatrix | WgslAtomic | WgslStruct;
	offset?: number; // for manual alignment control
	structName?: string;
	fields?: StructField[];
};

export type BufferProps = {
	initialValue?: ArrayLike<number>,
} & (
	{
		dataType: WgslPrimative | WgslVec | WgslMatrix | WgslAtomic;

	} | {
		dataType: WgslArray;
		/**
		 * The number of elements in the buffer.
		 */
		size: number,
	} | {
		dataType: WgslStruct;
		structName: string;
		/**
		 * Number of struct elements (array-of-structs). Defaults to 1.
		 */
		size?: number;
		fields: StructField[];
	}
) & Usage;

type MatrixShape = { columns: number; rows: number };

function roundUp(alignment: number, size: number): number {
	return Math.ceil(size / alignment) * alignment;
}

function parseMatrixType(type: string): MatrixShape | null {
	const match = /^mat([234])x([234])/.exec(type);
	if (!match) return null;
	return { columns: Number(match[1]), rows: Number(match[2]) };
}

/** Column stride in bytes for matCxR with 4-byte components (vec3 columns pad to 16). */
function getMatrixColumnStride(rows: number): number {
	return rows === 2 ? 8 : 16;
}

function calculateBufferSize(props: {
	dataType: string,
	size?: number,
	fields?: StructField[],
	uniform?: boolean,
}): number {
	if (props.dataType === "struct") {
		if (!props.fields) throw new Error("Fields must be provided for struct types");
		return calculateStructSize(props.fields, props.size || 1, props.uniform ?? false);
	}

	if (props.dataType.startsWith("array")) {
		const elementType = props.dataType.match(/array<(.+)>/)?.[1];
		if (!elementType) throw new Error(`Invalid array type: ${props.dataType}`);
		if (!props.size) throw new Error("Size must be provided for array types");
		return getTypeStride(elementType, undefined, props.uniform ?? false) * props.size;
	}

	return getTypeSize(props.dataType);
}

function calculateStructSize(fields: StructField[], count: number = 1, uniform: boolean = false): number {
	return getStructSize(fields, uniform) * count;
}

/**
 * WGSL structure size. In the uniform address space, structure alignment is at least 16,
 * so array-of-struct element strides are multiples of 16 as required by WGSL §14.4.
 */
function getStructSize(fields: StructField[], uniform: boolean = false): number {
	let offset = 0;

	for (const field of fields) {
		const fieldAlign = getTypeAlignment(field.dataType, field.fields, uniform);
		const fieldSize = getTypeSize(field.dataType, field.fields, uniform);

		offset = roundUp(fieldAlign, offset);

		if (field.offset !== undefined) {
			offset = Math.max(offset, field.offset);
		}

		offset += fieldSize;
	}

	const structAlign = getTypeAlignment("struct", fields, uniform);
	return roundUp(structAlign, offset);
}

function getTypeAlignment(type: string, fields?: StructField[], uniform: boolean = false): number {
	if (type === "struct") {
		if (!fields || fields.length === 0) return uniform ? 16 : 1;
		const memberAlign = Math.max(
			...fields.map((field) => getTypeAlignment(field.dataType, field.fields, uniform))
		);
		// Uniform address space: structure alignment is at least 16.
		return uniform ? Math.max(16, memberAlign) : memberAlign;
	}
	if (type === "bool" || type === "f32" || type === "u32" || type === "i32") return 4;
	if (type.startsWith("atomic<")) return 4;
	if (type.startsWith("vec2")) return 8;
	if (type.startsWith("vec3") || type.startsWith("vec4")) return 16;

	const matrix = parseMatrixType(type);
	if (matrix) return getMatrixColumnStride(matrix.rows);

	return 4;
}

function getTypeSize(type: string, fields?: StructField[], uniform: boolean = false): number {
	if (type === "struct") {
		if (!fields) throw new Error("Fields must be provided for nested struct types");
		return getStructSize(fields, uniform);
	}
	if (type === "bool" || type === "f32" || type === "u32" || type === "i32") return 4;
	if (type.startsWith("atomic<")) return 4;
	if (type.startsWith("vec2")) return 8;
	if (type.startsWith("vec3")) return 12;
	if (type.startsWith("vec4")) return 16;

	const matrix = parseMatrixType(type);
	if (matrix) return matrix.columns * getMatrixColumnStride(matrix.rows);

	return 4;
}

/**
 * Array element stride: roundUp(alignOf(E), sizeOf(E)).
 * In the uniform address space the stride must also be a multiple of 16.
 */
function getTypeStride(type: string, fields?: StructField[], uniform: boolean = false): number {
	let stride = roundUp(getTypeAlignment(type, fields, uniform), getTypeSize(type, fields, uniform));
	if (uniform) {
		stride = roundUp(16, stride);
	}
	return stride;
}

/** Stable base name for nested structs (named or parent_field fallback). */
function getNestedStructBaseName(parentStructName: string, field: StructField): string {
	return field.structName ?? `${parentStructName}_${field.name}`;
}

/** Natural WGSL alignment of a field's store type (before uniform RequiredAlignOf). */
function getNaturalWgslAlignment(field: StructField): number {
	if (field.dataType === "struct") {
		if (!field.fields || field.fields.length === 0) return 1;
		return Math.max(...field.fields.map((nested) => getNaturalWgslAlignment(nested)));
	}
	if (field.dataType === "bool" || field.dataType === "f32" || field.dataType === "u32" || field.dataType === "i32") {
		return 4;
	}
	if (field.dataType.startsWith("atomic<")) return 4;
	if (field.dataType.startsWith("vec2")) return 8;
	if (field.dataType.startsWith("vec3") || field.dataType.startsWith("vec4")) return 16;
	const matrix = parseMatrixType(field.dataType);
	if (matrix) return getMatrixColumnStride(matrix.rows);
	return 4;
}

/** Host-shareable WGSL type for a struct field (`bool` maps to `u32`). */
function fieldToWgslType(field: StructField, parentStructName: string, uniform: boolean): string {
	if (field.dataType === "struct") {
		if (!field.fields) throw new Error(`Nested struct field "${field.name}" is missing fields`);
		const baseName = getNestedStructBaseName(parentStructName, field);
		return getPaddedUniformStructName(baseName, field.fields, uniform);
	}
	if (field.dataType === "bool") return "u32";
	return field.dataType;
}

function getFieldOffsets(fields: StructField[], uniform: boolean): number[] {
	let offset = 0;
	const offsets: number[] = [];

	for (const field of fields) {
		const fieldAlign = getTypeAlignment(field.dataType, field.fields, uniform);
		const fieldSize = getTypeSize(field.dataType, field.fields, uniform);
		offset = roundUp(fieldAlign, offset);
		if (field.offset !== undefined) {
			offset = Math.max(offset, field.offset);
		}
		offsets.push(offset);
		offset += fieldSize;
	}

	return offsets;
}

/** Strip host-only `offset` overrides so layout matches a natural WGSL struct declaration. */
function withoutExplicitOffsets(fields: StructField[]): StructField[] {
	return fields.map((field) => ({
		...field,
		offset: undefined,
		fields: field.fields ? withoutExplicitOffsets(field.fields) : undefined,
	}));
}

/**
 * True when the host uniform layout diverges from the natural WGSL struct layout
 * in size, member offsets, or nested companion requirements.
 *
 * Natural WGSL ignores user-supplied `field.offset` (there is no `@offset` in the
 * user's struct); the host uniform layout applies those overrides.
 */
function structNeedsUniformPadding(fields: StructField[]): boolean {
	const naturalFields = withoutExplicitOffsets(fields);

	if (getStructSize(fields, true) !== getStructSize(naturalFields, false)) {
		return true;
	}

	const naturalOffsets = getFieldOffsets(naturalFields, false);
	const hostUniformOffsets = getFieldOffsets(fields, true);
	if (naturalOffsets.some((offset, index) => offset !== hostUniformOffsets[index])) {
		return true;
	}

	for (const field of fields) {
		if (field.dataType === "struct" && field.fields && structNeedsUniformPadding(field.fields)) {
			return true;
		}
	}

	return false;
}

function sanitizeWgslTypeName(type: string): string {
	return type.replace(/[<>]/g, "").replace(/,/g, "_");
}

function getUniformArrayElementWrapperName(elementType: string): string {
	return `${sanitizeWgslTypeName(elementType)}_scs_uniform_elem`;
}

function uniformArrayNeedsElementWrapper(elementType: string, fields?: StructField[]): boolean {
	return getTypeStride(elementType, fields, true) !== getTypeStride(elementType, fields, false);
}

/**
 * Uniform buffers cannot rely on address-space auto-padding: WGSL requires the
 * declared struct/array layout to already satisfy 16-byte stride rules. When the
 * natural struct size is not a multiple of 16, emit a companion type with `@size`.
 */
function getPaddedUniformStructName(structName: string, fields: StructField[], uniform: boolean): string {
	if (uniform && structNeedsUniformPadding(fields)) {
		return `${structName}_scs_uniform`;
	}
	return structName;
}

function isPowerOfTwo(value: number): boolean {
	return value > 0 && (value & (value - 1)) === 0;
}

/**
 * Build a companion uniform struct whose member offsets match the host serializer:
 * insert `@size` gap pads, apply `@align` when RequiredAlignOf exceeds natural align,
 * and honor explicit `field.offset` values.
 */
function buildUniformStructPrelude(
	structName: string,
	fields: StructField[],
	emitted: Set<string> = new Set()
): string {
	let prelude = "";

	for (const field of fields) {
		if (field.dataType === "struct" && field.fields) {
			const nestedName = getNestedStructBaseName(structName, field);
			prelude += buildUniformStructPrelude(nestedName, field.fields, emitted);
		}
	}

	const typeName = getPaddedUniformStructName(structName, fields, true);
	if (emitted.has(typeName)) return prelude;
	emitted.add(typeName);

	if (!structNeedsUniformPadding(fields)) {
		return prelude;
	}

	let cursor = 0;
	let padIndex = 0;
	const lines: string[] = [`struct ${typeName} {`];

	for (const field of fields) {
		const fieldAlign = getTypeAlignment(field.dataType, field.fields, true);
		const fieldSize = getTypeSize(field.dataType, field.fields, true);

		let fieldOffset = roundUp(fieldAlign, cursor);
		if (field.offset !== undefined) {
			fieldOffset = Math.max(fieldOffset, field.offset);
		}

		if (fieldOffset > cursor) {
			const gap = fieldOffset - cursor;
			lines.push(`	@size(${gap}) _scs_pad${padIndex++}: u32,`);
			cursor = fieldOffset;
		}

		const attrs: string[] = [];
		const naturalAlign = getNaturalWgslAlignment(field);
		if (fieldAlign > naturalAlign) {
			if (!isPowerOfTwo(fieldAlign) || fieldAlign < naturalAlign) {
				throw new Error(
					`Cannot emit @align(${fieldAlign}) for field "${field.name}" (natural align ${naturalAlign})`
				);
			}
			attrs.push(`@align(${fieldAlign})`);
		}

		const wgslType = fieldToWgslType(field, structName, true);
		const attrPrefix = attrs.length > 0 ? `${attrs.join(" ")} ` : "";
		lines.push(`	${attrPrefix}${field.name}: ${wgslType},`);
		cursor = fieldOffset + fieldSize;
	}

	const targetSize = getStructSize(fields, true);
	if (targetSize > cursor) {
		lines.push(`	@size(${targetSize - cursor}) _scs_pad${padIndex++}: u32,`);
	}
	lines.push(`}`);
	prelude += `${lines.join("\n")}\n`;
	return prelude;
}

/** Deep-clone struct field trees so buffer construction never mutates caller layouts. */
function cloneStructFields(fields: StructField[]): StructField[] {
	return fields.map((field) => ({
		...field,
		fields: field.fields ? cloneStructFields(field.fields) : undefined,
	}));
}

/** Defensive clone of buffer props, including nested struct field descriptors. */
function cloneBufferProps(props: BufferProps): BufferProps {
	if (props.dataType === "struct") {
		return {
			...props,
			fields: cloneStructFields(props.fields),
		};
	}
	return { ...props };
}

/**
 * GPUBuffer wrapper with WGSL-aware sizing, struct serialization, and
 * element-based {@link write} / {@link read} / {@link writeEncoded}.
 * Prefer {@link StorageBuffer}, {@link UniformBuffer}, or {@link IndirectBuffer}.
 */
export abstract class ShaderBuffer {

	buffer: GPUBuffer | null;
	dataType: string;
	baseType: "float" | "int" | "uint" | "mixed" = "float";
	sizeBytes: number;
	sizeElements: number = 1;
	props: BufferProps;
	structFields?: StructField[]; // Store for serialization
	structName?: string;
	/** True when this buffer uses WGSL uniform address-space layout rules. */
	uniformLayout: boolean = false;

	private _stagingBuffer: GPUBuffer | null = null;
	private _stagingSize = 0;
	private _stagingInUse = false;
	private _owningDevice: GPUDevice;
	private _deviceLost = false;
	private _unsubscribeDeviceLost: (() => void) | null = null;
	private _usageFlags = 0;

	constructor(mainUsage: number, props: BufferProps) {

		if(!Shader.isInitialized) throw new Error("Call `Shader.initialize()` before creating buffers.");

		this._owningDevice = Shader.device;
		this.props = cloneBufferProps(props);

		let bufferUsage = mainUsage;
		this.uniformLayout = (mainUsage & GPUBufferUsage.UNIFORM) !== 0;

		this.dataType = this.props.dataType;

		// if (props.canMapRead) bufferUsage |= GPUBufferUsage.MAP_READ;
		// if (props.canMapWrite) bufferUsage |= GPUBufferUsage.MAP_WRITE;
		if (this.props.canCopySrc) bufferUsage |= GPUBufferUsage.COPY_SRC;
		if (this.props.canCopyDst) bufferUsage |= GPUBufferUsage.COPY_DST;
		if (this.props.canQueryResolve) bufferUsage |= GPUBufferUsage.QUERY_RESOLVE;
		this._usageFlags = bufferUsage;

		// Handle struct-specific logic
		if (this.props.dataType === "struct") {
			this.structFields = this.props.fields;
			this.baseType = this.determineStructBaseType(this.props.fields);
			this.sizeElements = "size" in this.props && typeof this.props.size === "number" ? this.props.size : 1;
			this.structName = this.props.structName;
		} else {
			this.sizeElements = "size" in this.props && typeof this.props.size === "number" ? this.props.size : 1;
		}

		this.sizeBytes = calculateBufferSize({
			dataType: this.props.dataType,
			size: this.sizeElements,
			fields: this.structFields,
			uniform: this.uniformLayout,
		});

		this.buffer = null;

		try {
			this.buffer = Shader.device.createBuffer({
				size: this.sizeBytes,
				usage: bufferUsage,
				mappedAtCreation: !!this.props.initialValue,
			});

			if (this.props.dataType !== "struct") {
				if (/\bbool\b/.test(this.props.dataType)) this.baseType = "uint";
				else if (this.props.dataType.indexOf("f32") > -1) this.baseType = "float";
				else if (this.props.dataType.indexOf("u32") > -1) this.baseType = "uint";
				else if (this.props.dataType.indexOf("i32") > -1) this.baseType = "int";
			}

			if (this.props.initialValue) {
				try {
					if (this.props.dataType === "struct") {
						// For structs, interpret the ArrayLike as a flattened representation
						const buffer = this.serializeStructFromArray(this.props.initialValue, this.structFields!, this.sizeElements);
						new Uint8Array(this.buffer.getMappedRange()).set(new Uint8Array(buffer));
					} else if (this.needsSerialization()) {
						new Uint8Array(this.buffer.getMappedRange()).set(new Uint8Array(this.serializeValues(this.props.initialValue)));
					} else {
						if (this.baseType == "float") {
							new Float32Array(this.buffer.getMappedRange()).set(this.props.initialValue);
						}
						else if (this.baseType == "uint") {
							new Uint32Array(this.buffer.getMappedRange()).set(this.props.initialValue);
						}
						else if (this.baseType == "int") {
							new Int32Array(this.buffer.getMappedRange()).set(this.props.initialValue);
						}
					}
				} catch (error) {
					throw new Error(`Failed to initialize buffer with initial value: ${error instanceof Error ? error.message : 'Unknown error'}. Ensure the device is not lost and buffer constraints are met.`);
				}
				this.buffer.unmap();
			}

			// Subscribe only after construction succeeds so failed instances cannot leak listeners.
			this._unsubscribeDeviceLost = Shader.onDeviceLost(() => {
				this._deviceLost = true;
				this._destroyStagingBuffer();
			});
		} catch (error) {
			if (this.buffer) {
				try {
					this.buffer.destroy();
				} catch {
					// Device may already be lost; ignore destroy failures during construction cleanup.
				}
				this.buffer = null;
			}
			throw error;
		}
	}

	private getSerializedElementType(): string {
		return this.dataType.match(/^array<(.+)>$/)?.[1] ?? this.dataType;
	}

	private needsSerialization(): boolean {
		const type = this.getSerializedElementType();
		if (/\bbool\b/.test(type) || !!parseMatrixType(type)) return true;
		if (this.dataType.startsWith("array<")) {
			const tightlyPacked = this.getFieldElementCount(type) * 4;
			return getTypeStride(type, undefined, this.uniformLayout) !== tightlyPacked;
		}
		return false;
	}

	private getSerializedStride(type: string): number {
		return this.dataType.startsWith("array<")
			? getTypeStride(type, undefined, this.uniformLayout)
			: getTypeSize(type, undefined, this.uniformLayout);
	}

	private serializeValues(data: ArrayLike<number>): ArrayBuffer {
		const type = this.getSerializedElementType();
		const components = this.getFieldElementCount(type);
		const stride = this.getSerializedStride(type);
		const values = Array.from(data);
		const buffer = new ArrayBuffer(Math.ceil(values.length / components) * stride);
		const view = new DataView(buffer);
		for (let i = 0; i < values.length; i += components) {
			this.writeFieldToBuffer(view, (i / components) * stride, type, values.slice(i, i + components));
		}
		return buffer;
	}

	private deserializeValues(buffer: ArrayBuffer): Float32Array | Uint32Array | Int32Array {
		const type = this.getSerializedElementType();
		const stride = this.getSerializedStride(type);
		const count = stride > 0 ? Math.floor(buffer.byteLength / stride) : 0;
		const view = new DataView(buffer);
		const result: number[] = [];

		for (let i = 0; i < count; i++) {
			result.push(...this.readFieldFromBuffer(view, i * stride, type));
		}

		if (this.baseType === "uint") return new Uint32Array(result);
		if (this.baseType === "int") return new Int32Array(result);
		return new Float32Array(result);
	}

	private getStructStride(): number {
		return this.sizeBytes / this.sizeElements;
	}

	private serializeStructFromArray(data: ArrayLike<number>, fields: StructField[], count: number): ArrayBuffer {
		const stride = this.getStructStride();
		const buffer = new ArrayBuffer(stride * count);
		const view = new DataView(buffer);
		const values = Array.from(data);
		let dataIndex = 0;

		for (let i = 0; i < count; i++) {
			dataIndex = this.writeStructFields(view, i * stride, fields, values, dataIndex);
		}

		return buffer;
	}

	private writeStructFields(
		view: DataView,
		baseOffset: number,
		fields: StructField[],
		data: number[],
		dataIndex: number
	): number {
		let offset = 0;

		for (const field of fields) {
			const fieldAlign = getTypeAlignment(field.dataType, field.fields, this.uniformLayout);
			offset = roundUp(fieldAlign, offset);

			if (field.offset !== undefined) {
				offset = Math.max(offset, field.offset);
			}

			const elementCount = this.getFieldElementCount(field.dataType, field.fields);
			const fieldValues = data.slice(dataIndex, dataIndex + elementCount);
			this.writeFieldToBuffer(view, baseOffset + offset, field.dataType, fieldValues, field.fields);

			dataIndex += elementCount;
			offset += getTypeSize(field.dataType, field.fields, this.uniformLayout);
		}

		return dataIndex;
	}

	private getFieldElementCount(type: string, fields?: StructField[]): number {
		if (type === "struct") {
			if (!fields) throw new Error("Fields must be provided for nested struct types");
			return fields.reduce((sum, field) => sum + this.getFieldElementCount(field.dataType, field.fields), 0);
		}
		if (type === "bool" || type === "f32" || type === "u32" || type === "i32") return 1;
		if (type.startsWith("atomic<")) return 1;
		if (type.startsWith("vec2")) return 2;
		if (type.startsWith("vec3")) return 3;
		if (type.startsWith("vec4")) return 4;

		const matrix = parseMatrixType(type);
		if (matrix) return matrix.columns * matrix.rows;

		return 1;
	}

	private writeScalar(view: DataView, offset: number, type: string, value: number) {
		if (/\bbool\b/.test(type)) {
			view.setUint32(offset, value ? 1 : 0, true);
		} else if (type.includes("u32") || type.startsWith("atomic<u32>")) {
			view.setUint32(offset, value, true);
		} else if (type.includes("i32") || type.startsWith("atomic<i32>")) {
			view.setInt32(offset, value, true);
		} else {
			view.setFloat32(offset, value, true);
		}
	}

	private readScalar(view: DataView, offset: number, type: string): number {
		if (/\bbool\b/.test(type)) {
			return view.getUint32(offset, true);
		}
		if (type.includes("u32") || type.startsWith("atomic<u32>")) {
			return view.getUint32(offset, true);
		}
		if (type.includes("i32") || type.startsWith("atomic<i32>")) {
			return view.getInt32(offset, true);
		}
		return view.getFloat32(offset, true);
	}

	private writeFieldToBuffer(
		view: DataView,
		offset: number,
		type: string,
		values: number[],
		fields?: StructField[]
	) {
		if (type === "struct") {
			if (!fields) throw new Error("Fields must be provided for nested struct types");
			this.writeStructFields(view, offset, fields, values, 0);
			return;
		}

		const matrix = parseMatrixType(type);
		if (matrix) {
			const columnStride = getMatrixColumnStride(matrix.rows);
			for (let column = 0; column < matrix.columns; column++) {
				for (let row = 0; row < matrix.rows; row++) {
					const value = values[column * matrix.rows + row] ?? 0;
					this.writeScalar(view, offset + column * columnStride + row * 4, type, value);
				}
			}
			return;
		}

		if (type === "bool" || type.startsWith("atomic<") || type === "f32" || type === "u32" || type === "i32") {
			this.writeScalar(view, offset, type, values[0] ?? 0);
			return;
		}

		values.forEach((value, i) => {
			this.writeScalar(view, offset + i * 4, type, value);
		});
	}

	private collectFieldBaseTypes(fields: StructField[], out: Set<"float" | "int" | "uint" | "unknown">) {
		for (const field of fields) {
			if (field.dataType === "struct") {
				if (!field.fields) throw new Error(`Nested struct field "${field.name}" is missing fields`);
				this.collectFieldBaseTypes(field.fields, out);
				continue;
			}
			if (/\bbool\b/.test(field.dataType) || field.dataType.includes("u32")) out.add("uint");
			else if (field.dataType.includes("f32")) out.add("float");
			else if (field.dataType.includes("i32")) out.add("int");
			else out.add("unknown");
		}
	}

	private determineStructBaseType(fields: StructField[]): "float" | "int" | "uint" | "mixed" {
		const types = new Set<"float" | "int" | "uint" | "unknown">();
		this.collectFieldBaseTypes(fields, types);

		if (types.size === 1) {
			const only = Array.from(types)[0];
			if (only === "float" || only === "int" || only === "uint") {
				return only;
			}
		}
		return "mixed";
	}

	/**
	 * Writes data to the buffer using COPY_DST, allowing data to be transferred from CPU to GPU.
	 * @param {Float32Array | Uint32Array | Int32Array} value - The data to be written to the buffer.
	 * @param {number} [offset=0] - The offset in elements from the start of the buffer where the data should be written.
	 */
	private _assertUsable(): void {
		if (!this.buffer) {
			throw new Error("Buffer has been disposed.");
		}
		if (this._deviceLost || !Shader.isInitialized || Shader.device !== this._owningDevice) {
			throw new Error(
				"WebGPU device was lost. Recreate this buffer after calling Shader.initialize()."
			);
		}
	}

	/** Actual GPUBufferUsage flags for the underlying buffer. */
	getUsageFlags(): number {
		if (this.buffer && typeof (this.buffer as GPUBuffer).usage === "number") {
			return Number((this.buffer as GPUBuffer).usage);
		}
		return this._usageFlags;
	}

	private _destroyStagingBuffer(): void {
		if (this._stagingBuffer) {
			try {
				this._stagingBuffer.destroy();
			} catch {
				// Device may already be lost; ignore destroy failures.
			}
			this._stagingBuffer = null;
			this._stagingSize = 0;
		}
		this._stagingInUse = false;
	}

	/**
	 * Acquires a staging buffer for a read. Reuses a cached buffer when possible;
	 * allocates a temporary buffer when the cache is busy (mapped / in-flight).
	 */
	private _acquireStagingBuffer(byteSize: number): { buffer: GPUBuffer; temporary: boolean } {
		if (this._stagingInUse) {
			return {
				buffer: Shader.device.createBuffer({
					size: byteSize,
					usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
				}),
				temporary: true,
			};
		}

		if (!this._stagingBuffer || this._stagingSize < byteSize) {
			if (this._stagingBuffer) {
				this._stagingBuffer.destroy();
			}
			this._stagingBuffer = Shader.device.createBuffer({
				size: byteSize,
				usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
			});
			this._stagingSize = byteSize;
		}

		this._stagingInUse = true;
		return { buffer: this._stagingBuffer!, temporary: false };
	}

	/**
	 * Synchronously write typed data via `queue.writeBuffer`.
	 * Requires `canCopyDst: true`. For struct buffers, `value.length` must be a
	 * multiple of the per-struct element count.
	 * @param value Host-typed array to upload.
	 * @param offset Element offset (struct index for struct buffers), not bytes.
	 */
	write(value: Float32Array | Uint32Array | Int32Array, offset = 0) {
		if (!this.props.canCopyDst) throw new Error("Buffer is not writable. Set `canCopyDst` to `true` in the buffer props.");
		this._assertUsable();
		const gpuBuffer = this.buffer!;

		if (this.dataType === "struct") {
			const elementsPerStruct = this.getFieldElementCount("struct", this.structFields);
			if (elementsPerStruct === 0) {
				throw new Error("Cannot write to a struct buffer with no fields.");
			}
			if (value.length % elementsPerStruct !== 0) {
				throw new Error(
					`Struct write length (${value.length}) must be a multiple of ${elementsPerStruct} values per struct.`
				);
			}
			const count = value.length / elementsPerStruct;
			const serialized = this.serializeStructFromArray(value, this.structFields!, count);
			const offsetBytes = offset * this.getStructStride();
			Shader.device.queue.writeBuffer(gpuBuffer, offsetBytes, serialized);
			return;
		}

		const offsetBytes = offset * this.sizeBytes / this.sizeElements;
		Shader.device.queue.writeBuffer(gpuBuffer, offsetBytes, this.needsSerialization() ? this.serializeValues(value) : value as BufferSource);
	}

	/**
	 * Schedule a CPU→GPU write that becomes visible to subsequent commands in
	 * `commandEncoder` via `copyBufferToBuffer`.
	 *
	 * Unlike {@link write} (`queue.writeBuffer` on the live buffer), this keeps
	 * per-pass values correct when multiple encodes share one encoder/submit:
	 * each call gets its own staging buffer, so later writes cannot clobber
	 * earlier GPU copies.
	 * @param commandEncoder Encoder that will see the copy before later passes.
	 * @param value Host-typed array to upload.
	 * @param offset Element offset (struct index for struct buffers), not bytes.
	 */
	writeEncoded(
		commandEncoder: GPUCommandEncoder,
		value: Float32Array | Uint32Array | Int32Array,
		offset = 0
	): void {
		if (!this.props.canCopyDst) {
			throw new Error("Buffer is not writable. Set `canCopyDst` to `true` in the buffer props.");
		}
		this._assertUsable();
		const gpuBuffer = this.buffer!;

		let payload: BufferSource;
		let offsetBytes: number;
		if (this.dataType === "struct") {
			const elementsPerStruct = this.getFieldElementCount("struct", this.structFields);
			if (elementsPerStruct === 0) {
				throw new Error("Cannot write to a struct buffer with no fields.");
			}
			if (value.length % elementsPerStruct !== 0) {
				throw new Error(
					`Struct write length (${value.length}) must be a multiple of ${elementsPerStruct} values per struct.`
				);
			}
			const count = value.length / elementsPerStruct;
			payload = this.serializeStructFromArray(value, this.structFields!, count);
			offsetBytes = offset * this.getStructStride();
		} else {
			payload = this.needsSerialization()
				? this.serializeValues(value)
				: value as BufferSource;
			offsetBytes = offset * this.sizeBytes / this.sizeElements;
		}

		const byteLength = ArrayBuffer.isView(payload)
			? payload.byteLength
			: (payload as ArrayBuffer).byteLength;

		const staging = Shader.device.createBuffer({
			size: byteLength,
			usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
			label: "ShaderBuffer:encode-staging",
		});
		Shader.device.queue.writeBuffer(staging, 0, payload);
		commandEncoder.copyBufferToBuffer(staging, 0, gpuBuffer, offsetBytes, byteLength);
		retainPassStaging(commandEncoder, staging);
	}

	// /**
	//  * Writes data to the buffer using MAP_WRITE, allowing data to be transferred from CPU to GPU.
	//  * @param {Float32Array | Uint32Array} value - The data to be written to the buffer.
	//  * @param {number} [offset=0] - The offset in elements from the start of the buffer where the data should be written.
	//  */
	// async writeMap(value: Float32Array | Uint32Array, offset = 0) {
	// 	// Ensure that the buffer is set to allow MAP_WRITE
	// 	if (!this.props.canMapWrite) {
	// 		throw new Error("Buffer is not writable. Set `canMapWrite` to `true` in the buffer props.");
	// 	}

	// 	const offsetBytes = offset * this.sizeBytes / this.sizeElements;

	// 	// Map the buffer for writing
	// 	await this.buffer.mapAsync(GPUMapMode.WRITE, offsetBytes, value.byteLength);

	// 	// Get the mapped range and write the data
	// 	const mappedRange = this.buffer.getMappedRange(offsetBytes, value.byteLength);
	// 	if (value instanceof Float32Array) {
	// 		new Float32Array(mappedRange).set(value);
	// 	} else if (value instanceof Uint32Array) {
	// 		new Uint32Array(mappedRange).set(value);
	// 	}

	// 	// Unmap the buffer after writing
	// 	this.buffer.unmap();
	// }

	/**
	 * Asynchronously reads data from the buffer by copying it to a staging buffer with COPY_SRC usage.
	 * @param {number} [offset=0] - The offset in elements from the start of the buffer where the data should be read from.
	 * @param {number} [length] - The number of elements to read. Defaults to the number of elements remaining after `offset`.
	 * @returns {Promise<Float32Array | Uint32Array | Int32Array>} - A promise that resolves to the copied data.
	 */
	async read(offset = 0, length?: number): Promise<Float32Array | Uint32Array | Int32Array> {
		if (!this.props.canCopySrc) {
			throw new Error("Buffer is not readable. Set `canCopySrc` to `true` in the buffer props.");
		}
		this._assertUsable();

		const elementCount = length ?? Math.max(0, this.sizeElements - offset);
		if (elementCount === 0) {
			if (this.baseType === "uint") return new Uint32Array([]);
			if (this.baseType === "int") return new Int32Array([]);
			return new Float32Array([]);
		}

		const byteSize = elementCount * this.sizeBytes / this.sizeElements;
		const offsetBytes = offset * this.sizeBytes / this.sizeElements;

		const gpuBuffer = this.buffer!;
		const { buffer: stagingBuffer, temporary } = this._acquireStagingBuffer(byteSize);
		let mapAttempted = false;

		try {
			// Create a command encoder to record the copy command
			const commandEncoder = Shader.device.createCommandEncoder();

			// Copy from the source buffer to the staging buffer
			commandEncoder.copyBufferToBuffer(gpuBuffer, offsetBytes, stagingBuffer, 0, byteSize);

			// Submit the copy command to the GPU queue
			const commandBuffer = commandEncoder.finish();
			Shader.device.queue.submit([commandBuffer]);

			mapAttempted = true;
			try {
				await stagingBuffer.mapAsync(GPUMapMode.READ);
			} catch (error) {
				throw new Error(`Failed to map staging buffer for reading: ${error instanceof Error ? error.message : 'Unknown error'}. This may be due to a lost WebGPU device.`);
			}

			// Limit to the requested read size so a larger cached staging buffer
			// does not decode stale bytes past this copy.
			const arrayBuffer = stagingBuffer.getMappedRange(0, byteSize);

			// Create the appropriate typed array based on the buffer type
			let data: Float32Array | Uint32Array | Int32Array;
			if (this.dataType === "struct") {
				// For structs, return a flattened array representation
				data = this.deserializeStructToArray(arrayBuffer, this.structFields!);
			} else if (this.needsSerialization()) {
				data = this.deserializeValues(arrayBuffer.slice(0));
			} else if (this.baseType === "float") {
				data = new Float32Array(new Float32Array(arrayBuffer));
			}
			else if (this.baseType === "uint") {
				data = new Uint32Array(new Uint32Array(arrayBuffer));
			}
			else if (this.baseType === "int") {
				data = new Int32Array(new Int32Array(arrayBuffer));
			} else {
				data = new Float32Array(new Float32Array(arrayBuffer));
			}

			return data;
		} finally {
			if (mapAttempted) {
				try {
					stagingBuffer.unmap();
				} catch {
					// mapAsync may have failed before the buffer was mapped.
				}
			}

			if (temporary) {
				stagingBuffer.destroy();
			} else {
				this._stagingInUse = false;
			}
		}
	}

	private deserializeStructToArray(buffer: ArrayBuffer, fields: StructField[]): Float32Array | Uint32Array | Int32Array {
		const view = new DataView(buffer);
		const result: number[] = [];
		const stride = this.getStructStride();
		const count = stride > 0 ? Math.floor(buffer.byteLength / stride) : 0;

		for (let i = 0; i < count; i++) {
			this.readStructFields(view, i * stride, fields, result);
		}

		// Return appropriate typed array based on struct's predominant type
		if (this.baseType === "float") {
			return new Float32Array(result);
		} else if (this.baseType === "uint") {
			return new Uint32Array(result);
		} else if (this.baseType === "int") {
			return new Int32Array(result);
		} else {
			// Mixed type - default to Float32Array
			return new Float32Array(result);
		}
	}

	private readStructFields(view: DataView, baseOffset: number, fields: StructField[], result: number[]) {
		let offset = 0;

		for (const field of fields) {
			const fieldAlign = getTypeAlignment(field.dataType, field.fields, this.uniformLayout);
			offset = roundUp(fieldAlign, offset);

			if (field.offset !== undefined) {
				offset = Math.max(offset, field.offset);
			}

			const values = this.readFieldFromBuffer(view, baseOffset + offset, field.dataType, field.fields);
			result.push(...values);
			offset += getTypeSize(field.dataType, field.fields, this.uniformLayout);
		}
	}

	private readFieldFromBuffer(view: DataView, offset: number, type: string, fields?: StructField[]): number[] {
		if (type === "struct") {
			if (!fields) throw new Error("Fields must be provided for nested struct types");
			const nested: number[] = [];
			this.readStructFields(view, offset, fields, nested);
			return nested;
		}

		const matrix = parseMatrixType(type);
		if (matrix) {
			const columnStride = getMatrixColumnStride(matrix.rows);
			const components: number[] = [];
			for (let column = 0; column < matrix.columns; column++) {
				for (let row = 0; row < matrix.rows; row++) {
					components.push(this.readScalar(view, offset + column * columnStride + row * 4, type));
				}
			}
			return components;
		}

		if (type === "bool" || type === "f32" || type === "u32" || type === "i32" || type.startsWith("atomic<")) {
			return [this.readScalar(view, offset, type)];
		}

		if (type.startsWith("vec")) {
			const componentCount = Number.parseInt(type[3]!, 10);
			const components: number[] = [];
			for (let i = 0; i < componentCount; i++) {
				components.push(this.readScalar(view, offset + i * 4, type));
			}
			return components;
		}

		return [0];
	}

	// /**
	//  * Asynchronously reads data directly from the buffer by mapping it with MAP_READ usage.
	//  * @param {number} [offset=0] - The offset in elements from the start of the buffer where the data should be read from.
	//  * @param {number} [length=this.sizeElements] - The size in elements to be read from the buffer.
	//  * @returns {Promise<Float32Array | Uint32Array>} - A promise that resolves to the read data.
	//  */
	// async readMap(offset: number = 0, length: number = this.sizeElements) {

	// 	if (!this.props.canMapRead) throw new Error("Buffer is not readable. Set `canMapRead` to `true` in the buffer props.");

	// 	// Map the buffer for reading
	// 	try {
	// 		await this.buffer.mapAsync(GPUMapMode.READ);
	// 	} catch (error) {
	// 		console.error("Failed to map the buffer:", error);
	// 		throw new Error("Buffer mapping failed");
	// 	}

	// 	const byteSize = length * this.sizeBytes / this.sizeElements;
	// 	const offsetBytes = offset * this.sizeBytes / this.sizeElements;

	// 	// Get the mapped range
	// 	let arrayBuffer = this.buffer.getMappedRange();

	// 	let data: Float32Array | Uint32Array;

	// 	// Create a Uint32Array from the buffer
	// 	// Then create a copy of the data. It seems that the original data becomes unavailable after the buffer is unmapped.

	// 	if (this.baseType == "float") {
	// 		data = new Float32Array(new Float32Array(arrayBuffer, offsetBytes, byteSize));
	// 	}
	// 	else {
	// 		data = new Uint32Array(new Uint32Array(arrayBuffer, offsetBytes, byteSize));
	// 	}

	// 	// Unmap the buffer
	// 	await this.buffer.unmap();

	// 	return data;
	// }

	/**
	 * Destroys the primary GPU buffer and any cached staging buffer.
	 * Idempotent.
	 */
	dispose(): void {
		if (this._unsubscribeDeviceLost) {
			this._unsubscribeDeviceLost();
			this._unsubscribeDeviceLost = null;
		}
		this._destroyStagingBuffer();
		if (this.buffer) {
			this.buffer.destroy();
			this.buffer = null;
		}
	}

	/** Alias for {@link ShaderBuffer.dispose}. */
	destroy(): void {
		this.dispose();
	}

	/**
	 * WGSL store type for shader binding injection, including array wrappers and
	 * uniform-padded companion struct names when required.
	 */
	getWgslBindingType(): string {
		if (this.dataType === "struct") {
			if (!this.structName || !this.structFields) {
				throw new Error("Struct buffers require structName and fields");
			}
			const typeName = getPaddedUniformStructName(
				this.structName,
				this.structFields,
				this.uniformLayout
			);
			if (this.sizeElements > 1) {
				return `array<${typeName}, ${this.sizeElements}>`;
			}
			return typeName;
		}

		if (this.dataType.startsWith("array<")) {
			const elementType = this.dataType.match(/array<(.+)>/)?.[1];
			if (!elementType) throw new Error(`Invalid array type: ${this.dataType}`);
			const mappedElement = elementType.replace(/\bbool\b/g, "u32");
			if (this.uniformLayout) {
				if (uniformArrayNeedsElementWrapper(elementType)) {
					return `array<${getUniformArrayElementWrapperName(mappedElement)}, ${this.sizeElements}>`;
				}
				return `array<${mappedElement}, ${this.sizeElements}>`;
			}
			return `array<${mappedElement}>`;
		}

		return this.dataType.replace(/\bbool\b/g, "u32");
	}

	/**
	 * Extra WGSL declarations (padded uniform structs / array element wrappers)
	 * to prepend before bindings.
	 */
	getWgslPrelude(emitted: Set<string> = new Set()): string {
		if (!this.uniformLayout) return "";

		if (this.dataType === "struct") {
			if (!this.structName || !this.structFields) return "";
			return buildUniformStructPrelude(this.structName, this.structFields, emitted);
		}

		if (this.dataType.startsWith("array<")) {
			const elementType = this.dataType.match(/array<(.+)>/)?.[1];
			if (!elementType || !uniformArrayNeedsElementWrapper(elementType)) return "";
			const mappedElement = elementType.replace(/\bbool\b/g, "u32");
			const wrapperName = getUniformArrayElementWrapperName(mappedElement);
			if (emitted.has(wrapperName)) return "";
			emitted.add(wrapperName);
			const stride = getTypeStride(elementType, undefined, true);
			return `struct ${wrapperName} {\n\t@size(${stride}) value: ${mappedElement},\n}\n`;
		}

		return "";
	}
}

/** Read/write storage buffer (`GPUBufferUsage.STORAGE`). */
export class StorageBuffer extends ShaderBuffer {
	constructor(props: BufferProps) {
		super(GPUBufferUsage.STORAGE, props);
	}
}

/** Small constant buffer (`GPUBufferUsage.UNIFORM`). */
export class UniformBuffer extends ShaderBuffer {
	constructor(props: BufferProps) {
		super(GPUBufferUsage.UNIFORM, props);
	}
}

// Not available for public use.
export class VertexBuffer extends ShaderBuffer {
	constructor(props: BufferProps) {
		super(GPUBufferUsage.VERTEX, props);
	}
}

// Not available for public use.
export class IndexBuffer extends ShaderBuffer {
	constructor(props: BufferProps) {
		super(GPUBufferUsage.INDEX, props);
	}
}

/** Indirect-draw/dispatch argument buffer (`GPUBufferUsage.INDIRECT`). */
export class IndirectBuffer extends ShaderBuffer {
	constructor(props: BufferProps) {
		super(GPUBufferUsage.INDIRECT, props);
	}
}
