import { describe, expect, it } from "vitest";
import { buildEpubBuffer } from "../src/index.js";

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
});
