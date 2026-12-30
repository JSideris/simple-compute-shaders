import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ComputeShader, RenderShader2d, Shader, StorageBuffer } from "../src/index";
import { Example, type ExampleCategory } from "../site/examples/example";
import { mountShowcase } from "../site/utils/showcase-controller";
import { mountHeroDemo } from "../site/utils/hero-demo";
import { createMockDevice } from "./webgpu-mock";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_DIR = path.join(REPO_ROOT, "site");

// ---------------------------------------------------------------------------
// Lightweight DOM stubs for running real site modules under Vitest's node env
// ---------------------------------------------------------------------------

class MockTextNode {
	readonly nodeType = 3;
	textContent: string;
	parentNode: MockParentNode | null = null;

	constructor(text: string) {
		this.textContent = text;
	}
}

class MockClassList {
	private readonly tokens = new Set<string>();
	private readonly owner: MockElement;

	constructor(owner: MockElement) {
		this.owner = owner;
	}

	syncFromString(value: string): void {
		this.tokens.clear();
		for (const token of value.split(/\s+/)) {
			if (token) {
				this.tokens.add(token);
			}
		}
	}

	toString(): string {
		return [...this.tokens].join(" ");
	}

	add(...names: string[]): void {
		for (const name of names) {
			if (name) {
				this.tokens.add(name);
			}
		}
		this.owner._syncClassAttr();
	}

	remove(...names: string[]): void {
		for (const name of names) {
			this.tokens.delete(name);
		}
		this.owner._syncClassAttr();
	}

	contains(name: string): boolean {
		return this.tokens.has(name);
	}
}

type MockChildNode = MockElement | MockTextNode;
type MockParentNode = MockElement | MockDocumentFragment;

