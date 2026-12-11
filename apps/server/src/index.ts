import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { serve, type ServerType } from "@hono/node-server";
import { createServerApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

const envFilePath = path.join(repoRoot, ".env");
dotenv.config({ path: envFilePath });

const port = Number.parseInt(process.env.PORT ?? "3456", 10);
const initialLanEnabled =
  process.env.HOST === "0.0.0.0" || process.env.STORY_FORGE_ALLOW_LAN === "1";
const initialHost = process.env.HOST ?? (initialLanEnabled ? "0.0.0.0" : "127.0.0.1");
const novelsRootDir = path.resolve(process.env.NOVELS_DIR ?? path.join(repoRoot, "novels"));
const webDistDir = path.resolve(process.env.WEB_DIST_DIR ?? path.join(repoRoot, "apps", "web", "dist"));

let activeServer: ServerType | null = null;
let rebindChain: Promise<void> = Promise.resolve();

function closeServer(srv: ServerType | null): Promise<void> {
  if (!srv) return Promise.resolve();
  return new Promise((resolve) => {
    const httpSrv = srv as unknown as Partial<Server>;
    httpSrv.closeAllConnections?.();
    srv.close(() => resolve());
  });
}

function listenOn(appFetch: typeof app.fetch, hostname: string, targetPort: number): Promise<ServerType> {
  return new Promise((resolve, reject) => {
    const srv = serve({ fetch: appFetch, port: targetPort, hostname }, () => {
      resolve(srv);
    });
    srv.once("error", (err) => reject(err));
  });
}

const app = createServerApp({
  novelsRootDir,
  webDistDir,
  env: process.env,
  envFilePath,
  lanEnabled: initialLanEnabled,
  onLanModeChange: async (enabled) => {
    const targetHost = enabled ? "0.0.0.0" : "127.0.0.1";
    const task = rebindChain.then(async () => {
      const prev = activeServer;
      activeServer = null;
      await closeServer(prev);
      activeServer = await listenOn(app.fetch, targetHost, port);
      console.log(
        `[Story Forge Server] 局域网手机追更已${enabled ? `开启 (${targetHost}:${port})` : `关闭，仅限本机 (${targetHost}:${port})`}`,
      );
    });
    rebindChain = task.catch(() => {});
    return task;
  },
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

void listenOn(app.fetch, initialHost, port).then((srv) => {
  activeServer = srv;
  console.log("\n📚 Story Forge 跨端创作与追更引擎服务已启动");
  console.log(`   本机安全访问：http://127.0.0.1:${port}`);
  if (initialLanEnabled) {
    for (const ip of getLanAddresses()) {
      console.log(`   手机/平板局域网访问（需扫码配对）：http://${ip}:${port}`);
    }
  } else {
    console.log("   局域网追更：默认已关闭（可在工作台右上角「手机扫码」中一键开启并扫码配对）");
  }
  console.log(`   小说仓库目录：${novelsRootDir}\n`);
});

const gracefulShutdown = () => {
  void closeServer(activeServer).finally(() => process.exit(0));
};
process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);
