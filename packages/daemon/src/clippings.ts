import crypto from "node:crypto";
import type { ClippingType } from "@folio/schema";

export interface ParsedClipping {
  readonly bookTitle: string;
  readonly author: string | null;
  readonly clippingType: ClippingType;
  readonly location: string | null;
  readonly page: string | null;
  readonly addedAt: string | null;
  readonly content: string;
  readonly fingerprint: string;
}

export interface BookMatchCandidate {
  readonly id: number;
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
}

function parseTitleAndAuthor(headerLine: string): {
  readonly bookTitle: string;
  readonly author: string | null;
} {
  const clean = headerLine.replace(/^\uFEFF/, "").trim();
  const match = /^(.*)\(([^()]+)\)\s*$/.exec(clean);
  const rawTitle = match?.[1]?.trim();
  const rawAuthor = match?.[2]?.trim();

  if (
    rawTitle !== undefined &&
    rawTitle.length > 0 &&
    rawAuthor !== undefined &&
    rawAuthor.length > 0
  ) {
    return {
      bookTitle: rawTitle,
      author: rawAuthor,
    };
  }

  return { bookTitle: clean, author: null };
}

export function parseMyClippings(rawText: string): ParsedClipping[] {
  const blocks = rawText.split(/^\s*={5,}\s*$/m);
  const results: ParsedClipping[] = [];

  for (const block of blocks) {
    const rawLines = block.split(/\r?\n/);

    let headerIdx = -1;
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (line !== undefined && line.replace(/^\uFEFF/, "").trim().length > 0) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx === -1) continue;

    let metaIdx = -1;
    for (let i = headerIdx + 1; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (line !== undefined && line.trim().length > 0) {
        metaIdx = i;
        break;
      }
    }
    if (metaIdx === -1) continue;

    const headerLine = rawLines[headerIdx];
    const metaLineRaw = rawLines[metaIdx];
    if (headerLine === undefined || metaLineRaw === undefined) continue;

    const { bookTitle, author } = parseTitleAndAuthor(headerLine);
    if (bookTitle.length === 0) continue;

    const metaLine = metaLineRaw.trim();
    const contentLines = rawLines
      .slice(metaIdx + 1)
      .map((line) => line.trim());

    let start = 0;
    while (start < contentLines.length && contentLines[start] === "") {
      start++;
    }
    let end = contentLines.length;
    while (end > start && contentLines[end - 1] === "") {
      end--;
    }
    const content = contentLines.slice(start, end).join("\n");

    let clippingType: ClippingType = "highlight";
    if (/\byour\s+note\b/i.test(metaLine)) {
      clippingType = "note";
    } else if (/\byour\s+bookmark\b/i.test(metaLine)) {
      clippingType = "bookmark";
    }

    if (content.length === 0 && clippingType !== "bookmark") continue;

    const pageMatch =
      /\b(?:page|p\.)\s+([0-9ivxlcdm]+(?:-[0-9ivxlcdm]+)?)\b/i.exec(metaLine);
    const locMatch = /\b(?:location|loc\.?)\s+([0-9]+(?:-[0-9]+)?)\b/i.exec(
      metaLine,
    );
    const addedMatch = /\badded\s+on\s+(.+)$/i.exec(metaLine);

    const page = pageMatch?.[1] ?? null;
    const location = locMatch?.[1] ?? null;

    let addedAt: string | null = null;
    const rawAdded = addedMatch?.[1]?.trim();
    if (rawAdded !== undefined && rawAdded.length > 0) {
      const parsedDate = Date.parse(rawAdded);
      addedAt = Number.isFinite(parsedDate)
        ? new Date(parsedDate).toISOString()
        : rawAdded;
    }

    const finalContent =
      content.length > 0
        ? content
        : `(Bookmark at ${location ?? page ?? "unknown"})`;

    const fingerprint = crypto
      .createHash("sha256")
      .update(
        `${bookTitle}|${clippingType}|${location ?? page ?? ""}|${finalContent}`,
      )
      .digest("hex")
      .slice(0, 32);

    results.push({
      bookTitle,
      author,
      clippingType,
      location,
      page,
      addedAt,
      content: finalContent,
      fingerprint,
    });
  }

  return results;
}

