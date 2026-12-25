import { packZip, packZipAsync, type ZipEntry } from "./epub.js";
import { countChineseWords, splitParagraphs } from "../quality/text-utils.js";

export interface DocxChapterInput {
  chapterNumber: number;
  volumeNumber: number;
  volumeTitle?: string;
  title: string;
  body: string;
}

export interface BuildDocxInput {
  title: string;
  author?: string;
  genre: string;
  premise: string;
  chapters: DocxChapterInput[];
}

export interface BuildWebNovelSubmissionInput {
  title: string;
  genre: string;
  premise: string;
  chapters: DocxChapterInput[];
}

/**
 * Strips XML 1.0 illegal control characters and escapes XML special chars.
 */
function escapeXml(raw: string): string {
  // Remove invalid XML 1.0 control characters (keep \t, \n, \r)
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function paragraphXml(text: string, options?: { style?: string; pageBreakBefore?: boolean; center?: boolean; noIndent?: boolean }): string {
  const pPrParts: string[] = [];
  if (options?.style) {
    pPrParts.push(`<w:pStyle w:val="${escapeXml(options.style)}"/>`);
  }
  if (options?.pageBreakBefore) {
    pPrParts.push("<w:pageBreakBefore/>");
  }
  if (options?.center) {
    pPrParts.push('<w:jc w:val="center"/>');
  }
  if (options?.noIndent) {
    pPrParts.push('<w:ind w:firstLine="0" w:firstLineChars="0"/>');
  }
  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";
  return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

/**
 * Generates a standards-compliant OOXML Word (.docx) manuscript buffer with
 * Chinese editorial typography (Songti/SimSun, 2-char first-line indent,
 * cover/synopsis page, volume dividers, and Heading 2 chapter breaks).
 */
function prepareDocxEntries(input: BuildDocxInput): ZipEntry[] {
  const author = input.author?.trim() || "Story Forge · 墨工坊";
  const nowIso = new Date().toISOString();
  const totalWords = input.chapters.reduce((sum, ch) => sum + countChineseWords(ch.body), 0);

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const corePropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(input.title)}</dc:title>
  <dc:subject>${escapeXml(input.genre)}</dc:subject>
  <dc:creator>${escapeXml(author)}</dc:creator>
  <dc:description>${escapeXml(input.premise)}</dc:description>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const appPropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Story Forge</Application>
</Properties>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="SimSun" w:cs="SimSun"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
        <w:lang w:val="en-US" w:eastAsia="zh-CN"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="120" w:line="360" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr>
      <w:ind w:firstLineChars="200" w:firstLine="440"/>
      <w:spacing w:after="140" w:line="380" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BookTitle">
    <w:name w:val="Book Title"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:jc w:val="center"/>
      <w:ind w:firstLine="0" w:firstLineChars="0"/>
      <w:spacing w:before="1440" w:after="240"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="48"/>
      <w:szCs w:val="48"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:jc w:val="center"/>
      <w:ind w:firstLine="0" w:firstLineChars="0"/>
      <w:spacing w:before="480" w:after="240"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="32"/>
      <w:szCs w:val="32"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:ind w:firstLine="0" w:firstLineChars="0"/>
      <w:spacing w:before="320" w:after="200"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="28"/>
      <w:szCs w:val="28"/>
    </w:rPr>
  </w:style>
</w:styles>`;

  const bodyParts: string[] = [];

  // Title / synopsis front page
  bodyParts.push(paragraphXml(`《${input.title}》`, { style: "BookTitle" }));
  bodyParts.push(
    paragraphXml(
      `${input.genre} · 共 ${input.chapters.length} 章 · 约 ${totalWords.toLocaleString("zh-CN")} 字`,
      { center: true, noIndent: true },
    ),
  );
  bodyParts.push(paragraphXml(`作者：${author}`, { center: true, noIndent: true }));
  if (input.premise.trim()) {
    bodyParts.push(paragraphXml("作品简介", { style: "Heading2" }));
    for (const p of splitParagraphs(input.premise)) {
      bodyParts.push(paragraphXml(p));
    }
  }

  let lastVolume = -1;
  for (let i = 0; i < input.chapters.length; i++) {
    const ch = input.chapters[i]!;
    const startsNewVolume = ch.volumeNumber !== lastVolume;
    if (startsNewVolume) {
      lastVolume = ch.volumeNumber;
      const volHeading = ch.volumeTitle
        ? `第${ch.volumeNumber}卷  ${ch.volumeTitle}`
        : `第${ch.volumeNumber}卷`;
      bodyParts.push(
        paragraphXml(volHeading, {
          style: "Heading1",
          pageBreakBefore: true,
        }),
      );
    }

    bodyParts.push(
      paragraphXml(`第${ch.chapterNumber}章  ${ch.title}`, {
        style: "Heading2",
        pageBreakBefore: !startsNewVolume,
      }),
    );

    const paragraphs = splitParagraphs(ch.body);
    for (const para of paragraphs) {
      const cleaned = para
        .replace(/^#{1,6}\s+/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .trim();
      if (cleaned) {
        bodyParts.push(paragraphXml(cleaned));
      }
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRelsXml, "utf8") },
    { name: "docProps/core.xml", data: Buffer.from(corePropsXml, "utf8") },
    { name: "docProps/app.xml", data: Buffer.from(appPropsXml, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(docRelsXml, "utf8") },
    { name: "word/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") },
  ];

  return entries;
}

export function buildDocxBuffer(input: BuildDocxInput): Buffer {
  return packZip(prepareDocxEntries(input));
}

export async function buildDocxBufferAsync(input: BuildDocxInput): Promise<Buffer> {
  return packZipAsync(prepareDocxEntries(input));
}

/**
 * Normalizes a paragraph into Chinese web-novel platform submission style
 * (起点 / 番茄 / 晋江): strips Markdown symbols, converts straight quotes into
 * paired Chinese quotes, normalizes ellipsis, and prefixes 2 full-width spaces.
 */
function formatWebNovelParagraph(raw: string): string {
  let s = raw
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\.{3,}/g, "……")
    .replace(/——+/g, "——")
    .trim();

  // Pair straight double quotes into Chinese curly quotes “...”
  let openDouble = true;
  s = s.replace(/"/g, () => {
    const ch = openDouble ? "“" : "”";
    openDouble = !openDouble;
    return ch;
  });

  // Remove any existing leading whitespace and apply standard 2 full-width spaces
  s = s.replace(/^[\s\u3000]+/, "");
  return `　　${s}`;
}

export function buildWebNovelSubmissionText(input: BuildWebNovelSubmissionInput): string {
  const totalWords = input.chapters.reduce((sum, ch) => sum + countChineseWords(ch.body), 0);
  const blocks: string[] = [
    `书名：《${input.title}》`,
    `题材：${input.genre}｜章节：共 ${input.chapters.length} 章｜字数：约 ${totalWords.toLocaleString("zh-CN")} 字`,
    input.premise.trim() ? `简介：${input.premise.trim()}` : "",
    "========================================",
  ].filter(Boolean);

  let lastVolume = -1;
  for (const ch of input.chapters) {
    if (ch.volumeNumber !== lastVolume) {
      lastVolume = ch.volumeNumber;
      const volLine = ch.volumeTitle
        ? `【第${ch.volumeNumber}卷 ${ch.volumeTitle}】`
        : `【第${ch.volumeNumber}卷】`;
      blocks.push(`\n${volLine}`);
    }
    const paras = splitParagraphs(ch.body).map(formatWebNovelParagraph);
    blocks.push(`\n第${ch.chapterNumber}章 ${ch.title}\n\n${paras.join("\n\n")}`);
  }

  return `${blocks.join("\n")}\n`;
}
