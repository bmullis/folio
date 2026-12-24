import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { strFromU8, unzipSync } from "fflate";
import {
  StorageError,
  ValidationError,
  type EpubManifest,
  type EpubSpineItem,
  type EpubTocItem,
} from "@folio/schema";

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

export interface EpubResourceData {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

export interface ExtractedXhtmlText {
  readonly title: string | null;
  readonly text: string;
}

const NAMED_HTML_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["ensp", " "],
  ["emsp", " "],
  ["thinsp", " "],
  ["mdash", "\u2014"],
  ["ndash", "\u2013"],
  ["hellip", "\u2026"],
  ["lsquo", "\u2018"],
  ["rsquo", "\u2019"],
  ["ldquo", "\u201c"],
  ["rdquo", "\u201d"],
  ["laquo", "\u00ab"],
  ["raquo", "\u00bb"],
  ["copy", "\u00a9"],
  ["reg", "\u00ae"],
  ["trade", "\u2122"],
  ["bull", "\u2022"],
  ["middot", "\u00b7"],
  ["times", "\u00d7"],
  ["divide", "\u00f7"],
  ["minus", "\u2212"],
  ["deg", "\u00b0"],
  ["sect", "\u00a7"],
  ["para", "\u00b6"],
  ["dagger", "\u2020"],
  ["Dagger", "\u2021"],
]);

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]+));/g,
    (
      match,
      hex: string | undefined,
      dec: string | undefined,
      named: string | undefined,
    ) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (
          Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          (cp < 0xd800 || cp > 0xdfff)
        ) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10);
        if (
          Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          (cp < 0xd800 || cp > 0xdfff)
        ) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (named !== undefined) {
        const mapped =
          NAMED_HTML_ENTITIES.get(named) ??
          NAMED_HTML_ENTITIES.get(named.toLowerCase());
        if (mapped !== undefined) {
          return mapped;
        }
      }
      return match;
    },
  );
}

export function extractPlainTextFromXhtml(xhtml: string): ExtractedXhtmlText {
  const withoutComments = xhtml.replace(/<!--[\s\S]*?-->/g, "");

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(withoutComments);
  const rawTitle = titleMatch?.[1];
  const cleanedTitle =
    rawTitle !== undefined
      ? decodeHtmlEntities(
          rawTitle
            .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
            .replace(/<[^>]+>/g, " "),
        )
          .replace(/\s+/g, " ")
          .trim()
      : "";
  const title = cleanedTitle.length > 0 ? cleanedTitle : null;

  const body = withoutComments
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<style\b[^>]*\/>/gi, "")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE\b[^>]*>/gi, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<br\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(?:li|tr)\s*>/gi, "\n")
    .replace(/<\/(?:td|th)\s*>/gi, " ")
    .replace(/<hr\b[^>]*\/?>/gi, "\n\n")
    .replace(
      /<\/(?:p|div|h[1-6]|blockquote|section|article|header|footer|aside|pre|table|ul|ol|dl|dt|dd)\s*>/gi,
      "\n\n",
    );

  const stripped = decodeHtmlEntities(body.replace(/<[^>]+>/g, ""));

  const text = stripped
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, text };
}

