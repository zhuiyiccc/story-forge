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
  role: "outliner" | "writer" | "critic" | "archivist",
): string | null {
  if (ctx.mode === "normal") return null;

  if (ctx.mode === "volume_closing") {
    switch (role) {
      case "outliner":
        return [
          `【卷收官模式激活：第 ${ctx.volumeNumber} 卷倒数第 ${ctx.chaptersRemainingInVolume} 章（卷末第 ${ctx.volumeEndChapter} 章）】`,
          "1. 本章 emotionalBeat 必须为 climax_closure：必须正面安排本卷核心矛盾的当场爆发、交锋与阶段性清算，严禁把核心胜负缩成场外电话/短信转述！",
          "2. 必须优先回收 targetResolveVolume 属于本卷的核心伏笔。",
          "3. 除最多留 1 条指向下一卷核心矛盾的清晰引子外，严禁在卷末散乱抛出多条无关新谜团。",
        ].join("\n");
      case "writer":
        return [
          `【卷收官写作纪律：第 ${ctx.volumeNumber} 卷收官章】`,
          "1. 核心高潮与阶段性胜负必须写实、写正面现场，给读者清晰的情绪释放与爽感，严禁靠他人一通电话轻描淡写带过！",
          "2. 本卷主线冲突要有明确落槌结果，仅留 1 处克制而精准的下卷引子即可。",
        ].join("\n");
      case "critic":
        return [
          `【卷收官特别审校红线】本章是第 ${ctx.volumeNumber} 卷收官章：`,
          "- 若本章将本卷核心反派挫败或核心反转缩成场外电话/旁白转述而缺少正面现场戏，必须判定 pass = false（critical）要求返工写实正面高潮！",
          "- 检查本卷阶段性矛盾是否给出明确胜负交代。",
        ].join("\n");
      case "archivist":
        return `【卷收官归档提示】本章是第 ${ctx.volumeNumber} 卷收官章：请把本卷已揭底/已解决的伏笔果断标为 resolved，最多仅允许记录 1 条引向下一卷的新伏笔。`;
    }
  }

  // book_finale: final volume closing chapter(s)
  const noNewMysteryRule = ctx.openEnding
    ? "若保留开放尾声，最多仅允许 1 处克制余韵，核心主线悬念仍必须彻底收束。"
    : "【闭合结局硬禁令】严禁再埋任何新伏笔、新数字密码、新未解悬念或“续集钩子”！foreshadowingToPlant 必须为空数组 []。";

  switch (role) {
    case "outliner":
      return [
        `【全书终局收官模式激活：最终卷第 ${ctx.volumeNumber} 卷收官（距全书完结剩 ${ctx.chaptersRemainingInVolume} 章）】`,
        "1. 本章 emotionalBeat 必须为 climax_closure，endingType 严禁使用 hook_dialogue！",
        "2. 前半章（Beats 1-3）必须写**正面高潮对峙与彻底清算**：核心真相与底牌当场亮出、主要反派与帮凶正面崩盘伏诛或彻底溃败，让读者把全书积攒的情绪彻底释放出来——**绝对禁止用场外传话一句带过反派败局！**",
        "3. 后半章（Beats 4-5）必须逐一**闭合全书人物命运与主线悬念线**：明确交代主角核心目标/身份与牵挂的最终落点、所有主要反派/内鬼的明确下场、所有重要配角的完整归宿。",
        `4. ${noNewMysteryRule}`,
      ].join("\n");
    case "writer":
      return [
        "【全书终局写作纪律（大结局）】",
        "1. **必须正面写透高潮决战/清算戏**：反派当场被逼入绝境、防线崩塌或落败伏诛的全过程必须有现场画面与交锋张力，严禁只靠他人一句转述带过！",
        "2. **所有核心人物与主线悬念必须落地**：主角的核心目标/牵挂落点、反派与帮凶的明确下场、重要配角的去向必须给读者清晰、解气且有温度的交代。",
        `3. ${noNewMysteryRule}`,
      ].join("\n");
    case "critic":
      return [
        "【全书终局特别审校红线（大结局）】",
        "1. 若核心反派的败局仅通过传话或旁白一句带过而没有正面现场戏，**必须判定 pass = false（critical）**，指令 Writer 补写正面高潮对峙与崩盘现场！",
        "2. 检查主角命运落点、主要反派/帮凶下场、重要配角归宿是否均已明确落地，不可悬空。",
        ctx.openEnding
          ? "3. 允许适度留白余韵，但主线矛盾与核心人物结局必须闭环。"
          : "3. 若章末仍在抛新谜团/新暗码/续集式悬念导致“像没完结”，必须判定 pass = false 或标为严重 bloat/ending 问题要求改回完整闭合收束！",
      ].join("\n");
    case "archivist":
      return ctx.openEnding
        ? "【全书终局归档提示】请将全书已解决的伏笔全部标为 resolved。"
        : "【全书终局归档硬约束】全书已完结，newForeshadowing 必须为空数组 []，并将所有在终局中已揭底/收网的伏笔标记为 resolved。";
  }
}
