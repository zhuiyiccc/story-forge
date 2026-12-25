import { promisify } from "node:util";
import zlib from "node:zlib";

const deflateRawAsync = promisify(zlib.deflateRaw);
const MAX_ZIP_ENTRIES = 65535;

export interface EpubImageAsset {
  data: Buffer;
  mediaType: string;
  ext: string;
  caption?: string;
}

export interface EpubChapterInput {
  chapterNumber: number;
  volumeNumber: number;
  volumeTitle?: string;
  title: string;
  body: string;
  illustration?: EpubImageAsset;
}

export interface BuildEpubInput {
  title: string;
  author?: string;
  genre: string;
  premise: string;
  slug: string;
  chapters: EpubChapterInput[];
  coverImage?: EpubImageAsset;
  language?: string;
}

export interface ZipEntry {
  name: string;
  data: Buffer;
  storeOnly?: boolean; // EPUB spec requires "mimetype" to be stored uncompressed first
}

// Standard IEEE 802.3 CRC32 table for pure-Node ZIP packaging (zero external binary deps)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface CompressedZipEntry {
  name: string;
  uncompressed: Buffer;
  compressed: Buffer;
  crc: number;
  method: number;
}

function assembleZipBuffer(prepared: CompressedZipEntry[]): Buffer {
  if (prepared.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive entry count (${prepared.length}) exceeds standard 16-bit central directory limit (${MAX_ZIP_ENTRIES}).`,
    );
  }
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  // Valid MS-DOS epoch date: 1980-01-01 -> ((0 << 9) | (1 << 5) | 1) = 0x0021
  const DOS_DEFAULT_TIME = 0x0000;
  const DOS_DEFAULT_DATE = 0x0021;

  for (const entry of prepared) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const { uncompressed, compressed, crc, method } = entry;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DOS_DEFAULT_TIME, 10); // mod time
    localHeader.writeUInt16LE(DOS_DEFAULT_DATE, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DOS_DEFAULT_TIME, 12);
    centralHeader.writeUInt16LE(DOS_DEFAULT_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(prepared.length, 8);
  eocd.writeUInt16LE(prepared.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export function packZip(entries: ZipEntry[]): Buffer {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive entry count (${entries.length}) exceeds standard 16-bit central directory limit (${MAX_ZIP_ENTRIES}).`,
    );
  }
  const prepared: CompressedZipEntry[] = entries.map((entry) => {
    const uncompressed = entry.data;
    const crc = crc32(uncompressed);
    const compressed = entry.storeOnly ? uncompressed : zlib.deflateRawSync(uncompressed);
    return {
      name: entry.name,
      uncompressed,
      compressed,
      crc,
      method: entry.storeOnly ? 0 : 8,
    };
  });
  return assembleZipBuffer(prepared);
}

/**
 * Non-blocking async ZIP packer that offloads deflate compression onto libuv's threadpool
 * with bounded concurrency so 500–2,000 chapter EPUB / DOCX / backup downloads never freeze SSE streams.
 */
export async function packZipAsync(entries: ZipEntry[], concurrency = 8): Promise<Buffer> {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive entry count (${entries.length}) exceeds standard 16-bit central directory limit (${MAX_ZIP_ENTRIES}).`,
    );
  }
  const prepared = new Array<CompressedZipEntry>(entries.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, entries.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= entries.length) break;
      const entry = entries[idx]!;
      const uncompressed = entry.data;
      const crc = crc32(uncompressed);
      const compressed = entry.storeOnly
        ? uncompressed
        : Buffer.from(await deflateRawAsync(uncompressed));
      prepared[idx] = {
        name: entry.name,
        uncompressed,
        compressed,
        crc,
        method: entry.storeOnly ? 0 : 8,
      };
    }
  });
  await Promise.all(workers);
  return assembleZipBuffer(prepared);
}

// Strip XML 1.0 illegal control characters (0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F, U+FFFE, U+FFFF)
const XML_INVALID_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

function stripInvalidXmlChars(str: string): string {
  return str.replace(XML_INVALID_CHARS_REGEX, "");
}

function escapeXml(str: string): string {
  return stripInvalidXmlChars(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeImageExt(ext: string): string {
  const clean = ext.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return clean || "png";
}

function renderChapterXhtml(ch: EpubChapterInput, imageHref?: string, safeLang = "zh-CN"): string {
  const heading = `第${ch.chapterNumber}章 ${ch.title}`;
  const paragraphs = stripInvalidXmlChars(ch.body)
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `    <p>${escapeXml(p)}</p>`)
    .join("\n");

  const volBanner = ch.volumeTitle
    ? `  <p class="vol-tag">第${ch.volumeNumber}卷 · ${escapeXml(ch.volumeTitle)}</p>\n`
    : "";

  const illustrationBlock = imageHref
    ? `  <figure class="scene-figure">\n    <img src="${escapeXml(imageHref)}" alt="${escapeXml(ch.title)}" />\n${
        ch.illustration?.caption
          ? `    <figcaption>${escapeXml(ch.illustration.caption)}</figcaption>\n`
          : ""
      }  </figure>\n`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}" lang="${safeLang}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeXml(heading)}</title>
  <link rel="stylesheet" type="text/css" href="style.css" />
</head>
<body>
${volBanner}  <h1>${escapeXml(heading)}</h1>
${illustrationBlock}${paragraphs}
</body>
</html>
`;
}

