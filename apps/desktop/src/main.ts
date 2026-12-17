import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { serve, type ServerType } from "@hono/node-server";
import dotenv from "dotenv";
import { createServerApp, JobManager } from "@story-forge/server/app";
import { isSafeExternalHttpUrl } from "./self-replace.js";
import { DesktopUpdater } from "./updater.js";

const currentDir =
  typeof __dirname === "string" ? __dirname : path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "..", "..", "..");

let mainWindow: BrowserWindow | null = null;
let httpServer: ServerType | null = null;
let activePort = 3456;
let currentNovelsRootDir = "";
let desktopIpcRegistered = false;
let confirmedQuitWithActiveJob = false;
const approvedHostPaths = new Set<string>();
const desktopJobManager = new JobManager();
let rebindChain: Promise<void> = Promise.resolve();
const desktopUpdater = new DesktopUpdater(() => mainWindow);

function closeHttpServer(srv: ServerType | null): Promise<void> {
  if (!srv) return Promise.resolve();
  return new Promise((resolve) => {
    const httpSrv = srv as unknown as Partial<Server>;
    httpSrv.closeAllConnections?.();
    srv.close(() => resolve());
  });
}

function openSafeExternal(rawUrl: string): void {
  if (isSafeExternalHttpUrl(rawUrl)) {
    void shell.openExternal(rawUrl);
  }
}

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
  currentNovelsRootDir = paths.novelsRootDir;
  approvedHostPaths.add(path.resolve(paths.novelsRootDir));
  const initialLanEnabled =
    process.env.HOST === "0.0.0.0" || process.env.STORY_FORGE_ALLOW_LAN === "1";
  const initialHostname = process.env.HOST ?? (initialLanEnabled ? "0.0.0.0" : "127.0.0.1");

  const honoApp = createServerApp({
    novelsRootDir: paths.novelsRootDir,
    webDistDir: paths.webDistDir,
    env: process.env,
    envFilePath: paths.envFile,
    settingsFilePath: path.join(path.dirname(paths.envFile), "providers.json"),
    jobManager: desktopJobManager,
    appVersion: app.getVersion(),
    lanEnabled: initialLanEnabled,
    requireApprovedHostPaths: true,
    approvedHostPaths,
    onLibraryDirChanged: (newDir) => {
      currentNovelsRootDir = newDir;
      approvedHostPaths.add(path.resolve(newDir));
    },
    onLanModeChange: async (enabled) => {
      const targetHost = enabled ? "0.0.0.0" : "127.0.0.1";
      const task = rebindChain.then(async () => {
        const prev = httpServer;
        httpServer = null;
        await closeHttpServer(prev);
        await new Promise<void>((resolve, reject) => {
          const srv = serve(
            { fetch: honoApp.fetch, port: activePort, hostname: targetHost },
            () => {
              httpServer = srv;
              resolve();
            },
          );
          srv.once("error", (err) => reject(err));
        });
      });
      rebindChain = task.catch(() => {});
      return task;
    },
  });

  return new Promise((resolve, reject) => {
    const tryListen = (port: number, fallbackStep: number) => {
      const server = serve(
        { fetch: honoApp.fetch, port, hostname: initialHostname },
        (info: AddressInfo) => {
          httpServer = server;
          resolve(info.port);
        },
      );

      server.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && fallbackStep < 10) {
          const nextPort = fallbackStep < 9 ? preferredPort + fallbackStep + 1 : 0;
          tryListen(nextPort, fallbackStep + 1);
        } else {
          reject(err);
        }
      });
    };

    tryListen(preferredPort, 0);
  });
}

