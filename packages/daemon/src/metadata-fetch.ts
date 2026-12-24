import { Context, Effect, Either, Layer, ParseResult, Schema } from "effect";
import {
  MetadataFetchError,
  type MetadataCandidate,
  type MetadataSearchQuery,
} from "@folio/schema";

export type { MetadataCandidate };

export const DEFAULT_SEARCH_TIMEOUT_MS = 8_000;
export const DEFAULT_COVER_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_COVER_BYTES = 15 * 1024 * 1024;

export interface DownloadedCover {
  readonly bytes: Uint8Array;
  readonly ext: string;
}

export interface MetadataFetcherOptions {
  readonly fetchFn?: typeof globalThis.fetch;
  readonly searchTimeoutMs?: number;
  readonly coverTimeoutMs?: number;
  readonly maxCoverBytes?: number;
}

export interface MetadataFetcherShape {
  readonly searchOnlineMetadata: (
    query: MetadataSearchQuery,
  ) => Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError>;
  readonly downloadCover: (
    coverUrl: string,
  ) => Effect.Effect<DownloadedCover, MetadataFetchError>;
}

export class MetadataFetcher extends Context.Tag(
  "@folio/daemon/MetadataFetcher",
)<MetadataFetcher, MetadataFetcherShape>() {}

const OpenLibraryDocSchema = Schema.Struct({
  title: Schema.optional(Schema.String),
  author_name: Schema.optional(Schema.Array(Schema.String)),
  publisher: Schema.optional(Schema.Array(Schema.String)),
  first_publish_year: Schema.optional(Schema.Number),
  isbn: Schema.optional(Schema.Array(Schema.String)),
  subject: Schema.optional(Schema.Array(Schema.String)),
  cover_i: Schema.optional(Schema.Number),
});

const OpenLibraryResponseSchema = Schema.Struct({
  docs: Schema.optional(Schema.Array(OpenLibraryDocSchema)),
});

const GoogleBooksIdentifierSchema = Schema.Struct({
  type: Schema.String,
  identifier: Schema.String,
});

const GoogleBooksImageLinksSchema = Schema.Struct({
  thumbnail: Schema.optional(Schema.String),
  smallThumbnail: Schema.optional(Schema.String),
});

const GoogleBooksVolumeInfoSchema = Schema.Struct({
  title: Schema.optional(Schema.String),
  authors: Schema.optional(Schema.Array(Schema.String)),
  publisher: Schema.optional(Schema.String),
  publishedDate: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  categories: Schema.optional(Schema.Array(Schema.String)),
  industryIdentifiers: Schema.optional(
    Schema.Array(GoogleBooksIdentifierSchema),
  ),
  imageLinks: Schema.optional(GoogleBooksImageLinksSchema),
});

const GoogleBooksItemSchema = Schema.Struct({
  volumeInfo: Schema.optional(GoogleBooksVolumeInfoSchema),
});

const GoogleBooksResponseSchema = Schema.Struct({
  items: Schema.optional(Schema.Array(GoogleBooksItemSchema)),
});

function nonEmptyTrimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanIsbn(isbn: string | undefined): string | undefined {
  if (isbn === undefined) return undefined;
  const cleaned = isbn.replace(/[^0-9Xx]/g, "");
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeAuthors(
  authors: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (authors === undefined) return ["Unknown"];
  const cleaned = authors
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
  return cleaned.length > 0 ? cleaned : ["Unknown"];
}

function normalizeTags(
  tags: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (tags === undefined) return [];
  return tags
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 6);
}

function decodeProviderPayload<A, I>(
  provider: "openlibrary" | "googlebooks",
  schema: Schema.Schema<A, I>,
  payload: unknown,
): Effect.Effect<A, MetadataFetchError> {
  return Schema.decodeUnknown(schema)(payload).pipe(
    Effect.mapError(
      (err) =>
        new MetadataFetchError({
          provider,
          message: `Invalid ${provider} response: ${ParseResult.TreeFormatter.formatErrorSync(err)}`,
        }),
    ),
  );
}

