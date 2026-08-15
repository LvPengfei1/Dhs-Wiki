import { copyFile, lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const wikiRoot = path.resolve(path.dirname(scriptPath), "..");
const repoRoot = path.resolve(wikiRoot, "..");
const upstreamRoot = "https://github.com/deepseek-ai/deepseek-harness";
const skippedPaths = new Set([".obsidian/workspace.json", ".obsidian/workspace-mobile.json"]);

function usage() {
  throw new Error("Usage: node wiki/_ops/export-public-wiki.mjs --output <empty Git checkout directory>");
}

function normalized(relativePath) {
  return relativePath.split(path.sep).join("/");
}

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function splitDestination(destination) {
  if (destination.startsWith("<") && destination.endsWith(">")) {
    return { value: destination.slice(1, -1), wrap: true };
  }
  return { value: destination, wrap: false };
}

function appendDestination(value, wrap) {
  return wrap ? `<${value}>` : value;
}

async function rewriteDestination(destination, sourcePath, counters) {
  const { value, wrap } = splitDestination(destination);
  if (!value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/iu.test(value) || path.isAbsolute(value)) return destination;

  const markerIndex = value.search(/[?#]/u);
  const localReference = markerIndex === -1 ? value : value.slice(0, markerIndex);
  const suffix = markerIndex === -1 ? "" : value.slice(markerIndex);
  if (!localReference) return destination;

  let decodedReference;
  try {
    decodedReference = decodeURI(localReference);
  } catch {
    return destination;
  }

  const targetPath = path.resolve(path.dirname(sourcePath), decodedReference);
  if (!isWithin(repoRoot, targetPath) || isWithin(wikiRoot, targetPath)) return destination;

  let target;
  try {
    target = await stat(targetPath);
  } catch {
    return destination;
  }

  const sourceRelativePath = normalized(path.relative(repoRoot, targetPath));
  const kind = target.isDirectory() ? "tree" : "blob";
  counters.rewrittenLinks += 1;
  return appendDestination(`${upstreamRoot}/${kind}/master/${encodeURI(sourceRelativePath)}${suffix}`, wrap);
}

async function rewriteMarkdown(markdown, sourcePath, counters) {
  const segments = markdown.split(/(```[\s\S]*?```)/u);
  for (let index = 0; index < segments.length; index += 2) {
    const prose = segments[index];
    const replacements = [];
    const expression = /(\[[^\]]*\]\()(<[^>]+>|[^)\s]+)(\))/gu;
    for (const match of prose.matchAll(expression)) {
      const rewritten = await rewriteDestination(match[2], sourcePath, counters);
      if (rewritten !== match[2]) replacements.push({ start: match.index + match[1].length, end: match.index + match[1].length + match[2].length, value: rewritten });
    }
    for (const replacement of replacements.reverse()) {
      segments[index] = `${segments[index].slice(0, replacement.start)}${replacement.value}${segments[index].slice(replacement.end)}`;
    }
  }
  return segments.join("");
}

function withSingleTrailingNewline(content) {
  return `${content.replace(/(?:\r?\n)+$/u, "")}\n`;
}

async function ensureEmptyExportDirectory(outputPath) {
  await mkdir(outputPath, { recursive: true });
  const entries = await readdir(outputPath);
  const unexpected = entries.filter((entry) => entry !== ".git");
  if (unexpected.length > 0) {
    throw new Error(`Refusing to overwrite non-empty export directory: ${outputPath}`);
  }
}

async function copyTree(sourceDirectory, outputDirectory, relativeDirectory, counters) {
  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
  for (const entry of entries) {
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (skippedPaths.has(relativePath)) {
      counters.skippedFiles += 1;
      continue;
    }

    const sourcePath = path.join(sourceDirectory, entry.name);
    const outputPath = path.join(outputDirectory, entry.name);
    const metadata = await lstat(sourcePath);
    if (metadata.isSymbolicLink()) throw new Error(`Refusing to export symbolic link: ${sourcePath}`);

    if (entry.isDirectory()) {
      await mkdir(outputPath, { recursive: true });
      await copyTree(sourcePath, outputPath, relativePath, counters);
      continue;
    }

    if (!entry.isFile()) continue;
    if (path.extname(entry.name).toLowerCase() === ".md") {
      const original = await readFile(sourcePath, "utf8");
      await writeFile(outputPath, withSingleTrailingNewline(await rewriteMarkdown(original, sourcePath, counters)), "utf8");
    } else {
      await copyFile(sourcePath, outputPath);
    }
    counters.exportedFiles += 1;
  }
}

if (process.argv.length !== 4 || process.argv[2] !== "--output") usage();

const outputPath = path.resolve(process.cwd(), process.argv[3]);
if (outputPath === repoRoot || outputPath === wikiRoot || isWithin(wikiRoot, outputPath)) {
  throw new Error("The public export directory must not be the source repository or its wiki directory.");
}

await ensureEmptyExportDirectory(outputPath);
const counters = { exportedFiles: 0, rewrittenLinks: 0, skippedFiles: 0 };
await copyTree(wikiRoot, outputPath, "", counters);
await copyFile(path.join(repoRoot, "LICENSE"), path.join(outputPath, "LICENSE"));
console.log(JSON.stringify({ output: outputPath, ...counters }, null, 2));
