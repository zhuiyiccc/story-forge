import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import {
  FileSystemNovelRepository,
  NovelConfigSchema,
  type NovelConfig,
} from "@story-forge/core";
import {
  importManuscriptToNovel,
  splitManuscriptIntoChapters,
  type ParsedDraftChapter,
} from "./draft-importer.js";

const SLUG_REGEX = /^[a-z0-9-]+$/;
const NATURAL_COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

const SKIP_COPY_NAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  ".tmp",
  "index.sqlite",
  "index.sqlite-shm",
  "index.sqlite-wal",
]);

export type FolderConflictPolicy = "skip" | "rename" | "overwrite";

export interface ScannedProjectItem {
  sourceDir: string;
  folderName: string;
  slug: string;
  title: string;
  genre: string;
  completedChapters: number;
  totalWords: number;
  alreadyExists: boolean;
}

export interface ScannedLooseChapterFile {
  relativePath: string;
  fileName: string;
  wordCount: number;
}

export interface FolderScanResult {
  folderPath: string;
  kind: "single_project" | "multi_project" | "loose_chapters" | "empty";
  isSameAsLibrary: boolean;
  projects: ScannedProjectItem[];
  looseFiles: ScannedLooseChapterFile[];
  totalLooseWords: number;
  suggestedTitle?: string;
  suggestedSlug?: string;
}

export interface ImportedNovelResult {
  slug: string;
  title: string;
  sourceSlug?: string;
  mode: "project_copy" | "loose_chapters";
  chaptersCount: number;
  totalWords: number;
  status: "imported" | "skipped";
  reason?: string;
}

export interface UploadedFolderFile {
  relativePath: string;
  contentBase64: string;
}

export function expandUserPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return trimmed;
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function normalizeSlug(raw: string, fallbackPrefix = "book"): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (clean.length >= 2 && SLUG_REGEX.test(clean)) {
    return clean.slice(0, 48);
  }
  return `${fallbackPrefix}-${Date.now().toString(36).slice(-5)}`;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readStoryForgeProjectMeta(
  projectDir: string,
  targetNovelsRootDir: string,
): Promise<ScannedProjectItem | null> {
  const configPath = path.join(projectDir, "novel.config.yaml");
  if (!(await fileExists(configPath))) return null;

  try {
    const raw = await fs.readFile(configPath, "utf8");
    const parsed = NovelConfigSchema.safeParse(YAML.parse(raw));
    const folderName = path.basename(projectDir);
    const slug = normalizeSlug(parsed.success ? parsed.data.slug : folderName);
    const title = parsed.success ? parsed.data.title : folderName;
    const genre = parsed.success ? parsed.data.genre : "未分类";

    const repo = new FileSystemNovelRepository(projectDir);
    let completedChapters = 0;
    let totalWords = 0;
    try {
      const summaries = await repo.readChapterSummaries();
      completedChapters = summaries.length;
      totalWords = summaries.reduce((sum, item) => sum + item.wordCount, 0);
    } catch {
      // Fall back to counting markdown files in chapters/
      const chDir = path.join(projectDir, "chapters");
      if (await fileExists(chDir)) {
        const chFiles = (await fs.readdir(chDir)).filter((f) => f.endsWith(".md"));
        completedChapters = chFiles.length;
      }
    }

    const alreadyExists = await fileExists(
      path.join(targetNovelsRootDir, slug, "novel.config.yaml"),
    );

    return {
      sourceDir: projectDir,
      folderName,
      slug,
      title,
      genre,
      completedChapters,
      totalWords,
      alreadyExists,
    };
  } catch {
    return null;
  }
}

function isTextChapterFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.startsWith(".") || lower === "readme.md") return false;
  return lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".markdown");
}

