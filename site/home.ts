import { ComputeShader, RenderShader2d, Shader, StorageBuffer } from "simple-compute-shaders";
import { INSTALL_COMMAND, wireCopyInstallButton } from "./utils/copy-install";
import { mountHeroDemo } from "./utils/hero-demo";
import { highlightCode } from "./utils/markdown";

function highlightQuickStartSnippet(): void {
	const codeEl = document.getElementById("quick-start-code");
	if (!codeEl) {
		return;
	}
	const raw = codeEl.textContent ?? "";
	const { html } = highlightCode(raw, "typescript");
	codeEl.innerHTML = html;
}

function wireInstallButtons(): void {
	const pairs: ReadonlyArray<readonly [string, string]> = [
		["copy-install-btn", "copy-install-status"],
		["copy-install-btn-cta", "copy-install-status-cta"],
	];

	for (const [buttonId, statusId] of pairs) {
		const button = document.getElementById(buttonId);
		const statusElement = document.getElementById(statusId);
		if (button instanceof HTMLButtonElement) {
			wireCopyInstallButton(button, {
				command: INSTALL_COMMAND,
				statusElement,
			});
		}
	}
}

if (typeof document !== "undefined") {
	highlightQuickStartSnippet();
	wireInstallButtons();
	mountHeroDemo({ Shader, StorageBuffer, ComputeShader, RenderShader2d });
}
