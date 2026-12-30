export const INSTALL_COMMAND = "npm i simple-compute-shaders";

export interface CopyInstallOptions {
	command?: string;
	statusElement?: HTMLElement | null;
	copiedLabel?: string;
	idleLabel?: string;
	resetDelayMs?: number;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (
		typeof navigator !== "undefined" &&
		navigator.clipboard &&
		typeof navigator.clipboard.writeText === "function"
	) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fall through to legacy textarea copy attempt.
		}
	}

	if (typeof document === "undefined" || !document.body) {
		return false;
	}

	const textarea = document.createElement("textarea");
	textarea.value = text;
	textarea.setAttribute("readonly", "");
	textarea.style.position = "fixed";
	textarea.style.opacity = "0";
	textarea.style.pointerEvents = "none";
	document.body.appendChild(textarea);

	try {
		textarea.focus();
		textarea.select();
		return document.execCommand("copy");
	} catch {
		return false;
	} finally {
		document.body.removeChild(textarea);
	}
}

export function wireCopyInstallButton(
	button: HTMLButtonElement,
	options: CopyInstallOptions = {},
): () => void {
	const command = options.command ?? INSTALL_COMMAND;
	const statusElement = options.statusElement ?? null;
	const idleLabel = options.idleLabel ?? (button.textContent?.trim() || "Copy");
	const copiedLabel = options.copiedLabel ?? "Copied";
	const resetDelayMs = options.resetDelayMs ?? 2000;

	if (statusElement && !statusElement.hasAttribute("aria-live")) {
		statusElement.setAttribute("aria-live", "polite");
	}

	let timerId: number | undefined;

	const handleClick = async (): Promise<void> => {
		const ok = await copyTextToClipboard(command);
		if (timerId !== undefined) {
			window.clearTimeout(timerId);
		}

		if (ok) {
			button.textContent = copiedLabel;
			button.dataset.copied = "true";
			if (statusElement) {
				statusElement.textContent = `Copied "${command}" to clipboard.`;
			}
		} else {
			button.dataset.copied = "false";
			if (statusElement) {
				statusElement.textContent = `Copy unavailable. Run: ${command}`;
			}
		}

		timerId = window.setTimeout(() => {
			button.textContent = idleLabel;
			delete button.dataset.copied;
			if (statusElement) {
				statusElement.textContent = "";
			}
			timerId = undefined;
		}, resetDelayMs);
	};

	const onClick = (): void => {
		void handleClick();
	};

	button.addEventListener("click", onClick);

	return () => {
		button.removeEventListener("click", onClick);
		if (timerId !== undefined) {
			window.clearTimeout(timerId);
			timerId = undefined;
		}
	};
}