function countNonWhitespace(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function parseLooseFileToChapters(fileName: string, content: string): ParsedDraftChapter[] {
  const trimmed = content.trim();
  if (trimmed.length < 10) return [];

  // If the single file contains multiple chapter headings, split them automatically
  const split = splitManuscriptIntoChapters(trimmed);
  if (split.length > 1) {
    return split;
  }

  // Single chapter file: strip optional leading markdown `# 第X章 标题` header
  const lines = trimmed.split(/\r?\n/);
  let title = fileName.replace(/\.(txt|md|markdown)$/i, "").replace(/^(?:ch[-_]?0*\d+[-_\s]*)/i, "").trim();
  let body = trimmed;

  const firstLine = lines[0]?.trim() ?? "";
  const headingMatch = firstLine.match(/^#{1,3}\s*(.+)$/);
  if (headingMatch?.[1]) {
    const cleanedHeading = headingMatch[1]
      .replace(/^第[零一二三四五六七八九十百千万两\d]+[章节回卷]\s*[：:.\-—\s]*/, "")
      .trim();
    if (cleanedHeading) title = cleanedHeading;
    body = lines.slice(1).join("\n").trim();
  } else {
    const cnMatch = firstLine.match(/^第[零一二三四五六七八九十百千万两\d]+[章节回]\s*[：:.\-—\s]*(.*)$/);
    if (cnMatch && firstLine.length <= 60) {
      if (cnMatch[1]?.trim()) title = cnMatch[1].trim();
      body = lines.slice(1).join("\n").trim();
    }
  }

  if (!body) body = trimmed;
  if (!title) title = fileName.replace(/\.(txt|md|markdown)$/i, "");

  return [{ title, body, wordCount: countNonWhitespace(body) }];
}

async function collectLooseTextFiles(folderPath: string): Promise<Array<{ absPath: string; relPath: string }>> {
  const results: Array<{ absPath: string; relPath: string }> = [];
  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  for (const e of entries) {
    if (e.isFile() && isTextChapterFile(e.name)) {
      results.push({ absPath: path.join(folderPath, e.name), relPath: e.name });
    }
  }

  // If top-level has no text files, also check an immediate `chapters/` subfolder
  if (results.length === 0) {
    const chaptersSub = path.join(folderPath, "chapters");
    if (await fileExists(chaptersSub)) {
      const subEntries = await fs.readdir(chaptersSub, { withFileTypes: true });
      for (const e of subEntries) {
        if (e.isFile() && isTextChapterFile(e.name)) {
          results.push({
            absPath: path.join(chaptersSub, e.name),
            relPath: path.join("chapters", e.name),
          });
        }
      }
    }
  }

  results.sort((a, b) => NATURAL_COLLATOR.compare(a.relPath, b.relPath));
  return results;
}

/**
 * Inspect a local directory and classify whether it is:
 * - a single Story Forge novel project (`novel.config.yaml` at root),
 * - a parent folder containing multiple Story Forge novel projects (e.g. `novels/`), or
 * - a folder containing loose `.txt`/`.md` chapter files.
 */
export async function scanLocalFolder(
  rawFolderPath: string,
  targetNovelsRootDir: string,
): Promise<FolderScanResult> {
  const folderPath = path.resolve(expandUserPath(rawFolderPath));
  const stat = await fs.stat(folderPath).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`文件夹不存在或无法访问：${folderPath}`);
  }

  const normalizedTarget = path.resolve(targetNovelsRootDir);
  const isSameAsLibrary = folderPath === normalizedTarget;

  // Case 1: Single Story Forge novel project
  const singleProject = await readStoryForgeProjectMeta(folderPath, normalizedTarget);
  if (singleProject) {
    return {
      folderPath,
      kind: "single_project",
      isSameAsLibrary: path.dirname(folderPath) === normalizedTarget,
      projects: [singleProject],
      looseFiles: [],
      totalLooseWords: 0,
    };
  }

  // Case 2: Parent folder containing 1+ Story Forge projects (e.g. `novels/`)
  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  const childProjects: ScannedProjectItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const childMeta = await readStoryForgeProjectMeta(
      path.join(folderPath, entry.name),
      normalizedTarget,
    );
    if (childMeta) childProjects.push(childMeta);
  }
  if (childProjects.length > 0) {
    childProjects.sort((a, b) => NATURAL_COLLATOR.compare(a.folderName, b.folderName));
    return {
      folderPath,
      kind: "multi_project",
      isSameAsLibrary,
      projects: childProjects,
      looseFiles: [],
      totalLooseWords: 0,
    };
  }

  // Case 3: Folder containing loose `.txt`/`.md` chapter files
  const looseList = await collectLooseTextFiles(folderPath);
  if (looseList.length > 0) {
    const looseFiles: ScannedLooseChapterFile[] = [];
    let totalLooseWords = 0;
    for (const item of looseList) {
      const text = await fs.readFile(item.absPath, "utf8");
      const wc = countNonWhitespace(text);
      totalLooseWords += wc;
      looseFiles.push({
        relativePath: item.relPath,
        fileName: path.basename(item.relPath),
        wordCount: wc,
      });
    }
    const baseName = path.basename(folderPath);
    return {
      folderPath,
      kind: "loose_chapters",
      isSameAsLibrary: false,
      projects: [],
      looseFiles,
      totalLooseWords,
      suggestedTitle: baseName,
      suggestedSlug: normalizeSlug(baseName, "import"),
    };
  }

  return {
    folderPath,
    kind: "empty",
    isSameAsLibrary,
    projects: [],
    looseFiles: [],
    totalLooseWords: 0,
  };
}

