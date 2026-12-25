import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_CLASSES } from "../src/components/reader/readerTheme";

function walkFiles(dir: string, exts: string[], out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => full.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe("Story Forge Design System Phase 1 Guards", () => {
  const webSrcDir = path.resolve(process.cwd(), "apps/web/src");

  it("forbids dynamic Tailwind opacity suffixes on template expressions (e.g. ${palette.card}/95)", () => {
    const files = walkFiles(webSrcDir, [".tsx", ".ts"]);
    const violations: string[] = [];

    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const lines = src.split("\n");
      lines.forEach((line, idx) => {
        if (/className=.*\$\{[^}]+\}\/[0-9]{1,3}/.test(line)) {
          violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it("enforces WCAG AA contrast by forbidding white text directly on bg-amber-600 (#d97706 is 3.19:1)", () => {
    const files = walkFiles(webSrcDir, [".tsx"]);
    const violations: string[] = [];

    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const lines = src.split("\n");
      lines.forEach((line, idx) => {
        if (
          /bg-amber-600\b/.test(line) &&
          /\btext-white\b/.test(line) &&
          !/dark:bg-amber-/.test(line)
        ) {
          violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it("defines complete static theme tokens across light, sepia, and dark palettes", () => {
    for (const theme of ["light", "sepia", "dark"] as const) {
      const p = THEME_CLASSES[theme];
      expect(p.cardGlass).toMatch(/\/95$/);
      expect(p.elevatedSurface.length).toBeGreaterThan(0);
      expect(p.primaryBtn.length).toBeGreaterThan(0);
      expect(p.accentBtn.length).toBeGreaterThan(0);
      expect(p.accentPillActive.length).toBeGreaterThan(0);
      expect(p.activeSegBtn.length).toBeGreaterThan(0);
    }
    // Dark elevated surface & primary button must not melt into #1c1917 (bg-stone-900)
    expect(THEME_CLASSES.dark.elevatedSurface).not.toContain("bg-stone-900");
    expect(THEME_CLASSES.dark.primaryBtn).not.toContain("bg-stone-900");
    expect(THEME_CLASSES.dark.accentBtn).not.toContain("text-white");
  });

  it("keeps global accessibility foundations in apps/web/src/index.css", () => {
    const css = fs.readFileSync(path.join(webSrcDir, "index.css"), "utf8");
    expect(css).toContain('[data-studio-theme="light"]');
    expect(css).toContain('[data-studio-theme="sepia"]');
    expect(css).toContain('[data-studio-theme="dark"]');
    expect(css).toContain("scroll-padding-top");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("prevents nested <aside> and hardcoded width inside WriterStateSidebar", () => {
    const src = fs.readFileSync(
      path.join(webSrcDir, "components/reader/WriterStateSidebar.tsx"),
      "utf8",
    );
    expect(src).not.toContain("<aside");
    expect(src).not.toMatch(/lg:w-80|xl:w-96/);
  });

  it("propagates 3-theme tokens globally across Studio views and uses distinct Studio tab names", () => {
    const appSrc = fs.readFileSync(path.join(webSrcDir, "App.tsx"), "utf8");
    const css = fs.readFileSync(path.join(webSrcDir, "index.css"), "utf8");
    expect(appSrc).toContain("document.documentElement.dataset.studioTheme = readingTheme");
    expect(appSrc).toContain("const shellPalette = THEME_CLASSES[readingTheme]");
    expect(appSrc).toContain('label: "阅读写作"');
    expect(appSrc).toContain('label: "自动创作"');
    expect(appSrc).toContain('label: "蓝本大纲"');
    expect(appSrc).toContain('label: "记忆档案"');
    expect(css).toContain('[data-studio-theme="sepia"] .sf-studio-surface');
    expect(css).toContain('[data-studio-theme="dark"] .sf-studio-surface');
  });
});
