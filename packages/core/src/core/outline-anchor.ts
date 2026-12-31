import type { BookOutline } from "../schemas/index.js";

/**
 * Where the book is going and how much room is left. Every step that shapes a chapter reads the same
 * block, so choosing step by step still lands on the planned ending.
 */
export function formatOutlineAnchor(outline: BookOutline, volumeNumber: number, chapterNumber: number): string {
  const volumes = outline.volumes.filter((v) => v.volumeNumber >= volumeNumber).slice(0, 3);
  const current = volumes.find((v) => v.volumeNumber === volumeNumber);
  const place = (() => {
    if (!current) return "";
    const [from, to] = current.chapterRange;
    const left = to - chapterNumber;
    if (left < 0) return "";
    return left === 0
      ? `现在是第 ${chapterNumber} 章，也是本卷最后一章：本卷目标必须在这一章见分晓。`
      : `现在是第 ${chapterNumber} 章，本卷第 ${Math.max(1, chapterNumber - from + 1)} 章（共 ${to - from + 1} 章），还剩 ${left} 章走到本卷高潮。`;
  })();
  return [
    `全书：${outline.premise}`,
    `主角这条线：${outline.protagonistArc}`,
    `结局：${outline.endingAnchor}`,
    ...volumes.map(
      (v) =>
        `${v.volumeNumber === volumeNumber ? "本卷" : "以后"}·第${v.volumeNumber}卷（${v.chapterRange[0]}–${v.chapterRange[1]}章）《${v.title}》：${v.goal}；高潮：${v.climax}；转折：${v.keyTurningPoint}`,
    ),
    ...(place ? [place] : []),
  ].join("\n");
}
