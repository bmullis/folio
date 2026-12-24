import fs from "node:fs/promises";
import path from "node:path";
import type { MetadataCandidate } from "@folio/schema";

export type { MetadataCandidate };

export async function searchOpenLibrary(query: {
  title?: string;
  author?: string;
  isbn?: string;
  limit?: number;
}): Promise<MetadataCandidate[]> {
  const params = new URLSearchParams();
  if (query.isbn?.trim()) {
    params.set("isbn", query.isbn.replace(/[^0-9Xx]/g, ""));
  } else {
    if (query.title?.trim()) params.set("title", query.title.trim());
    if (query.author?.trim()) params.set("author", query.author.trim());
  }
  params.set("limit", String(query.limit ?? 6));

  const url = `https://openlibrary.org/search.json?${params.toString()}`;
  const resp = await fetch(url, {
    headers: { "User-Agent": "FolioDesktop/0.1 (book-library-manager)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) return [];

  const json = (await resp.json()) as {
    docs?: Array<{
      title?: string;
      author_name?: string[];
      publisher?: string[];
      first_publish_year?: number;
      isbn?: string[];
      subject?: string[];
      cover_i?: number;
    }>;
  };

  return (json.docs ?? []).map((doc) => {
    const publisher = doc.publisher?.[0];
    const publishedDate = doc.first_publish_year
      ? String(doc.first_publish_year)
      : undefined;
    const isbn = doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0];
    const coverUrl = doc.cover_i
      ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
      : undefined;
    return {
      source: "openlibrary" as const,
      title: doc.title ?? "Untitled",
      authors: doc.author_name?.length ? doc.author_name : ["Unknown"],
      ...(publisher !== undefined ? { publisher } : {}),
      ...(publishedDate !== undefined ? { publishedDate } : {}),
      ...(isbn !== undefined ? { isbn } : {}),
      tags: (doc.subject ?? []).slice(0, 6),
      ...(coverUrl !== undefined ? { coverUrl } : {}),
    };
  });
}

export async function searchGoogleBooks(query: {
  title?: string;
  author?: string;
  isbn?: string;
  limit?: number;
}): Promise<MetadataCandidate[]> {
  const parts: string[] = [];
  if (query.isbn?.trim()) {
    parts.push(`isbn:${query.isbn.replace(/[^0-9Xx]/g, "")}`);
  } else {
    if (query.title?.trim()) parts.push(`intitle:${query.title.trim()}`);
    if (query.author?.trim()) parts.push(`inauthor:${query.author.trim()}`);
  }
  if (parts.length === 0) return [];

  const params = new URLSearchParams({
    q: parts.join("+"),
    maxResults: String(query.limit ?? 6),
  });
  const url = `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) return [];

  const json = (await resp.json()) as {
    items?: Array<{
      volumeInfo?: {
        title?: string;
        authors?: string[];
        publisher?: string;
        publishedDate?: string;
        description?: string;
        categories?: string[];
        industryIdentifiers?: Array<{ type: string; identifier: string }>;
        imageLinks?: { thumbnail?: string; smallThumbnail?: string };
      };
    }>;
  };

  return (json.items ?? [])
    .map((item) => item.volumeInfo)
    .filter((v): v is NonNullable<typeof v> => Boolean(v))
    .map((info) => {
      const isbn13 = info.industryIdentifiers?.find(
        (i) => i.type === "ISBN_13",
      )?.identifier;
      const isbn10 = info.industryIdentifiers?.find(
        (i) => i.type === "ISBN_10",
      )?.identifier;
      const rawCover =
        info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail;
      const coverUrl = rawCover
        ? rawCover.replace(/^http:\/\//, "https://").replace("&edge=curl", "")
        : undefined;
      const isbn = isbn13 ?? isbn10;
      return {
        source: "googlebooks" as const,
        title: info.title ?? "Untitled",
        authors: info.authors?.length ? info.authors : ["Unknown"],
        ...(info.publisher !== undefined ? { publisher: info.publisher } : {}),
        ...(info.publishedDate !== undefined
          ? { publishedDate: info.publishedDate }
          : {}),
        ...(info.description !== undefined
          ? { description: info.description }
          : {}),
        ...(isbn !== undefined ? { isbn } : {}),
        tags: (info.categories ?? []).slice(0, 6),
        ...(coverUrl !== undefined ? { coverUrl } : {}),
      };
    });
}

export async function searchOnlineMetadata(query: {
  title?: string;
  author?: string;
  isbn?: string;
  limit?: number;
}): Promise<MetadataCandidate[]> {
  const [ol, gb] = await Promise.allSettled([
    searchOpenLibrary(query),
    searchGoogleBooks(query),
  ]);
  const results: MetadataCandidate[] = [];
  if (gb.status === "fulfilled") results.push(...gb.value);
  if (ol.status === "fulfilled") results.push(...ol.value);
  return results.slice(0, (query.limit ?? 6) * 2);
}

export async function downloadCoverImage(
  coverUrl: string,
  destDir: string,
  bookId: number,
): Promise<string> {
  const resp = await fetch(coverUrl, {
    headers: { "User-Agent": "FolioDesktop/0.1" },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to download cover (${resp.status}): ${coverUrl}`);
  }
  const contentType = resp.headers.get("content-type") ?? "";
  const ext = contentType.includes("png")
    ? ".png"
    : contentType.includes("webp")
      ? ".webp"
      : ".jpg";

  await fs.mkdir(destDir, { recursive: true });
  const destPath = path.join(destDir, `book-${bookId}${ext}`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  await fs.writeFile(destPath, bytes);
  return destPath;
}
