import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "..");

const includeSourcemap = process.env.DESKTOP_SOURCEMAP === "1";

await build({
  entryPoints: [path.join(desktopDir, "src", "main.ts")],
  outfile: path.join(desktopDir, "dist", "main.bundle.cjs"),
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: includeSourcemap,
  define: { "import.meta.url": '""' },
  conditions: ["import", "node", "default"],
  external: ["electron", "node:sqlite"],
  logLevel: "info",
});