function normalizeWords(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTitle(title: string): string {
  // Handle inverted trailing articles like "Pragmatic Programmer, The"
  const uninverted = title.trim().replace(/^(.+),\s+(the|a|an)$/i, "$2 $1");
  const words = normalizeWords(uninverted);
  const withoutArticle = words.replace(/^(?:the|a|an)\s+/, "");
  return withoutArticle.length > 0 ? withoutArticle : words;
}

function stripSubtitleAndEdition(title: string): string {
  let stripped = title.trim();
  // Strip trailing parenthetical or bracketed edition/series tags
  let prev = "";
  while (stripped !== prev) {
    prev = stripped;
    stripped = stripped
      .replace(/\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/, "")
      .trim();
  }
  // Strip subtitle after colon or spaced dash
  const subtitleParts = stripped.split(/\s*[:—–]\s*|\s+-\s+/);
  const primary = subtitleParts[0]?.trim();
  return primary !== undefined && primary.length > 0 ? primary : stripped;
}

function authorVariants(rawAuthor: string): ReadonlyArray<string> {
  const trimmed = rawAuthor.trim();
  if (trimmed.length === 0) return [];

  const variants = new Set<string>();
  const direct = normalizeWords(trimmed);
  if (direct.length > 0) variants.add(direct);

  // Convert "Last, First" to "First Last"
  const commaParts = trimmed.split(",").map((part) => part.trim());
  const firstPart = commaParts[0];
  const secondPart = commaParts[1];
  if (
    commaParts.length === 2 &&
    firstPart !== undefined &&
    firstPart.length > 0 &&
    secondPart !== undefined &&
    secondPart.length > 0
  ) {
    const flipped = normalizeWords(`${secondPart} ${firstPart}`);
    if (flipped.length > 0) variants.add(flipped);
  }

  return Array.from(variants);
}

function singleAuthorMatches(
  clippingVariants: ReadonlyArray<string>,
  bookVariants: ReadonlyArray<string>,
): boolean {
  for (const cv of clippingVariants) {
    const cTokens = cv.split(" ").filter((t) => t.length > 0);
    for (const bv of bookVariants) {
      if (cv === bv) return true;

      const bTokens = bv.split(" ").filter((t) => t.length > 0);
      if (cTokens.length === 0 || bTokens.length === 0) continue;

      const cLast = cTokens[cTokens.length - 1];
      const bLast = bTokens[bTokens.length - 1];
      const cFirst = cTokens[0];
      const bFirst = bTokens[0];

      // Same surname and matching first initial (handles middle initials/names)
      if (
        cLast !== undefined &&
        bLast !== undefined &&
        cLast === bLast &&
        cFirst !== undefined &&
        bFirst !== undefined &&
        cFirst[0] === bFirst[0]
      ) {
        return true;
      }
    }
  }
  return false;
}

function compareAuthors(
  clippingAuthor: string | null,
  bookAuthors: ReadonlyArray<string>,
): "match" | "conflict" | "unknown" {
  if (clippingAuthor === null || clippingAuthor.trim().length === 0) {
    return "unknown";
  }

  const realBookAuthors = bookAuthors
    .map((a) => a.trim())
    .filter((a) => a.length > 0 && a.toLowerCase() !== "unknown");
  if (realBookAuthors.length === 0) {
    return "unknown";
  }

  const clippingSegments = clippingAuthor
    .split(/\s*(?:;|&|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const seg of clippingSegments) {
    const cVariants = authorVariants(seg);
    if (cVariants.length === 0) continue;
    for (const bookAuthor of realBookAuthors) {
      const bVariants = authorVariants(bookAuthor);
      if (singleAuthorMatches(cVariants, bVariants)) {
        return "match";
      }
    }
  }

  return "conflict";
}

export function matchClippingToBookId(
  clipping: Pick<ParsedClipping, "bookTitle" | "author">,
  books: ReadonlyArray<BookMatchCandidate>,
): number | null {
  const clipFull = normalizeTitle(clipping.bookTitle);
  if (clipFull.length === 0) return null;
  const clipBase = normalizeTitle(stripSubtitleAndEdition(clipping.bookTitle));

  let bestBookId: number | null = null;
  let bestScore = 0;

  for (const book of books) {
    const bookFull = normalizeTitle(book.title);
    if (bookFull.length === 0) continue;
    const bookBase = normalizeTitle(stripSubtitleAndEdition(book.title));

    const isExact = clipFull === bookFull;
    const isBase =
      !isExact &&
      clipBase.length > 0 &&
      (clipBase === bookFull ||
        clipFull === bookBase ||
        (bookBase.length > 0 && clipBase === bookBase));

    if (!isExact && !isBase) continue;

    const authorRel = compareAuthors(clipping.author, book.authors);
    if (authorRel === "conflict") continue;

    let score = 0;
    if (isExact && authorRel === "match") score = 4;
    else if (isExact && authorRel === "unknown") score = 3;
    else if (isBase && authorRel === "match") score = 2;
    else if (isBase && authorRel === "unknown") score = 1;

    if (score > bestScore) {
      bestScore = score;
      bestBookId = book.id;
    }
  }

  return bestBookId;
}
