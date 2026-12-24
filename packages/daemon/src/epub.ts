import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { strFromU8, unzipSync } from "fflate";

export interface ExtractedBookMetadata {
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
  readonly series?: string;
  readonly seriesIndex?: number;
  readonly description?: string;
  readonly publisher?: string;
  readonly publishedDate?: string;
  readonly language?: string;
  readonly isbn?: string;
  readonly tags: ReadonlyArray<string>;
  readonly coverBytes?: Uint8Array;
  readonly coverExt?: string;
}

export interface EpubExtractorShape {
  readonly extractFromBytes: (
    bytes: Uint8Array,
    fileName: string,
  ) => Effect.Effect<ExtractedBookMetadata>;
  readonly extractFromFile: (
    filePath: string,
  ) => Effect.Effect<ExtractedBookMetadata>;
}

export class EpubExtractor extends Context.Tag("@folio/daemon/EpubExtractor")<
  EpubExtractor,
  EpubExtractorShape
>() {}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function safeDecodeUriComponent(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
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

function extractIsbn(identifiers: ReadonlyArray<string>): string | undefined {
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
    const name = nameMatch?.[1];
    if (name !== undefined && name.length > 0) {
      const contentAttr = contentMatch?.[1];
      const val =
        contentAttr !== undefined ? decodeXmlEntities(contentAttr) : inner;
      if (val) meta.set(name.toLowerCase(), val);
    }
  }
  return meta;
}

interface CoverItemMatch {
  readonly href: string;
  readonly mediaType: string;
}

function extFromMediaType(mediaType: string): string | undefined {
  const lower = mediaType.toLowerCase();
  if (lower === "image/png") return ".png";
  if (lower === "image/jpeg" || lower === "image/jpg") return ".jpg";
  if (lower === "image/webp") return ".webp";
  if (lower === "image/gif") return ".gif";
  return undefined;
}

function findCoverItem(
  opfXml: string,
  meta: Map<string, string>,
): CoverItemMatch | null {
  const coverId = meta.get("cover");
  const itemRe = /<item\b([^>]+)\/?>/gi;
  let m: RegExpExecArray | null;
  let fallback: CoverItemMatch | null = null;

  while ((m = itemRe.exec(opfXml)) !== null) {
    const attrs = m[1] ?? "";
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const props = attrs.match(/\bproperties=["']([^"']+)["']/i)?.[1] ?? "";
    const mediaType = attrs.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] ?? "";

    if (!href) continue;
    const decodedHref = safeDecodeUriComponent(href);
    if (props.split(/\s+/).includes("cover-image")) {
      return { href: decodedHref, mediaType };
    }
    if (coverId && id === coverId && mediaType.startsWith("image/")) {
      return { href: decodedHref, mediaType };
    }
    if (
      fallback === null &&
      mediaType.startsWith("image/") &&
      /cover/i.test(`${id ?? ""} ${href}`)
    ) {
      fallback = { href: decodedHref, mediaType };
    }
  }

  return fallback;
}

export function fallbackFromFilename(fileName: string): ExtractedBookMetadata {
  const base = path.basename(fileName, path.extname(fileName));
  const dashSplit = base.split(/\s+-\s+/);
  const firstSegment = dashSplit[0];
  if (dashSplit.length >= 2 && firstSegment !== undefined) {
    return {
      title: dashSplit.slice(1).join(" - ").trim() || base,
      authors: [firstSegment.trim() || "Unknown"],
      tags: [],
    };
  }
  return {
    title: base.replace(/[_]+/g, " ").trim() || "Untitled",
    authors: ["Unknown"],
    tags: [],
  };
}

