/**
 * Sidebar navigation, `?scenario=` pushState links, single-open accessible
 * methodology tooltip state machine, and mobile drawer controller for the
 * live WebGPU Benchmarks page.
 */

import type { BenchScenario } from "./scenarios";

type TooltipEntry = {
	id: string;
	anchor: HTMLElement;
	button: HTMLButtonElement;
	tooltip: HTMLElement;
};

export type BenchSidebarOptions = {
	navEl: HTMLElement;
	sidebarEl: HTMLElement | null;
	sidebarToggleEl: HTMLElement | null;
	scenarios: readonly BenchScenario[];
	onSelectScenario: (scenario: BenchScenario) => void;
};

export type BenchSidebar = {
	updateActive: (activeId: string) => void;
	closeTooltips: (returnFocus?: boolean) => boolean;
	isOpen: () => boolean;
	setOpen: (open: boolean) => void;
	dispose: () => void;
};

/**
 * Builds the benchmark scenario navigation list inside `navEl` and attaches
 * accessible tooltip, mobile drawer, and keyboard `Escape` handlers.
 */
export function createBenchSidebar(options: BenchSidebarOptions): BenchSidebar {
	const { navEl, sidebarEl, sidebarToggleEl, scenarios, onSelectScenario } =
		options;

	const tooltipEntries = new Map<string, TooltipEntry>();
	let openTooltipId: string | null = null;
	let pinnedTooltipId: string | null = null;
	let disposed = false;

	const syncTooltips = (): void => {
		for (const entry of tooltipEntries.values()) {
			const isPinned = entry.id === pinnedTooltipId;
			const isOpenState = isPinned || entry.id === openTooltipId;
			entry.tooltip.hidden = !isOpenState;
			entry.button.setAttribute("aria-expanded", String(isOpenState));
			entry.button.setAttribute("aria-pressed", String(isPinned));
		}
	};

	const closeTooltips = (returnFocus = false): boolean => {
		const activeId = pinnedTooltipId ?? openTooltipId;
		if (!activeId) {
			return false;
		}
		const entry = tooltipEntries.get(activeId);
		const focusInsideAnchor = Boolean(
			entry &&
				document.activeElement instanceof Node &&
				entry.anchor.contains(document.activeElement),
		);
		openTooltipId = null;
		pinnedTooltipId = null;
		syncTooltips();
		if (returnFocus && focusInsideAnchor && entry) {
			entry.button.focus();
		}
		return true;
	};

	const isOpen = (): boolean =>
		Boolean(
			sidebarEl &&
				(sidebarEl.getAttribute("data-open") === "true" ||
					sidebarEl.classList.contains("is-open")),
		);

	const setOpen = (open: boolean): void => {
		if (!sidebarEl || !sidebarToggleEl) {
			return;
		}
		if (open) {
			sidebarEl.setAttribute("data-open", "true");
			sidebarEl.classList.add("is-open");
			sidebarToggleEl.setAttribute("aria-expanded", "true");
			sidebarToggleEl.setAttribute("aria-pressed", "true");
		} else {
			sidebarEl.removeAttribute("data-open");
			sidebarEl.classList.remove("is-open");
			sidebarToggleEl.setAttribute("aria-expanded", "false");
			sidebarToggleEl.setAttribute("aria-pressed", "false");
		}
	};

	const updateActive = (activeId: string): void => {
		const links = navEl.querySelectorAll<HTMLAnchorElement>(
			"a[data-scenario-id]",
		);
		for (const link of links) {
			if (link.dataset.scenarioId === activeId) {
				link.setAttribute("aria-current", "page");
				link.classList.add("active");
			} else {
				link.removeAttribute("aria-current");
				link.classList.remove("active");
			}
		}
	};

	const listEl = document.createElement("ul");
	listEl.className = "shell-sidebar-list";

	for (const scenario of scenarios) {
		const rowEl = document.createElement("li");
		rowEl.className = "bench-sidebar-row";

		const linkEl = document.createElement("a");
		linkEl.href = `?scenario=${encodeURIComponent(scenario.id)}`;
		linkEl.dataset.scenarioId = scenario.id;

		const labelEl = document.createElement("span");
		labelEl.className = "bench-nav-label";
		labelEl.textContent = scenario.name;
		linkEl.appendChild(labelEl);

		const anchorEl = document.createElement("span");
		anchorEl.className = "tooltip-anchor";

		const tipId = `bench-tip-${scenario.id}`;
		const helpBtn = document.createElement("button");
		helpBtn.type = "button";
		helpBtn.className = "bench-help-btn";
		helpBtn.dataset.scenarioTip = scenario.id;
		helpBtn.setAttribute("aria-label", `Methodology for ${scenario.name}`);
		helpBtn.setAttribute("aria-describedby", tipId);
		helpBtn.setAttribute("aria-expanded", "false");
		helpBtn.setAttribute("aria-pressed", "false");
		helpBtn.textContent = "?";

		const tooltipEl = document.createElement("span");
		tooltipEl.id = tipId;
		tooltipEl.setAttribute("role", "tooltip");
		tooltipEl.hidden = true;
		tooltipEl.textContent = scenario.help;

		anchorEl.append(helpBtn, tooltipEl);
		rowEl.append(linkEl, anchorEl);
		listEl.appendChild(rowEl);

		const entry: TooltipEntry = {
			id: scenario.id,
			anchor: anchorEl,
			button: helpBtn,
			tooltip: tooltipEl,
		};
		tooltipEntries.set(scenario.id, entry);

		anchorEl.addEventListener("mouseenter", () => {
			if (pinnedTooltipId !== null && pinnedTooltipId !== scenario.id) {
				pinnedTooltipId = null;
			}
			openTooltipId = scenario.id;
			syncTooltips();
		});

		anchorEl.addEventListener("mouseleave", () => {
			if (pinnedTooltipId !== scenario.id && openTooltipId === scenario.id) {
				openTooltipId = null;
				syncTooltips();
			}
		});

		helpBtn.addEventListener("focusin", () => {
			if (pinnedTooltipId !== null && pinnedTooltipId !== scenario.id) {
				pinnedTooltipId = null;
			}
			openTooltipId = scenario.id;
			syncTooltips();
		});

		anchorEl.addEventListener("focusout", (event: FocusEvent) => {
			const next = event.relatedTarget;
			if (next instanceof Node && anchorEl.contains(next)) {
				return;
			}
			if (pinnedTooltipId !== scenario.id && openTooltipId === scenario.id) {
				openTooltipId = null;
				syncTooltips();
			}
		});

		helpBtn.addEventListener("click", (event: MouseEvent) => {
			event.stopPropagation();
			if (pinnedTooltipId === scenario.id) {
				pinnedTooltipId = null;
				openTooltipId = null;
			} else {
				pinnedTooltipId = scenario.id;
				openTooltipId = scenario.id;
			}
			syncTooltips();
		});

		linkEl.addEventListener("click", (event: MouseEvent) => {
			if (
				event.button !== 0 ||
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.altKey
			) {
				return;
			}
			event.preventDefault();
			const currentParam = new URLSearchParams(window.location.search).get(
				"scenario",
			);
			if (currentParam !== scenario.id) {
				window.history.pushState(
					{ scenario: scenario.id },
					"",
					`?scenario=${encodeURIComponent(scenario.id)}`,
				);
			}
			onSelectScenario(scenario);
			setOpen(false);
		});
	}

	navEl.replaceChildren(listEl);

	const handleSidebarToggleClick = (): void => {
		setOpen(!isOpen());
	};

	const handleDocumentClick = (event: MouseEvent): void => {
		const activeId = pinnedTooltipId ?? openTooltipId;
		if (!activeId) {
			return;
		}
		const entry = tooltipEntries.get(activeId);
		if (
			entry &&
			event.target instanceof Node &&
			entry.anchor.contains(event.target)
		) {
			return;
		}
		closeTooltips(false);
	};

	const handleDocumentKeyDown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") {
			return;
		}
		if (closeTooltips(true)) {
			return;
		}
		if (isOpen()) {
			setOpen(false);
			sidebarToggleEl?.focus();
		}
	};

	if (sidebarToggleEl) {
		sidebarToggleEl.addEventListener("click", handleSidebarToggleClick);
	}
	document.addEventListener("click", handleDocumentClick);
	document.addEventListener("keydown", handleDocumentKeyDown);

	const dispose = (): void => {
		if (disposed) {
			return;
		}
		disposed = true;
		if (sidebarToggleEl) {
			sidebarToggleEl.removeEventListener("click", handleSidebarToggleClick);
		}
		document.removeEventListener("click", handleDocumentClick);
		document.removeEventListener("keydown", handleDocumentKeyDown);
	};

	return {
		updateActive,
		closeTooltips,
		isOpen,
		setOpen,
		dispose,
	};
}
