import {
  FileSystemNovelRepository,
  countChineseWords,
  createDefaultNovelConfig,
  type NovelConfig,
} from "@story-forge/core";

export interface ParsedDraftChapter {
  title: string;
  body: string;
  wordCount: number;
}

const CHAPTER_HEADING_REGEX =
  /^\s*(?:#{1,3}\s*)?(?:第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章回节卷][\s：:、.—-]*([^\n]*)|#{1,2}\s+([^\n]+))\s*$/;

/**
 * Splits a raw TXT or Markdown manuscript into chapters by Chinese chapter headers
 * ("第1章 xxx" / "## 第一章 xxx") or top-level Markdown headings.
 */
export function splitManuscriptIntoChapters(rawText: string): ParsedDraftChapter[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const chapters: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } | null = null;
  let preambleLines: string[] = [];

  for (const line of lines) {
    const match = line.match(CHAPTER_HEADING_REGEX);
    if (match) {
      if (current) {
        chapters.push(current);
      } else if (preambleLines.join("\n").trim().length >= 80) {
        chapters.push({ title: "序章", lines: preambleLines });
      }
      preambleLines = [];
      const extracted = (match[1] ?? match[2] ?? "").trim();
      const cleanedTitle = extracted || `第${chapters.length + 1}章`;
      current = { title: cleanedTitle, lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  if (current) {
    chapters.push(current);
  }

  const finalized: ParsedDraftChapter[] = [];
  if (chapters.length === 0) {
    finalized.push({
      title: "开篇",
      body: normalized,
      wordCount: countChineseWords(normalized),
    });
    return finalized;
  }

  for (const ch of chapters) {
    const body = ch.lines.join("\n").trim();
    if (!body) continue;
    finalized.push({
      title: ch.title.slice(0, 60),
      body,
      wordCount: countChineseWords(body),
    });
  }

  if (finalized.length === 0) {
    finalized.push({
      title: "开篇",
      body: normalized,
      wordCount: countChineseWords(normalized),
    });
  }

  return finalized;
}

export async function importManuscriptToNovel(options: {
  repo: FileSystemNovelRepository;
  slug: string;
  title: string;
  genre: string;
  premise: string;
  chapters: ParsedDraftChapter[];
  targetTotalChapters: number;
  chaptersPerVolume: number;
  pov: "third_limited" | "first_person";
  maxBudgetUsd: number;
  worldMarkdown?: string;
  styleGuideMarkdown?: string;
  configureConfig?: (base: NovelConfig) => Promise<NovelConfig>;
}): Promise<{ importedChapters: number; totalWords: number }> {
  const { repo, chapters } = options;
  await repo.initStructure();

  const totalChapters = Math.max(options.targetTotalChapters, chapters.length + 10);
  const chaptersPerVolume = Math.max(3, options.chaptersPerVolume);
  const volumeCount = Math.max(1, Math.ceil(totalChapters / chaptersPerVolume));

  let config = createDefaultNovelConfig({
    slug: options.slug,
    title: options.title,
    genre: options.genre,
    premise: options.premise,
    targetTotalChapters: totalChapters,
    chaptersPerVolume,
    pov: options.pov,
    maxBudgetUsd: options.maxBudgetUsd,
  });
  if (options.configureConfig) {
    config = await options.configureConfig(config);
  }
  await repo.writeConfig(config);

  const worldMd =
    options.worldMarkdown?.trim() ||
    `# 《${options.title}》世界观设定（导入续写）\n\n- **题材**：${options.genre}\n- **核心创意**：${options.premise}\n- **说明**：本项目由已有草稿导入（共导入 ${chapters.length} 章），建议在「设定大纲」中补充关键规则、地理与阵营约束，随后即可继续自动创作或使用导演指令续写。`;
  const styleMd =
    options.styleGuideMarkdown?.trim() ||
    `# 《${options.title}》文风规范\n\n- 严格贴合前 ${chapters.length} 章已导入正文的叙事腔调、人物声线与节奏。\n- 零 AI 翻译腔与解释墙，展示动作与潜台词，控制单章字数与章末钩子。`;

  await repo.writeWorldBible(worldMd);
  await repo.writeStyleGuide(styleMd);

  const volumes = Array.from({ length: volumeCount }, (_, idx) => {
    const volNum = idx + 1;
    const start = idx * chaptersPerVolume + 1;
    const end = Math.min(totalChapters, volNum * chaptersPerVolume);
    return {
      volumeNumber: volNum,
      title: `第${volNum}卷`,
      chapterRange: [start, end] as [number, number],
      goal: volNum === 1 ? `承接已导入前 ${chapters.length} 章主线并推进首卷核心冲突` : `推进第${volNum}卷主线升级`,
      climax: `第${volNum}卷关键对峙与局势翻转`,
      keyTurningPoint: `第${volNum}卷核心真相揭露`,
    };
  });

  await repo.writeBookOutline({
    premise: options.premise,
    theme: `${options.genre}核心命运与抉择`,
    protagonistArc: "在既有困境与局势升级中做出关键抉择并承担代价",
    endingAnchor: "所有核心悬念与伏笔回收落定",
    volumes,
  });

  const vol1End = Math.min(totalChapters, chaptersPerVolume);
  const sketches = Array.from({ length: vol1End }, (_, idx) => {
    const num = idx + 1;
    const imported = chapters[idx];
    return {
      chapterNumber: num,
      workingTitle: imported ? imported.title : `第${num}章待续`,
      summary: imported
        ? imported.body.replace(/\s+/g, " ").slice(0, 140)
        : "承接前文未解冲突，推进主线与人物博弈。",
      conflictPattern: imported ? "已导入正文" : "主线推进与反转",
    };
  });

  await repo.writeVolumeOutline({
    volumeNumber: 1,
    title: "第一卷",
    mainConflict: options.premise,
    milestones: [],
    chapterSketches: sketches,
  });

  await repo.writeCharacters([]);
  await repo.writeForeshadowing([]);
  await repo.writeCanonicalFacts([]);
  await repo.writeDirectorNotes([]);
  await repo.writeTimeline({
    currentDay: 1,
    timeOfDay: "日间",
    seasonOrDate: "开篇",
    recentEvents: [],
  });
  await repo.writeChapterSummaries([]);
  await repo.writeVolumeSummaries([]);
  await repo.saveSnapshot(0);

  let totalWords = 0;
  for (let i = 0; i < chapters.length; i++) {
    const chNum = i + 1;
    const ch = chapters[i]!;
    const volNum = Math.floor((chNum - 1) / chaptersPerVolume) + 1;
    await repo.writeChapterText(chNum, ch.title, ch.body);
    const snippet = ch.body.replace(/\s+/g, " ").slice(0, 220);
    await repo.appendChapterSummary({
      chapterNumber: chNum,
      volumeNumber: volNum,
      title: ch.title,
      wordCount: ch.wordCount,
      openingType: "detail",
      endingType: "reveal",
      emotionalBeat: "buildup",
      conflictPattern: "已导入草稿",
      summary: snippet,
      keyEvents: [`导入第 ${chNum} 章《${ch.title}》`],
      unresolvedThreads: [],
    });
    totalWords += ch.wordCount;
  }

  await repo.saveSnapshot(chapters.length);
  await repo.writeRunState({
    currentChapter: chapters.length + 1,
    currentStage: "OUTLINE",
    completedChapters: chapters.length,
    rewriteAttempt: 0,
    usage: {
      totalPromptTokens: 0,
      totalCacheHitTokens: 0,
      totalCompletionTokens: 0,
      estimatedCostUsd: 0,
    },
    updatedAt: new Date().toISOString(),
  });
  await repo.rebuildSearchIndex();

  return { importedChapters: chapters.length, totalWords };
}
