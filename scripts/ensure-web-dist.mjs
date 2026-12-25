#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(rootDir, "apps", "web");
const distIndex = path.join(webDir, "dist", "index.html");

function newestMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const childMax = newestMtimeMs(path.join(targetPath, entry.name));
    if (childMax > newest) newest = childMax;
  }
  return newest;
}

const distMtime = existsSync(distIndex) ? statSync(distIndex).mtimeMs : 0;
const srcMaxMtime = Math.max(
  newestMtimeMs(path.join(webDir, "src")),
  newestMtimeMs(path.join(webDir, "public")),
  newestMtimeMs(path.join(webDir, "index.html")),
  newestMtimeMs(path.join(webDir, "vite.config.ts")),
  newestMtimeMs(path.join(webDir, "package.json")),
  newestMtimeMs(path.join(webDir, "tsconfig.json")),
);

if (distMtime === 0 || srcMaxMtime > distMtime) {
  console.log("[ensure-web-dist] Typechecking and building fresh apps/web/dist before Playwright E2E...");
  const tscJs = path.join(rootDir, "node_modules", "typescript", "bin", "tsc");
  execFileSync(process.execPath, [tscJs, "--noEmit"], {
    cwd: webDir,
    stdio: "inherit",
  });
  const viteJs = path.join(rootDir, "node_modules", "vite", "bin", "vite.js");
  execFileSync(process.execPath, [viteJs, "build"], {
    cwd: webDir,
    stdio: "inherit",
  });
}
