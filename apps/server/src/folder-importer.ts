import { existsSync, lstatSync, promises as fs, readlinkSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import {
  FileSystemNovelRepository,
  NovelConfigSchema,
  closeAllNovelRepositories,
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

export const ALLOWED_PROJECT_ROOT_ENTRIES = new Set([
  "novel.config.yaml",
  "bible",
  "outlines",
  "chapters",
  "state",
  "summaries",
  "logs",
  "assets",
]);

export const SAFE_ASSET_FILE_REGEX = /^[A-Za-z0-9._-]+\.(?:png|jpg|jpeg|webp|json)$/i;

function resolveRealHostPathWithAncestors(resolvedPath: string, depth = 0): string {
  if (depth > 16) return resolvedPath;
  try {
    if (existsSync(resolvedPath)) {
      return realpathSync(resolvedPath);
    }
  } catch {
    // fall through to ancestor walk
  }
  const suffixParts: string[] = [];
  let cursor = resolvedPath;
  while (true) {
    try {
      const st = lstatSync(cursor);
      if (st.isSymbolicLink()) {
        const linkTarget = readlinkSync(cursor);
        const nextTarget = path.resolve(path.dirname(cursor), linkTarget, ...suffixParts);
        return resolveRealHostPathWithAncestors(nextTarget, depth + 1);
      }
      if (existsSync(cursor)) {
        return path.join(realpathSync(cursor), ...suffixParts);
      }
    } catch {
      // cursor does not exist yet; step up to parent
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    suffixParts.unshift(path.basename(cursor));
    cursor = parent;
  }
  return resolvedPath;
}

function checkSingleResolvedHostPath(resolved: string): string | null {
  const home = path.resolve(os.homedir());
  const homeReal = resolveRealHostPathWithAncestors(home);
  const tmp = path.resolve(os.tmpdir());
  const tmpReal = resolveRealHostPathWithAncestors(tmp);
  const lower = resolved.toLowerCase();

  if (path.dirname(resolved) === resolved) {
    return "禁止使用磁盘根目录作为书库或导入路径";
  }
  if (resolved === home || resolved === homeReal) {
    return "禁止直接使用用户主目录（~）作为书库路径，请选择专门的子文件夹（如 ~/Documents/StoryForgeNovels）";
  }

  // Allow subdirectories inside os.tmpdir() (used by automated tests and staging)
  if (
    resolved === tmp ||
    resolved.startsWith(tmp + path.sep) ||
    resolved === tmpReal ||
    resolved.startsWith(tmpReal + path.sep) ||
    lower.startsWith("/private" + tmp.toLowerCase() + path.sep)
  ) {
    return null;
  }

  const isUnder = (base: string) => {
    const norm = path.resolve(base).toLowerCase();
    return lower === norm || lower.startsWith(norm + path.sep);
  };

  const unixSystemRoots = [
    "/etc",
    "/private/etc",
    "/bin",
    "/sbin",
    "/usr",
    "/system",
    "/library",
    "/applications",
    "/var",
    "/private/var",
    "/proc",
    "/sys",
    "/dev",
  ];
  for (const sysDir of unixSystemRoots) {
    if (lower === sysDir || lower.startsWith(`${sysDir}/`)) {
      return `安全限制：禁止访问系统目录 "${resolved}"`;
    }
  }

  if (
    /^[a-z]:\\(?:windows|program files|program files \(x86\)|programdata)(?:\\|$)/i.test(resolved)
  ) {
    return `安全限制：禁止访问系统目录 "${resolved}"`;
  }

  const sensitiveHomeSubdirs = [
    ".ssh",
    ".gnupg",
    ".aws",
    ".kube",
    ".docker",
    ".config",
    ".local",
    ".npm",
    ".gemini",
    ".cursor",
    ".claude",
    ".codex",
    "Library",
    "AppData",
  ];
  for (const sub of sensitiveHomeSubdirs) {
    if (isUnder(path.join(home, sub)) || isUnder(path.join(homeReal, sub))) {
      return `安全限制：禁止访问敏感配置或密钥目录 "${resolved}"`;
    }
  }
  return null;
}

/**
 * Checks whether a resolved host filesystem path (OR its symlink-resolved realpath) points to
 * an OS root, user home root, or sensitive credential/system directory.
 */
export function checkForbiddenHostDirectory(rawOrResolvedPath: string): string | null {
  const resolved = path.resolve(expandUserPath(rawOrResolvedPath));
  const lexicalErr = checkSingleResolvedHostPath(resolved);
  if (lexicalErr) return lexicalErr;

  const realResolved = resolveRealHostPathWithAncestors(resolved);
  if (realResolved !== resolved) {
    const realErr = checkSingleResolvedHostPath(realResolved);
    if (realErr) return realErr;
  }
  return null;
}

/**
 * Ensures `destDir` is either non-existent, an empty folder, or an authentic Story Forge novel project
 * (containing a regular `novel.config.yaml` file). Prevents writing into, zipping, or deleting unrelated user folders.
 */
export async function assertSafeNovelTargetDir(destDir: string): Promise<void> {
  const st = await fs.lstat(destDir).catch(() => null);
  if (!st) return;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`目标路径 "${path.basename(destDir)}" 不是有效文件夹（拒绝符号链接或普通文件）`);
  }
  const cfgStat = await fs.lstat(path.join(destDir, "novel.config.yaml")).catch(() => null);
  if (cfgStat && !cfgStat.isSymbolicLink() && cfgStat.isFile()) {
    return;
  }
  const entries = await fs.readdir(destDir);
  const meaningful = entries.filter((e) => e !== ".DS_Store" && e !== "Thumbs.db");
  if (meaningful.length > 0) {
    throw new Error(
      `目标目录 "${path.basename(destDir)}" 已存在且包含非墨工坊文件，为保护本地数据安全已拒绝写入或覆盖。`,
    );
  }
}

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
  const forbiddenReason = checkForbiddenHostDirectory(folderPath);
  if (forbiddenReason) {
    throw new Error(forbiddenReason);
  }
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

async function copyDirectoryRecursive(
  srcDir: string,
  destDir: string,
  relDepth = 0,
  topSegment = "",
): Promise<void> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (SKIP_COPY_NAMES.has(entry.name) || entry.name.startsWith("index.sqlite")) continue;
    if (relDepth === 0 && !ALLOWED_PROJECT_ROOT_ENTRIES.has(entry.name)) continue;
    const currentTop = relDepth === 0 ? entry.name : topSegment;
    if (currentTop === "assets" && entry.isFile() && !SAFE_ASSET_FILE_REGEX.test(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryRecursive(srcPath, destPath, relDepth + 1, currentTop);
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
  while (await fileExists(path.join(targetNovelsRootDir, candidate))) {
    candidate = `${normalizeSlug(desiredSlug)}-${suffix}`;
    suffix++;
  }
  return candidate;
}

async function finalizeCopiedProject(
  destDir: string,
  finalSlug: string,
  sanitizeConfig?: (cfg: NovelConfig) => Promise<NovelConfig>,
): Promise<{
  title: string;
  chaptersCount: number;
  totalWords: number;
}> {
  const repo = new FileSystemNovelRepository(destDir);
  try {
    await repo.initStructure();
    let cfg = await repo.readConfig();
    let changed = false;
    if (cfg.slug !== finalSlug) {
      cfg = { ...cfg, slug: finalSlug };
      changed = true;
    }
    if (sanitizeConfig) {
      const sanitized = await sanitizeConfig(cfg);
      if (JSON.stringify(sanitized.providers) !== JSON.stringify(cfg.providers)) {
        cfg = sanitized;
        changed = true;
      }
    }
    if (changed) {
      await repo.writeConfig(cfg);
    }
    await repo.rebuildSearchIndex();

    const summaries = await repo.readChapterSummaries();
    return {
      title: cfg.title,
      chaptersCount: summaries.length,
      totalWords: summaries.reduce((acc, s) => acc + s.wordCount, 0),
    };
  } finally {
    repo.close();
  }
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
  sanitizeImportedConfig?: (cfg: NovelConfig) => Promise<NovelConfig>;
  isSlugBusy?: (slug: string) => boolean;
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

      await assertSafeNovelTargetDir(destDir);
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
          await assertSafeNovelTargetDir(destDir);
        } else if (policy === "overwrite") {
          if (options.isSlugBusy?.(finalSlug)) {
            throw new Error(
              `目标小说 "${finalSlug}" 当前正在运行后台生成或扩容任务，禁止覆盖导入，请先暂停任务`,
            );
          }
          closeAllNovelRepositories(destDir);
          await fs.rm(destDir, { recursive: true, force: true });
        }
      }

      await copyDirectoryRecursive(proj.sourceDir, destDir);
      const summary = await finalizeCopiedProject(destDir, finalSlug, options.sanitizeImportedConfig);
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
    await assertSafeNovelTargetDir(path.join(targetRoot, finalSlug));
    const destExists = await fileExists(path.join(targetRoot, finalSlug, "novel.config.yaml"));
    if (destExists) {
      if (policy === "rename") {
        finalSlug = await pickAvailableSlug(finalSlug, targetRoot);
        await assertSafeNovelTargetDir(path.join(targetRoot, finalSlug));
      } else if (policy === "overwrite") {
        if (options.isSlugBusy?.(finalSlug)) {
          throw new Error(
            `目标小说 "${finalSlug}" 当前正在运行后台生成或扩容任务，禁止覆盖导入，请先暂停任务`,
          );
        }
        const overwriteDir = path.join(targetRoot, finalSlug);
        closeAllNovelRepositories(overwriteDir);
        await fs.rm(overwriteDir, { recursive: true, force: true });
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
    let res: Awaited<ReturnType<typeof importManuscriptToNovel>>;
    try {
      res = await importManuscriptToNovel({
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
    } finally {
      repo.close();
    }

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
  sanitizeImportedConfig?: (cfg: NovelConfig) => Promise<NovelConfig>;
  isSlugBusy?: (slug: string) => boolean;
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
      sanitizeImportedConfig: options.sanitizeImportedConfig,
      isSlugBusy: options.isSlugBusy,
    });
  } finally {
    await fs.rm(tmpStage, { recursive: true, force: true });
  }
}
