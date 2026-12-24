import fs from "node:fs/promises";
import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";

export interface ExtractedBookMetadata {
  title: string;
  authors: string[];
  series?: string;
  seriesIndex?: number;
  description?: string;
  publisher?: string;
  publishedDate?: string;
  language?: string;
  isbn?: string;
  tags: string[];
  coverBytes?: Uint8Array;
  coverExt?: string;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function matchAllTagContents(xml: string, localName: string): string[] {
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "gi",
  );
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const val = decodeXmlEntities(m[1] ?? "");
    if (val) out.push(val);
  }
  return out;
}

function extractIsbn(identifiers: string[]): string | undefined {
  for (const raw of identifiers) {
    const digits = raw.replace(/[^0-9Xx]/g, "");
    if (digits.length === 13 || digits.length === 10) {
      return digits.toUpperCase();
    }
  }
  return undefined;
}

function parseMetaTags(opfXml: string): Map<string, string> {
  const meta = new Map<string, string>();
  const re = /<meta\b([^>]*?)(?:\/>|>([\s\S]*?)<\/meta>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(opfXml)) !== null) {
    const attrs = m[1] ?? "";
    const inner = decodeXmlEntities(m[2] ?? "");
    const nameMatch = attrs.match(/\b(?:name|property)=["']([^"']+)["']/i);
    const contentMatch = attrs.match(/\bcontent=["']([^"']+)["']/i);
    if (nameMatch?.[1]) {
      const val = contentMatch?.[1] ?? inner;
      if (val) meta.set(nameMatch[1].toLowerCase(), val);
    }
  }
  return meta;
}

function findCoverHref(opfXml: string, meta: Map<string, string>): string | null {
  const coverId = meta.get("cover");
  const itemRe = /<item\b([^>]+)\/?>/gi;
  let m: RegExpExecArray | null;
  let fallbackHref: string | null = null;

  while ((m = itemRe.exec(opfXml)) !== null) {
    const attrs = m[1] ?? "";
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const props = attrs.match(/\bproperties=["']([^"']+)["']/i)?.[1] ?? "";
    const media = attrs.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] ?? "";

    if (!href) continue;
    if (props.split(/\s+/).includes("cover-image")) {
      return decodeURIComponent(href);
    }
    if (coverId && id === coverId && media.startsWith("image/")) {
      return decodeURIComponent(href);
    }
    if (
      !fallbackHref &&
      media.startsWith("image/") &&
      /cover/i.test(`${id ?? ""} ${href}`)
    ) {
      fallbackHref = decodeURIComponent(href);
    }
  }

  return fallbackHref;
}

function fallbackFromFilename(filePath: string): ExtractedBookMetadata {
  const base = path.basename(filePath, path.extname(filePath));
  const dashSplit = base.split(/\s+-\s+/);
  if (dashSplit.length >= 2) {
    return {
      title: dashSplit.slice(1).join(" - ").trim() || base,
      authors: [dashSplit[0]!.trim() || "Unknown"],
      tags: [],
    };
  }
  return {
    title: base.replace(/[_]+/g, " ").trim() || "Untitled",
    authors: ["Unknown"],
    tags: [],
  };
}

export async function extractBookMetadata(
  filePath: string,
): Promise<ExtractedBookMetadata> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== ".epub") {
    return fallbackFromFilename(filePath);
  }

  try {
    const buf = new Uint8Array(await fs.readFile(filePath));
    const files = unzipSync(buf);

    const containerBytes = files["META-INF/container.xml"];
    let opfPath: string | null = null;
    if (containerBytes) {
      const containerXml = strFromU8(containerBytes);
      opfPath =
        containerXml.match(/full-path=["']([^"']+)["']/i)?.[1] ?? null;
    }
    if (!opfPath) {
      opfPath =
        Object.keys(files).find((k) => k.toLowerCase().endsWith(".opf")) ?? null;
    }
    if (!opfPath || !files[opfPath]) {
      return fallbackFromFilename(filePath);
    }

    const opfXml = strFromU8(files[opfPath]!);
    const meta = parseMetaTags(opfXml);

    const titles = matchAllTagContents(opfXml, "title");
    const creators = matchAllTagContents(opfXml, "creator");
    const descriptions = matchAllTagContents(opfXml, "description");
    const publishers = matchAllTagContents(opfXml, "publisher");
    const dates = matchAllTagContents(opfXml, "date");
    const languages = matchAllTagContents(opfXml, "language");
    const identifiers = matchAllTagContents(opfXml, "identifier");
    const subjects = matchAllTagContents(opfXml, "subject");

    const series =
      meta.get("calibre:series") ?? meta.get("belongs-to-collection");
    const seriesIndexRaw =
      meta.get("calibre:series_index") ?? meta.get("group-position");
    const seriesIndex = seriesIndexRaw
      ? Number.parseFloat(seriesIndexRaw)
      : undefined;

    let coverBytes: Uint8Array | undefined;
    let coverExt: string | undefined;
    const coverHref = findCoverHref(opfXml, meta);
    if (coverHref) {
      const opfDir = path.posix.dirname(opfPath);
      const resolved =
        opfDir === "."
          ? path.posix.normalize(coverHref)
          : path.posix.normalize(path.posix.join(opfDir, coverHref));
      const matchedBytes =
        files[resolved] ??
        files[coverHref] ??
        Object.entries(files).find(
          ([k]) => k.toLowerCase() === resolved.toLowerCase(),
        )?.[1];
      if (matchedBytes) {
        coverBytes = matchedBytes;
        coverExt = path.posix.extname(resolved).toLowerCase() || ".jpg";
      }
    }

    const isbn = extractIsbn(identifiers);
    return {
      title: titles[0] || fallbackFromFilename(filePath).title,
      authors: creators.length ? creators : ["Unknown"],
      ...(series ? { series } : {}),
      ...(seriesIndex !== undefined && Number.isFinite(seriesIndex)
        ? { seriesIndex }
        : {}),
      ...(descriptions[0] ? { description: descriptions[0] } : {}),
      ...(publishers[0] ? { publisher: publishers[0] } : {}),
      ...(dates[0] ? { publishedDate: dates[0] } : {}),
      ...(languages[0] ? { language: languages[0] } : {}),
      ...(isbn !== undefined ? { isbn } : {}),
      tags: Array.from(new Set(subjects)).slice(0, 12),
      ...(coverBytes !== undefined ? { coverBytes } : {}),
      ...(coverExt !== undefined ? { coverExt } : {}),
    };
  } catch {
    return fallbackFromFilename(filePath);
  }
}