function prepareEpubEntries(input: BuildEpubInput): ZipEntry[] {
  const lang = escapeXml((input.language ?? "zh-CN").trim() || "zh-CN");
  const author = input.author ?? "Story Forge 墨工坊";
  const bookId = `urn:story-forge:${input.slug}`;
  const modifiedIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");

  const styleCss = `body {
  font-family: "Songti SC", "STSong", "Noto Serif CJK SC", "PingFang SC", serif;
  line-height: 1.85;
  margin: 1.2em 1em;
  color: #1c1917;
}
h1 {
  font-size: 1.45em;
  font-weight: 700;
  margin: 0.4em 0 1.2em;
  padding-bottom: 0.4em;
  border-bottom: 1px solid #d6d3d1;
}
.vol-tag {
  font-size: 0.8em;
  color: #78716c;
  text-indent: 0;
  margin: 0 0 0.3em;
}
p {
  text-indent: 2em;
  margin: 0 0 0.85em;
  text-align: justify;
}
.title-page {
  text-align: center;
  margin-top: 22%;
}
.title-page h1 {
  font-size: 2em;
  border-bottom: none;
}
.title-page .meta {
  text-indent: 0;
  text-align: center;
  color: #57534e;
  font-size: 0.95em;
}
.title-page .premise {
  text-indent: 0;
  margin-top: 2em;
  padding: 1em;
  background: #f5f5f4;
  border-radius: 6px;
  font-size: 0.92em;
  color: #44403c;
}
.cover-page {
  text-align: center;
  margin: 0;
  padding: 0;
}
.cover-page img {
  max-width: 100%;
  max-height: 92vh;
  object-fit: contain;
}
.scene-figure {
  margin: 1em 0 1.5em;
  text-align: center;
}
.scene-figure img {
  max-width: 100%;
  border-radius: 6px;
}
.scene-figure figcaption {
  margin-top: 0.4em;
  font-size: 0.82em;
  color: #78716c;
  text-indent: 0;
}
`;

  const titleXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeXml(input.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css" />
</head>
<body>
  <div class="title-page">
    <h1>${escapeXml(input.title)}</h1>
    <p class="meta">${escapeXml(input.genre)} · 共 ${input.chapters.length} 章</p>
    <p class="meta">创作引擎：${escapeXml(author)}</p>
    <p class="premise">${escapeXml(input.premise)}</p>
  </div>
</body>
</html>
`;

  const navItems = input.chapters
    .map((ch) => {
      const file = `ch-${String(ch.chapterNumber).padStart(3, "0")}.xhtml`;
      return `      <li><a href="${file}">第${ch.chapterNumber}章 ${escapeXml(ch.title)}</a></li>`;
    })
    .join("\n");

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <title>目录</title>
  <link rel="stylesheet" type="text/css" href="style.css" />
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      <li><a href="title.xhtml">扉页</a></li>
${navItems}
    </ol>
  </nav>
</body>
</html>
`;

  const ncxPoints = input.chapters
    .map((ch, idx) => {
      const file = `ch-${String(ch.chapterNumber).padStart(3, "0")}.xhtml`;
      const order = idx + 2;
      return `    <navPoint id="navPoint-${order}" playOrder="${order}">
      <navLabel><text>第${ch.chapterNumber}章 ${escapeXml(ch.title)}</text></navLabel>
      <content src="${file}" />
    </navPoint>`;
    })
    .join("\n");

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookId)}" />
    <meta name="dtb:depth" content="1" />
    <meta name="dtb:totalPageCount" content="0" />
    <meta name="dtb:maxPageNumber" content="0" />
  </head>
  <docTitle><text>${escapeXml(input.title)}</text></docTitle>
  <navMap>
    <navPoint id="navPoint-1" playOrder="1">
      <navLabel><text>扉页</text></navLabel>
      <content src="title.xhtml" />
    </navPoint>
${ncxPoints}
  </navMap>