function toCamelCase(attr: string): string {
	return attr.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function toKebabCase(prop: string): string {
	return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

class MockDocumentFragment {
	readonly nodeType = 11;
	readonly childNodes: MockChildNode[] = [];

	appendChild<T extends MockChildNode | MockDocumentFragment>(node: T): T {
		if (node instanceof MockDocumentFragment) {
			const moving = [...node.childNodes];
			node.childNodes.length = 0;
			for (const child of moving) {
				this.appendChild(child);
			}
			return node;
		}
		if (node.parentNode) {
			const idx = node.parentNode.childNodes.indexOf(node);
			if (idx >= 0) {
				node.parentNode.childNodes.splice(idx, 1);
			}
		}
		node.parentNode = this;
		this.childNodes.push(node);
		return node;
	}

	append(...nodes: Array<MockChildNode | MockDocumentFragment | string>): void {
		for (const node of nodes) {
			if (typeof node === "string") {
				this.appendChild(new MockTextNode(node));
			} else {
				this.appendChild(node);
			}
		}
	}
}

type ListenerRecord = {
	fn: (event: unknown) => void;
	once: boolean;
};

class MockElement {
	readonly nodeType = 1;
	readonly tagName: string;
	readonly childNodes: MockChildNode[] = [];
	readonly classList: MockClassList;
	readonly dataset: Record<string, string>;
	parentNode: MockParentNode | null = null;
	hidden = false;
	disabled = false;
	width = 0;
	height = 0;
	clientWidth = 1280;
	clientHeight = 720;
	innerHTML = "";
	focused = false;

	private readonly attrs = new Map<string, string>();
	private readonly listeners = new Map<string, ListenerRecord[]>();

	constructor(tagName: string, id = "") {
		this.tagName = tagName.toUpperCase();
		this.classList = new MockClassList(this);
		if (id) {
			this.attrs.set("id", id);
		}
		this.dataset = new Proxy<Record<string, string>>(
			{},
			{
				get: (_target, prop) => {
					if (typeof prop !== "string") {
						return undefined;
					}
					return this.attrs.get(`data-${toKebabCase(prop)}`);
				},
				set: (_target, prop, value) => {
					if (typeof prop === "string") {
						this.attrs.set(`data-${toKebabCase(prop)}`, String(value));
					}
					return true;
				},
				deleteProperty: (_target, prop) => {
					if (typeof prop === "string") {
						this.attrs.delete(`data-${toKebabCase(prop)}`);
					}
					return true;
				},
			},
		);
	}

	get id(): string {
		return this.attrs.get("id") ?? "";
	}

	set id(value: string) {
		this.attrs.set("id", value);
	}

	get className(): string {
		return this.classList.toString();
	}

	set className(value: string) {
		this.classList.syncFromString(value);
		this._syncClassAttr();
	}

	_syncClassAttr(): void {
		const value = this.classList.toString();
		if (value) {
			this.attrs.set("class", value);
		} else {
			this.attrs.delete("class");
		}
	}

	get href(): string {
		return this.attrs.get("href") ?? "";
	}

	set href(value: string) {
		this.attrs.set("href", value);
	}

	get children(): MockElement[] {
		return this.childNodes.filter((n): n is MockElement => n instanceof MockElement);
	}

	get textContent(): string {
		return this.childNodes
			.map((child) =>
				child instanceof MockTextNode ? child.textContent : child.textContent,
			)
			.join("");
	}

	set textContent(value: string) {
		for (const child of this.childNodes) {
			child.parentNode = null;
		}
		this.childNodes.length = 0;
		if (value) {
			this.appendChild(new MockTextNode(value));
		}
	}

	setAttribute(name: string, value: string): void {
		const normalized = name.toLowerCase();
		this.attrs.set(normalized, String(value));
		if (normalized === "class") {
			this.classList.syncFromString(String(value));
		}
		if (normalized.startsWith("data-")) {
			// Keep dataset Proxy automatically in sync via attrs map
			void toCamelCase(normalized.slice(5));
		}
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name.toLowerCase()) ?? null;
	}

	removeAttribute(name: string): void {
		const normalized = name.toLowerCase();
		this.attrs.delete(normalized);
		if (normalized === "class") {
			this.classList.syncFromString("");
		}
	}

	appendChild<T extends MockChildNode | MockDocumentFragment>(node: T): T {
		if (node instanceof MockDocumentFragment) {
			const moving = [...node.childNodes];
			node.childNodes.length = 0;
			for (const child of moving) {
				this.appendChild(child);
			}
			return node;
		}
		if (node.parentNode) {
			const idx = node.parentNode.childNodes.indexOf(node);
			if (idx >= 0) {
				node.parentNode.childNodes.splice(idx, 1);
			}
		}
		node.parentNode = this;
		this.childNodes.push(node);
		return node;
	}

	append(...nodes: Array<MockChildNode | MockDocumentFragment | string>): void {
		for (const node of nodes) {
			if (typeof node === "string") {
				this.appendChild(new MockTextNode(node));
			} else {
				this.appendChild(node);
			}
		}
	}

	replaceChildren(...nodes: Array<MockChildNode | MockDocumentFragment | string>): void {
		for (const child of this.childNodes) {
			child.parentNode = null;
		}
		this.childNodes.length = 0;
		this.append(...nodes);
	}

	contains(target: unknown): boolean {
		if (target === this) {
			return true;
		}
		for (const child of this.childNodes) {
			if (child === target) {
				return true;
			}
			if (child instanceof MockElement && child.contains(target)) {
				return true;
			}
		}
		return false;
	}

	matches(selector: string): boolean {
		const s = selector.trim();
		if (s.startsWith("#")) {
			return this.id === s.slice(1);
		}
		if (s.startsWith(".")) {
			return this.classList.contains(s.slice(1));
		}
		const attrMatch = /^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(s);
		if (attrMatch) {
			const [, tag, attr, expected] = attrMatch;
			if (tag && this.tagName !== tag.toUpperCase()) {
				return false;
			}
			const actual = this.getAttribute(attr);
			if (expected !== undefined) {
				return actual === expected;
			}
			return actual !== null;
		}
		return this.tagName === s.toUpperCase();
	}

	querySelectorAll(selector: string): MockElement[] {
		const parts = selector.trim().split(/\s+/);
		const results: MockElement[] = [];

		const visit = (el: MockElement): void => {
			for (const child of el.children) {
				if (parts.length === 1) {
					if (child.matches(parts[0])) {
						results.push(child);
					}
				} else if (child.matches(parts[parts.length - 1])) {
					let ancestor: MockParentNode | null = child.parentNode;
					let partIdx = parts.length - 2;
					while (ancestor instanceof MockElement && partIdx >= 0) {
						if (ancestor.matches(parts[partIdx])) {
							partIdx -= 1;
						}
						ancestor = ancestor.parentNode;
					}
					if (partIdx < 0) {
						results.push(child);
					}
				}
				visit(child);
			}
		};

		visit(this);
		return results;
	}

	querySelector(selector: string): MockElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	closest(selector: string): MockElement | null {
		let curr: MockParentNode | null = this;
		while (curr instanceof MockElement) {
			if (curr.matches(selector)) {
				return curr;
			}
			curr = curr.parentNode;
		}
		return null;
	}

	addEventListener(
		type: string,
		fn: (event: unknown) => void,
		options?: boolean | { once?: boolean },
	): void {
		const once = typeof options === "object" && Boolean(options?.once);
		const list = this.listeners.get(type) ?? [];
		list.push({ fn, once });
		this.listeners.set(type, list);
	}

	removeEventListener(type: string, fn: (event: unknown) => void): void {
		const list = this.listeners.get(type);
		if (!list) {
			return;
		}
		this.listeners.set(
			type,
			list.filter((entry) => entry.fn !== fn),
		);
	}

	dispatchEvent(event: { type: string; target?: unknown; key?: string }): void {
		const list = [...(this.listeners.get(event.type) ?? [])];
		for (const entry of list) {
			if (entry.once) {
				this.removeEventListener(event.type, entry.fn);
			}
			entry.fn({ target: this, ...event });
		}
	}

	click(): void {
		this.dispatchEvent({ type: "click", target: this });
	}

	focus(): void {
		this.focused = true;
	}

	getBoundingClientRect(): { width: number; height: number } {
		return { width: this.clientWidth, height: this.clientHeight };
	}

	getContext(_type: string): unknown {
		const textureView = { __type: "TextureView" };
		return {
			configure: vi.fn(),
			getCurrentTexture: vi.fn(() => ({
				createView: vi.fn(() => textureView),
			})),
		};
	}
}

class MockDocument {
	title = "";
	hidden = false;
	readyState = "complete";
	readonly body = new MockElement("body");
	private readonly listeners = new Map<string, ListenerRecord[]>();

	createElement(tag: string): MockElement {
		return new MockElement(tag);
	}

	createTextNode(text: string): MockTextNode {
		return new MockTextNode(text);
	}

	createDocumentFragment(): MockDocumentFragment {
		return new MockDocumentFragment();
	}

	getElementById(id: string): MockElement | null {
		return this.body.querySelector(`#${id}`);
	}

	addEventListener(
		type: string,
		fn: (event: unknown) => void,
		options?: boolean | { once?: boolean },
	): void {
		const once = typeof options === "object" && Boolean(options?.once);
		const list = this.listeners.get(type) ?? [];
		list.push({ fn, once });
		this.listeners.set(type, list);
	}

	removeEventListener(type: string, fn: (event: unknown) => void): void {
		const list = this.listeners.get(type);
		if (!list) {
			return;
		}
		this.listeners.set(
			type,
			list.filter((entry) => entry.fn !== fn),
		);
	}

	dispatchEvent(event: { type: string; key?: string }): void {
		const list = [...(this.listeners.get(event.type) ?? [])];
		for (const entry of list) {
			if (entry.once) {
				this.removeEventListener(event.type, entry.fn);
			}
			entry.fn(event);
		}
	}
}

class MockWindow {
	location = { hash: "" };
	devicePixelRatio = 1;
	reducedMotion = false;
	private nextRafId = 1;
	readonly rafQueue = new Map<number, FrameRequestCallback>();
	private readonly listeners = new Map<string, ListenerRecord[]>();

	matchMedia = (query: string): { matches: boolean } => ({
		matches: query.includes("prefers-reduced-motion: reduce") && this.reducedMotion,
	});

	requestAnimationFrame = (cb: FrameRequestCallback): number => {
		const id = this.nextRafId++;
		this.rafQueue.set(id, cb);
		return id;
	};

	cancelAnimationFrame = (id: number): void => {
		this.rafQueue.delete(id);
	};

	flushNextFrame(now = 16): boolean {
		const first = this.rafQueue.entries().next();
		if (first.done) {
			return false;
		}
		const [id, cb] = first.value;
		this.rafQueue.delete(id);
		cb(now);
		return true;
	}

	addEventListener(type: string, fn: (event: unknown) => void): void {
		const list = this.listeners.get(type) ?? [];
		list.push({ fn, once: false });
		this.listeners.set(type, list);
	}

	removeEventListener(type: string, fn: (event: unknown) => void): void {
		const list = this.listeners.get(type);
		if (!list) {
			return;
		}
		this.listeners.set(
			type,
			list.filter((entry) => entry.fn !== fn),
		);
	}

	dispatchEvent(event: { type: string }): void {
		const list = [...(this.listeners.get(event.type) ?? [])];
		for (const entry of list) {
			entry.fn(event);
		}
	}
}

// ---------------------------------------------------------------------------
// Global environment management & DOM builders
// ---------------------------------------------------------------------------

type SavedGlobals = {
	navigator: PropertyDescriptor | undefined;
	document: PropertyDescriptor | undefined;
	window: PropertyDescriptor | undefined;
};

let savedGlobals: SavedGlobals;
let mockDocument: MockDocument;
let mockWindow: MockWindow;

function setGlobal(name: string, value: unknown): void {
	Object.defineProperty(globalThis, name, {
		value,
		configurable: true,
		writable: true,
	});
}

function restoreGlobal(name: string, desc: PropertyDescriptor | undefined): void {
	if (desc) {
		Object.defineProperty(globalThis, name, desc);
	} else {
		Reflect.deleteProperty(globalThis, name);
	}
}

function setNavigatorGpu(gpu: unknown): void {
	setGlobal("navigator", gpu === undefined ? {} : { gpu });
}

function installGpuConstants(): void {
	setGlobal("GPUShaderStage", { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 });
	setGlobal("GPUBufferUsage", {
		MAP_READ: 0x0001,
		MAP_WRITE: 0x0002,
		COPY_SRC: 0x0004,
		COPY_DST: 0x0008,
		INDEX: 0x0010,
		VERTEX: 0x0020,
		UNIFORM: 0x0040,
		STORAGE: 0x0080,
		INDIRECT: 0x0100,
		QUERY_RESOLVE: 0x0200,
	});
	setGlobal("GPUMapMode", { READ: 1, WRITE: 2 });
	setGlobal("GPUTextureUsage", {
		COPY_SRC: 0x01,
		COPY_DST: 0x02,
		TEXTURE_BINDING: 0x04,
		STORAGE_BINDING: 0x08,
		RENDER_ATTACHMENT: 0x10,
	});
}

function buildShowcaseDom(doc: MockDocument) {
	const navEl = new MockElement("nav", "showcase-nav");
	const categoryLabelEl = new MockElement("p", "showcase-category-label");
	const titleEl = new MockElement("h1", "showcase-title");
	const toggleBtn = new MockElement("button", "showcase-toggle-btn");
	const resetBtn = new MockElement("button", "showcase-reset-btn");
	resetBtn.hidden = true;

	const canvasFrameEl = new MockElement("div", "showcase-canvas-frame");
	canvasFrameEl.className = "showcase-canvas-frame";

	const canvasEl = new MockElement("canvas", "showcase-canvas");
	canvasEl.className = "showcase-canvas";

	const reducedMotionGateEl = new MockElement("div", "showcase-reduced-motion-gate");
	reducedMotionGateEl.hidden = true;
	const startBtn = new MockElement("button", "showcase-start-btn");
	reducedMotionGateEl.appendChild(startBtn);

	const recoveryEl = new MockElement("div", "showcase-recovery");
	recoveryEl.hidden = true;
	const recoveryMessageEl = new MockElement("p", "showcase-recovery-message");
	const recoverBtn = new MockElement("button", "showcase-recover-btn");
	const recoveryDocsLink = new MockElement("a");
	recoveryDocsLink.href = "./documentation.html#initialization";
	recoveryDocsLink.textContent = "Device lifecycle docs";
	recoveryEl.append(recoveryMessageEl, recoverBtn, recoveryDocsLink);

	const errorEl = new MockElement("div", "showcase-error");
	errorEl.hidden = true;
	const errorMessageEl = new MockElement("p", "showcase-error-message");
	const errorDocsLink = new MockElement("a");
	errorDocsLink.href = "./documentation.html#error-diagnostics";
	errorDocsLink.textContent = "Error diagnostics docs";
	errorEl.append(errorMessageEl, errorDocsLink);

	canvasFrameEl.append(canvasEl, reducedMotionGateEl, recoveryEl, errorEl);

	const metricsEl = new MockElement("dl", "showcase-metrics");
	const descriptionEl = new MockElement("div", "showcase-description");
	const codeSetupEl = new MockElement("code", "showcase-code-setup");
	const codeInitEl = new MockElement("code", "showcase-code-init");
	const codeTickEl = new MockElement("code", "showcase-code-tick");

	doc.body.append(
		navEl,
		categoryLabelEl,
		titleEl,
		toggleBtn,
		resetBtn,
		canvasFrameEl,
		metricsEl,
		descriptionEl,
		codeSetupEl,
		codeInitEl,
		codeTickEl,
	);

	return {
		navEl,
		categoryLabelEl,
		titleEl,
		toggleBtn,
		resetBtn,
		canvasFrameEl,
		canvasEl,
		reducedMotionGateEl,
		startBtn,
		recoveryEl,
		recoveryMessageEl,
		recoverBtn,
		errorEl,
		errorMessageEl,
		errorDocsLink,
		metricsEl,
		descriptionEl,
	};
}

function buildHomepageDom(doc: MockDocument) {
	const heroEl = new MockElement("section", "hero");
	heroEl.className = "hero";
	heroEl.dataset.demoState = "idle";

	const stageEl = new MockElement("div", "hero-stage");
	stageEl.className = "hero-stage";

	const canvasEl = new MockElement("canvas", "hero-canvas");
	canvasEl.className = "hero-canvas";

	const scrimEl = new MockElement("div");
	scrimEl.className = "hero-scrim";

	const reducedMotionGate = new MockElement("div", "hero-reduced-motion-gate");
	reducedMotionGate.hidden = true;
	const startBtn = new MockElement("button", "hero-start-btn");
	reducedMotionGate.appendChild(startBtn);

	stageEl.append(canvasEl, scrimEl, reducedMotionGate);
	heroEl.appendChild(stageEl);
	doc.body.appendChild(heroEl);

	return { heroEl, stageEl, canvasEl, scrimEl, reducedMotionGate, startBtn };
}

function readMetricsMap(metricsEl: MockElement): Map<string, string> {
	const map = new Map<string, string>();
	const terms = metricsEl.querySelectorAll("dt");
	const descs = metricsEl.querySelectorAll("dd");
	for (let i = 0; i < Math.min(terms.length, descs.length); i++) {
		map.set(terms[i].textContent, descs[i].textContent);
	}
	return map;
}

function createWorkingGpu(lostPromise?: Promise<GPUDeviceLostInfo>) {
	const device = createMockDevice();
	if (lostPromise) {
		device.lost = lostPromise;
	}
	const adapter = {
		requestDevice: vi.fn(async () => device),
	};
	const gpu = {
		getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
		requestAdapter: vi.fn(async () => adapter),
	};
	return { gpu, adapter, device };
}

beforeEach(() => {
	savedGlobals = {
		navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
		document: Object.getOwnPropertyDescriptor(globalThis, "document"),
		window: Object.getOwnPropertyDescriptor(globalThis, "window"),
	};
	Shader.resetForTests();
	installGpuConstants();
	mockDocument = new MockDocument();
	mockWindow = new MockWindow();
	setGlobal("document", mockDocument);
	setGlobal("window", mockWindow);
});

afterEach(() => {
	Shader.resetForTests();
	restoreGlobal("navigator", savedGlobals.navigator);
	restoreGlobal("document", savedGlobals.document);
	restoreGlobal("window", savedGlobals.window);
});

// ---------------------------------------------------------------------------
// Showcase fallback & stage classification tests
// ---------------------------------------------------------------------------

describe("Showcase WebGPU fallbacks and error classification", () => {
	function makeTestExamples(overrides?: {
		onInitA?: (canvas: HTMLCanvasElement) => Promise<void> | void;
		onFrameA?: (dt: number) => void;
		onCleanupA?: () => void;
		onResetA?: () => void;
		onInitB?: (canvas: HTMLCanvasElement) => Promise<void> | void;
		onFrameB?: (dt: number) => void;
		onCleanupB?: () => void;
	}) {
		const onInitA = vi.fn(overrides?.onInitA ?? (async () => {}));
		const onFrameA = vi.fn(overrides?.onFrameA ?? (() => {}));
		const onCleanupA = vi.fn(overrides?.onCleanupA ?? (() => {}));
		const onResetA = vi.fn(overrides?.onResetA ?? (() => {}));

		const onInitB = vi.fn(overrides?.onInitB ?? (async () => {}));
		const onFrameB = vi.fn(overrides?.onFrameB ?? (() => {}));
		const onCleanupB = vi.fn(overrides?.onCleanupB ?? (() => {}));

		const exampleA = new Example({
			key: "alpha",
			name: "Alpha Demo",
			canvasAriaLabel: "Alpha demo canvas",
			description: "Alpha description",
			onInit: onInitA,
			onFrame: onFrameA,
			onCleanup: onCleanupA,
			onReset: onResetA,
		});

		const exampleB = new Example({
			key: "beta",
			name: "Beta Demo",
			canvasAriaLabel: "Beta demo canvas",
			description: "Beta description",
			onInit: onInitB,
			onFrame: onFrameB,
			onCleanup: onCleanupB,
		});

		const categories: ExampleCategory[] = [
			{ id: "test", title: "Test", examples: [exampleA, exampleB] },
		];

		return {
			categories,
			examples: [exampleA, exampleB],
			exampleA,
			exampleB,
			spies: { onInitA, onFrameA, onCleanupA, onResetA, onInitB, onFrameB, onCleanupB },
		};
	}

	it("shows the shared installation fallback when navigator.gpu is missing", () => {
		setNavigatorGpu(undefined);
		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples();

		const controller = mountShowcase({ categories, examples, shader: Shader });
		expect(controller).not.toBeNull();

		const fallback = dom.canvasFrameEl.querySelector(".webgpu-fallback");
		expect(fallback).not.toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(false);
		expect(fallback?.getAttribute("role")).toBe("region");
		expect(fallback?.textContent).toContain("WebGPU is not available in this browser");

		const link = fallback?.querySelector("a");
		expect(link?.href).toBe("./documentation.html#installation");

		expect(dom.toggleBtn.disabled).toBe(true);
		expect(dom.resetBtn.disabled).toBe(true);
		expect(dom.resetBtn.hidden).toBe(true);
		expect(mockWindow.rafQueue.size).toBe(0);
		expect(spies.onInitA).not.toHaveBeenCalled();
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("WebGPU unavailable");

		controller?.dispose();
	});

	it("shows the shared installation fallback when navigator.gpu is present but requestAdapter returns null", async () => {
		setNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => null),
		});

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples();

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		const fallback = dom.canvasFrameEl.querySelector(".webgpu-fallback");
		expect(fallback).not.toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(false);
		expect(fallback?.textContent).toContain("WebGPU is not available in this browser");

		const docsLinks = dom.canvasFrameEl.querySelectorAll("a");
		expect(docsLinks.map((a) => a.href)).toEqual(["./documentation.html#installation"]);

		expect(dom.errorEl.hidden).toBe(true);
		expect(dom.toggleBtn.disabled).toBe(true);
		expect(dom.resetBtn.disabled).toBe(true);
		expect(dom.resetBtn.hidden).toBe(true);
		expect(mockWindow.rafQueue.size).toBe(0);
		expect(spies.onInitA).not.toHaveBeenCalled();
		expect(spies.onCleanupA).toHaveBeenCalledTimes(1);
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("WebGPU unavailable");

		controller?.dispose();
	});

	it("shows the shared installation fallback when requestAdapter rejects", async () => {
		setNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => {
				throw new Error("Adapter probe failed");
			}),
		});

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples();

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		const fallback = dom.canvasFrameEl.querySelector(".webgpu-fallback");
		expect(fallback).not.toBeNull();
		expect(fallback?.querySelector("a")?.href).toBe("./documentation.html#installation");
		expect(dom.errorEl.hidden).toBe(true);
		expect(dom.toggleBtn.disabled).toBe(true);
		expect(dom.resetBtn.disabled).toBe(true);
		expect(dom.resetBtn.hidden).toBe(true);
		expect(mockWindow.rafQueue.size).toBe(0);
		expect(spies.onInitA).not.toHaveBeenCalled();
		expect(spies.onCleanupA).toHaveBeenCalledTimes(1);
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("WebGPU unavailable");

		controller?.dispose();
	});

	it("shows the shared installation fallback when requestDevice rejects or returns null", async () => {
		for (const requestDevice of [
			vi.fn(async () => {
				throw new Error("Device creation rejected");
			}),
			vi.fn(async () => null),
		]) {
			Shader.resetForTests();
			mockDocument = new MockDocument();
			mockWindow = new MockWindow();
			setGlobal("document", mockDocument);
			setGlobal("window", mockWindow);

			setNavigatorGpu({
				getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
				requestAdapter: vi.fn(async () => ({ requestDevice })),
			});

			const dom = buildShowcaseDom(mockDocument);
			const { categories, examples, spies } = makeTestExamples();

			const controller = mountShowcase({ categories, examples, shader: Shader });
			await controller!.waitForIdle();

			const fallback = dom.canvasFrameEl.querySelector(".webgpu-fallback");
			expect(fallback).not.toBeNull();
			expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(false);
			expect(fallback?.querySelector("a")?.href).toBe("./documentation.html#installation");
			expect(dom.errorEl.hidden).toBe(true);
			expect(dom.toggleBtn.disabled).toBe(true);
			expect(dom.resetBtn.disabled).toBe(true);
			expect(dom.resetBtn.hidden).toBe(true);
			expect(mockWindow.rafQueue.size).toBe(0);
			expect(spies.onInitA).not.toHaveBeenCalled();
			expect(spies.onCleanupA).toHaveBeenCalledTimes(1);
			expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("WebGPU unavailable");

			controller?.dispose();
		}
	});

	it("restores the canvas and sibling overlays on a later attempt after an initialization failure", async () => {
		// First attempt fails at WebGPU adapter initialization.
		setNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(async () => null),
		});

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, exampleB, spies } = makeTestExamples();

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).not.toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(false);
		expect(dom.canvasFrameEl.contains(dom.errorEl)).toBe(false);

		// WebGPU becomes available on a subsequent attempt.
		const { gpu } = createWorkingGpu();
		setNavigatorGpu(gpu);

		controller!.selectExample(exampleB);
		await controller!.waitForIdle();

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(true);
		expect(dom.canvasFrameEl.contains(dom.reducedMotionGateEl)).toBe(true);
		expect(dom.canvasFrameEl.contains(dom.recoveryEl)).toBe(true);
		expect(dom.canvasFrameEl.contains(dom.errorEl)).toBe(true);
		expect(dom.canvasEl.getAttribute("aria-label")).toBe("Beta demo canvas");

		expect(spies.onInitB).toHaveBeenCalledTimes(1);
		expect(spies.onInitB).toHaveBeenCalledWith(dom.canvasEl);
		expect(dom.toggleBtn.disabled).toBe(false);
		expect(mockWindow.rafQueue.size).toBe(1);

		mockWindow.flushNextFrame(32);
		expect(spies.onFrameB).toHaveBeenCalledTimes(1);

		controller?.dispose();
	});

	it("shows the runtime error and diagnostics link for an animation frame error after successful WebGPU init", async () => {
		const { gpu } = createWorkingGpu();
		setNavigatorGpu(gpu);

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples({
			onFrameA: () => {
				throw new Error("Compute dispatch failed during frame");
			},
		});

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		expect(spies.onInitA).toHaveBeenCalledTimes(1);
		expect(dom.toggleBtn.disabled).toBe(false);
		expect(mockWindow.rafQueue.size).toBe(1);

		mockWindow.flushNextFrame(32);

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(true);
		expect(dom.errorEl.hidden).toBe(false);
		expect(dom.errorMessageEl.textContent).toBe("Compute dispatch failed during frame");
		expect(dom.errorEl.querySelector("a")?.href).toBe("./documentation.html#error-diagnostics");

		expect(spies.onCleanupA).toHaveBeenCalledTimes(1);
		expect(dom.toggleBtn.disabled).toBe(true);
		expect(dom.resetBtn.disabled).toBe(true);
		expect(dom.resetBtn.hidden).toBe(true);
		expect(mockWindow.rafQueue.size).toBe(0);
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("Error");

		controller?.dispose();
	});

	it("classifies post-init shader/example setup errors by stage rather than error message text", async () => {
		const { gpu } = createWorkingGpu();
		setNavigatorGpu(gpu);

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples({
			onInitA: async () => {
				// Deliberately mention "WebGPU adapter" to prove stage-based classification,
				// not string matching on error.message.
				throw new Error("WGSL shader compilation failed (WebGPU adapter validation)");
			},
		});

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		expect(spies.onInitA).toHaveBeenCalledTimes(1);
		expect(spies.onCleanupA).toHaveBeenCalledTimes(1);

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom.canvasFrameEl.contains(dom.canvasEl)).toBe(true);
		expect(dom.errorEl.hidden).toBe(false);
		expect(dom.errorMessageEl.textContent).toBe(
			"WGSL shader compilation failed (WebGPU adapter validation)",
		);
		expect(dom.errorEl.querySelector("a")?.href).toBe("./documentation.html#error-diagnostics");
		expect(dom.toggleBtn.disabled).toBe(true);
		expect(dom.resetBtn.disabled).toBe(true);
		expect(dom.resetBtn.hidden).toBe(true);
		expect(mockWindow.rafQueue.size).toBe(0);
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("Error");

		controller?.dispose();
	});

	it("shows the runtime error and diagnostics link when example.onReset throws", async () => {
		const { gpu } = createWorkingGpu();
		setNavigatorGpu(gpu);

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples({
			onResetA: () => {
				throw new Error("Reset buffer write failed");
			},
		});

		const controller = mountShowcase({ categories, examples, shader: Shader });
		await controller!.waitForIdle();

		expect(dom.resetBtn.hidden).toBe(false);
		expect(dom.resetBtn.disabled).toBe(false);

		dom.resetBtn.click();

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom.errorEl.hidden).toBe(false);
		expect(dom.errorMessageEl.textContent).toBe("Reset buffer write failed");
		expect(dom.errorEl.querySelector("a")?.href).toBe("./documentation.html#error-diagnostics");
		expect(spies.onCleanupA).toHaveBeenCalledTimes(1);
		expect(mockWindow.rafQueue.size).toBe(0);

		controller?.dispose();
	});

	it("preserves device-loss recovery UI, reduced-motion Start gate, and stale-run guards", async () => {
		// 1) Reduced-motion Start gate + device-loss recovery UI
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lostPromise = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const { gpu } = createWorkingGpu(lostPromise);
		setNavigatorGpu(gpu);
		mockWindow.reducedMotion = true;

		const dom = buildShowcaseDom(mockDocument);
		const { categories, examples, spies } = makeTestExamples();

		const controller = mountShowcase({ categories, examples, shader: Shader });
		expect(dom.reducedMotionGateEl.hidden).toBe(false);
		expect(spies.onInitA).not.toHaveBeenCalled();

		dom.startBtn.click();
		await controller!.waitForIdle();
		expect(dom.reducedMotionGateEl.hidden).toBe(true);
		expect(spies.onInitA).toHaveBeenCalledTimes(1);

		// Trigger device loss -> recovery UI (not installation fallback)
		resolveLost({ reason: "unknown", message: "Simulated GPU reset" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();

		expect(dom.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom.recoveryEl.hidden).toBe(false);
		expect(dom.recoveryMessageEl.textContent).toContain("Simulated GPU reset");
		expect(readMetricsMap(dom.metricsEl).get("Status")).toBe("Device lost");

		// 2) Stale init failure after switching examples does not clobber the active run
		controller!.dispose();
		Shader.resetForTests();
		mockDocument = new MockDocument();
		mockWindow = new MockWindow();
		setGlobal("document", mockDocument);
		setGlobal("window", mockWindow);

		let rejectFirstAdapter!: (err: Error) => void;
		let callCount = 0;
		const working = createWorkingGpu();
		setNavigatorGpu({
			getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
			requestAdapter: vi.fn(() => {
				callCount += 1;
				if (callCount === 1) {
					return new Promise((_, reject) => {
						rejectFirstAdapter = reject;
					});
				}
				return working.gpu.requestAdapter();
			}),
		});

		const dom2 = buildShowcaseDom(mockDocument);
		const second = makeTestExamples();
		const controller2 = mountShowcase({
			categories: second.categories,
			examples: second.examples,
			shader: Shader,
		});

		// Allow exampleA's Shader.initialize() microtask to invoke requestAdapter()
		await Promise.resolve();
		expect(callCount).toBe(1);

		// Switch away while exampleA's Shader.initialize() is still pending
		Shader.resetForTests();
		controller2!.selectExample(second.exampleB);
		await controller2!.waitForIdle();

		// Now reject the first (stale) adapter request
		rejectFirstAdapter(new Error("Stale adapter failure"));
		await Promise.resolve();
		await Promise.resolve();

		expect(dom2.canvasFrameEl.querySelector(".webgpu-fallback")).toBeNull();
		expect(dom2.canvasFrameEl.contains(dom2.canvasEl)).toBe(true);
		expect(second.spies.onInitB).toHaveBeenCalledTimes(1);
		expect(dom2.toggleBtn.disabled).toBe(false);

		controller2?.dispose();
	});
});

