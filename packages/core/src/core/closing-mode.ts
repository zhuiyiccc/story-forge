import type { BookOutline, NovelConfig } from "../schemas/index.js";

export interface VolumeClosingContext {
  mode: "normal" | "volume_closing" | "book_finale";
  volumeNumber: number;
  volumeEndChapter: number;
  chaptersRemainingInVolume: number;
  isFinalVolume: boolean;
  openEnding: boolean;
}

export function resolveVolumeClosingContext(input: {
  config: NovelConfig;
  bookOutline: BookOutline;
  chapterNumber: number;
  volumeNumber: number;
}): VolumeClosingContext {
  const volMeta = input.bookOutline.volumes.find(
    (v) => v.volumeNumber === input.volumeNumber,
  );
  const fallbackEnd = Math.min(
    input.config.targetTotalChapters,
    input.volumeNumber * input.config.chaptersPerVolume,
  );
  const volumeEndChapter =
    volMeta && volMeta.chapterRange[1] >= input.chapterNumber
      ? Math.min(input.config.targetTotalChapters, volMeta.chapterRange[1])
      : fallbackEnd;
  const chaptersRemainingInVolume = Math.max(1, volumeEndChapter - input.chapterNumber + 1);
  const isFinalVolume =
    input.config.serialMode !== "ongoing" &&
    volumeEndChapter >= input.config.targetTotalChapters;

  let mode: VolumeClosingContext["mode"] = "normal";
  if (chaptersRemainingInVolume <= input.config.volumeClosingWindow) {
    mode = isFinalVolume ? "book_finale" : "volume_closing";
  }

  return {
    mode,
    volumeNumber: input.volumeNumber,
    volumeEndChapter,
    chaptersRemainingInVolume,
    isFinalVolume,
    openEnding: input.config.openEnding,
  };
}

export function formatClosingModeDirective(
  ctx: VolumeClosingContext,
  role: "writer" | "archivist",
): string | null {
  if (ctx.mode === "normal") return null;

  if (ctx.mode === "volume_closing") {
    switch (role) {
      case "writer":
        return [
          `【卷收官写作纪律：第 ${ctx.volumeNumber} 卷收官章】`,
          "1. 核心高潮与阶段性胜负必须写实、写正面现场，给读者清晰的情绪释放与满足感，严禁靠他人一句传话轻描淡写带过！",
          "2. 本卷主线冲突要有明确落槌结果，仅留 1 处克制而精准的下卷引子即可。",
        ].join("\n");
      case "archivist":
        return `【卷收官归档提示】本章是第 ${ctx.volumeNumber} 卷收官章：请把本卷已揭底/已解决的伏笔果断标为 resolved，最多仅允许记录 1 条引向下一卷的新伏笔。`;
    }
  }

  // book_finale: final volume closing chapter(s)
  const noNewMysteryRule = ctx.openEnding
    ? "若保留开放尾声，最多仅允许 1 处克制余韵，核心主线悬念仍必须彻底收束。"
    : "【闭合结局硬禁令】严禁再埋任何新伏笔、新悬念暗号或“续集钩子”！foreshadowingToPlant 必须为空数组 []。";

  switch (role) {
    case "writer":
      return [
        "【全书终局写作纪律（大结局）】",
        "1. **必须正面写透高潮决战/落幕戏**：核心矛盾正面解决、主要对手防线崩塌或彻底出局的全过程必须有现场画面与情感张力，严禁只靠他人一句转述带过！",
        "2. **所有核心人物与主线悬念必须落地**：主角的核心目标/牵挂落点、主要对手的明确结局、重要配角的去向必须给读者清晰且有温度的交代。",
        `3. ${noNewMysteryRule}`,
      ].join("\n");
    case "archivist":
      return ctx.openEnding
        ? "【全书终局归档提示】请将全书已解决的伏笔全部标为 resolved。"
        : "【全书终局归档硬约束】全书已完结，newForeshadowing 必须为空数组 []，并将所有在终局中已揭底/收网的伏笔标记为 resolved。";
  }
}