function fetchJson(
  fetchFn: typeof globalThis.fetch,
  provider: "openlibrary" | "googlebooks",
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
): Effect.Effect<unknown, MetadataFetchError> {
  return Effect.tryPromise({
    try: async () => {
      const resp = await fetchFn(url, {
        ...(headers !== undefined ? { headers } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} from ${provider}`);
      }
      return await resp.json();
    },
    catch: (cause) =>
      new MetadataFetchError({
        provider,
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });
}

function coverExtensionFromResponse(
  contentType: string,
  urlPathname: string,
): string {
  const lowerType = contentType.toLowerCase();
  if (lowerType.includes("png")) return ".png";
  if (lowerType.includes("webp")) return ".webp";
  if (lowerType.includes("gif")) return ".gif";
  if (lowerType.includes("jpeg") || lowerType.includes("jpg")) return ".jpg";

  const lowerPath = urlPathname.toLowerCase();
  if (lowerPath.endsWith(".png")) return ".png";
  if (lowerPath.endsWith(".webp")) return ".webp";
  if (lowerPath.endsWith(".gif")) return ".gif";
  return ".jpg";
}

function makeMetadataFetcher(
  options: MetadataFetcherOptions = {},
): MetadataFetcherShape {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const searchTimeoutMs =
    options.searchTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
  const coverTimeoutMs = options.coverTimeoutMs ?? DEFAULT_COVER_TIMEOUT_MS;
  const maxCoverBytes = options.maxCoverBytes ?? DEFAULT_MAX_COVER_BYTES;

  const searchOpenLibrary = (
    query: MetadataSearchQuery,
  ): Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError> =>
    Effect.gen(function* () {
      const params = new URLSearchParams();
      const isbn = cleanIsbn(query.isbn);
      if (isbn !== undefined) {
        params.set("isbn", isbn);
      } else {
        const title = nonEmptyTrimmed(query.title);
        const author = nonEmptyTrimmed(query.author);
        if (title !== undefined) params.set("title", title);
        if (author !== undefined) params.set("author", author);
      }
      params.set("limit", String(query.limit));

      const url = `https://openlibrary.org/search.json?${params.toString()}`;
      const rawJson = yield* fetchJson(
        fetchFn,
        "openlibrary",
        url,
        searchTimeoutMs,
        { "User-Agent": "FolioDesktop/0.1 (book-library-manager)" },
      );
      const parsed = yield* decodeProviderPayload(
        "openlibrary",
        OpenLibraryResponseSchema,
        rawJson,
      );

      return (parsed.docs ?? []).map((doc): MetadataCandidate => {
        const title = nonEmptyTrimmed(doc.title) ?? "Untitled";
        const publisher = nonEmptyTrimmed(doc.publisher?.[0]);
        const publishedDate =
          doc.first_publish_year !== undefined
            ? String(doc.first_publish_year)
            : undefined;
        const docIsbn = nonEmptyTrimmed(
          doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0],
        );
        const coverUrl =
          doc.cover_i !== undefined
            ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
            : undefined;

        return {
          source: "openlibrary",
          title,
          authors: normalizeAuthors(doc.author_name),
          ...(publisher !== undefined ? { publisher } : {}),
          ...(publishedDate !== undefined ? { publishedDate } : {}),
          ...(docIsbn !== undefined ? { isbn: docIsbn } : {}),
          tags: normalizeTags(doc.subject),
          ...(coverUrl !== undefined ? { coverUrl } : {}),
        };
      });
    });

  const searchGoogleBooks = (
    query: MetadataSearchQuery,
  ): Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError> =>
    Effect.gen(function* () {
      const parts: string[] = [];
      const isbn = cleanIsbn(query.isbn);
      if (isbn !== undefined) {
        parts.push(`isbn:${isbn}`);
      } else {
        const title = nonEmptyTrimmed(query.title);
        const author = nonEmptyTrimmed(query.author);
        if (title !== undefined) parts.push(`intitle:${title}`);
        if (author !== undefined) parts.push(`inauthor:${author}`);
      }
      if (parts.length === 0) {
        return [];
      }

      const params = new URLSearchParams({
        q: parts.join(" "),
        maxResults: String(query.limit),
      });
      const url = `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
      const rawJson = yield* fetchJson(
        fetchFn,
        "googlebooks",
        url,
        searchTimeoutMs,
      );
      const parsed = yield* decodeProviderPayload(
        "googlebooks",
        GoogleBooksResponseSchema,
        rawJson,
      );

      const candidates: MetadataCandidate[] = [];
      for (const item of parsed.items ?? []) {
        const info = item.volumeInfo;
        if (info === undefined) continue;

        const title = nonEmptyTrimmed(info.title) ?? "Untitled";
        const publisher = nonEmptyTrimmed(info.publisher);
        const publishedDate = nonEmptyTrimmed(info.publishedDate);
        const description = nonEmptyTrimmed(info.description);
        const isbn13 = info.industryIdentifiers?.find(
          (i) => i.type === "ISBN_13",
        )?.identifier;
        const isbn10 = info.industryIdentifiers?.find(
          (i) => i.type === "ISBN_10",
        )?.identifier;
        const candidateIsbn = nonEmptyTrimmed(isbn13 ?? isbn10);
        const rawCover = nonEmptyTrimmed(
          info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail,
        );
        const coverUrl =
          rawCover !== undefined
            ? rawCover
                .replace(/^http:\/\//, "https://")
                .replace("&edge=curl", "")
            : undefined;

        candidates.push({
          source: "googlebooks",
          title,
          authors: normalizeAuthors(info.authors),
          ...(publisher !== undefined ? { publisher } : {}),
          ...(publishedDate !== undefined ? { publishedDate } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(candidateIsbn !== undefined ? { isbn: candidateIsbn } : {}),
          tags: normalizeTags(info.categories),
          ...(coverUrl !== undefined ? { coverUrl } : {}),
        });
      }

      return candidates;
    });

  const searchOnlineMetadata = (
    query: MetadataSearchQuery,
  ): Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError> =>
    Effect.gen(function* () {
      const hasCriteria =
        cleanIsbn(query.isbn) !== undefined ||
        nonEmptyTrimmed(query.title) !== undefined ||
        nonEmptyTrimmed(query.author) !== undefined;
      if (!hasCriteria) {
        return [];
      }

      const [gbResult, olResult] = yield* Effect.all(
        [
          Effect.either(searchGoogleBooks(query)),
          Effect.either(searchOpenLibrary(query)),
        ],
        { concurrency: "unbounded" },
      );

      if (Either.isLeft(gbResult) && Either.isLeft(olResult)) {
        return yield* Effect.fail(
          new MetadataFetchError({
            message: `All metadata providers failed (googlebooks: ${gbResult.left.message}; openlibrary: ${olResult.left.message})`,
          }),
        );
      }

      const merged: MetadataCandidate[] = [];
      if (Either.isRight(gbResult)) {
        merged.push(...gbResult.right);
      }
      if (Either.isRight(olResult)) {
        merged.push(...olResult.right);
      }
      return merged.slice(0, query.limit * 2);
    });

  const downloadCover = (
    coverUrl: string,
  ): Effect.Effect<DownloadedCover, MetadataFetchError> =>
    Effect.gen(function* () {
      const parsedUrl = yield* Effect.try({
        try: () => new URL(coverUrl),
        catch: () =>
          new MetadataFetchError({
            message: `Invalid cover URL: ${coverUrl}`,
          }),
      });

      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return yield* Effect.fail(
          new MetadataFetchError({
            message: `Unsupported cover URL protocol "${parsedUrl.protocol}" (only http: and https: are allowed)`,
          }),
        );
      }

      const response = yield* Effect.tryPromise({
        try: () =>
          fetchFn(parsedUrl.toString(), {
            headers: { "User-Agent": "FolioDesktop/0.1" },
            signal: AbortSignal.timeout(coverTimeoutMs),
          }),
        catch: (cause) =>
          new MetadataFetchError({
            message: `Failed to download cover: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      });

      const cancelBody = (): Effect.Effect<void> =>
        Effect.promise(() =>
          response.body !== null
            ? response.body.cancel().catch(() => undefined)
            : Promise.resolve(),
        );

      if (!response.ok) {
        yield* cancelBody();
        return yield* Effect.fail(
          new MetadataFetchError({
            message: `Failed to download cover (HTTP ${response.status}): ${coverUrl}`,
          }),
        );
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader !== null) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > maxCoverBytes) {
          yield* cancelBody();
          return yield* Effect.fail(
            new MetadataFetchError({
              message: `Cover image exceeds maximum size of ${maxCoverBytes} bytes`,
            }),
          );
        }
      }

      if (response.body === null) {
        return yield* Effect.fail(
          new MetadataFetchError({
            message: `Downloaded cover image is empty: ${coverUrl}`,
          }),
        );
      }

      const bodyStream = response.body;
      const bytes = yield* Effect.tryPromise({
        try: async () => {
          const reader = bodyStream.getReader();
          const chunks: Uint8Array[] = [];
          let totalBytes = 0;

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              totalBytes += value.byteLength;
              if (totalBytes > maxCoverBytes) {
                await reader.cancel().catch(() => undefined);
                throw new MetadataFetchError({
                  message: `Cover image exceeds maximum size of ${maxCoverBytes} bytes`,
                });
              }
              chunks.push(value);
            }
          } finally {
            reader.releaseLock();
          }

          const merged = new Uint8Array(totalBytes);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          return merged;
        },
        catch: (cause) =>
          cause instanceof MetadataFetchError
            ? cause
            : new MetadataFetchError({
                message: `Failed to read cover response body: ${cause instanceof Error ? cause.message : String(cause)}`,
              }),
      });

      if (bytes.byteLength === 0) {
        return yield* Effect.fail(
          new MetadataFetchError({
            message: `Downloaded cover image is empty: ${coverUrl}`,
          }),
        );
      }

      const contentType = response.headers.get("content-type") ?? "";
      const ext = coverExtensionFromResponse(contentType, parsedUrl.pathname);

      return { bytes, ext };
    });

  return {
    searchOnlineMetadata,
    downloadCover,
  };
}

export function makeMetadataFetcherLayer(
  options: MetadataFetcherOptions = {},
): Layer.Layer<MetadataFetcher> {
  return Layer.succeed(MetadataFetcher, makeMetadataFetcher(options));
}

export const MetadataFetcherLive: Layer.Layer<MetadataFetcher> =
  makeMetadataFetcherLayer();
