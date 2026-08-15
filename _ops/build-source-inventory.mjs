import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const wikiRoot = path.resolve(path.dirname(scriptPath), "..");
const repoRoot = path.resolve(wikiRoot, "..");
const metaRoot = path.join(wikiRoot, "_meta");
const detailRoot = path.join(wikiRoot, "99-附录", "逐文件");

const excludedDirectoryNames = new Set([
  ".git",
  ".turbo",
  ".cache",
  ".pytest_cache",
  ".venv",
  "__pycache__",
  "node_modules",
  "lib",
  "dist",
  "coverage",
]);

const codeExtensions = new Set([
  ".c",
  ".cc",
  ".cjs",
  ".cpp",
  ".cs",
  ".css",
  ".cxx",
  ".go",
  ".h",
  ".hpp",
  ".html",
  ".java",
  ".js",
  ".jsx",
  ".kt",
  ".kts",
  ".mjs",
  ".py",
  ".rs",
  ".scss",
  ".sh",
  ".sql",
  ".swift",
  ".ts",
  ".tsx",
]);

const configExtensions = new Set([
  ".ini",
  ".json",
  ".jsonc",
  ".lock",
  ".patch",
  ".toml",
  ".webmanifest",
  ".yaml",
  ".yml",
]);

const derivativeExtensions = new Set([".jsonl", ".snap"]);
const instructionNames = new Set(["AGENTS.md", "CLAUDE.md", "SKILL.md"]);
const extensionlessConfigs = new Set([
  ".editorconfig",
  ".gitattributes",
  ".gitignore",
  ".npmrc",
  ".rgignore",
  "Dockerfile",
]);

function normalized(relativePath) {
  return relativePath.split(path.sep).join("/");
}

function isFrozenAgentNote(relativePath) {
  return relativePath.startsWith(".agents/notes/archived/");
}

function isPromptLike(relativePath, baseName) {
  if (instructionNames.has(baseName)) return true;
  const lower = relativePath.toLowerCase();
  return (
    lower.includes("/prompt/") ||
    lower.includes("/prompts/") ||
    lower.includes("instructions")
  );
}

function classify(relativePath) {
  const baseName = path.posix.basename(relativePath);
  const extension = path.posix.extname(relativePath).toLowerCase();
  const lower = relativePath.toLowerCase();

  if (isPromptLike(relativePath, baseName) && [".md", ".txt", ".yaml", ".yml", ".json", ""].includes(extension)) {
    return { sourceType: "prompt-or-instructions", requirement: "required" };
  }

  if (derivativeExtensions.has(extension) || lower.includes("/snapshots/") || lower.includes("/__snapshots__/")) {
    return { sourceType: "test-derivative", requirement: "derivative" };
  }

  if (extension === ".txt") {
    return { sourceType: "test-or-text-fixture", requirement: "required" };
  }

  if (codeExtensions.has(extension)) {
    if (lower.includes("/tests/") || /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/.test(lower)) {
      return { sourceType: "test-code", requirement: "required" };
    }
    if (relativePath.startsWith("scripts/")) return { sourceType: "repository-script", requirement: "required" };
    if (relativePath.startsWith("python/")) return { sourceType: "python-runtime", requirement: "required" };
    if (relativePath.startsWith("native/")) return { sourceType: "native-runtime", requirement: "required" };
    if ([".css", ".scss", ".html"].includes(extension)) return { sourceType: "user-interface", requirement: "required" };
    return { sourceType: "implementation", requirement: "required" };
  }

  if (configExtensions.has(extension) || extensionlessConfigs.has(baseName)) {
    if (baseName.includes("lock") || lower.endsWith("pnpm-lock.yaml")) {
      return { sourceType: "dependency-lock", requirement: "derivative" };
    }
    return { sourceType: "configuration", requirement: "required" };
  }

  if (extension === ".md") {
    return { sourceType: "documentation-evidence", requirement: "supporting" };
  }

  return null;
}

