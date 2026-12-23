import type {
  ChapterListItem,
  ChatContextRef,
  ChatMode,
  MemoryPayload,
} from "../../../types";

export interface SlashCardEntry {
  id: string;
  commandText: string;
  title: string;
  badge: string;
  status: "ok" | "error";
  body: string;
  continuationText?: string;
  appended?: boolean;
  createdAt: string;
}

export interface MentionCandidate {
  key: string;
  group: string;
  label: string;
  sublabel?: string;
  ref: ChatContextRef;
}

export interface StreamingToolState {
  id: string;
  name: string;
  argumentsSummary: string;
  done: boolean;
  ok?: boolean;
  resultSummary?: string;
  durationMs?: number;
}

export const MODE_META: Array<{ id: ChatMode; label: string; desc: string }> = [
  { id: "ask", label: "Ask", desc: "只读查书与讨论剧情" },
  { id: "edit", label: "Edit", desc: "生成正文/设定修改提案（Diff 审批）" },
  { id: "agent", label: "Agent", desc: "全书联动查证 + 跨文件修改提案" },
];

export function formatContextRefLabel(ref: ChatContextRef): string {
  switch (ref.kind) {
    case "chapter":
      return `@第${ref.chapterNumber}章${ref.label ? ` ${ref.label}` : ""}`;
    case "selection":
      return `@第${ref.chapterNumber}章 P${ref.paragraphStart + 1}${ref.paragraphEnd > ref.paragraphStart ? `-P${ref.paragraphEnd + 1}` : ""}选区`;
    case "character":
      return `@角色:${ref.name}`;
    case "faction":
      return `@势力:${ref.name}`;
    case "fact":
      return `@硬事实:${ref.label ?? ref.factId}`;
    case "foreshadowing":
      return `@伏笔:${ref.label ?? ref.foreshadowingId}`;
    case "outline":
      return ref.scope === "book"
        ? "@全书总纲"
        : ref.scope === "volume"
          ? `@第${ref.volumeNumber ?? 1}卷纲`
          : `@第${ref.chapterNumber ?? 1}章细纲`;
    case "file":
      return ref.fileKey === "world_bible" ? "@世界观(world.md)" : "@文风手册";
  }
}

export function contextRefKey(ref: ChatContextRef): string {
  switch (ref.kind) {
    case "chapter":
      return `ch:${ref.chapterNumber}`;
    case "selection":
      return `sel:${ref.chapterNumber}:${ref.paragraphStart}:${ref.paragraphEnd}:${ref.text.slice(0, 16)}`;
    case "character":
      return `char:${ref.characterId}`;
    case "faction":
      return `fac:${ref.factionId}`;
    case "fact":
      return `fact:${ref.factId}`;
    case "foreshadowing":
      return `fs:${ref.foreshadowingId}`;
    case "outline":
      return `out:${ref.scope}:${ref.volumeNumber ?? 0}:${ref.chapterNumber ?? 0}`;
    case "file":
      return `file:${ref.fileKey}`;
  }
}

export function buildMentionCandidates(params: {
  chapters: ChapterListItem[];
  activeChapterNumber: number;
  memoryData: MemoryPayload | null;
  query: string;
}): MentionCandidate[] {
  const { chapters, activeChapterNumber, memoryData, query } = params;
  const items: MentionCandidate[] = [
    {
      key: "file:world_bible",
      group: "项目设定",
      label: "世界观设定 (world.md)",
      ref: { kind: "file", fileKey: "world_bible", label: "世界观设定" },
    },
    {
      key: "file:style_guide",
      group: "项目设定",
      label: "文风手册 (style-guide.md)",
      ref: { kind: "file", fileKey: "style_guide", label: "文风手册" },
    },
    {
      key: "out:book",
      group: "大纲细纲",
      label: "全书总纲",
      ref: { kind: "outline", scope: "book", label: "全书总纲" },
    },
    {
      key: `out:ch:${activeChapterNumber}`,
      group: "大纲细纲",
      label: `第 ${activeChapterNumber} 章细纲`,
      ref: {
        kind: "outline",
        scope: "chapter",
        chapterNumber: activeChapterNumber,
        label: `第${activeChapterNumber}章细纲`,
      },
    },
  ];

  for (const ch of chapters) {
    items.push({
      key: `ch:${ch.chapterNumber}`,
      group: "章节正文",
      label: `第${ch.chapterNumber}章 ${ch.title}`,
      sublabel: `${ch.wordCount}字`,
      ref: { kind: "chapter", chapterNumber: ch.chapterNumber, label: ch.title },
    });
  }

  if (memoryData) {
    for (const c of memoryData.characters.slice(0, 40)) {
      items.push({
        key: `char:${c.id}`,
        group: "人物档案",
        label: c.name,
        sublabel: `${c.role} · ${c.status}`,
        ref: { kind: "character", characterId: c.id, name: c.name },
      });
    }
    for (const f of (memoryData.worldLedger?.factions ?? []).slice(0, 20)) {
      items.push({
        key: `fac:${f.id}`,
        group: "势力格局",
        label: f.name,
        sublabel: f.stance,
        ref: { kind: "faction", factionId: f.id, name: f.name },
      });
    }
    for (const fsItem of memoryData.foreshadowing
      .filter((f) => f.status !== "resolved")
      .slice(0, 20)) {
      items.push({
        key: `fs:${fsItem.id}`,
        group: "未回收伏笔",
        label: fsItem.summary.slice(0, 28),
        sublabel: `第${fsItem.plantedChapter}章埋设`,
        ref: {
          kind: "foreshadowing",
          foreshadowingId: fsItem.id,
          label: fsItem.summary.slice(0, 18),
        },
      });
    }
    for (const fact of (memoryData.canonicalFacts ?? [])
      .filter((f) => f.status === "active")
      .slice(0, 20)) {
      items.push({
        key: `fact:${fact.id}`,
        group: "硬事实",
        label: fact.fact.slice(0, 28),
        sublabel: fact.category,
        ref: { kind: "fact", factId: fact.id, label: fact.fact.slice(0, 18) },
      });
    }
  }

  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, 18);
  return items
    .filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q) ||
        (it.sublabel?.toLowerCase().includes(q) ?? false),
    )
    .slice(0, 14);
}
