import { describe, expect, it } from "vitest";
import { buildEpubBuffer, packZip } from "../src/index.js";

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Pure-TS EPUB 3 exporter", () => {
  it("builds a valid ZIP/EPUB 3 archive with uncompressed mimetype as first entry", () => {
    const buf = buildEpubBuffer({
      title: "雾港测试",
      genre: "都市悬疑",
      premise: "测试电子书导出内容与 XML 转义 < & > \" '",
      slug: "fog-test",
      chapters: [
        {
          chapterNumber: 1,
          volumeNumber: 1,
          volumeTitle: "第一卷",
          title: "三箱轴承",
          body: "第一段正文。\n\n“对话带引号 & 特殊符号 <test>。”",
        },
        {
          chapterNumber: 2,
          volumeNumber: 1,
          volumeTitle: "第一卷",
          title: "凝霜夹层",
          body: "第二章正文内容。",
        },
      ],
    });

    // ZIP local file header signature PK\x03\x04
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
    expect(buf[2]).toBe(0x03);
    expect(buf[3]).toBe(0x04);

    // Compression method at offset 8 must be 0 (stored uncompressed) for mimetype entry
    expect(buf.readUInt16LE(8)).toBe(0);
    // Entry name at offset 30 must be "mimetype" followed immediately by "application/epub+zip"
    expect(buf.subarray(30, 38).toString("ascii")).toBe("mimetype");
    expect(buf.subarray(38, 58).toString("ascii")).toBe("application/epub+zip");

    // Central directory contains all required EPUB 3 paths
    const rawStr = buf.toString("latin1");
    expect(rawStr).toContain("META-INF/container.xml");
    expect(rawStr).toContain("OEBPS/content.opf");
    expect(rawStr).toContain("OEBPS/nav.xhtml");
    expect(rawStr).toContain("OEBPS/toc.ncx");
    expect(rawStr).toContain("OEBPS/ch-001.xhtml");
    expect(rawStr).toContain("OEBPS/ch-002.xhtml");
  });

  it("embeds book cover and chapter illustrations in EPUB 3 and supports reusable packZip", () => {
    const buf = buildEpubBuffer({
      title: "插画书目",
      genre: "奇幻群像",
      premise: "带有封面与章节插画的 EPUB 3 测试。",
      slug: "art-book",
      coverImage: {
        data: SAMPLE_PNG,
        mediaType: "image/png",
        ext: "png",
      },
      chapters: [
        {
          chapterNumber: 1,
          volumeNumber: 1,
          volumeTitle: "第一卷",
          title: "初雨",
          body: "屋檐落雨，灯火未熄。",
          illustration: {
            data: SAMPLE_PNG,
            mediaType: "image/png",
            ext: "png",
            caption: "第一章场景：雨夜旧街",
          },
        },
      ],
    });

    const rawStr = buf.toString("latin1");
    expect(rawStr).toContain("OEBPS/cover.xhtml");
    expect(rawStr).toContain("OEBPS/images/cover.png");
    expect(rawStr).toContain("OEBPS/images/ch-001.png");

    const zipBuf = packZip([
      { name: "hello.txt", data: Buffer.from("story-forge-backup", "utf8") },
      { name: "nested/info.json", data: Buffer.from('{"ok":true}', "utf8") },
    ]);
    expect(zipBuf[0]).toBe(0x50);
    expect(zipBuf[1]).toBe(0x4b);
    expect(zipBuf.toString("latin1")).toContain("hello.txt");
    expect(zipBuf.toString("latin1")).toContain("nested/info.json");
  });
});