async function walk(directory, prefix = "") {
  const records = [];
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (relativePath === "vendor" || relativePath === "wiki" || excludedDirectoryNames.has(entry.name) || isFrozenAgentNote(`${relativePath}/`)) {
        continue;
      }
      records.push(...(await walk(path.join(directory, entry.name), relativePath)));
      continue;
    }

    if (!entry.isFile()) continue;
    const category = classify(relativePath);
    if (!category) continue;

    const absolutePath = path.join(directory, entry.name);
    const [content, metadata] = await Promise.all([readFile(absolutePath), stat(absolutePath)]);
    const text = content.toString("utf8");
    records.push({
      path: normalized(relativePath),
      source_type: category.sourceType,
      requirement: category.requirement,
      bytes: metadata.size,
      lines: text.length === 0 ? 0 : text.split(/\r?\n/).length,
      sha256: createHash("sha256").update(content).digest("hex"),
    });
  }

  return records;
}

function matchesRule(recordPath, rule) {
  if (rule.exact) return recordPath === rule.exact;
  if (rule.prefix) return recordPath.startsWith(rule.prefix);
  return false;
}

function defaultStatus(record) {
  if (record.requirement === "derivative") return "derivative";
  if (record.requirement === "supporting") return "pending";
  return "pending";
}

function applyAnalysisMap(record, rules) {
  const matchingRules = rules
    .filter((rule) => matchesRule(record.path, rule))
    .sort((left, right) => (right.exact ?? right.prefix).length - (left.exact ?? left.prefix).length);
  const rule = matchingRules[0];
  return {
    ...record,
    analysis_status: rule?.status ?? defaultStatus(record),
    pages: rule?.pages ?? [],
    note: rule?.note ?? "",
  };
}

function groupName(relativePath) {
  return relativePath.includes("/") ? relativePath.split("/")[0] : "_root";
}

function markdownLinkFromDetail(recordPath, detailPagePath) {
  const sourcePath = path.join(repoRoot, ...recordPath.split("/"));
  const relative = normalized(path.relative(path.dirname(detailPagePath), sourcePath));
  return encodeURI(relative);
}

function escapeCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function buildDetailPage(group, records, detailPagePath) {
  const rows = records.map((record) => {
    const pages = record.pages.length > 0 ? record.pages.join("、") : "—";
    const sourceLink = markdownLinkFromDetail(record.path, detailPagePath);
    return `| [${escapeCell(record.path)}](${sourceLink}) | ${record.source_type} | ${record.requirement} | ${record.analysis_status} | ${escapeCell(pages)} | ${escapeCell(record.note || "—")} |`;
  });

  return `# ${group} 逐文件覆盖\n\n本页由 \`wiki/_ops/build-source-inventory.mjs\` 生成。它是机器清单的可读派生视图，不承担业务结论。\n\n| 文件 | 来源类型 | 要求 | 状态 | 业务主题 | 说明 |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`;
}

function countBy(records, key) {
  const counts = new Map();
  for (const record of records) counts.set(record[key], (counts.get(record[key]) ?? 0) + 1);
  return [...counts.entries()].sort((left, right) => right[1] - left[1]);
}