async function copyDirectoryRecursive(srcDir: string, destDir: string): Promise<void> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_COPY_NAMES.has(entry.name) || entry.name.startsWith("index.sqlite")) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

async function pickAvailableSlug(
  desiredSlug: string,
  targetNovelsRootDir: string,
): Promise<string> {
  let candidate = normalizeSlug(desiredSlug);
  let suffix = 2;
  while (await fileExists(path.join(targetNovelsRootDir, candidate, "novel.config.yaml"))) {
    candidate = `${normalizeSlug(desiredSlug)}-${suffix}`;
    suffix++;
  }
  return candidate;
}

async function finalizeCopiedProject(destDir: string, finalSlug: string): Promise<{
  title: string;
  chaptersCount: number;
  totalWords: number;
}> {
  const repo = new FileSystemNovelRepository(destDir);
  await repo.initStructure();
  const cfg = await repo.readConfig();
  if (cfg.slug !== finalSlug) {
    cfg.slug = finalSlug;
    await repo.writeConfig(cfg);
  }
  await repo.rebuildSearchIndex();

  const summaries = await repo.readChapterSummaries();
  return {
    title: cfg.title,
    chaptersCount: summaries.length,
    totalWords: summaries.reduce((acc, s) => acc + s.wordCount, 0),
  };
}

/**
 * Import a local folder (single Story Forge project, multi-project parent folder, or loose chapter files)
 * into `targetNovelsRootDir`.
 */