function installDesktopMenu(paths: { envFile: string; novelsRootDir: string }, port: number) {
  const localUrl = `http://127.0.0.1:${port}`;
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
          click: () => void shell.openPath(currentNovelsRootDir || paths.novelsRootDir),
        },
        {
          label: "切换本地书库目录…",
          click: async () => {
            const picked = await dialog.showOpenDialog({
              title: "选择 Story Forge 墨工坊本地书库目录",
              defaultPath: currentNovelsRootDir || paths.novelsRootDir,
              properties: ["openDirectory", "createDirectory"],
            });
            if (picked.canceled || !picked.filePaths[0]) return;
            const resolvedPicked = path.resolve(picked.filePaths[0]);
            approvedHostPaths.add(resolvedPicked);
            try {
              const res = await fetch(`http://127.0.0.1:${port}/api/settings/library`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ dir: resolvedPicked }),
              });
              const data = (await res.json()) as { ok?: boolean; error?: string; novelCount?: number };
              if (!res.ok) {
                dialog.showErrorBox("切换书库目录失败", data.error ?? `HTTP ${res.status}`);
                return;
              }
              mainWindow?.webContents.reload();
              void dialog.showMessageBox({
                type: "info",
                title: "书库目录已切换",
                message: `当前书库目录已切换至：\n${picked.filePaths[0]}`,
                detail: `已检测到 ${data.novelCount ?? 0} 本小说，书架已自动刷新。`,
              });
            } catch (err) {
              dialog.showErrorBox(
                "切换书库目录失败",
                err instanceof Error ? err.message : String(err),
              );
            }
          },
        },
        {
          label: "打开 .env API 密钥配置文件",
          click: () => {
            if (!existsSync(paths.envFile)) {
              mkdirSync(path.dirname(paths.envFile), { recursive: true });
              writeFileSync(
                paths.envFile,
                "DEEPSEEK_API_KEY=sk-replace-with-your-key\n",
                { encoding: "utf8", mode: 0o600 },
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
          click: () => openSafeExternal(localUrl),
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

  const devIconPath = path.join(currentDir, "..", "build", "icon.png");
  const hasDevIcon = !app.isPackaged && existsSync(devIconPath);
  if (hasDevIcon && process.platform === "darwin") {
    app.dock?.setIcon(devIconPath);
  }

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: "Story Forge · 墨工坊",
    backgroundColor: "#fafaf9",
    ...(hasDevIcon ? { icon: devIconPath } : {}),
    webPreferences: {
      preload: path.join(currentDir, "..", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  const embeddedOrigin = `http://127.0.0.1:${activePort}`;

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    try {
      const parsed = new URL(navigationUrl);
      if (parsed.origin === embeddedOrigin && !parsed.pathname.startsWith("/api/")) {
        return;
      }
    } catch {
      // block malformed URLs below
    }
    event.preventDefault();
    openSafeExternal(navigationUrl);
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
  if (!desktopIpcRegistered) {
    desktopIpcRegistered = true;
    ipcMain.handle(
      "sf:dialog:pick-folder",
      async (_event, opts?: { title?: string; defaultPath?: string }) => {
        const result = await dialog.showOpenDialog({
          title: opts?.title || "选择文件夹",
          defaultPath: opts?.defaultPath || currentNovelsRootDir || app.getPath("documents"),
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        const resolvedPicked = path.resolve(result.filePaths[0]);
        approvedHostPaths.add(resolvedPicked);
        return resolvedPicked;
      },
    );
  }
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

app.on("before-quit", (event) => {
  const runningJobs = desktopJobManager
    .listSnapshots()
    .filter((j) => j.status === "running");
  if (runningJobs.length > 0 && !confirmedQuitWithActiveJob) {
    event.preventDefault();
    void dialog
      .showMessageBox({
        type: "warning",
        buttons: ["安全中断并退出", "继续运行"],
        defaultId: 1,
        cancelId: 1,
        title: "创作任务正在运行",
        message: `当前有 ${runningJobs.length} 个小说生成/修订任务正在运行。`,
        detail: "退出前将中断当前模型请求并保留已原子提交的章节与阶段检查点，下次打开可断点续跑。",
      })
      .then(({ response }) => {
        if (response === 0) {
          confirmedQuitWithActiveJob = true;
          for (const job of runningJobs) {
            desktopJobManager.requestStop(job.slug, true);
          }
          app.quit();
        }
      });
    return;
  }

  desktopUpdater.dispose();
  if (httpServer) {
    void closeHttpServer(httpServer);
    httpServer = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
