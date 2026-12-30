"use strict";

const fs = require("fs");
const path = require("path");

const SITE_URL = "https://jsideris.github.io/simple-compute-shaders/";
const REPO_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(REPO_ROOT, "site", "public");
const DOCS_DIR = path.join(REPO_ROOT, "docs");
const STRUCTURE_PATH = path.join(DOCS_DIR, "structure.md");
const ROOT_LLMS_PATH = path.join(REPO_ROOT, "llms.txt");
const README_PATH = path.join(REPO_ROOT, "readme.md");
const PKG_PATH = path.join(REPO_ROOT, "package.json");

function parseStructureEntries(markdown) {
	const entries = [];
	const lineRe = /^-\s+`([^`]+\.md)`:\s*(.+)$/;
	for (const rawLine of markdown.split(/\r?\n/)) {
		const match = rawLine.trim().match(lineRe);
		if (match) {
			entries.push({
				file: match[1].trim(),
				title: match[2].trim(),
			});
		}
	}
	return entries;
}

function buildPublicLlmsTxt(rootLlmsContent, version) {
	const trimmed = rootLlmsContent.trimEnd();
	const siteBlock = [
		"",
		"## Website & Full Corpus",
		`- [Website](${SITE_URL}): Simple Compute Shaders v${version} static site`,
		`- [Documentation](./documentation.html): Interactive hash-routed docs`,
		`- [Full LLM corpus](./llms-full.txt): README + every documentation page in order`,
		"",
	].join("\n");

	return `${trimmed}\n${siteBlock}`;
}

function buildLlmsFullTxt(readmeContent, version, docSections) {
	const parts = [
		`# Simple Compute Shaders — Full Documentation Corpus (v${version})`,
		"",
		`> Package: \`simple-compute-shaders\` v${version} · MIT License · Website: ${SITE_URL}`,
		"",
		"---",
		"",
		"<!-- Source: readme.md -->",
		"",
		readmeContent.trimEnd(),
	];

	for (const section of docSections) {
		parts.push(
			"",
			"---",
			"",
			`<!-- Source: docs/${section.file} (${section.title}) -->`,
			"",
			section.content.trimEnd(),
		);
	}

	parts.push("");
	return parts.join("\n");
}

function main() {
	fs.mkdirSync(PUBLIC_DIR, { recursive: true });

	const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
	const version = pkg.version || "0.3.2";

	if (!fs.existsSync(ROOT_LLMS_PATH)) {
		console.error(`Missing root llms.txt at ${ROOT_LLMS_PATH}`);
		process.exit(1);
	}
	if (!fs.existsSync(README_PATH)) {
		console.error(`Missing root readme.md at ${README_PATH}`);
		process.exit(1);
	}

	const rootLlms = fs.readFileSync(ROOT_LLMS_PATH, "utf8");
	const readme = fs.readFileSync(README_PATH, "utf8");

	const publicLlmsOut = path.join(PUBLIC_DIR, "llms.txt");
	fs.writeFileSync(publicLlmsOut, buildPublicLlmsTxt(rootLlms, version), "utf8");

	const docSections = [];
	if (fs.existsSync(STRUCTURE_PATH)) {
		const structureContent = fs.readFileSync(STRUCTURE_PATH, "utf8");
		const entries = parseStructureEntries(structureContent);
		if (entries.length === 0) {
			console.error(`No documentation entries found in ${STRUCTURE_PATH}`);
			process.exit(1);
		}
		for (const entry of entries) {
			const docPath = path.join(DOCS_DIR, entry.file);
			if (!fs.existsSync(docPath)) {
				console.error(`Listed doc file missing: ${docPath}`);
				process.exit(1);
			}
			docSections.push({
				file: entry.file,
				title: entry.title,
				content: fs.readFileSync(docPath, "utf8"),
			});
		}
	} else {
		console.log(
			"Note: docs/structure.md not found yet; generating site/public/llms-full.txt from readme.md only.",
		);
	}

	const publicLlmsFullOut = path.join(PUBLIC_DIR, "llms-full.txt");
	fs.writeFileSync(
		publicLlmsFullOut,
		buildLlmsFullTxt(readme, version, docSections),
		"utf8",
	);

	console.log(
		`Generated site/public/llms.txt and site/public/llms-full.txt (${docSections.length} docs pages included).`,
	);
}

main();