</ncx>
`;

  const extraManifestLines: string[] = [];
  const imageEntries: ZipEntry[] = [];
  let coverXhtml: string | null = null;
  let coverMetaTag = "";
  let coverSpineLine = "";

  if (input.coverImage) {
    const coverExt = sanitizeImageExt(input.coverImage.ext);
    const coverFile = `images/cover.${coverExt}`;
    extraManifestLines.push(
      `    <item id="cover-image" href="${coverFile}" media-type="${escapeXml(input.coverImage.mediaType)}" properties="cover-image" />`,
      `    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml" />`,
    );
    coverMetaTag = `\n    <meta name="cover" content="cover-image" />`;
    coverSpineLine = `\n    <itemref idref="cover-page" />`;
    imageEntries.push({ name: `OEBPS/${coverFile}`, data: input.coverImage.data });
    coverXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <title>封面 - ${escapeXml(input.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css" />
</head>
<body class="cover-page">
  <img src="${coverFile}" alt="${escapeXml(input.title)}" />
</body>
</html>
`;
  }

  const chapterImageHrefByNum = new Map<number, string>();
  for (const ch of input.chapters) {
    if (!ch.illustration) continue;
    const pad = String(ch.chapterNumber).padStart(3, "0");
    const illustExt = sanitizeImageExt(ch.illustration.ext);
    const imgHref = `images/ch-${pad}.${illustExt}`;
    chapterImageHrefByNum.set(ch.chapterNumber, imgHref);
    extraManifestLines.push(
      `    <item id="img-ch${pad}" href="${imgHref}" media-type="${escapeXml(ch.illustration.mediaType)}" />`,
    );
    imageEntries.push({ name: `OEBPS/${imgHref}`, data: ch.illustration.data });
  }

  const manifestItems = [
    ...input.chapters.map((ch) => {
      const id = `ch${String(ch.chapterNumber).padStart(3, "0")}`;
      const href = `ch-${String(ch.chapterNumber).padStart(3, "0")}.xhtml`;
      return `    <item id="${id}" href="${href}" media-type="application/xhtml+xml" />`;
    }),
    ...extraManifestLines,
  ].join("\n");

  const spineItems = input.chapters
    .map((ch) => `    <itemref idref="ch${String(ch.chapterNumber).padStart(3, "0")}" />`)
    .join("\n");

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${escapeXml(bookId)}</dc:identifier>
    <dc:title>${escapeXml(input.title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${lang}</dc:language>
    <dc:description>${escapeXml(input.premise)}</dc:description>
    <dc:subject>${escapeXml(input.genre)}</dc:subject>
    <meta property="dcterms:modified">${modifiedIso}</meta>${coverMetaTag}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
    <item id="css" href="style.css" media-type="text/css" />
    <item id="title" href="title.xhtml" media-type="application/xhtml+xml" />
${manifestItems}
  </manifest>
  <spine toc="ncx">${coverSpineLine}
    <itemref idref="title" />
${spineItems}
  </spine>
</package>
`;

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>
`;

  const entries: ZipEntry[] = [
    // EPUB spec mandates mimetype MUST be the first entry and stored uncompressed (method 0)
    { name: "mimetype", data: Buffer.from("application/epub+zip", "ascii"), storeOnly: true },
    { name: "META-INF/container.xml", data: Buffer.from(containerXml, "utf8") },
    { name: "OEBPS/content.opf", data: Buffer.from(contentOpf, "utf8") },
    { name: "OEBPS/nav.xhtml", data: Buffer.from(navXhtml, "utf8") },
    { name: "OEBPS/toc.ncx", data: Buffer.from(tocNcx, "utf8") },
    { name: "OEBPS/style.css", data: Buffer.from(styleCss, "utf8") },
    ...(coverXhtml ? [{ name: "OEBPS/cover.xhtml", data: Buffer.from(coverXhtml, "utf8") }] : []),
    { name: "OEBPS/title.xhtml", data: Buffer.from(titleXhtml, "utf8") },
    ...imageEntries,
  ];

  for (const ch of input.chapters) {
    entries.push({
      name: `OEBPS/ch-${String(ch.chapterNumber).padStart(3, "0")}.xhtml`,
      data: Buffer.from(
        renderChapterXhtml(ch, chapterImageHrefByNum.get(ch.chapterNumber), lang),
        "utf8",
      ),
    });
  }

  return entries;
}

export function buildEpubBuffer(input: BuildEpubInput): Buffer {
  return packZip(prepareEpubEntries(input));
}

export async function buildEpubBufferAsync(input: BuildEpubInput): Promise<Buffer> {
  return packZipAsync(prepareEpubEntries(input));
}
