import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { serve, type ServerType } from "@hono/node-server";
import dotenv from "dotenv";
import { createServerApp } from "@story-forge/server/app";
import { DesktopUpdater } from "./updater.js";

const currentDir =
  typeof __dirname === "string" ? __dirname : path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "..", "..", "..");

let mainWindow: BrowserWindow | null = null;
let httpServer: ServerType | null = null;
let activePort = 3456;
const desktopUpdater = new DesktopUpdater(() => mainWindow);

function getLanIp(): string | null {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  return null;
}

function resolvePaths() {
  const isPackaged = app.isPackaged;
  const envFile = isPackaged
    ? path.join(app.getPath("userData"), ".env")
    : path.join(repoRoot, ".env");

  if (existsSync(envFile)) {
    dotenv.config({ path: envFile });
  }

  const novelsRootDir = process.env.NOVELS_DIR
    ? path.resolve(process.env.NOVELS_DIR)
    : isPackaged
      ? path.join(app.getPath("documents"), "StoryForgeNovels")
      : path.join(repoRoot, "novels");

  mkdirSync(novelsRootDir, { recursive: true });

  const webDistDir = isPackaged
    ? path.join(process.resourcesPath, "web-dist")
    : path.join(repoRoot, "apps", "web", "dist");

  return { envFile, novelsRootDir, webDistDir };
}

function startEmbeddedServer(
  paths: { envFile: string; novelsRootDir: string; webDistDir: string },
  preferredPort: number,
): Promise<number> {
  const honoApp = createServerApp({
    novelsRootDir: paths.novelsRootDir,
    webDistDir: paths.webDistDir,
    env: process.env,
    envFilePath: paths.envFile,
    settingsFilePath: path.join(path.dirname(paths.envFile), "providers.json"),
    appVersion: app.getVersion(),
  });

  return new Promise((resolve, reject) => {
    const tryListen = (port: number, allowFallback: boolean) => {
      const server = serve({ fetch: honoApp.fetch, port, hostname: "0.0.0.0" }, (info: AddressInfo) => {
        httpServer = server;
        resolve(info.port);
      });

      server.on("error", (err: NodeJS.ErrnoException) => {
        if (allowFallback && err.code === "EADDRINUSE") {
          tryListen(0, false);
        } else {
          reject(err);
        }
      });
    };

    tryListen(preferredPort, true);
  });
}

function installDesktopMenu(paths: { envFile: string; novelsRootDir: string }, port: number) {
  const localUrl = `http://localhost:${port}`;
  const lanIp = getLanIp();
  const lanUrl = lanIp ? `http://${lanIp}:${port}` : localUrl;

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin"
      ? [
          {
            label: "墨工坊",
            submenu: [
              { role: "about" as const, label: "关于 Story Forge 墨工坊" },
              {
                label: "检查更新…",
                click: () => void desktopUpdater.checkForUpdates({ interactive: true }),
              },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "quit" as const, label: "退出墨工坊" },
            ],
          },
        ]
      : []),
    {
      label: "工作台",
      submenu: [
        {
          label: "打开本地小说仓库文件夹",
          click: () => void shell.openPath(paths.novelsRootDir),
        },
        {
          label: "打开 .env API 密钥配置文件",
          click: () => {
            if (!existsSync(paths.envFile)) {
              mkdirSync(path.dirname(paths.envFile), { recursive: true });
              writeFileSync(
                paths.envFile,
                "DEEPSEEK_API_KEY=sk-replace-with-your-key\n",
                "utf8",
              );
            }
            void shell.openPath(paths.envFile);
          },
        },
        { type: "separator" },
        {
          label: "复制手机/平板局域网追更地址 (PWA)",
          click: () => {
            clipboard.writeText(lanUrl);
            void dialog.showMessageBox({
              type: "info",
              title: "跨端追更地址已复制",
              message: `已复制到剪贴板：${lanUrl}`,
              detail:
                "同一 Wi-Fi 下在手机或 iPad 浏览器打开该地址即可同步追更阅读、查看审校并远程控场（可点击添加到主屏幕作为 PWA 使用）。",
            });
          },
        },
        {
          label: "在系统浏览器中打开",
          click: () => void shell.openExternal(localUrl),
        },
        { type: "separator" },
        {
          label: "检查更新…",
          click: () => void desktopUpdater.checkForUpdates({ interactive: true }),
        },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "重新加载" },
        { role: "toggleDevTools", label: "开发者工具" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "togglefullscreen" },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function ensureEmbeddedServer(paths: {
  envFile: string;
  novelsRootDir: string;
  webDistDir: string;
}): Promise<number> {
  if (httpServer) {
    return activePort;
  }
  const preferredPort = Number.parseInt(process.env.PORT ?? "3456", 10);
  activePort = await startEmbeddedServer(paths, preferredPort);
  const lanIp = getLanIp();
  console.log(`[Story Forge Desktop] Embedded server listening on http://127.0.0.1:${activePort}`);
  if (lanIp) {
    console.log(`[Story Forge Desktop] LAN PWA URL: http://${lanIp}:${activePort}`);
  }
  return activePort;
}

async function createMainWindow() {
  const paths = resolvePaths();
  await ensureEmbeddedServer(paths);

  installDesktopMenu(paths, activePort);

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: "Story Forge · 墨工坊",
    backgroundColor: "#fafaf9",
    webPreferences: {
      preload: path.join(currentDir, "..", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error(
      `[Story Forge Desktop] Failed to load ${validatedURL}: (${errorCode}) ${errorDescription}`,
    );
  });

  await mainWindow.loadURL(`http://127.0.0.1:${activePort}`);
  console.log(`[Story Forge Desktop] Main window ready (${mainWindow.getTitle()})`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  desktopUpdater.registerIpc();
  void createMainWindow()
    .then(() => {
      desktopUpdater.startBackgroundSchedule();
    })
    .catch((err) => {
    console.error("[Story Forge Desktop] Fatal startup error:", err);
    dialog.showErrorBox(
      "Story Forge 启动失败",
      err instanceof Error ? err.stack ?? err.message : String(err),
    );
    app.quit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow().catch((err) => {
        console.error("[Story Forge Desktop] Failed to recreate window:", err);
      });
    }
  });
});

app.on("before-quit", () => {
  desktopUpdater.dispose();
  if (httpServer) {
    httpServer.close();
    httpServer = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