export async function importLocalFolder(options: {
  folderPath: string;
  targetNovelsRootDir: string;
  selectedSlugs?: string[];
  conflictPolicy?: FolderConflictPolicy;
  // Optional metadata when importing loose `.txt`/`.md` files:
  looseTitle?: string;
  looseSlug?: string;
  looseGenre?: string;
  loosePremise?: string;
  targetTotalChapters?: number;
  chaptersPerVolume?: number;
  pov?: "third_limited" | "first_person";
  maxBudgetUsd?: number;
  configureConfig?: (base: NovelConfig) => Promise<NovelConfig>;
}): Promise<{
  kind: FolderScanResult["kind"];
  imported: ImportedNovelResult[];
}> {
  const targetRoot = path.resolve(options.targetNovelsRootDir);
  await fs.mkdir(targetRoot, { recursive: true });
  const scan = await scanLocalFolder(options.folderPath, targetRoot);

  if (scan.isSameAsLibrary && scan.kind !== "loose_chapters") {
    throw new Error("所选文件夹正是当前正在使用的书库目录，无需重复导入。");
  }

  const policy: FolderConflictPolicy = options.conflictPolicy ?? "skip";

  if (scan.kind === "single_project" || scan.kind === "multi_project") {
    const filterSet =
      options.selectedSlugs && options.selectedSlugs.length > 0
        ? new Set(options.selectedSlugs)
        : null;
    const targets = scan.projects.filter((p) => !filterSet || filterSet.has(p.slug));
    if (targets.length === 0) {
      throw new Error("未选择任何可导入的小说项目");
    }

    const imported: ImportedNovelResult[] = [];
    for (const proj of targets) {
      const sourceResolved = path.resolve(proj.sourceDir);
      let finalSlug = proj.slug;
      let destDir = path.join(targetRoot, finalSlug);

      if (sourceResolved === path.resolve(destDir)) {
        imported.push({
          slug: finalSlug,
          title: proj.title,
          sourceSlug: proj.slug,
          mode: "project_copy",
          chaptersCount: proj.completedChapters,
          totalWords: proj.totalWords,
          status: "skipped",
          reason: "该书已在当前书库目录中",
        });
        continue;
      }

      const exists = await fileExists(path.join(destDir, "novel.config.yaml"));
      if (exists) {
        if (policy === "skip") {
          imported.push({
            slug: finalSlug,
            title: proj.title,
            sourceSlug: proj.slug,
            mode: "project_copy",
            chaptersCount: proj.completedChapters,
            totalWords: proj.totalWords,
            status: "skipped",
            reason: `书库中已存在标识 "${finalSlug}"`,
          });
          continue;
        }
        if (policy === "rename") {
          finalSlug = await pickAvailableSlug(finalSlug, targetRoot);
          destDir = path.join(targetRoot, finalSlug);
        } else if (policy === "overwrite") {
          await fs.rm(destDir, { recursive: true, force: true });
        }
      }

      await copyDirectoryRecursive(proj.sourceDir, destDir);
      const summary = await finalizeCopiedProject(destDir, finalSlug);
      imported.push({
        slug: finalSlug,
        title: summary.title,
        sourceSlug: proj.slug,
        mode: "project_copy",
        chaptersCount: summary.chaptersCount,
        totalWords: summary.totalWords,
        status: "imported",
      });
    }

    return { kind: scan.kind, imported };
  }

  if (scan.kind === "loose_chapters") {
    const looseList = await collectLooseTextFiles(scan.folderPath);
    const chapters: ParsedDraftChapter[] = [];
    for (const file of looseList) {
      const content = await fs.readFile(file.absPath, "utf8");
      chapters.push(...parseLooseFileToChapters(path.basename(file.relPath), content));
    }
    if (chapters.length === 0) {
      throw new Error("文件夹中的文本文件未包含有效章节内容");
    }

    let finalSlug = normalizeSlug(options.looseSlug || scan.suggestedSlug || "import");
    const destExists = await fileExists(path.join(targetRoot, finalSlug, "novel.config.yaml"));
    if (destExists) {
      if (policy === "rename") {
        finalSlug = await pickAvailableSlug(finalSlug, targetRoot);
      } else if (policy === "overwrite") {
        await fs.rm(path.join(targetRoot, finalSlug), { recursive: true, force: true });
      } else {
        throw new Error(`书库中已存在标识 "${finalSlug}"，请更换目录标识或选择覆盖/重命名`);
      }
    }

    const title = (options.looseTitle || scan.suggestedTitle || finalSlug).trim();
    const genre = (options.looseGenre || "都市悬疑").trim();
    const premise =
      (options.loosePremise || "").trim() ||
      `从本地文件夹「${path.basename(scan.folderPath)}」导入的 ${chapters.length} 章小说草稿，承接前文情节继续创作。`;

    const repo = new FileSystemNovelRepository(path.join(targetRoot, finalSlug));
    const res = await importManuscriptToNovel({
      repo,
      slug: finalSlug,
      title,
      genre,
      premise,
      chapters,
      targetTotalChapters: Math.max(options.targetTotalChapters ?? 60, chapters.length + 10),
      chaptersPerVolume: options.chaptersPerVolume ?? 15,
      pov: options.pov ?? "third_limited",
      maxBudgetUsd: options.maxBudgetUsd ?? 5,
      configureConfig: options.configureConfig,
    });

    return {
      kind: "loose_chapters",
      imported: [
        {
          slug: finalSlug,
          title,
          mode: "loose_chapters",
          chaptersCount: res.importedChapters,
          totalWords: res.totalWords,
          status: "imported",
        },
      ],
    };
  }

  throw new Error("该文件夹中未找到墨工坊小说项目（novel.config.yaml），也未找到 .txt / .md 章节文件。");
}

