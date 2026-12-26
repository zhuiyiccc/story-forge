import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  buildDocxBuffer,
  buildWebNovelSubmissionText,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

/**
 * Minimal local-file-header ZIP reader for asserting decompressed OOXML entries.
 */
function readZipEntries(buf: Buffer): Record<string, string> {
  const entries: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const rawData = buf.subarray(dataStart, dataStart + compressedSize);
    const content = method === 8 ? inflateRawSync(rawData) : rawData;
    entries[name] = content.toString("utf8");
    offset = dataStart + compressedSize;
  }
  return entries;
}

describe("DOCX & Web-Novel Submission Export", () => {
  it("builds a valid OOXML .docx ZIP archive with escaped XML and clean chapter content", () => {
    const buf = buildDocxBuffer({
      title: "雾港 & 潮声",
      author: "墨工坊作者",
      genre: "都市悬疑",
      premise: "在<浓雾>与潮汐之间寻找失踪船队。",
      chapters: [
        {
          chapterNumber: 1,
          volumeNumber: 1,
          volumeTitle: "雾锁三号泊位",
          title: "三号泊位",
          body: "暴雨砸在铁皮棚上。\n\n**林彻**翻开单据：“货单少了两页。”",
        },
        {
          chapterNumber: 2,
          volumeNumber: 1,
          volumeTitle: "雾锁三号泊位",
          title: "夜航回执",
          body: "吊机在风里发出沉闷的摩擦声。",
        },
      ],
    });

    expect(buf[0]).toBe(0x50); // P
    expect(buf[1]).toBe(0x4b); // K

    const files = readZipEntries(buf);
    expect(files["[Content_Types].xml"]).toContain("wordprocessingml.document.main+xml");
    expect(files["_rels/.rels"]).toContain("word/document.xml");
    expect(files["word/styles.xml"]).toContain("SimSun");
    expect(files["docProps/core.xml"]).toContain("雾港 &amp; 潮声");

    const docXml = files["word/document.xml"] ?? "";
    expect(docXml).toContain("雾港 &amp; 潮声");
    expect(docXml).toContain("在&lt;浓雾&gt;与潮汐之间寻找失踪船队。");
    expect(docXml).toContain("第1卷  雾锁三号泊位");
    expect(docXml).toContain("第1章  三号泊位");
    expect(docXml).toContain("林彻翻开单据：“货单少了两页。”");
    expect(docXml).not.toContain("**林彻**");
  });

  it("formats webnovel submission text with Chinese indentation, paired quotes, and clean Markdown", () => {
    const txt = buildWebNovelSubmissionText({
      title: "星港长夜",
      genre: "硬科幻",
      premise: "轨道电梯停摆七十二小时。",
      chapters: [
        {
          chapterNumber: 1,
          volumeNumber: 1,
          volumeTitle: "低轨风暴",
          title: "失压警报",
          body: '  **警报灯**在走廊尽头闪烁。\n\n"舱门锁死了！"陈岚拍下应急阀。',
        },
      ],
    });

    expect(txt).toContain("《星港长夜》");
    expect(txt).toContain("【第1卷 低轨风暴】");
    expect(txt).toContain("第1章 失压警报");
    expect(txt).toContain("　　警报灯在走廊尽头闪烁。");
    expect(txt).toContain("　　“舱门锁死了！”陈岚拍下应急阀。");
    expect(txt).not.toContain("**");
  });

  it("exports docx and webnovel directly from FileSystemNovelRepository", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-docx-repo-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);
    await repo.initStructure();

    const cfg = createDefaultNovelConfig({
      slug: "docx-harbor",
      title: "冷潮档案",
      genre: "悬疑",
      premise: "追查失踪冷藏货轮。",
      targetTotalChapters: 6,
      chaptersPerVolume: 6,
      baseURL: "https://api.deepseek.com",
      fastModel: "deepseek-chat",
      proModel: "deepseek-reasoner",
      maxBudgetUsd: 5,
    });
    await repo.writeConfig(cfg);
    await repo.writeChapterText(1, "启航前夜", "海雾很浓。\n\n“起锚吧。”船长说。");

    const docxBuf = await repo.exportDocx();
    expect(docxBuf[0]).toBe(0x50);
    expect(docxBuf[1]).toBe(0x4b);
    const files = readZipEntries(docxBuf);
    expect(files["word/document.xml"]).toContain("冷潮档案");
    expect(files["word/document.xml"]).toContain("启航前夜");

    const webnovelTxt = await repo.exportManuscript("webnovel");
    expect(webnovelTxt).toContain("《冷潮档案》");
    expect(webnovelTxt).toContain("第1章 启航前夜");
    expect(webnovelTxt).toContain("　　海雾很浓。");
  });
});