function buildSummary(records, detailPages) {
  const required = records.filter((record) => record.requirement === "required");
  const unresolvedRequired = required.filter((record) => !["inspected", "synthesized"].includes(record.analysis_status));
  const statusRows = countBy(records, "analysis_status").map(([status, count]) => `| ${status} | ${count} |`).join("\n");
  const typeRows = countBy(records, "source_type").map(([type, count]) => `| ${type} | ${count} |`).join("\n");
  const groupRows = [...detailPages.entries()].map(([group, fileName]) => {
    const count = records.filter((record) => groupName(record.path) === group).length;
    return `| [${group}](逐文件/${encodeURI(fileName)}) | ${count} |`;
  }).join("\n");

  return `---\ntitle: 源码覆盖台账\npage_type: appendix\nstatus: draft\nupdated: 2026-08-15\nsource_scope:\n  - ../../\n---\n\n# 源码覆盖台账\n\n本台账记录项目原始来源的逐文件读取与综合状态。机器正本是 [\`_meta/source-files.jsonl\`](../_meta/source-files.jsonl)，分析映射是 [\`_meta/analysis-map.json\`](../_meta/analysis-map.json)。\n\n## 完成判定\n\n- 已登记来源：${records.length}\n- 必分析文件：${required.length}\n- 尚未满足完成条件的必分析文件：${unresolvedRequired.length}\n- 外部 \`vendor/\`：只保留位置，不扫描内部文件\n\n只要“尚未满足完成条件的必分析文件”不为 0，就不能声称完成逐文件分析。\n\n## 按状态\n\n| 状态 | 文件数 |\n|---|---:|\n${statusRows}\n\n## 按来源类型\n\n| 来源类型 | 文件数 |\n|---|---:|\n${typeRows}\n\n## 逐文件明细\n\n| 范围 | 文件数 |\n|---|---:|\n${groupRows}\n\n## 未纳入范围\n\n- \`vendor/\`：按用户要求仅登记位置；\n- \`.agents/notes/archived/\`：冻结历史，不作为当前行为依据；\n- \`node_modules/\`、\`lib/\`、\`dist/\`、\`coverage/\` 和缓存：依赖或构建产物；\n- 图片、字体等非代码资产：不属于代码、配置、提示词或文本行为证据。\n`;
}

await mkdir(metaRoot, { recursive: true });
await mkdir(detailRoot, { recursive: true });

const analysisMap = JSON.parse(await readFile(path.join(metaRoot, "analysis-map.json"), "utf8"));
const scannedRecords = await walk(repoRoot);
const records = scannedRecords.map((record) => applyAnalysisMap(record, analysisMap.rules));
records.push({
  path: "vendor/",
  source_type: "vendored-foundation",
  requirement: "position-only",
  bytes: 0,
  lines: 0,
  sha256: "",
  analysis_status: "position-only",
  pages: ["99-附录/外部依赖位置.md"],
  note: "按用户要求只保留位置，本轮不分析内部实现。",
});
records.sort((left, right) => left.path.localeCompare(right.path, "en"));

await writeFile(path.join(metaRoot, "source-files.jsonl"), `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");

const groups = [...new Set(records.map((record) => groupName(record.path)))].sort((left, right) => left.localeCompare(right, "en"));
const detailPages = new Map();
for (const group of groups) {
  const safeName = group.replaceAll(/[^\p{L}\p{N}._-]/gu, "-");
  const fileName = `${safeName}.md`;
  const detailPagePath = path.join(detailRoot, fileName);
  const groupRecords = records.filter((record) => groupName(record.path) === group);
  await writeFile(detailPagePath, buildDetailPage(group, groupRecords, detailPagePath), "utf8");
  detailPages.set(group, fileName);
}

const required = records.filter((record) => record.requirement === "required");
const unresolvedRequired = required.filter((record) => !["inspected", "synthesized"].includes(record.analysis_status));
const summary = buildSummary(records, detailPages)
  .replace("status: draft", unresolvedRequired.length === 0 ? "status: verified" : "status: draft")
  .replace(
    "## 按状态\n\n",
    "## 按状态\n\n下表统计全部已登记来源，不等同于必分析子集；其中 \`pending\` 文件不在本轮必分析范围，完成判定以前一节的“尚未满足完成条件的必分析文件”为准。\n\n",
  );
await writeFile(path.join(wikiRoot, "99-附录", "源码覆盖台账.md"), summary, "utf8");

console.log(JSON.stringify({ sources: records.length, required: required.length, unresolvedRequired: unresolvedRequired.length, detailPages: detailPages.size }, null, 2));