/**
 * Import a folder uploaded from a web browser (`<input type="file" webkitdirectory />`):
 * stages the uploaded relative tree in a temp directory, then delegates to `importLocalFolder()`.
 */
export async function importUploadedFolderFiles(options: {
  files: UploadedFolderFile[];
  targetNovelsRootDir: string;
  conflictPolicy?: FolderConflictPolicy;
  looseTitle?: string;
  looseSlug?: string;
  looseGenre?: string;
  loosePremise?: string;
  targetTotalChapters?: number;
  chaptersPerVolume?: number;
  pov?: "third_limited" | "first_person";
  maxBudgetUsd?: number;
  configureConfig?: (base: NovelConfig) => Promise<NovelConfig>;
}): Promise<{
  kind: FolderScanResult["kind"];
  imported: ImportedNovelResult[];
}> {
  if (options.files.length === 0) {
    throw new Error("未收到任何上传文件");
  }

  const tmpStage = await fs.mkdtemp(path.join(os.tmpdir(), "sf-folder-upload-"));
  try {
    const topSegments = new Set<string>();
    for (const file of options.files) {
      const normalizedRel = file.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!normalizedRel || normalizedRel.includes("..")) continue;
      const baseName = path.basename(normalizedRel);
      if (SKIP_COPY_NAMES.has(baseName) || baseName.startsWith("index.sqlite")) continue;

      const segments = normalizedRel.split("/").filter(Boolean);
      if (segments.length === 0) continue;
      topSegments.add(segments[0]!);

      const destPath = path.join(tmpStage, ...segments);
      if (!destPath.startsWith(tmpStage + path.sep)) continue;
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, Buffer.from(file.contentBase64, "base64"));
    }

    // Browser webkitdirectory wraps everything inside the selected root folder name; unwrap if single top dir
    let scanRoot = tmpStage;
    if (topSegments.size === 1) {
      const onlyDir = path.join(tmpStage, Array.from(topSegments)[0]!);
      const st = await fs.stat(onlyDir).catch(() => null);
      if (st?.isDirectory()) {
        scanRoot = onlyDir;
      }
    }

    return await importLocalFolder({
      folderPath: scanRoot,
      targetNovelsRootDir: options.targetNovelsRootDir,
      conflictPolicy: options.conflictPolicy,
      looseTitle: options.looseTitle,
      looseSlug: options.looseSlug,
      looseGenre: options.looseGenre,
      loosePremise: options.loosePremise,
      targetTotalChapters: options.targetTotalChapters,
      chaptersPerVolume: options.chaptersPerVolume,
      pov: options.pov,
      maxBudgetUsd: options.maxBudgetUsd,
      configureConfig: options.configureConfig,
    });
  } finally {
    await fs.rm(tmpStage, { recursive: true, force: true });
  }
}
