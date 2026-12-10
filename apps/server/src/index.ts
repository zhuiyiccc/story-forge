import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { serve } from "@hono/node-server";
import { createServerApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

const envFilePath = path.join(repoRoot, ".env");
dotenv.config({ path: envFilePath });

const port = Number.parseInt(process.env.PORT ?? "3456", 10);
const host = process.env.HOST ?? "0.0.0.0";
const novelsRootDir = path.resolve(process.env.NOVELS_DIR ?? path.join(repoRoot, "novels"));
const webDistDir = path.resolve(process.env.WEB_DIST_DIR ?? path.join(repoRoot, "apps", "web", "dist"));

const app = createServerApp({
  novelsRootDir,
  webDistDir,
  env: process.env,
  envFilePath,
});

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addrs: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log("\n📚 Story Forge 跨端创作与追更引擎服务已启动");
  console.log(`   本地访问：http://localhost:${port}`);
  for (const ip of getLanAddresses()) {
    console.log(`   手机/平板局域网访问（PWA）：http://${ip}:${port}`);
  }
  console.log(`   小说仓库目录：${novelsRootDir}\n`);
});
