export interface WebGpuFallbackOptions {
	title?: string;
	message?: string;
	docsHref?: string;
	contextLabel?: string;
}

export function isWebGpuSupported(): boolean {
	return typeof navigator !== "undefined" && Boolean(navigator.gpu);
}

export function prefersReducedMotion(): boolean {
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

export function renderWebGpuFallback(
	container: HTMLElement,
	options: WebGpuFallbackOptions = {},
): HTMLElement {
	const {
		title = "WebGPU is not available in this browser",
		message = "This interactive GPU demo requires a WebGPU-capable browser running in a secure context.",
		docsHref = "./documentation.html#installation",
		contextLabel = "WebGPU unavailable notice",
	} = options;

	const fallback = document.createElement("div");
	fallback.className = "webgpu-fallback";
	fallback.setAttribute("role", "region");
	fallback.setAttribute("aria-label", contextLabel);

	const heading = document.createElement("h2");
	heading.className = "webgpu-fallback-title";
	heading.textContent = title;

	const body = document.createElement("p");
	body.className = "webgpu-fallback-body";
	body.textContent = message;

	const notes = document.createElement("ul");
	notes.className = "webgpu-fallback-notes";

	const noteSecure = document.createElement("li");
	noteSecure.textContent =
		"WebGPU requires a secure context (HTTPS or localhost) in a supported browser such as Chrome, Edge, or Safari.";

	const noteLinux = document.createElement("li");
	const linuxPrefix = document.createTextNode(
		"On some Linux Chrome setups, launch with ",
	);
	const flagCode = document.createElement("code");
	flagCode.textContent = "--enable-features=Vulkan,WebGPU";
	const linuxSuffix = document.createTextNode(
		" if hardware WebGPU is disabled.",
	);
	noteLinux.append(linuxPrefix, flagCode, linuxSuffix);

	notes.append(noteSecure, noteLinux);

	const actions = document.createElement("div");
	actions.className = "webgpu-fallback-actions";

	const docsLink = document.createElement("a");
	docsLink.className = "btn btn-secondary";
	docsLink.href = docsHref;
	docsLink.textContent = "Read installation & browser support";

	actions.append(docsLink);
	fallback.append(heading, body, notes, actions);

	container.replaceChildren(fallback);
	return fallback;
}

export function guardWebGpuContainer(
	container: HTMLElement,
	options?: WebGpuFallbackOptions,
): boolean {
	if (isWebGpuSupported()) {
		return true;
	}
	renderWebGpuFallback(container, options);
	return false;
}
