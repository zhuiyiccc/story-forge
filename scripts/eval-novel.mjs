#!/usr/bin/env node
/**
 * Story Forge Automated Novel Quality & Long-Range Consistency Eval Harness.
 *
 * Usage:
 *   npm run eval -- ./novels/fog-harbor
 *   npm run eval -- ./novels/fog-harbor ./novels/gaze-upon-mortals --out eval-report.md
 *   npm run eval -- --all ./novels [--json]
 */
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import {
  FileSystemNovelRepository,
  evaluateNovelRepository,
  formatMultiNovelComparisonMarkdown,
  formatNovelEvalMarkdown,
} from "../packages/core/dist/index.js";

async function discoverAllNovels(rootDir) {
  const abs = path.resolve(rootDir);
  const entries = await fs.readdir(abs, { withFileTypes: true });
  const dirs = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const candidate = path.join(abs, e.name);
    if (existsSync(path.join(candidate, "novel.config.yaml"))) {
      dirs.push(candidate);
    }
  }
  return dirs.sort();
}

async function main() {
  const argv = process.argv.slice(2);
  let asJson = false;
  let outFile = null;
  let scanAllDir = null;
  const targets = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      asJson = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outFile = argv[++i];
    } else if (arg === "--all") {
      scanAllDir = argv[i + 1] && !argv[i + 1].startsWith("-") ? argv[++i] : "./novels";
    } else if (!arg.startsWith("-")) {
      targets.push(arg);
    }
  }

  if (scanAllDir) {
    targets.push(...(await discoverAllNovels(scanAllDir)));
  }

  if (targets.length === 0) {
    console.error(
      "Usage: npm run eval -- <novelDir> [moreDirs...] [--all [novelsRoot]] [--json] [--out report.md]",
    );
    process.exit(1);
  }

  const reports = [];
  for (const dir of targets) {
    const repo = new FileSystemNovelRepository(path.resolve(dir));
    if (!(await repo.exists())) {
      console.error(`[eval] Skipping "${dir}": novel.config.yaml not found`);
      continue;
    }
    reports.push(await evaluateNovelRepository(repo));
  }

  if (reports.length === 0) {
    console.error("[eval] No valid Story Forge novel directories found.");
    process.exit(1);
  }

  let output;
  if (asJson) {
    output = JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2) + "\n";
  } else if (reports.length === 1) {
    output = formatNovelEvalMarkdown(reports[0]);
  } else {
    output =
      formatMultiNovelComparisonMarkdown(reports) +
      "\n---\n\n" +
      reports.map((r) => formatNovelEvalMarkdown(r)).join("\n---\n\n");
  }

  if (outFile) {
    const absOut = path.resolve(outFile);
    await fs.writeFile(absOut, output, "utf8");
    console.log(`[eval] Saved evaluation report (${reports.length} novel(s)) to ${absOut}`);
  } else {
    process.stdout.write(output);
  }
}

main().catch((err) => {
  console.error("[eval] Fatal error:", err);
  process.exit(1);
});
