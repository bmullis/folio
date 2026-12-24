import crypto from "node:crypto";

export interface ParsedClipping {
  bookTitle: string;
  author: string | null;
  clippingType: "highlight" | "note" | "bookmark";
  location: string | null;
  page: string | null;
  addedAt: string | null;
  content: string;
  fingerprint: string;
}

function parseTitleAndAuthor(headerLine: string): {
  bookTitle: string;
  author: string | null;
} {
  const clean = headerLine.replace(/^\uFEFF/, "").trim();
  const match = clean.match(/^(.*)\(([^()]+)\)\s*$/);
  if (match) {
    return {
      bookTitle: match[1]!.trim() || clean,
      author: match[2]!.trim() || null,
    };
  }
  return { bookTitle: clean, author: null };
}

export function parseMyClippings(rawText: string): ParsedClipping[] {
  const blocks = rawText.split(/={5,}\r?\n?/);
  const results: ParsedClipping[] = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    const { bookTitle, author } = parseTitleAndAuthor(lines[0]!);
    const metaLine = lines[1]!;
    const content = lines.slice(2).join("\n").trim();

    let clippingType: "highlight" | "note" | "bookmark" = "highlight";
    if (/your note/i.test(metaLine)) clippingType = "note";
    else if (/your bookmark/i.test(metaLine)) clippingType = "bookmark";

    if (!content && clippingType !== "bookmark") continue;

    const pageMatch = metaLine.match(/\bpage\s+([0-9ivx-]+)/i);
    const locMatch = metaLine.match(/\blocation\s+([0-9-]+)/i);
    const addedMatch = metaLine.match(/added on\s+(.+)$/i);

    let addedAt: string | null = null;
    if (addedMatch?.[1]) {
      const parsed = Date.parse(addedMatch[1].trim());
      addedAt = Number.isFinite(parsed)
        ? new Date(parsed).toISOString()
        : addedMatch[1].trim();
    }

    const fingerprint = crypto
      .createHash("sha256")
      .update(`${bookTitle}|${clippingType}|${locMatch?.[1] ?? ""}|${content}`)
      .digest("hex")
      .slice(0, 32);

    results.push({
      bookTitle,
      author,
      clippingType,
      location: locMatch?.[1] ?? null,
      page: pageMatch?.[1] ?? null,
      addedAt,
      content: content || `(Bookmark at ${locMatch?.[1] ?? pageMatch?.[1] ?? "unknown"})`,
      fingerprint,
    });
  }

  return results;
}
