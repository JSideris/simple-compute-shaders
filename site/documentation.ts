import { escapeHtml, renderMarkdown } from "./utils/markdown";

const structureModules = import.meta.glob("../docs/structure.md", {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

const docModules = import.meta.glob("../docs/*.md", {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

interface DocEntry {
	file: string;
	slug: string;
	title: string;
	plainTitle: string;
	section: string;
}

interface DocSection {
	title: string;
	entries: DocEntry[];
}

interface ParsedStructure {
	sections: DocSection[];
	orderedEntries: DocEntry[];
	entriesBySlug: Map<string, DocEntry>;
}

interface HashRoute {
	decoded: string;
	slug: string;
	anchor: string | null;
}

function buildDocsMap(modules: Record<string, string>): Map<string, string> {
	const map = new Map<string, string>();
	for (const [path, raw] of Object.entries(modules)) {
		const slashIdx = path.lastIndexOf("/");
		const basename = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;
		map.set(basename, raw);
	}
	return map;
}

function parseStructure(structureRaw: string): ParsedStructure {
	const sections: DocSection[] = [];
	const orderedEntries: DocEntry[] = [];
	const entriesBySlug = new Map<string, DocEntry>();

	let currentSection: DocSection | null = null;

	for (const rawLine of structureRaw.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) {
			continue;
		}

		const sectionMatch = line.match(/^##\s+(.+)$/);
		if (sectionMatch) {
			currentSection = {
				title: sectionMatch[1].trim(),
				entries: [],
			};
			sections.push(currentSection);
			continue;
		}

		const entryMatch = line.match(/^-\s+`([^`]+\.md)`:\s*(.+)$/);
		if (entryMatch) {
			if (!currentSection) {
				currentSection = {
					title: "Documentation",
					entries: [],
				};
				sections.push(currentSection);
			}

			const file = entryMatch[1].trim();
			const slug = file.replace(/\.md$/i, "");
			const title = entryMatch[2].trim();
			const plainTitle = title.replace(/`/g, "");
			const entry: DocEntry = {
				file,
				slug,
				title,
				plainTitle,
				section: currentSection.title,
			};

			currentSection.entries.push(entry);
			orderedEntries.push(entry);
			entriesBySlug.set(slug, entry);
		}
	}

	return { sections, orderedEntries, entriesBySlug };
}

function parseHashRoute(rawHash: string): HashRoute {
	const stripped = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
	let decoded: string;
	try {
		decoded = decodeURIComponent(stripped);
	} catch {
		decoded = stripped;
	}
	decoded = decoded.trim();

	if (!decoded) {
		return { decoded: "", slug: "", anchor: null };
	}

	const slashIdx = decoded.indexOf("/");
	if (slashIdx >= 0) {
		const slug = decoded.slice(0, slashIdx);
		const anchor = decoded.slice(slashIdx + 1) || null;
		return { decoded, slug, anchor };
	}

	return { decoded, slug: decoded, anchor: null };
}

function buildSidebar(navEl: HTMLElement, sections: DocSection[]): void {
	const fragment = document.createDocumentFragment();

	for (const section of sections) {
		if (section.entries.length === 0) {
			continue;
		}

		const sectionEl = document.createElement("section");
		sectionEl.className = "shell-sidebar-section";

		const headingEl = document.createElement("h3");
		headingEl.className = "shell-sidebar-section-title";
		headingEl.textContent = section.title;
		sectionEl.appendChild(headingEl);

		const listEl = document.createElement("ul");
		listEl.className = "shell-sidebar-list";

		for (const entry of section.entries) {
			const itemEl = document.createElement("li");
			const linkEl = document.createElement("a");
			linkEl.href = `#${entry.slug}`;
			linkEl.dataset.docSlug = entry.slug;
			linkEl.textContent = entry.plainTitle;
			itemEl.appendChild(linkEl);
			listEl.appendChild(itemEl);
		}

		sectionEl.appendChild(listEl);
		fragment.appendChild(sectionEl);
	}

	navEl.textContent = "";
	navEl.appendChild(fragment);
}

function buildPager(entry: DocEntry, orderedEntries: DocEntry[]): HTMLElement | null {
	const index = orderedEntries.findIndex((item) => item.slug === entry.slug);
	const prev = index > 0 ? orderedEntries[index - 1] : null;
	const next = index >= 0 && index < orderedEntries.length - 1 ? orderedEntries[index + 1] : null;

	if (!prev && !next) {
		return null;
	}

	const pagerEl = document.createElement("nav");
	pagerEl.className = "docs-pager";
	pagerEl.setAttribute("aria-label", "Page navigation");

	if (prev) {
		const prevLink = document.createElement("a");
		prevLink.className = "docs-pager-link docs-pager-prev";
		prevLink.href = `#${prev.slug}`;

		const labelEl = document.createElement("span");
		labelEl.className = "docs-pager-label";
		labelEl.textContent = "\u2190 Previous";

		const titleEl = document.createElement("span");
		titleEl.className = "docs-pager-title";
		titleEl.textContent = prev.plainTitle;

		prevLink.appendChild(labelEl);
		prevLink.appendChild(titleEl);
		pagerEl.appendChild(prevLink);
	} else {
		const spacerEl = document.createElement("span");
		spacerEl.className = "docs-pager-spacer";
		spacerEl.setAttribute("aria-hidden", "true");
		pagerEl.appendChild(spacerEl);
	}

	if (next) {
		const nextLink = document.createElement("a");
		nextLink.className = "docs-pager-link docs-pager-next";
		nextLink.href = `#${next.slug}`;

		const labelEl = document.createElement("span");
		labelEl.className = "docs-pager-label";
		labelEl.textContent = "Next \u2192";

		const titleEl = document.createElement("span");
		titleEl.className = "docs-pager-title";
		titleEl.textContent = next.plainTitle;

		nextLink.appendChild(labelEl);
		nextLink.appendChild(titleEl);
		pagerEl.appendChild(nextLink);
	}

	return pagerEl;
}

function initDocumentation(): void {
	const navEl = document.getElementById("docs-nav");
	const contentEl = document.getElementById("docs-content");
	if (!navEl || !contentEl) {
		return;
	}

	const structureRaw = Object.values(structureModules)[0] ?? "";
	const docsByFile = buildDocsMap(docModules);
	const { sections, orderedEntries, entriesBySlug } = parseStructure(structureRaw);

	if (orderedEntries.length === 0) {
		return;
	}

	buildSidebar(navEl, sections);

	let currentSlug: string | null = null;

	const updateActiveNav = (activeSlug: string): void => {
		const links = navEl.querySelectorAll<HTMLAnchorElement>("a[data-doc-slug]");
		for (const link of links) {
			if (link.dataset.docSlug === activeSlug) {
				link.setAttribute("aria-current", "page");
				link.classList.add("active");
			} else {
				link.removeAttribute("aria-current");
				link.classList.remove("active");
			}
		}
	};

	const renderEntry = (entry: DocEntry): void => {
		const rawMarkdown = docsByFile.get(entry.file);
		const articleHtml =
			rawMarkdown !== undefined
				? renderMarkdown(rawMarkdown, { currentSlug: entry.slug })
				: `<h1>${escapeHtml(entry.plainTitle)}</h1><p>Documentation page <code>${escapeHtml(entry.file)}</code> could not be loaded.</p>`;

		contentEl.innerHTML = articleHtml;

		const pagerEl = buildPager(entry, orderedEntries);
		if (pagerEl) {
			contentEl.appendChild(pagerEl);
		}

		document.title = `${entry.plainTitle} \u2014 Documentation \u2014 Simple Compute Shaders`;
		currentSlug = entry.slug;
		updateActiveNav(entry.slug);
	};

	const handleRoute = (): void => {
		const defaultEntry = orderedEntries[0];
		const { decoded, slug, anchor } = parseHashRoute(window.location.hash);

		if (decoded === "") {
			if (currentSlug !== defaultEntry.slug) {
				renderEntry(defaultEntry);
			}
			window.scrollTo(0, 0);
			return;
		}

		const matched = entriesBySlug.get(slug);
		if (matched) {
			const pageChanged = currentSlug !== matched.slug;
			if (pageChanged) {
				renderEntry(matched);
			}

			if (anchor !== null) {
				const target = document.getElementById(anchor);
				if (target && contentEl.contains(target)) {
					target.scrollIntoView();
				} else if (pageChanged) {
					window.scrollTo(0, 0);
				}
			} else {
				window.scrollTo(0, 0);
			}
			return;
		}

		if (decoded === "main-content" && currentSlug !== null) {
			return;
		}

		if (currentSlug !== null) {
			const localTarget = document.getElementById(decoded);
			if (localTarget && contentEl.contains(localTarget)) {
				localTarget.scrollIntoView();
				return;
			}
		}

		if (currentSlug !== defaultEntry.slug) {
			renderEntry(defaultEntry);
		}

		const fallbackTarget = document.getElementById(decoded);
		if (fallbackTarget && contentEl.contains(fallbackTarget)) {
			fallbackTarget.scrollIntoView();
		} else {
			window.scrollTo(0, 0);
		}
	};

	const sidebarEl = document.getElementById("docs-sidebar");
	const toggleEl = document.getElementById("docs-sidebar-toggle");
	if (sidebarEl && toggleEl) {
		const isSidebarOpen = (): boolean =>
			sidebarEl.getAttribute("data-open") === "true" || sidebarEl.classList.contains("is-open");

		const setSidebarOpen = (open: boolean): void => {
			if (open) {
				sidebarEl.setAttribute("data-open", "true");
				sidebarEl.classList.add("is-open");
				toggleEl.setAttribute("aria-expanded", "true");
				toggleEl.setAttribute("aria-pressed", "true");
			} else {
				sidebarEl.removeAttribute("data-open");
				sidebarEl.classList.remove("is-open");
				toggleEl.setAttribute("aria-expanded", "false");
				toggleEl.setAttribute("aria-pressed", "false");
			}
		};

		toggleEl.addEventListener("click", () => {
			setSidebarOpen(!isSidebarOpen());
		});

		navEl.addEventListener("click", (event: MouseEvent) => {
			const target = event.target;
			if (target instanceof Element && target.closest("a[data-doc-slug]")) {
				setSidebarOpen(false);
			}
		});

		document.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Escape" && isSidebarOpen()) {
				setSidebarOpen(false);
				toggleEl.focus();
			}
		});
	}

	window.addEventListener("hashchange", handleRoute);
	handleRoute();
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initDocumentation, { once: true });
} else {
	initDocumentation();
}