// ---------------------------------------------------------------------------
// Homepage fallback behavior & full-bleed styling contract tests
// ---------------------------------------------------------------------------

describe("Homepage WebGPU fallbacks and full-bleed hero styling", () => {
	it("shows the fallback and installation link when navigator.gpu is missing", async () => {
		setNavigatorGpu(undefined);
		const dom = buildHomepageDom(mockDocument);

		const handle = mountHeroDemo({ Shader, StorageBuffer, ComputeShader, RenderShader2d });
		expect(handle).not.toBeNull();
		await handle!.ready;

		expect(dom.heroEl.dataset.demoState).toBe("fallback");
		expect(dom.stageEl.contains(dom.canvasEl)).toBe(false);

		const fallback = dom.stageEl.querySelector(".webgpu-fallback");
		expect(fallback).not.toBeNull();
		expect(fallback?.getAttribute("role")).toBe("region");
		expect(fallback?.textContent).toContain("Live WebGPU hero demo unavailable");

		const link = fallback?.querySelector("a");
		expect(link?.href).toBe("./documentation.html#installation");
		expect(link?.textContent).toContain("installation");

		handle?.dispose();
	});

	it("shows the fallback and installation link when navigator.gpu is present but initialization fails", async () => {
		for (const gpuStub of [
			{
				getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
				requestAdapter: vi.fn(async () => null),
			},
			{
				getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
				requestAdapter: vi.fn(async () => ({
					requestDevice: vi.fn(async () => {
						throw new Error("Device init failed");
					}),
				})),
			},
		]) {
			Shader.resetForTests();
			mockDocument = new MockDocument();
			mockWindow = new MockWindow();
			setGlobal("document", mockDocument);
			setGlobal("window", mockWindow);
			setNavigatorGpu(gpuStub);

			const dom = buildHomepageDom(mockDocument);
			const handle = mountHeroDemo({ Shader, StorageBuffer, ComputeShader, RenderShader2d });
			expect(handle).not.toBeNull();
			await handle!.ready;

			expect(dom.heroEl.dataset.demoState).toBe("fallback");
			expect(dom.stageEl.contains(dom.canvasEl)).toBe(false);

			const fallback = dom.stageEl.querySelector(".webgpu-fallback");
			expect(fallback).not.toBeNull();
			expect(fallback?.textContent).toContain("Live WebGPU hero demo unavailable");
			expect(fallback?.querySelector("a")?.href).toBe("./documentation.html#installation");

			handle?.dispose();
		}
	});

	it("transitions the homepage hero to the full-bleed fallback with installation link on device loss", async () => {
		let resolveLost!: (info: GPUDeviceLostInfo) => void;
		const lostPromise = new Promise<GPUDeviceLostInfo>((resolve) => {
			resolveLost = resolve;
		});
		const { gpu } = createWorkingGpu(lostPromise);
		setNavigatorGpu(gpu);

		const dom = buildHomepageDom(mockDocument);
		const handle = mountHeroDemo({ Shader, StorageBuffer, ComputeShader, RenderShader2d });
		expect(handle).not.toBeNull();
		await handle!.ready;

		expect(dom.heroEl.dataset.demoState).toBe("running");
		expect(dom.stageEl.contains(dom.canvasEl)).toBe(true);

		resolveLost({ reason: "unknown", message: "Driver reset" } as GPUDeviceLostInfo);
		await Promise.resolve();
		await Promise.resolve();

		expect(dom.heroEl.dataset.demoState).toBe("fallback");
		expect(dom.stageEl.contains(dom.canvasEl)).toBe(false);
		const fallback = dom.stageEl.querySelector(".webgpu-fallback");
		expect(fallback).not.toBeNull();
		expect(fallback?.textContent).toContain("WebGPU device was lost");
		expect(fallback?.querySelector("a")?.href).toBe("./documentation.html#installation");

		handle?.dispose();
	});

	it("styles the homepage fallback as a full-bleed hero stage decoupled from reduced-motion", () => {
		const homeCss = fs.readFileSync(path.join(SITE_DIR, "home.css"), "utf8");
		const shellCss = fs.readFileSync(path.join(SITE_DIR, "styles", "shell.css"), "utf8");

		// Fallback and reduced-motion selectors must be decoupled
		expect(homeCss).not.toMatch(
			/data-demo-state="fallback"[^\{\}]*,\s*\.hero\[data-demo-state="reduced-motion"\]/,
		);
		expect(homeCss).not.toMatch(
			/data-demo-state="reduced-motion"[^\{\}]*,\s*\.hero\[data-demo-state="fallback"\]/,
		);

		const media768Idx = homeCss.indexOf("@media (max-width: 768px)");
		const media400Idx = homeCss.indexOf("@media (max-width: 400px)");
		expect(media768Idx).toBeGreaterThan(-1);
		expect(media400Idx).toBeGreaterThan(media768Idx);

		const desktopCss = homeCss.slice(0, media768Idx);
		const tabletCss = homeCss.slice(media768Idx, media400Idx);
		const mobileCss = homeCss.slice(media400Idx);

		// Desktop: full-bleed stage spanning the hero behind content, right-aligned boxless fallback
		expect(desktopCss).not.toMatch(
			/\.hero\[data-demo-state="fallback"\]\s*\{[^}]*display:\s*block/,
		);
		expect(desktopCss).toMatch(
			/\.hero\[data-demo-state="fallback"\]\s+\.hero-stage\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?inset:\s*0;[\s\S]*?justify-content:\s*flex-end;/,
		);
		expect(desktopCss).toMatch(
			/\.hero\[data-demo-state="fallback"\]\s+\.webgpu-fallback\s*\{[\s\S]*?background:\s*transparent;[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*0;[\s\S]*?pointer-events:\s*auto;/,
		);
		expect(desktopCss).toMatch(
			/\.hero\[data-demo-state="fallback"\]\s+\.hero-content\s*\{[\s\S]*?max-width:/,
		);

		// <= 768px: full-width responsive fallback stage that grows to fit content without clipping
		expect(tabletCss).toMatch(
			/\.hero\[data-demo-state="fallback"\]\s+\.hero-stage\s*\{[\s\S]*?position:\s*relative;[\s\S]*?width:\s*100%;[\s\S]*?max-width:\s*none;[\s\S]*?height:\s*auto;[\s\S]*?overflow:\s*visible;/,
		);
		expect(tabletCss).toMatch(
			/\.hero\[data-demo-state="fallback"\]\s+\.webgpu-fallback\s*\{[\s\S]*?background:\s*transparent;[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*0;/,
		);

		// Standalone reduced-motion rules preserved at desktop, <= 768px, and <= 400px
		expect(desktopCss).toMatch(
			/\.hero\[data-demo-state="reduced-motion"\]\s*\{[\s\S]*?display:\s*block;[\s\S]*?min-height:\s*auto;/,
		);
		expect(desktopCss).toMatch(
			/\.hero\[data-demo-state="reduced-motion"\]\s+\.hero-stage\s*\{[\s\S]*?position:\s*relative;[\s\S]*?max-width:\s*var\(--content-max\);/,
		);
		expect(tabletCss).toMatch(
			/\.hero\[data-demo-state="reduced-motion"\]\s+\.hero-stage\s*\{[\s\S]*?height:\s*auto;[\s\S]*?border-top:\s*0;/,
		);
		expect(mobileCss).toMatch(
			/\.hero\[data-demo-state="reduced-motion"\]\s+\.hero-stage\s*\{[\s\S]*?padding-left:\s*var\(--space-3\);/,
		);

		// Shared boxed fallback style in shell.css remains intact for other pages
		expect(shellCss).toMatch(
			/\.webgpu-fallback\s*\{[\s\S]*?background:\s*var\(--bg-surface\);[\s\S]*?border:\s*1px solid var\(--border-strong\);[\s\S]*?border-radius:\s*var\(--radius\);/,
		);
	});
});