export function extractBookMetadataFromBytes(
  bytes: Uint8Array,
  fileName: string,
): ExtractedBookMetadata {
  const ext = path.extname(fileName).toLowerCase();
  if (ext !== ".epub") {
    return fallbackFromFilename(fileName);
  }

  try {
    const files = unzipSync(bytes);

    const containerBytes = files["META-INF/container.xml"];
    let opfPath: string | null = null;
    if (containerBytes !== undefined) {
      const containerXml = strFromU8(containerBytes);
      opfPath =
        containerXml.match(/full-path=["']([^"']+)["']/i)?.[1] ?? null;
    }
    if (opfPath === null) {
      opfPath =
        Object.keys(files).find((k) => k.toLowerCase().endsWith(".opf")) ??
        null;
    }

    const opfBytes = opfPath !== null ? files[opfPath] : undefined;
    if (opfPath === null || opfBytes === undefined) {
      return fallbackFromFilename(fileName);
    }

    const opfXml = strFromU8(opfBytes);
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
    const seriesIndex =
      seriesIndexRaw !== undefined
        ? Number.parseFloat(seriesIndexRaw)
        : undefined;

    let coverBytes: Uint8Array | undefined;
    let coverExt: string | undefined;
    const coverItem = findCoverItem(opfXml, meta);
    if (coverItem !== null) {
      const opfDir = path.posix.dirname(opfPath);
      const resolved =
        opfDir === "."
          ? path.posix.normalize(coverItem.href)
          : path.posix.normalize(path.posix.join(opfDir, coverItem.href));
      const matchedBytes =
        files[resolved] ??
        files[coverItem.href] ??
        Object.entries(files).find(
          ([k]) => k.toLowerCase() === resolved.toLowerCase(),
        )?.[1];
      if (matchedBytes !== undefined) {
        coverBytes = matchedBytes;
        const resolvedExt = path.posix.extname(resolved).toLowerCase();
        coverExt =
          resolvedExt.length > 0
            ? resolvedExt
            : (extFromMediaType(coverItem.mediaType) ?? ".jpg");
      }
    }

    const isbn = extractIsbn(identifiers);
    const firstTitle = titles[0];
    const firstDescription = descriptions[0];
    const firstPublisher = publishers[0];
    const firstDate = dates[0];
    const firstLanguage = languages[0];

    return {
      title:
        firstTitle !== undefined && firstTitle.length > 0
          ? firstTitle
          : fallbackFromFilename(fileName).title,
      authors: creators.length > 0 ? creators : ["Unknown"],
      ...(series !== undefined && series.length > 0 ? { series } : {}),
      ...(seriesIndex !== undefined && Number.isFinite(seriesIndex)
        ? { seriesIndex }
        : {}),
      ...(firstDescription !== undefined && firstDescription.length > 0
        ? { description: firstDescription }
        : {}),
      ...(firstPublisher !== undefined && firstPublisher.length > 0
        ? { publisher: firstPublisher }
        : {}),
      ...(firstDate !== undefined && firstDate.length > 0
        ? { publishedDate: firstDate }
        : {}),
      ...(firstLanguage !== undefined && firstLanguage.length > 0
        ? { language: firstLanguage }
        : {}),
      ...(isbn !== undefined ? { isbn } : {}),
      tags: Array.from(new Set(subjects)).slice(0, 12),
      ...(coverBytes !== undefined ? { coverBytes } : {}),
      ...(coverExt !== undefined ? { coverExt } : {}),
    };
  } catch {
    return fallbackFromFilename(fileName);
  }
}

export const EpubExtractorLive: Layer.Layer<EpubExtractor> = Layer.succeed(
  EpubExtractor,
  {
    extractFromBytes: (bytes, fileName) =>
      Effect.sync(() => extractBookMetadataFromBytes(bytes, fileName)),
    extractFromFile: (filePath) =>
      Effect.tryPromise({
        try: async () => {
          const buf = await fs.readFile(filePath);
          const bytes = new Uint8Array(
            buf.buffer,
            buf.byteOffset,
            buf.byteLength,
          );
          return extractBookMetadataFromBytes(bytes, filePath);
        },
        catch: () => fallbackFromFilename(filePath),
      }).pipe(Effect.catchAll((fallback) => Effect.succeed(fallback))),
  },
);
