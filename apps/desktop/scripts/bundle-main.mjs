import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "..");

await build({
  entryPoints: [path.join(desktopDir, "src", "main.ts")],
  outfile: path.join(desktopDir, "dist", "main.bundle.cjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  define: { "import.meta.url": '""' },
  conditions: ["import", "node", "default"],
  external: ["electron", "node:sqlite"],
  logLevel: "info",
});
