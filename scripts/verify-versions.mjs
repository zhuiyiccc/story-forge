#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relPath) {
  return JSON.parse(readFileSync(path.join(rootDir, relPath), "utf8"));
}

const rootPkg = readJson("package.json");
const corePkg = readJson("packages/core/package.json");
const cliPkg = readJson("packages/cli/package.json");
const webPkg = readJson("apps/web/package.json");
const desktopPkg = readJson("apps/desktop/package.json");
const serverPkg = readJson("apps/server/package.json");
const lockfile = readJson("package-lock.json");
const updateCheckSrc = readFileSync(
  path.join(rootDir, "apps/server/src/update-check.ts"),
  "utf8",
);

const appVersionMatch = updateCheckSrc.match(
  /export\s+const\s+APP_VERSION\s*=\s*["']([^"']+)["']/,
);
if (!appVersionMatch?.[1]) {
  console.error("[verify-versions] Failed to parse APP_VERSION from apps/server/src/update-check.ts");
  process.exit(1);
}

const entries = [
  ["package.json", rootPkg.version],
  ["packages/core/package.json", corePkg.version],
  ["packages/cli/package.json", cliPkg.version],
  ["apps/web/package.json", webPkg.version],
  ["apps/desktop/package.json", desktopPkg.version],
  ["apps/server/package.json", serverPkg.version],
  ["apps/server/src/update-check.ts (APP_VERSION)", appVersionMatch[1]],
  ["package-lock.json (root)", lockfile.version],
  ["package-lock.json (packages[''])", lockfile.packages?.[""]?.version],
  ["package-lock.json (packages/core)", lockfile.packages?.["packages/core"]?.version],
  ["package-lock.json (packages/cli)", lockfile.packages?.["packages/cli"]?.version],
  ["package-lock.json (apps/web)", lockfile.packages?.["apps/web"]?.version],
  ["package-lock.json (apps/desktop)", lockfile.packages?.["apps/desktop"]?.version],
  ["package-lock.json (apps/server)", lockfile.packages?.["apps/server"]?.version],
];

const expected = desktopPkg.version;
const semverRegex = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
if (!expected || !semverRegex.test(expected)) {
  console.error(`[verify-versions] Invalid SemVer in apps/desktop/package.json: "${expected}"`);
  process.exit(1);
}

const mismatches = entries.filter(([, ver]) => ver !== expected);
if (mismatches.length > 0) {
  console.error("[verify-versions] Release version mismatch detected across workspace:");
  for (const [label, ver] of entries) {
    console.error(`  - ${label}: ${ver ?? "<missing>"}`);
  }
  process.exit(1);
}

const githubRef = process.env.GITHUB_REF ?? "";
const tagArg = process.argv[2] ?? (githubRef.startsWith("refs/tags/v") ? githubRef.slice("refs/tags/".length) : "");
if (tagArg) {
  const normalizedTag = tagArg.replace(/^v/, "");
  if (normalizedTag !== expected) {
    console.error(
      `[verify-versions] Git tag "${tagArg}" does not match workspace version "${expected}"!`,
    );
    process.exit(1);
  }
}

console.log(`[verify-versions] OK — all release version anchors match v${expected}`);
