import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walkTsxFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkTsxFiles(full, out);
    } else if (full.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("Web UI Icon Button Hover Tooltip Guard", () => {
  it("ensures every icon-only or responsive-icon button declares title, data-tooltip, or aria-label", () => {
    const webSrcDir = path.resolve(process.cwd(), "apps/web/src");
    const files = walkTsxFiles(webSrcDir);
    const violations: string[] = [];

    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const re = /<button\b[\s\S]*?<\/button>/g;
      let match: RegExpExecArray | null;

      while ((match = re.exec(src)) !== null) {
        const full = match[0];
        let depth = 0;
        let inStr: string | null = null;
        let openEnd = -1;
        for (let i = 7; i < full.length; i++) {
          const ch = full[i]!;
          if (inStr) {
            if (ch === "\\" && i + 1 < full.length) {
              i += 1;
              continue;
            }
            if (ch === inStr) inStr = null;
            continue;
          }
          if (ch === '"' || ch === "'" || ch === "`") {
            inStr = ch;
            continue;
          }
          if (ch === "{") depth += 1;
          else if (ch === "}") depth -= 1;
          else if (ch === ">" && depth === 0) {
            openEnd = i;
            break;
          }
        }
        if (openEnd === -1) continue;

        const attrs = full.slice(7, openEnd);
        const inner = full.slice(openEnd + 1, full.length - 9);

        const hasTooltipLabel =
          /\btitle\s*=/.test(attrs) ||
          /\bdata-tooltip\s*=/.test(attrs) ||
          /\baria-label\s*=/.test(attrs);
        if (hasTooltipLabel) continue;

        const hasIconComponent = /<[A-Z][A-Za-z0-9]*\b/.test(inner);
        if (!hasIconComponent) continue;

        // Ignore dynamic text expressions like {t.label}, {item.label}, {tab.title}, or visible Chinese/alphanumeric copy
        const strippedResponsiveHidden = inner.replace(
          /<span[^>]*className="[^"]*hidden\s+[^"]*:inline[^"]*"[^>]*>[\s\S]*?<\/span>/g,
          "",
        );
        const visibleText = strippedResponsiveHidden
          .replace(/<[^>]+>/g, " ")
          .replace(/\{[\s\S]*?\}/g, (expr) =>
            /[\u4e00-\u9fff]|label|title|name|text|count|chapter/i.test(expr) ? "TEXT" : "",
          )
          .trim();

        if (!/[\u4e00-\u9fffA-Za-z0-9]/.test(visibleText)) {
          const lineNum = src.slice(0, match.index).split("\n").length;
          const rel = path.relative(process.cwd(), file);
          violations.push(`${rel}:${lineNum}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