export interface EpubExtractorShape {
  readonly extractFromBytes: (
    bytes: Uint8Array,
    fileName: string,
  ) => Effect.Effect<ExtractedBookMetadata>;
  readonly extractFromFile: (
    filePath: string,
  ) => Effect.Effect<ExtractedBookMetadata>;
  readonly extractManifestFromBytes: (
    bytes: Uint8Array,
    bookId: number,
  ) => Effect.Effect<EpubManifest, ValidationError>;
  readonly extractManifest: (
    filePath: string,
    bookId: number,
  ) => Effect.Effect<EpubManifest, StorageError | ValidationError>;
  readonly readResourceFromBytes: (
    bytes: Uint8Array,
    resourcePath: string,
  ) => Effect.Effect<EpubResourceData | null, ValidationError>;
  readonly readResource: (
    filePath: string,
    resourcePath: string,
  ) => Effect.Effect<EpubResourceData | null, StorageError | ValidationError>;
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

export function epubResourceContentType(resourcePath: string): string {
  const ext = path.posix.extname(resourcePath).toLowerCase();
  switch (ext) {
    case ".xhtml":
    case ".xht":
      return "application/xhtml+xml; charset=utf-8";
    case ".html":
    case ".htm":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
    case ".mjs":
      return "application/javascript; charset=utf-8";
    case ".xml":
    case ".opf":
    case ".ncx":
      return "application/xml; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".ttf":
      return "font/ttf";
    case ".otf":
      return "font/otf";
    default:
      return "application/octet-stream";
  }
}

export function normalizeEpubResourcePath(
  rawPath: string,
): Effect.Effect<string, ValidationError> {
  if (
    rawPath.length === 0 ||
    rawPath.includes("\0") ||
    rawPath.includes("\\") ||
    rawPath.startsWith("/")
  ) {
    return Effect.fail(
      new ValidationError({
        message: `Invalid EPUB resource path: "${rawPath}"`,
        field: "resourcePath",
      }),
    );
  }

  if (rawPath.split("/").some((segment) => segment === "..")) {
    return Effect.fail(
      new ValidationError({
        message: `Path traversal is not allowed in EPUB resource path: "${rawPath}"`,
        field: "resourcePath",
      }),
    );
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return Effect.fail(
      new ValidationError({
        message: `Malformed URI encoding in EPUB resource path: "${rawPath}"`,
        field: "resourcePath",
      }),
    );
  }

  if (
    decoded.length === 0 ||
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.startsWith("/") ||
    decoded.split("/").some((segment) => segment === "..")
  ) {
    return Effect.fail(
      new ValidationError({
        message: `Path traversal is not allowed in EPUB resource path: "${rawPath}"`,
        field: "resourcePath",
      }),
    );
  }

  const normalized = path.posix.normalize(decoded).replace(/^\.\//, "");
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/")
  ) {
    return Effect.fail(
      new ValidationError({
        message: `Invalid EPUB resource path: "${rawPath}"`,
        field: "resourcePath",
      }),
    );
  }

  return Effect.succeed(normalized);
}

function lookupZipEntry(
  files: Record<string, Uint8Array>,
  entryPath: string,
): Uint8Array | undefined {
  const exact = files[entryPath];
  if (exact !== undefined) {
    return exact;
  }
  const lowerTarget = entryPath.toLowerCase();
  return Object.entries(files).find(
    ([key]) => key.toLowerCase() === lowerTarget,
  )?.[1];
}

function resolveArchiveHref(
  baseDir: string,
  rawHref: string,
  preserveFragment: boolean,
): string | null {
  const trimmed = rawHref.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const hashIndex = trimmed.indexOf("#");
  const pathPart = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const fragment = hashIndex >= 0 ? trimmed.slice(hashIndex) : "";

  const decodedPath = safeDecodeUriComponent(pathPart);
  if (decodedPath.length === 0) {
    return null;
  }

  const joined =
    baseDir.length > 0 && baseDir !== "."
      ? path.posix.join(baseDir, decodedPath)
      : path.posix.normalize(decodedPath);
  const normalized = path.posix.normalize(joined).replace(/^\/+/, "");
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../")
  ) {
    return null;
  }

  return preserveFragment && fragment.length > 0
    ? `${normalized}${fragment}`
    : normalized;
}

interface ManifestItemEntry {
  readonly id: string;
  readonly href: string;
  readonly mediaType: string;
  readonly properties: ReadonlyArray<string>;
}

function parseManifestItems(
  opfXml: string,
  opfDir: string,
): Map<string, ManifestItemEntry> {
  const items = new Map<string, ManifestItemEntry>();
  const itemRe = /<item\b([^>]+)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opfXml)) !== null) {
    const attrs = m[1] ?? "";
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const mediaType =
      attrs.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] ??
      "application/octet-stream";
    const propsAttr = attrs.match(/\bproperties=["']([^"']+)["']/i)?.[1] ?? "";
    if (!id || !href) continue;

    const resolvedHref = resolveArchiveHref(opfDir, href, false);
    if (resolvedHref === null) continue;

    items.set(id, {
      id,
      href: resolvedHref,
      mediaType,
      properties: propsAttr.split(/\s+/).filter(Boolean),
    });
  }
  return items;
}

function parseNavToc(navXml: string, navDir: string): EpubTocItem[] {
  const tocNavMatch =
    /<nav\b[^>]*\b(?:epub:)?type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(
      navXml,
    ) ?? /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(navXml);

  const navBody = tocNavMatch?.[1];
  if (navBody === undefined) {
    return [];
  }

  const toc: EpubTocItem[] = [];
  const linkRe = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(navBody)) !== null) {
    const rawHref = m[1] ?? "";
    const label = decodeXmlEntities(m[2] ?? "");
    const resolvedHref = resolveArchiveHref(navDir, rawHref, true);
    if (label.length > 0 && resolvedHref !== null) {
      toc.push({ label, href: resolvedHref });
    }
  }
  return toc;
}

function parseNcxToc(ncxXml: string, ncxDir: string): EpubTocItem[] {
  const toc: EpubTocItem[] = [];
  const pointRe =
    /<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>[\s\S]*?<content\b[^>]*\bsrc=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = pointRe.exec(ncxXml)) !== null) {
    const label = decodeXmlEntities(m[1] ?? "");
    const rawSrc = m[2] ?? "";
    const resolvedHref = resolveArchiveHref(ncxDir, rawSrc, true);
    if (label.length > 0 && resolvedHref !== null) {
      toc.push({ label, href: resolvedHref });
    }
  }
  return toc;
}

