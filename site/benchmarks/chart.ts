/**
 * Lightweight, zero-dependency inline SVG chart renderer for the live WebGPU
 * Benchmarks page. Supports idle/empty state, single-series per-iteration
 * bars/points with a dashed median reference line, and dual-series Path A vs.
 * Path B comparison on a shared 0-anchored Y-axis.
 */

import {
	type BenchUnit,
	computeBenchStats,
	computeMedian,
	formatMs,
} from "./scenarios";

export type BenchChartSeries = {
	label: string;
	samples: readonly number[];
	median?: number;
};

export type BenchChartModel = {
	scenarioId: string;
	scenarioName: string;
	unit: BenchUnit;
	lowerIsBetter: boolean;
	primary: BenchChartSeries;
	comparison?: BenchChartSeries;
	emptyMessage?: string;
};

export type BenchChartRenderOptions = {
	width?: number; // Default: 720
	height?: number; // Default: 320
};

export const DEFAULT_CHART_WIDTH = 720;
export const DEFAULT_CHART_HEIGHT = 320;

const DEFAULT_EMPTY_MESSAGE =
	"Run benchmark to plot per-iteration measurements";

const NICE_STEP_FACTORS = [1, 2, 2.5, 5, 10] as const;

const FONT_BODY_STACK =
	"var(--font-body, 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif)";
const FONT_MONO_STACK =
	"var(--font-mono, 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)";

const COLOR_BG_DEEP = "var(--bg-deep, #0b0e12)";
const COLOR_BG_SURFACE = "var(--bg-surface, #12171d)";
const COLOR_BG_ELEVATED = "var(--bg-elevated, #182028)";
const COLOR_BORDER = "var(--border, rgba(148, 173, 196, 0.16))";
const COLOR_BORDER_STRONG = "var(--border-strong, rgba(148, 173, 196, 0.32))";
const COLOR_ACCENT = "var(--accent, #38f2a3)";
const COLOR_ACCENT_DIM = "var(--accent-dim, rgba(56, 242, 163, 0.14))";
const COLOR_ACCENT_2 = "var(--accent-2, #8ab4d8)";
const COLOR_ACCENT_2_DIM = "var(--accent-2-dim, rgba(138, 180, 216, 0.14))";
const COLOR_TEXT = "var(--text, #e8eef4)";
const COLOR_TEXT_MUTED = "var(--text-muted, #98a9ba)";

/**
 * Escapes XML special characters for safe interpolation inside SVG text nodes
 * and attribute values.
 */
