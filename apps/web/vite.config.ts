import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function resolveReleaseVersion(): string {
  const candidates = [
    path.resolve(currentDir, "../desktop/package.json"),
    path.resolve(currentDir, "../server/package.json"),
    path.resolve(currentDir, "package.json"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      // ignore and try next candidate
    }
  }
  return "0.4.0";
}

function storyForgePwaVersionPlugin(version: string, buildId: string, builtAt: string): Plugin {
  let outDir = path.resolve(currentDir, "dist");
  const versionPayload = JSON.stringify({ version, buildId, builtAt }, null, 2);

  return {
    name: "story-forge-pwa-version",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use("/version.json", (_req, res) => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        res.end(versionPayload);
      });
    },
    closeBundle() {
      if (!existsSync(outDir)) return;
      writeFileSync(path.join(outDir, "version.json"), versionPayload, "utf8");

      const swPath = path.join(outDir, "sw.js");
      if (existsSync(swPath)) {
        const assetsDir = path.join(outDir, "assets");
        let assetListLiteral = "";
        if (existsSync(assetsDir)) {
          const assetFiles = readdirSync(assetsDir)
            .filter((name) => /\.(?:js|css)$/i.test(name))
            .sort();
          if (assetFiles.length > 0) {
            assetListLiteral = assetFiles
              .map((name) => `, ${JSON.stringify(`/assets/${name}`)}`)
              .join("");
          }
        }
        const raw = readFileSync(swPath, "utf8");
        const stamped = raw
          .replace(/__SW_CACHE_VERSION__/g, buildId)
          .replace("/*__SW_PRECACHE_ASSETS__*/", assetListLiteral);
        writeFileSync(swPath, stamped, "utf8");
      }
    },
  };
}

export default defineConfig(({ command }) => {
  const appVersion = resolveReleaseVersion();
  const builtAt = new Date().toISOString();
  const buildId =
    command === "build" ? `${appVersion}-${Date.now().toString(36)}` : `${appVersion}-dev`;

  return {
    plugins: [
      react(),
      tailwindcss(),
      storyForgePwaVersionPlugin(appVersion, buildId, builtAt),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      proxy: {
        "/api": {
          target: "http://127.0.0.1:3456",
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: "react-vendor",
                test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: "codemirror-vendor",
                test: /node_modules[\\/](?:@codemirror|@lezer|crelt|style-mod|w3c-keyname)[\\/]/,
                priority: 25,
              },
              {
                name: "lucide-icons",
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
  };
});