export function extractEpubManifestFromBytes(
  bytes: Uint8Array,
  bookId: number,
): Effect.Effect<EpubManifest, ValidationError> {
  return Effect.gen(function* () {
    const files = yield* Effect.try({
      try: () => unzipSync(bytes),
      catch: (cause) =>
        new ValidationError({
          message: `Invalid EPUB archive: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
    });

    const containerBytes = lookupZipEntry(files, "META-INF/container.xml");
    let opfPath: string | null = null;
    if (containerBytes !== undefined) {
      const containerXml = strFromU8(containerBytes);
      const rawFullPath =
        containerXml.match(/full-path=["']([^"']+)["']/i)?.[1] ?? null;
      if (rawFullPath !== null) {
        opfPath = resolveArchiveHref("", rawFullPath, false);
      }
    }
    if (opfPath === null) {
      opfPath =
        Object.keys(files).find((k) => k.toLowerCase().endsWith(".opf")) ??
        null;
    }

    const opfBytes =
      opfPath !== null ? lookupZipEntry(files, opfPath) : undefined;
    if (opfPath === null || opfBytes === undefined) {
      return yield* Effect.fail(
        new ValidationError({
          message: "EPUB archive is missing OPF package document",
        }),
      );
    }

    const opfXml = strFromU8(opfBytes);
    const rawOpfDir = path.posix.dirname(opfPath);
    const opfDir = rawOpfDir === "." ? "" : rawOpfDir;

    const titles = matchAllTagContents(opfXml, "title");
    const title =
      titles[0] !== undefined && titles[0].length > 0 ? titles[0] : "Untitled";

    const manifestItems = parseManifestItems(opfXml, opfDir);

    const spine: EpubSpineItem[] = [];
    const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
    const spineAttrs = spineMatch?.[1] ?? "";
    const spineBody = spineMatch?.[2] ?? "";
    const itemrefRe = /<itemref\b([^>]+)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = itemrefRe.exec(spineBody)) !== null) {
      const attrs = m[1] ?? "";
      const idref = attrs.match(/\bidref=["']([^"']+)["']/i)?.[1];
      if (!idref) continue;
      const item = manifestItems.get(idref);
      if (item === undefined) continue;
      spine.push({
        id: item.id,
        href: item.href,
        mediaType: item.mediaType,
      });
    }

    let toc: EpubTocItem[] = [];
    const navItem = Array.from(manifestItems.values()).find((item) =>
      item.properties.includes("nav"),
    );
    if (navItem !== undefined) {
      const navBytes = lookupZipEntry(files, navItem.href);
      if (navBytes !== undefined) {
        const navDirRaw = path.posix.dirname(navItem.href);
        const navDir = navDirRaw === "." ? "" : navDirRaw;
        toc = parseNavToc(strFromU8(navBytes), navDir);
      }
    }

    if (toc.length === 0) {
      const tocId = spineAttrs.match(/\btoc=["']([^"']+)["']/i)?.[1];
      const ncxItem =
        (tocId !== undefined ? manifestItems.get(tocId) : undefined) ??
        Array.from(manifestItems.values()).find(
          (item) => item.mediaType.toLowerCase() === "application/x-dtbncx+xml",
        );
      if (ncxItem !== undefined) {
        const ncxBytes = lookupZipEntry(files, ncxItem.href);
        if (ncxBytes !== undefined) {
          const ncxDirRaw = path.posix.dirname(ncxItem.href);
          const ncxDir = ncxDirRaw === "." ? "" : ncxDirRaw;
          toc = parseNcxToc(strFromU8(ncxBytes), ncxDir);
        }
      }
    }

    return {
      bookId,
      title,
      opfDir,
      spine,
      toc,
    };
  });
}

export function readEpubResourceFromBytes(
  bytes: Uint8Array,
  resourcePath: string,
): Effect.Effect<EpubResourceData | null, ValidationError> {
  return Effect.gen(function* () {
    const normalizedPath = yield* normalizeEpubResourcePath(resourcePath);
    const files = yield* Effect.try({
      try: () => unzipSync(bytes),
      catch: (cause) =>
        new ValidationError({
          message: `Invalid EPUB archive: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
    });
    const entry = lookupZipEntry(files, normalizedPath);
    if (entry === undefined) {
      return null;
    }
    return {
      bytes: entry,
      contentType: epubResourceContentType(normalizedPath),
    };
  });
}

function readEpubFileBytes(
  filePath: string,
): Effect.Effect<Uint8Array, StorageError> {
  return Effect.tryPromise({
    try: async () => {
      const buf = await fs.readFile(filePath);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    catch: (cause) =>
      new StorageError({
        message: cause instanceof Error ? cause.message : String(cause),
        path: filePath,
      }),
  });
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
    extractManifestFromBytes: (bytes, bookId) =>
      extractEpubManifestFromBytes(bytes, bookId),
    extractManifest: (filePath, bookId) =>
      readEpubFileBytes(filePath).pipe(
        Effect.flatMap((bytes) => extractEpubManifestFromBytes(bytes, bookId)),
      ),
    readResourceFromBytes: (bytes, resourcePath) =>
      readEpubResourceFromBytes(bytes, resourcePath),
    readResource: (filePath, resourcePath) =>
      normalizeEpubResourcePath(resourcePath).pipe(
        Effect.flatMap((normalizedPath) =>
          readEpubFileBytes(filePath).pipe(
            Effect.flatMap((bytes) =>
              readEpubResourceFromBytes(bytes, normalizedPath),
            ),
          ),
        ),
      ),
  },
);