export function escapeSvgText(value: string): string {
	return String(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function cleanFloat(value: number): number {
	if (Object.is(value, -0) || Math.abs(value) < 1e-15) {
		return 0;
	}
	return Number(value.toPrecision(12));
}

/**
 * Computes a deterministic human-readable upper Y-axis bound anchored strictly
 * at 0 (`ticks[0] === 0`) with 4–5 evenly spaced grid intervals.
 */
export function computeNiceYAxisMax(maxValue: number): {
	yMax: number;
	ticks: number[];
} {
	if (!Number.isFinite(maxValue) || maxValue <= 0) {
		return {
			yMax: 1,
			ticks: [0, 0.25, 0.5, 0.75, 1],
		};
	}

	const targetMax = maxValue * 1.12;
	const rawStep = targetMax / 5;
	const exponent = Math.floor(Math.log10(rawStep));
	const magnitude = 10 ** exponent;
	const normalized = rawStep / magnitude;

	let chosenFactor: number = NICE_STEP_FACTORS[NICE_STEP_FACTORS.length - 1];
	for (let i = 0; i < NICE_STEP_FACTORS.length; i += 1) {
		if (NICE_STEP_FACTORS[i] >= normalized - 1e-12) {
			chosenFactor = NICE_STEP_FACTORS[i];
			break;
		}
	}

	const step = cleanFloat(chosenFactor * magnitude);
	const rawIntervals = Math.ceil(targetMax / step - 1e-12);
	const intervals = Math.max(4, Math.min(5, rawIntervals));
	const ticks: number[] = [];
	for (let i = 0; i <= intervals; i += 1) {
		ticks.push(cleanFloat(i * step));
	}

	return {
		yMax: ticks[ticks.length - 1],
		ticks,
	};
}

function extractFiniteSamples(samples: readonly number[]): number[] {
	const out: number[] = [];
	for (let i = 0; i < samples.length; i += 1) {
		const value = samples[i];
		if (Number.isFinite(value)) {
			out.push(value);
		}
	}
	return out;
}

function resolveMedian(
	series: BenchChartSeries,
	finiteSamples: readonly number[],
): number {
	if (series.median !== undefined && Number.isFinite(series.median)) {
		return series.median;
	}
	return computeMedian(finiteSamples);
}

function formatMetricValue(value: number, unit: BenchUnit): string {
	if (!Number.isFinite(value)) {
		return "—";
	}
	if (unit === "ms") {
		return formatMs(value);
	}
	if (unit === "GB/s") {
		const abs = Math.abs(value);
		const decimals = abs >= 100 ? 1 : 2;
		return `${value.toFixed(decimals)} GB/s`;
	}
	// dispatch/s
	const abs = Math.abs(value);
	if (abs >= 1e9) {
		return `${(value / 1e9).toFixed(2)}G dispatch/s`;
	}
	if (abs >= 1e6) {
		return `${(value / 1e6).toFixed(2)}M dispatch/s`;
	}
	if (abs >= 1e3) {
		return `${(value / 1e3).toFixed(2)}k dispatch/s`;
	}
	return `${value.toFixed(1)} dispatch/s`;
}

function countStepDecimals(step: number): number {
	if (!Number.isFinite(step) || step <= 0 || step >= 10) {
		return 0;
	}
	const fixed = step.toFixed(8).replace(/0+$/, "");
	const dot = fixed.indexOf(".");
	if (dot === -1 || dot === fixed.length - 1) {
		return 0;
	}
	return Math.min(6, fixed.length - dot - 1);
}

function formatYAxisTick(tick: number, step: number, yMax: number): string {
	if (!Number.isFinite(tick) || Math.abs(tick) < 1e-15) {
		return "0";
	}
	if (yMax >= 1e9) {
		return `${cleanFloat(tick / 1e9)}G`;
	}
	if (yMax >= 1e6) {
		return `${cleanFloat(tick / 1e6)}M`;
	}
	if (yMax >= 100_000) {
		return `${cleanFloat(tick / 1e3)}k`;
	}
	const decimals = countStepDecimals(step);
	return tick.toFixed(decimals);
}

function fmtCoord(value: number): string {
	if (!Number.isFinite(value)) {
		return "0";
	}
	return Number(value.toFixed(2)).toString();
}

function truncateLabel(text: string, maxChars: number): string {
	if (text.length <= maxChars) {
		return text;
	}
	return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

function shouldRenderXTick(index: number, total: number): boolean {
	if (total <= 15) {
		return true;
	}
	const iter = index + 1;
	if (iter === 1 || iter === total) {
		return true;
	}
	const stride = total > 40 ? 10 : 5;
	if (iter % stride !== 0) {
		return false;
	}
	// Avoid crowding the final iteration label
	return total - iter >= Math.ceil(stride / 2);
}

function estimateTagWidth(text: string): number {
	return Math.max(76, Math.ceil(text.length * 6.6 + 16));
}

function resolveMedianTagYPositions(
	yA: number | null,
	yB: number | null,
	minCenterY: number,
	maxCenterY: number,
	minGap: number,
): { tagYA: number | null; tagYB: number | null } {
	const clampY = (y: number): number =>
		Math.max(minCenterY, Math.min(maxCenterY, y));

	if (yA === null && yB === null) {
		return { tagYA: null, tagYB: null };
	}
	if (yA !== null && yB === null) {
		return { tagYA: clampY(yA), tagYB: null };
	}
	if (yA === null && yB !== null) {
		return { tagYA: null, tagYB: clampY(yB) };
	}

	let posA = clampY(yA as number);
	let posB = clampY(yB as number);

	if (Math.abs(posA - posB) < minGap) {
		const aIsUpper = posA <= posB;
		const mid = (posA + posB) / 2;
		let upper = mid - minGap / 2;
		let lower = mid + minGap / 2;

		if (upper < minCenterY) {
			upper = minCenterY;
			lower = Math.min(maxCenterY, upper + minGap);
		}
		if (lower > maxCenterY) {
			lower = maxCenterY;
			upper = Math.max(minCenterY, lower - minGap);
		}

		posA = aIsUpper ? upper : lower;
		posB = aIsUpper ? lower : upper;
	}

	return { tagYA: posA, tagYB: posB };
}

function renderMedianTag(
	text: string,
	centerY: number,
	rightEdgeX: number,
	accentColor: string,
): string {
	const tagHeight = 18;
	const tagWidth = estimateTagWidth(text);
	const x = rightEdgeX - tagWidth - 6;
	const y = centerY - tagHeight / 2;

	return [
		`<g class="bench-chart-median-tag">`,
		`<rect x="${fmtCoord(x)}" y="${fmtCoord(y)}" width="${fmtCoord(tagWidth)}" height="${tagHeight}" rx="4" fill="${COLOR_BG_ELEVATED}" stroke="${accentColor}" stroke-width="1" />`,
		`<text x="${fmtCoord(x + tagWidth / 2)}" y="${fmtCoord(centerY + 3.5)}" text-anchor="middle" fill="${accentColor}" font-family="${FONT_MONO_STACK}" font-size="10.5" font-weight="600">${escapeSvgText(text)}</text>`,
		`</g>`,
	].join("");
}

/**
 * Pure, DOM-free inline SVG chart builder. Never mutates `model` or sample
 * arrays. Supports idle/empty state, single-series per-iteration bars + dashed
 * median reference line, and dual-series Path A vs. Path B comparison on a
 * shared 0-anchored Y-axis.
 */
export function buildBenchChartSvg(
	model: BenchChartModel,
	options?: BenchChartRenderOptions,
): string {
	const width =
		options?.width !== undefined &&
		Number.isFinite(options.width) &&
		options.width >= 320
			? Math.round(options.width)
			: DEFAULT_CHART_WIDTH;
	const height =
		options?.height !== undefined &&
		Number.isFinite(options.height) &&
		options.height >= 180
			? Math.round(options.height)
			: DEFAULT_CHART_HEIGHT;

	const primarySamples = extractFiniteSamples(model.primary.samples);
	const comparisonSamples = model.comparison
		? extractFiniteSamples(model.comparison.samples)
		: [];

	const hasPrimary = primarySamples.length > 0;
	const hasComparisonSpec = model.comparison !== undefined;
	const hasComparisonData = comparisonSamples.length > 0;
	const isEmpty = !hasPrimary && !hasComparisonData;
	const isDualMode = hasComparisonSpec && hasComparisonData;

	const directionCue = model.lowerIsBetter
		? "lower is better"
		: "higher is better";

	const padLeft = 64;
	const padRight = 20;
	const padTop = hasComparisonSpec && !isEmpty ? 54 : 44;
	const padBottom = 42;
	const plotLeft = padLeft;
	const plotTop = padTop;
	const plotWidth = Math.max(120, width - padLeft - padRight);
	const plotHeight = Math.max(80, height - padTop - padBottom);
	const plotRight = plotLeft + plotWidth;
	const plotBottom = plotTop + plotHeight;

	// Compute statistics & Y-axis scale (strictly 0-anchored)
	const primaryStats = hasPrimary ? computeBenchStats(primarySamples) : null;
	const comparisonStats = hasComparisonData
		? computeBenchStats(comparisonSamples)
		: null;

	const primaryMedian = hasPrimary
		? resolveMedian(model.primary, primarySamples)
		: Number.NaN;
	const comparisonMedian =
		hasComparisonData && model.comparison
			? resolveMedian(model.comparison, comparisonSamples)
			: Number.NaN;

	let maxObserved = 0;
	for (let i = 0; i < primarySamples.length; i += 1) {
		const clamped = Math.max(0, primarySamples[i]);
		if (clamped > maxObserved) {
			maxObserved = clamped;
		}
	}
	for (let i = 0; i < comparisonSamples.length; i += 1) {
		const clamped = Math.max(0, comparisonSamples[i]);
		if (clamped > maxObserved) {
			maxObserved = clamped;
		}
	}
	if (Number.isFinite(primaryMedian) && primaryMedian > maxObserved) {
		maxObserved = primaryMedian;
	}
	if (Number.isFinite(comparisonMedian) && comparisonMedian > maxObserved) {
		maxObserved = comparisonMedian;
	}

	const { yMax, ticks } = computeNiceYAxisMax(isEmpty ? 0 : maxObserved);
	const tickStep = ticks.length >= 2 ? ticks[1] - ticks[0] : yMax;

	const valueToY = (rawValue: number): number => {
		const clamped = Math.max(0, Math.min(yMax, Number.isFinite(rawValue) ? rawValue : 0));
		const ratio = yMax > 0 ? clamped / yMax : 0;
		return plotBottom - ratio * plotHeight;
	};

	// Accessibility metadata (<title>, <desc>, aria-label)
	let titleText: string;
	let descText: string;
	let ariaLabel: string;

	const hasSpeedup =
		isDualMode &&
		Number.isFinite(primaryMedian) &&
		primaryMedian > 0 &&
		Number.isFinite(comparisonMedian);
	const speedupLabel = hasSpeedup
		? `${(comparisonMedian / primaryMedian).toFixed(2)}×`
		: null;

	if (isEmpty) {
		titleText = `${model.scenarioName} (${model.unit}) — idle`;
		descText = `Empty benchmark chart awaiting measured iterations for ${model.scenarioName}.`;
		ariaLabel = `${model.scenarioName} benchmark chart — no measurements recorded yet.`;
	} else if (isDualMode && model.comparison) {
		const primaryMedText = formatMetricValue(primaryMedian, model.unit);
		const compMedText = formatMetricValue(comparisonMedian, model.unit);
		titleText = `${model.scenarioName} (${model.unit}) — ${model.primary.label} vs. ${model.comparison.label}`;
		const parts = [
			`Dual-series comparison chart for ${model.scenarioName} on a shared 0-anchored ${model.unit} Y-axis (${directionCue}).`,
			`${model.primary.label}: ${primarySamples.length} iterations, median ${primaryMedText}` +
				(primaryStats
					? ` (min ${formatMetricValue(primaryStats.min, model.unit)}, max ${formatMetricValue(primaryStats.max, model.unit)})`
					: "") +
				".",
			`${model.comparison.label}: ${comparisonSamples.length} iterations, median ${compMedText}` +
				(comparisonStats
					? ` (min ${formatMetricValue(comparisonStats.min, model.unit)}, max ${formatMetricValue(comparisonStats.max, model.unit)})`
					: "") +
				".",
		];
		if (speedupLabel) {
			parts.push(`Speedup: ${speedupLabel}.`);
		}
		descText = parts.join(" ");
		ariaLabel =
			`${model.scenarioName} comparison chart (${model.unit}, ${directionCue}): ` +
			`${model.primary.label} median ${primaryMedText} (${primarySamples.length} runs) vs. ` +
			`${model.comparison.label} median ${compMedText} (${comparisonSamples.length} runs)` +
			(speedupLabel ? `, speedup ${speedupLabel}` : "") +
			".";
	} else {
		const primaryMedText = formatMetricValue(primaryMedian, model.unit);
		titleText = `${model.scenarioName} (${model.unit}) — ${primarySamples.length} measured iterations`;
		descText =
			`Per-iteration benchmark chart for ${model.scenarioName} (${model.primary.label}) anchored at 0 ${model.unit} (${directionCue}). ` +
			`${primarySamples.length} measured iterations: median ${primaryMedText}` +
			(primaryStats
				? `, min ${formatMetricValue(primaryStats.min, model.unit)}, max ${formatMetricValue(primaryStats.max, model.unit)}`
				: "") +
			".";
		ariaLabel =
			`${model.scenarioName} benchmark chart (${model.unit}, ${directionCue}): ` +
			`${primarySamples.length} iterations, median ${primaryMedText}.`;
	}

	const parts: string[] = [];

	parts.push(
		`<svg xmlns="http://www.w3.org/2000/svg" class="bench-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeSvgText(ariaLabel)}">`,
	);
	parts.push(`<title>${escapeSvgText(titleText)}</title>`);
	parts.push(`<desc>${escapeSvgText(descText)}</desc>`);

	// Outer surface & plot frame
	parts.push(
		`<rect class="bench-chart-bg" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="${COLOR_BG_SURFACE}" stroke="${COLOR_BORDER}" stroke-width="1" />`,
	);
	parts.push(
		`<rect class="bench-chart-plot-bg" x="${plotLeft}" y="${plotTop}" width="${plotWidth}" height="${plotHeight}" rx="4" fill="${COLOR_BG_DEEP}" />`,
	);

	// Horizontal Y-axis gridlines & labels (strictly 0-anchored)
	const gridLines: string[] = [];
	const axisLabels: string[] = [];
	for (let i = 0; i < ticks.length; i += 1) {
		const tick = ticks[i];
		const y = valueToY(tick);
		const isBaseline = i === 0;
		const strokeColor = isBaseline ? COLOR_BORDER_STRONG : COLOR_BORDER;
		gridLines.push(
			`<line x1="${plotLeft}" y1="${fmtCoord(y)}" x2="${plotRight}" y2="${fmtCoord(y)}" stroke="${strokeColor}" stroke-width="${isBaseline ? "1.25" : "1"}"${isBaseline ? "" : ' stroke-dasharray="2 3"'} />`,
		);
		axisLabels.push(
			`<text class="bench-chart-axis-label" x="${plotLeft - 8}" y="${fmtCoord(y + 3.5)}" text-anchor="end" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="11">${escapeSvgText(formatYAxisTick(tick, tickStep, yMax))}</text>`,
		);
	}

	parts.push(`<g class="bench-chart-grid">${gridLines.join("")}</g>`);
	parts.push(
		`<g class="bench-chart-axis">` +
			`<line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" stroke="${COLOR_BORDER_STRONG}" stroke-width="1.25" />` +
			`<line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="${COLOR_BORDER_STRONG}" stroke-width="1.25" />` +
			axisLabels.join("") +
			`<text class="bench-chart-axis-label" x="${plotLeft - 8}" y="${plotTop - 8}" text-anchor="end" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="10">${escapeSvgText(model.unit)}</text>` +
			`</g>`,
	);

	// Header / legend
	if (isEmpty) {
		const headerRight = `${model.unit} · ${directionCue}`;
		parts.push(
			`<g class="bench-chart-legend">` +
				`<text x="${plotLeft}" y="24" fill="${COLOR_TEXT}" font-family="${FONT_BODY_STACK}" font-size="12" font-weight="600">${escapeSvgText(truncateLabel(model.primary.label || model.scenarioName, 46))}</text>` +
				`<text x="${plotRight}" y="24" text-anchor="end" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="11">${escapeSvgText(headerRight)}</text>` +
				`</g>`,
		);

		const emptyText = model.emptyMessage?.trim() || DEFAULT_EMPTY_MESSAGE;
		parts.push(
			`<g class="bench-chart-empty">` +
				`<text x="${fmtCoord(plotLeft + plotWidth / 2)}" y="${fmtCoord(plotTop + plotHeight / 2 + 4)}" text-anchor="middle" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_BODY_STACK}" font-size="13">${escapeSvgText(emptyText)}</text>` +
				`</g>`,
		);
	} else if (hasComparisonSpec && model.comparison) {
		// Legend for dual-series (including progressive state when Path B is pending)
		const primaryLabelStr = `${truncateLabel(model.primary.label, 38)} · ${formatMetricValue(primaryMedian, model.unit)}`;
		const compLabelStr = hasComparisonData
			? `${truncateLabel(model.comparison.label, 38)} · ${formatMetricValue(comparisonMedian, model.unit)}`
			: `${truncateLabel(model.comparison.label, 38)} · pending`;
		const metaRight = `${model.unit} · ${directionCue}`;

		const legendItems: string[] = [
			`<rect x="${plotLeft}" y="11" width="10" height="10" rx="2" fill="${COLOR_ACCENT_DIM}" stroke="${COLOR_ACCENT}" stroke-width="1.25" />`,
			`<text x="${plotLeft + 16}" y="20" fill="${COLOR_TEXT}" font-family="${FONT_BODY_STACK}" font-size="11.5" font-weight="500">${escapeSvgText(primaryLabelStr)}</text>`,
			`<rect x="${plotLeft}" y="29" width="10" height="10" rx="2" fill="${COLOR_ACCENT_2_DIM}" stroke="${COLOR_ACCENT_2}" stroke-width="1.25" />`,
			`<text x="${plotLeft + 16}" y="38" fill="${hasComparisonData ? COLOR_TEXT : COLOR_TEXT_MUTED}" font-family="${FONT_BODY_STACK}" font-size="11.5" font-weight="500">${escapeSvgText(compLabelStr)}</text>`,
			`<text x="${plotRight}" y="20" text-anchor="end" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="10.5">${escapeSvgText(metaRight)}</text>`,
		];

		if (speedupLabel) {
			const badgeText = `Speedup ${speedupLabel}`;
			const badgeWidth = estimateTagWidth(badgeText);
			const badgeX = plotRight - badgeWidth;
			legendItems.push(
				`<rect x="${fmtCoord(badgeX)}" y="25" width="${fmtCoord(badgeWidth)}" height="18" rx="4" fill="${COLOR_ACCENT_DIM}" stroke="${COLOR_ACCENT}" stroke-width="1" />`,
				`<text x="${fmtCoord(badgeX + badgeWidth / 2)}" y="37.5" text-anchor="middle" fill="${COLOR_ACCENT}" font-family="${FONT_MONO_STACK}" font-size="10.5" font-weight="600">${escapeSvgText(badgeText)}</text>`,
			);
		}

		parts.push(`<g class="bench-chart-legend">${legendItems.join("")}</g>`);

		// Plot dual-series bars & points
		const count = Math.max(primarySamples.length, comparisonSamples.length);
		const slotWidth = plotWidth / count;
		const innerGap = Math.max(1.5, Math.min(4, slotWidth * 0.08));
		const barWidth = isDualMode
			? Math.max(3, Math.min(20, (slotWidth * 0.72 - innerGap) / 2))
			: Math.max(4, Math.min(34, slotWidth * 0.56));
		const pointRadius = count > 24 ? 2.25 : 2.75;

		const barsA: string[] = [];
		const barsB: string[] = [];
		const xTicks: string[] = [];

		for (let i = 0; i < count; i += 1) {
			const slotCenter = plotLeft + (i + 0.5) * slotWidth;

			if (i < primarySamples.length) {
				const rawVal = primarySamples[i];
				const yTop = valueToY(rawVal);
				const barH = Math.max(0, plotBottom - yTop);
				const barX = isDualMode
					? slotCenter - innerGap / 2 - barWidth
					: slotCenter - barWidth / 2;
				const cx = barX + barWidth / 2;
				const tip = `${model.primary.label} — Iteration ${i + 1}: ${formatMetricValue(rawVal, model.unit)}`;
				barsA.push(
					`<rect class="bench-chart-bar-a" x="${fmtCoord(barX)}" y="${fmtCoord(yTop)}" width="${fmtCoord(barWidth)}" height="${fmtCoord(barH)}" rx="2" fill="${COLOR_ACCENT_DIM}" stroke="${COLOR_ACCENT}" stroke-width="1.25"><title>${escapeSvgText(tip)}</title></rect>`,
					`<circle class="bench-chart-point-a" cx="${fmtCoord(cx)}" cy="${fmtCoord(yTop)}" r="${pointRadius}" fill="${COLOR_ACCENT}" />`,
				);
			}

			if (isDualMode && i < comparisonSamples.length) {
				const rawVal = comparisonSamples[i];
				const yTop = valueToY(rawVal);
				const barH = Math.max(0, plotBottom - yTop);
				const barX = slotCenter + innerGap / 2;
				const cx = barX + barWidth / 2;
				const tip = `${model.comparison.label} — Iteration ${i + 1}: ${formatMetricValue(rawVal, model.unit)}`;
				barsB.push(
					`<rect class="bench-chart-bar-b" x="${fmtCoord(barX)}" y="${fmtCoord(yTop)}" width="${fmtCoord(barWidth)}" height="${fmtCoord(barH)}" rx="2" fill="${COLOR_ACCENT_2_DIM}" stroke="${COLOR_ACCENT_2}" stroke-width="1.25"><title>${escapeSvgText(tip)}</title></rect>`,
					`<circle class="bench-chart-point-b" cx="${fmtCoord(cx)}" cy="${fmtCoord(yTop)}" r="${pointRadius}" fill="${COLOR_ACCENT_2}" />`,
				);
			}

			if (shouldRenderXTick(i, count)) {
				xTicks.push(
					`<text class="bench-chart-axis-label" x="${fmtCoord(slotCenter)}" y="${plotBottom + 16}" text-anchor="middle" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="11">${i + 1}</text>`,
				);
			}
		}

		parts.push(`<g class="bench-chart-series-a">${barsA.join("")}</g>`);
		if (barsB.length > 0) {
			parts.push(`<g class="bench-chart-series-b">${barsB.join("")}</g>`);
		}

		// Median lines & collision-avoiding tags
		const medLineYA = Number.isFinite(primaryMedian)
			? valueToY(primaryMedian)
			: null;
		const medLineYB =
			isDualMode && Number.isFinite(comparisonMedian)
				? valueToY(comparisonMedian)
				: null;

		const medianGroup: string[] = [];
		if (medLineYA !== null) {
			medianGroup.push(
				`<line class="bench-chart-median-line-a" x1="${plotLeft}" y1="${fmtCoord(medLineYA)}" x2="${plotRight}" y2="${fmtCoord(medLineYA)}" stroke="${COLOR_ACCENT}" stroke-width="1.75" stroke-dasharray="6 4" />`,
			);
		}
		if (medLineYB !== null) {
			medianGroup.push(
				`<line class="bench-chart-median-line-b" x1="${plotLeft}" y1="${fmtCoord(medLineYB)}" x2="${plotRight}" y2="${fmtCoord(medLineYB)}" stroke="${COLOR_ACCENT_2}" stroke-width="1.75" stroke-dasharray="3 3" />`,
			);
		}

		const { tagYA, tagYB } = resolveMedianTagYPositions(
			medLineYA,
			medLineYB,
			plotTop + 12,
			plotBottom - 12,
			20,
		);

		if (tagYA !== null) {
			medianGroup.push(
				renderMedianTag(
					`A Med ${formatMetricValue(primaryMedian, model.unit)}`,
					tagYA,
					plotRight,
					COLOR_ACCENT,
				),
			);
		}
		if (tagYB !== null) {
			medianGroup.push(
				renderMedianTag(
					`B Med ${formatMetricValue(comparisonMedian, model.unit)}`,
					tagYB,
					plotRight,
					COLOR_ACCENT_2,
				),
			);
		}

		parts.push(`<g class="bench-chart-medians">${medianGroup.join("")}</g>`);

		parts.push(
			`<g class="bench-chart-x-axis">${xTicks.join("")}<text class="bench-chart-axis-label" x="${fmtCoord(plotLeft + plotWidth / 2)}" y="${height - 8}" text-anchor="middle" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_BODY_STACK}" font-size="11">Measured iteration</text></g>`,
		);
	} else {
		// Single-series mode
		const headerRight = `${model.unit} · ${directionCue}`;
		parts.push(
			`<g class="bench-chart-legend">` +
				`<rect x="${plotLeft}" y="14" width="10" height="10" rx="2" fill="${COLOR_ACCENT_DIM}" stroke="${COLOR_ACCENT}" stroke-width="1.25" />` +
				`<text x="${plotLeft + 16}" y="23" fill="${COLOR_TEXT}" font-family="${FONT_BODY_STACK}" font-size="12" font-weight="600">${escapeSvgText(truncateLabel(model.primary.label || model.scenarioName, 44))}</text>` +
				`<text x="${plotRight}" y="23" text-anchor="end" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="11">${escapeSvgText(headerRight)}</text>` +
				`</g>`,
		);

		const count = primarySamples.length;
		const slotWidth = plotWidth / count;
		const barWidth = Math.max(4, Math.min(34, slotWidth * 0.56));
		const pointRadius = count > 24 ? 2.5 : 3;

		const bars: string[] = [];
		const xTicks: string[] = [];

		for (let i = 0; i < count; i += 1) {
			const rawVal = primarySamples[i];
			const slotCenter = plotLeft + (i + 0.5) * slotWidth;
			const barX = slotCenter - barWidth / 2;
			const yTop = valueToY(rawVal);
			const barH = Math.max(0, plotBottom - yTop);
			const tip = `Iteration ${i + 1}: ${formatMetricValue(rawVal, model.unit)}`;

			bars.push(
				`<rect class="bench-chart-bar-a" x="${fmtCoord(barX)}" y="${fmtCoord(yTop)}" width="${fmtCoord(barWidth)}" height="${fmtCoord(barH)}" rx="2" fill="${COLOR_ACCENT_DIM}" stroke="${COLOR_ACCENT}" stroke-width="1.25"><title>${escapeSvgText(tip)}</title></rect>`,
				`<circle class="bench-chart-point-a" cx="${fmtCoord(slotCenter)}" cy="${fmtCoord(yTop)}" r="${pointRadius}" fill="${COLOR_ACCENT}" />`,
			);

			if (shouldRenderXTick(i, count)) {
				xTicks.push(
					`<text class="bench-chart-axis-label" x="${fmtCoord(slotCenter)}" y="${plotBottom + 16}" text-anchor="middle" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_MONO_STACK}" font-size="11">${i + 1}</text>`,
				);
			}
		}

		parts.push(`<g class="bench-chart-series-a">${bars.join("")}</g>`);

		if (Number.isFinite(primaryMedian)) {
			const medY = valueToY(primaryMedian);
			const { tagYA } = resolveMedianTagYPositions(
				medY,
				null,
				plotTop + 12,
				plotBottom - 12,
				20,
			);
			const medianPieces = [
				`<line class="bench-chart-median-line-a" x1="${plotLeft}" y1="${fmtCoord(medY)}" x2="${plotRight}" y2="${fmtCoord(medY)}" stroke="${COLOR_ACCENT}" stroke-width="1.75" stroke-dasharray="6 4" />`,
			];
			if (tagYA !== null) {
				medianPieces.push(
					renderMedianTag(
						`Median ${formatMetricValue(primaryMedian, model.unit)}`,
						tagYA,
						plotRight,
						COLOR_ACCENT,
					),
				);
			}
			parts.push(`<g class="bench-chart-medians">${medianPieces.join("")}</g>`);
		}

		parts.push(
			`<g class="bench-chart-x-axis">${xTicks.join("")}<text class="bench-chart-axis-label" x="${fmtCoord(plotLeft + plotWidth / 2)}" y="${height - 8}" text-anchor="middle" fill="${COLOR_TEXT_MUTED}" font-family="${FONT_BODY_STACK}" font-size="11">Measured iteration</text></g>`,
		);
	}

	parts.push(`</svg>`);
	return parts.join("");
}

/**
 * Safely parses and mounts the inline SVG chart into `container`, replacing any
 * prior child nodes. Returns the mounted `<svg>` element, or `null` if DOM APIs
 * are unavailable.
 */
export function renderBenchChart(
	container: HTMLElement,
	model: BenchChartModel,
	options?: BenchChartRenderOptions,
): SVGSVGElement | null {
	if (!container || typeof container.ownerDocument === "undefined") {
		return null;
	}

	const ownerDoc = container.ownerDocument;
	if (!ownerDoc) {
		return null;
	}

	const svgMarkup = buildBenchChartSvg(model, options);
	let svgElement: SVGSVGElement | null = null;

	if (typeof DOMParser !== "undefined") {
		try {
			const parsed = new DOMParser().parseFromString(
				svgMarkup,
				"image/svg+xml",
			);
			const parseError = parsed.querySelector("parsererror");
			const root = parsed.documentElement;
			if (!parseError && root && root.localName.toLowerCase() === "svg") {
				svgElement = ownerDoc.importNode(
					root,
					true,
				) as unknown as SVGSVGElement;
			}
		} catch {
			svgElement = null;
		}
	}

	if (!svgElement && typeof ownerDoc.createElement === "function") {
		const wrapper = ownerDoc.createElement("div");
		wrapper.innerHTML = svgMarkup;
		const candidate = wrapper.firstElementChild;
		if (candidate && candidate.localName.toLowerCase() === "svg") {
			svgElement = candidate as unknown as SVGSVGElement;
		}
	}

	if (!svgElement) {
		return null;
	}

	if (typeof container.replaceChildren === "function") {
		container.replaceChildren(svgElement);
	} else {
		while (container.firstChild) {
			container.removeChild(container.firstChild);
		}
		container.appendChild(svgElement);
	}

	return svgElement;
}
