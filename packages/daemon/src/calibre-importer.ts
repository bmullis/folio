import { Database } from "bun:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer, ParseResult, Schema } from "effect";
import {
  DatabaseError,
  StorageError,
  ValidationError,
  type CalibreImportItemError,
  type CalibreImportPreview,
  type CalibreImportResult,
} from "@folio/schema";
import { LibraryRepo } from "./db";
import { FileStorage, normalizeFormatExtension } from "./file-storage";

const TableNameRowSchema = Schema.Struct({
  name: Schema.String,
});

const CalibreBookRowSchema = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  pubdate: Schema.NullOr(Schema.String),
  series_index: Schema.NullOr(Schema.Number),
  isbn: Schema.NullOr(Schema.String),
  path: Schema.NullOr(Schema.String),
  has_cover: Schema.NullOr(Schema.Number),
});

const CalibreAuthorLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  name: Schema.String,
});

const CalibreDataRowSchema = Schema.Struct({
  book_id: Schema.Int,
  format: Schema.String,
  name: Schema.String,
});

const CalibreTagLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  name: Schema.String,
});

const CalibreSeriesLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  name: Schema.String,
});

const CalibrePublisherLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  name: Schema.String,
});

const CalibreRatingLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  rating: Schema.NullOr(Schema.Number),
});

const CalibreCommentRowSchema = Schema.Struct({
  book_id: Schema.Int,
  text: Schema.NullOr(Schema.String),
});

const CalibreIdentifierRowSchema = Schema.Struct({
  book_id: Schema.Int,
  type: Schema.NullOr(Schema.String),
  val: Schema.NullOr(Schema.String),
});

const CalibreLanguageLinkRowSchema = Schema.Struct({
  book_id: Schema.Int,
  lang_code: Schema.NullOr(Schema.String),
});

interface ScannedCalibreFormat {
  readonly format: string;
  readonly name: string;
}

interface ScannedCalibreBook {
  readonly calibreId: number;
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
  readonly series: string | null;
  readonly seriesIndex: number | null;
  readonly description: string | null;
  readonly publisher: string | null;
  readonly publishedDate: string | null;
  readonly language: string | null;
  readonly isbn: string | null;
  readonly rating: number | null;
  readonly tags: ReadonlyArray<string>;
  readonly relativePath: string;
  readonly hasCover: boolean;
  readonly formats: ReadonlyArray<ScannedCalibreFormat>;
}

type ConfinedFileResult =
  | { readonly status: "ok"; readonly filePath: string }
  | { readonly status: "missing" }
  | { readonly status: "escaped" };

interface ValidatedCalibreDirectory {
  readonly resolvedDir: string;
  readonly realDir: string;
  readonly dbPath: string;
}

export interface CalibreImporterShape {
  readonly preview: (
    calibreDir: string,
  ) => Effect.Effect<
    CalibreImportPreview,
    ValidationError | StorageError | DatabaseError
  >;
  readonly importLibrary: (
    calibreDir: string,
  ) => Effect.Effect<
    CalibreImportResult,
    ValidationError | StorageError | DatabaseError
  >;
}

export class CalibreImporter extends Context.Tag(
  "@folio/daemon/CalibreImporter",
)<CalibreImporter, CalibreImporterShape>() {}

const SAMPLE_TITLES_LIMIT = 10;

export function convertCalibreRating(
  rawRating: number | null | undefined,
): number | null {
  if (
    rawRating === null ||
    rawRating === undefined ||
    !Number.isFinite(rawRating) ||
    rawRating <= 0
  ) {
    return null;
  }
  return Math.max(1, Math.min(5, Math.round(rawRating / 2)));
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: " ",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201C",
  rdquo: "\u201D",
};

export function stripHtmlToPlainText(rawHtml: string | null): string | null {
  if (rawHtml === null) {
    return null;
  }

  const withBreaks = rawHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "");

  const decoded = withBreaks
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      if (!Number.isSafeInteger(code) || code < 0 || code > 0x10ffff) {
        return match;
      }
      return String.fromCodePoint(code);
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isSafeInteger(code) || code < 0 || code > 0x10ffff) {
        return match;
      }
      return String.fromCodePoint(code);
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      const lower = name.toLowerCase();
      if (lower === "amp") {
        return "&";
      }
      const replacement = NAMED_HTML_ENTITIES[lower];
      return replacement !== undefined ? replacement : match;
    });

  const normalized = decoded
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return normalized.length > 0 ? normalized : null;
}

export function normalizeCalibrePubDate(rawDate: string | null): string | null {
  if (rawDate === null) {
    return null;
  }
  const trimmed = rawDate.trim();
  if (trimmed.length === 0 || trimmed.startsWith("0101-01-01")) {
    return null;
  }
  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/.exec(trimmed);
  const datePart = isoMatch?.[1];
  return datePart !== undefined ? datePart : trimmed;
}

function isInsideDirectory(dirPath: string, candidatePath: string): boolean {
  const rel = path.relative(dirPath, candidatePath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isSameOrInsideDirectory(
  dirPath: string,
  candidatePath: string,
): boolean {
  const rel = path.relative(dirPath, candidatePath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isEnoent(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "ENOENT"
  );
}

function resolveConfinedBookDir(
  resolvedCalibreDir: string,
  relativeBookPath: string,
): string | null {
  const trimmed = relativeBookPath.trim();
  if (trimmed.length === 0) {
    return resolvedCalibreDir;
  }
  if (path.isAbsolute(trimmed)) {
    return null;
  }
  const candidate = path.resolve(resolvedCalibreDir, trimmed);
  return isSameOrInsideDirectory(resolvedCalibreDir, candidate)
    ? candidate
    : null;
}

function resolveConfinedFile(
  resolvedCalibreDir: string,
  realCalibreDir: string,
  bookDir: string,
  fileName: string,
): Effect.Effect<ConfinedFileResult, StorageError> {
  if (fileName.length === 0 || path.isAbsolute(fileName)) {
    return Effect.succeed({ status: "escaped" });
  }

  const candidate = path.resolve(bookDir, fileName);
  if (!isInsideDirectory(resolvedCalibreDir, candidate)) {
    return Effect.succeed({ status: "escaped" });
  }

  return Effect.tryPromise({
    try: async (): Promise<ConfinedFileResult> => {
      const realTarget = await fs.realpath(candidate);
      if (!isInsideDirectory(realCalibreDir, realTarget)) {
        return { status: "escaped" };
      }
      const stat = await fs.stat(realTarget);
      if (!stat.isFile()) {
        return { status: "missing" };
      }
      return { status: "ok", filePath: realTarget };
    },
    catch: (cause) => cause,
  }).pipe(
    Effect.catchAll((cause) => {
      if (isEnoent(cause)) {
        return Effect.succeed<ConfinedFileResult>({ status: "missing" });
      }
      return Effect.fail(
        new StorageError({
          message: cause instanceof Error ? cause.message : String(cause),
          path: candidate,
        }),
      );
    }),
  );
}

function resolveConfinedFormatFile(
  dir: ValidatedCalibreDirectory,
  bookDir: string,
  format: ScannedCalibreFormat,
): Effect.Effect<ConfinedFileResult, StorageError> {
  const lowerExt = format.format.trim().toLowerCase();
  const primaryName = `${format.name}.${lowerExt}`;
  return resolveConfinedFile(
    dir.resolvedDir,
    dir.realDir,
    bookDir,
    primaryName,
  ).pipe(
    Effect.flatMap((primaryResult) => {
      if (primaryResult.status !== "missing") {
        return Effect.succeed(primaryResult);
      }
      const rawExt = format.format.trim();
      if (rawExt === lowerExt || rawExt.length === 0) {
        return Effect.succeed(primaryResult);
      }
      return resolveConfinedFile(
        dir.resolvedDir,
        dir.realDir,
        bookDir,
        `${format.name}.${rawExt}`,
      );
    }),
  );
}

function validateCalibreDirectory(
  rawCalibreDir: string,
): Effect.Effect<ValidatedCalibreDirectory, ValidationError> {
  const trimmed = rawCalibreDir.trim();
  if (trimmed.length === 0) {
    return Effect.fail(
      new ValidationError({
        message: "Calibre library directory path is required",
        field: "calibreDir",
      }),
    );
  }

  const resolvedDir = path.resolve(trimmed);
  const dbPath = path.join(resolvedDir, "metadata.db");

  return Effect.tryPromise({
    try: async (): Promise<ValidatedCalibreDirectory> => {
      const dirStat = await fs.stat(resolvedDir);
      if (!dirStat.isDirectory()) {
        throw new Error(`Calibre path is not a directory: ${resolvedDir}`);
      }
      const dbStat = await fs.stat(dbPath);
      if (!dbStat.isFile()) {
        throw new Error(`Calibre metadata.db is not a file: ${dbPath}`);
      }
      const realDir = await fs.realpath(resolvedDir);
      return { resolvedDir, realDir, dbPath };
    },
    catch: (cause) =>
      new ValidationError({
        message:
          cause instanceof Error
            ? cause.message
            : `Invalid Calibre library directory: ${resolvedDir}`,
        field: "calibreDir",
      }),
  });
}

function queryCalibreRows<A, I>(
  db: Database,
  sql: string,
  schema: Schema.Schema<A, I>,
  operation: string,
): Effect.Effect<A, ValidationError> {
  return Effect.try({
    try: () => db.query(sql).all(),
    catch: (cause) =>
      new ValidationError({
        message: `Failed reading Calibre metadata.db (${operation}): ${cause instanceof Error ? cause.message : String(cause)}`,
        field: "calibreDir",
      }),
  }).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknown(schema)(raw).pipe(
        Effect.mapError(
          (err) =>
            new ValidationError({
              message: `Invalid Calibre metadata.db schema (${operation}): ${ParseResult.TreeFormatter.formatErrorSync(err)}`,
              field: "calibreDir",
            }),
        ),
      ),
    ),
  );
}

function scanCalibreMetadataDb(
  dbPath: string,
): Effect.Effect<ReadonlyArray<ScannedCalibreBook>, ValidationError> {
  return Effect.scoped(
    Effect.gen(function* () {
      const db = yield* Effect.acquireRelease(
        Effect.try({
          try: () => new Database(dbPath, { readonly: true }),
          catch: (cause) =>
            new ValidationError({
              message: `Failed to open Calibre metadata.db read-only: ${cause instanceof Error ? cause.message : String(cause)}`,
              field: "calibreDir",
            }),
        }),
        (handle) =>
          Effect.sync(() => {
            try {
              handle.close();
            } catch {
              // Ignore close errors
            }
          }),
      );

      const tableRows = yield* queryCalibreRows(
        db,
        "SELECT name FROM sqlite_master WHERE type = 'table'",
        Schema.Array(TableNameRowSchema),
        "sqlite_master",
      );
      const tables = new Set(tableRows.map((row) => row.name.toLowerCase()));

      if (!tables.has("books")) {
        return yield* Effect.fail(
          new ValidationError({
            message: "metadata.db is not a valid Calibre database (missing books table)",
            field: "calibreDir",
          }),
        );
      }

      const bookRows = yield* queryCalibreRows(
        db,
        "SELECT id, title, pubdate, series_index, isbn, path, has_cover FROM books ORDER BY id ASC",
        Schema.Array(CalibreBookRowSchema),
        "books",
      );

      const authorsByBook = new Map<number, string[]>();
      if (tables.has("authors") && tables.has("books_authors_link")) {
        const authorRows = yield* queryCalibreRows(
          db,
          "SELECT bal.book AS book_id, a.name AS name FROM books_authors_link bal JOIN authors a ON a.id = bal.author ORDER BY bal.id ASC",
          Schema.Array(CalibreAuthorLinkRowSchema),
          "authors",
        );
        for (const row of authorRows) {
          const clean = row.name.trim();
          if (clean.length === 0) continue;
          const list = authorsByBook.get(row.book_id);
          if (list !== undefined) {
            list.push(clean);
          } else {
            authorsByBook.set(row.book_id, [clean]);
          }
        }
      }

      const formatsByBook = new Map<number, ScannedCalibreFormat[]>();
      if (tables.has("data")) {
        const dataRows = yield* queryCalibreRows(
          db,
          "SELECT book AS book_id, format, name FROM data ORDER BY id ASC",
          Schema.Array(CalibreDataRowSchema),
          "data",
        );
        for (const row of dataRows) {
          const cleanFormat = row.format.trim();
          const cleanName = row.name.trim();
          if (cleanFormat.length === 0 || cleanName.length === 0) continue;
          const item: ScannedCalibreFormat = {
            format: cleanFormat,
            name: cleanName,
          };
          const list = formatsByBook.get(row.book_id);
          if (list !== undefined) {
            list.push(item);
          } else {
            formatsByBook.set(row.book_id, [item]);
          }
        }
      }

      const tagsByBook = new Map<number, string[]>();
      if (tables.has("tags") && tables.has("books_tags_link")) {
        const tagRows = yield* queryCalibreRows(
          db,
          "SELECT btl.book AS book_id, t.name AS name FROM books_tags_link btl JOIN tags t ON t.id = btl.tag ORDER BY t.name COLLATE NOCASE ASC",
          Schema.Array(CalibreTagLinkRowSchema),
          "tags",
        );
        for (const row of tagRows) {
          const clean = row.name.trim();
          if (clean.length === 0) continue;
          const list = tagsByBook.get(row.book_id);
          if (list !== undefined) {
            list.push(clean);
          } else {
            tagsByBook.set(row.book_id, [clean]);
          }
        }
      }

      const seriesByBook = new Map<number, string>();
      if (tables.has("series") && tables.has("books_series_link")) {
        const seriesRows = yield* queryCalibreRows(
          db,
          "SELECT bsl.book AS book_id, s.name AS name FROM books_series_link bsl JOIN series s ON s.id = bsl.series",
          Schema.Array(CalibreSeriesLinkRowSchema),
          "series",
        );
        for (const row of seriesRows) {
          const clean = row.name.trim();
          if (clean.length > 0) {
            seriesByBook.set(row.book_id, clean);
          }
        }
      }

      const publisherByBook = new Map<number, string>();
      if (tables.has("publishers") && tables.has("books_publishers_link")) {
        const publisherRows = yield* queryCalibreRows(
          db,
          "SELECT bpl.book AS book_id, p.name AS name FROM books_publishers_link bpl JOIN publishers p ON p.id = bpl.publisher",
          Schema.Array(CalibrePublisherLinkRowSchema),
          "publishers",
        );
        for (const row of publisherRows) {
          const clean = row.name.trim();
          if (clean.length > 0) {
            publisherByBook.set(row.book_id, clean);
          }
        }
      }

      const ratingByBook = new Map<number, number | null>();
      if (tables.has("ratings") && tables.has("books_ratings_link")) {
        const ratingRows = yield* queryCalibreRows(
          db,
          "SELECT brl.book AS book_id, r.rating AS rating FROM books_ratings_link brl JOIN ratings r ON r.id = brl.rating",
          Schema.Array(CalibreRatingLinkRowSchema),
          "ratings",
        );
        for (const row of ratingRows) {
          ratingByBook.set(row.book_id, convertCalibreRating(row.rating));
        }
      }

      const descriptionByBook = new Map<number, string | null>();
      if (tables.has("comments")) {
        const commentRows = yield* queryCalibreRows(
          db,
          "SELECT book AS book_id, text FROM comments",
          Schema.Array(CalibreCommentRowSchema),
          "comments",
        );
        for (const row of commentRows) {
          descriptionByBook.set(row.book_id, stripHtmlToPlainText(row.text));
        }
      }

      const isbnIdentifierByBook = new Map<number, string>();
      if (tables.has("identifiers")) {
        const identifierRows = yield* queryCalibreRows(
          db,
          "SELECT book AS book_id, type, val FROM identifiers",
          Schema.Array(CalibreIdentifierRowSchema),
          "identifiers",
        );
        for (const row of identifierRows) {
          const idType = row.type?.trim().toLowerCase();
          const idVal = row.val?.trim();
          if (idType === "isbn" && idVal !== undefined && idVal.length > 0) {
            isbnIdentifierByBook.set(row.book_id, idVal);
          }
        }
      }

      const languageByBook = new Map<number, string>();
      if (tables.has("languages") && tables.has("books_languages_link")) {
        const langRows = yield* queryCalibreRows(
          db,
          "SELECT bll.book AS book_id, l.lang_code AS lang_code FROM books_languages_link bll JOIN languages l ON l.id = bll.lang_code",
          Schema.Array(CalibreLanguageLinkRowSchema),
          "languages",
        );
        for (const row of langRows) {
          const clean = row.lang_code?.trim();
          if (clean !== undefined && clean.length > 0) {
            languageByBook.set(row.book_id, clean);
          }
        }
      }

      return bookRows.map((row): ScannedCalibreBook => {
        const trimmedTitle = row.title.trim();
        const title =
          trimmedTitle.length > 0 ? trimmedTitle : `Untitled Book ${row.id}`;
        const series = seriesByBook.get(row.id) ?? null;
        const seriesIndex = series !== null ? row.series_index : null;
        const bookIsbn = row.isbn?.trim();
        const isbn =
          isbnIdentifierByBook.get(row.id) ??
          (bookIsbn !== undefined && bookIsbn.length > 0 ? bookIsbn : null);

        return {
          calibreId: row.id,
          title,
          authors: authorsByBook.get(row.id) ?? [],
          series,
          seriesIndex,
          description: descriptionByBook.get(row.id) ?? null,
          publisher: publisherByBook.get(row.id) ?? null,
          publishedDate: normalizeCalibrePubDate(row.pubdate),
          language: languageByBook.get(row.id) ?? null,
          isbn,
          rating: ratingByBook.get(row.id) ?? null,
          tags: tagsByBook.get(row.id) ?? [],
          relativePath: row.path ?? "",
          hasCover: (row.has_cover ?? 0) !== 0,
          formats: formatsByBook.get(row.id) ?? [],
        };
      });
    }),
  );
}

interface PreparedFormat {
  readonly formatExt: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

export const CalibreImporterLive: Layer.Layer<
  CalibreImporter,
  never,
  LibraryRepo | FileStorage
> = Layer.effect(
  CalibreImporter,
  Effect.gen(function* () {
    const repo = yield* LibraryRepo;
    const storage = yield* FileStorage;

    const preview = (
      calibreDir: string,
    ): Effect.Effect<
      CalibreImportPreview,
      ValidationError | StorageError | DatabaseError
    > =>
      Effect.gen(function* () {
        const validated = yield* validateCalibreDirectory(calibreDir);
        const books = yield* scanCalibreMetadataDb(validated.dbPath);

        let totalFormats = 0;
        let duplicateFormats = 0;
        let newBooks = 0;
        const uniqueTags = new Set<string>();
        const uniqueSeries = new Set<string>();
        const seenHashes = new Set<string>();

        for (const book of books) {
          for (const tag of book.tags) {
            uniqueTags.add(tag.toLowerCase());
          }
          if (book.series !== null) {
            uniqueSeries.add(book.series.toLowerCase());
          }

          const bookDir = resolveConfinedBookDir(
            validated.resolvedDir,
            book.relativePath,
          );
          if (bookDir === null) {
            continue;
          }

          let newFormatCountForBook = 0;
          let matchedExistingBookInFolio = false;

          for (const fmt of book.formats) {
            const resolved = yield* resolveConfinedFormatFile(
              validated,
              bookDir,
              fmt,
            );
            if (resolved.status !== "ok") {
              continue;
            }

            const bytes = yield* storage.readFile(resolved.filePath);
            if (bytes.byteLength === 0) {
              continue;
            }

            totalFormats += 1;
            const sha256 = storage.hashBytes(bytes);
            const existing = yield* repo.findFormatBySha256(sha256);

            if (existing !== null) {
              duplicateFormats += 1;
              matchedExistingBookInFolio = true;
            } else if (seenHashes.has(sha256)) {
              duplicateFormats += 1;
            } else {
              seenHashes.add(sha256);
              newFormatCountForBook += 1;
            }
          }

          if (newFormatCountForBook > 0 && !matchedExistingBookInFolio) {
            newBooks += 1;
          }
        }

        return {
          calibreDir: validated.resolvedDir,
          totalBooks: books.length,
          totalFormats,
          duplicateFormats,
          newBooks,
          tagsCount: uniqueTags.size,
          seriesCount: uniqueSeries.size,
          sampleTitles: books
            .slice(0, SAMPLE_TITLES_LIMIT)
            .map((book) => book.title),
        };
      });

    const importLibrary = (
      calibreDir: string,
    ): Effect.Effect<
      CalibreImportResult,
      ValidationError | StorageError | DatabaseError
    > =>
      Effect.gen(function* () {
        const validated = yield* validateCalibreDirectory(calibreDir);
        const books = yield* scanCalibreMetadataDb(validated.dbPath);

        let imported = 0;
        let skippedDuplicates = 0;
        let failed = 0;
        const errors: CalibreImportItemError[] = [];

        for (const book of books) {
          const bookDir = resolveConfinedBookDir(
            validated.resolvedDir,
            book.relativePath,
          );
          if (bookDir === null) {
            failed += 1;
            errors.push({
              title: book.title,
              message: "Book path escapes Calibre library directory",
            });
            continue;
          }

          if (book.formats.length === 0) {
            failed += 1;
            errors.push({
              title: book.title,
              message: "No ebook format files listed in Calibre metadata",
            });
            continue;
          }

          const newFormats: PreparedFormat[] = [];
          const bookFormatHashes = new Set<string>();
          let existingBookId: number | null = null;
          let skippedForBook = 0;
          let hadEscapedFormat = false;
          let formatReadError: string | null = null;

          for (const fmt of book.formats) {
            const resolved = yield* resolveConfinedFormatFile(
              validated,
              bookDir,
              fmt,
            );
            if (resolved.status === "escaped") {
              hadEscapedFormat = true;
              continue;
            }
            if (resolved.status === "missing") {
              continue;
            }

            const readResult = yield* storage
              .readFile(resolved.filePath)
              .pipe(Effect.either);
            if (readResult._tag === "Left") {
              formatReadError = readResult.left.message;
              continue;
            }

            const bytes = readResult.right;
            if (bytes.byteLength === 0) {
              continue;
            }

            const sha256 = storage.hashBytes(bytes);
            const existing = yield* repo.findFormatBySha256(sha256);
            if (existing !== null) {
              skippedDuplicates += 1;
              skippedForBook += 1;
              if (existingBookId === null) {
                existingBookId = existing.bookId;
              }
              continue;
            }

            if (bookFormatHashes.has(sha256)) {
              skippedDuplicates += 1;
              skippedForBook += 1;
              continue;
            }

            bookFormatHashes.add(sha256);
            newFormats.push({
              formatExt: normalizeFormatExtension(fmt.format),
              bytes,
              sha256,
            });
          }

          if (newFormats.length === 0) {
            if (skippedForBook > 0 && !hadEscapedFormat) {
              continue;
            }
            failed += 1;
            errors.push({
              title: book.title,
              message: hadEscapedFormat
                ? "Format path escapes Calibre library directory"
                : (formatReadError ??
                  "No readable format files found for book"),
            });
            continue;
          }

          const persistBookEffect: Effect.Effect<
            void,
            StorageError | DatabaseError
          > = Effect.gen(function* () {
            if (existingBookId !== null) {
              const targetBook = yield* repo
                .getBook(existingBookId)
                .pipe(
                  Effect.catchTag("BookNotFoundError", () =>
                    Effect.succeed(null),
                  ),
                );
              if (targetBook !== null) {
                for (const prepared of newFormats) {
                  const stored = yield* storage.storeBookFormat({
                    bookId: targetBook.id,
                    title: targetBook.title,
                    extension: prepared.formatExt,
                    bytes: prepared.bytes,
                    sha256: prepared.sha256,
                  });
                  yield* repo.upsertFormat({
                    bookId: targetBook.id,
                    format: prepared.formatExt,
                    filePath: stored.filePath,
                    sizeBytes: stored.sizeBytes,
                    sha256: stored.sha256,
                  });
                }
                return;
              }
            }

            const created = yield* repo.createBook({
              title: book.title,
              authors: [...book.authors],
              series: book.series,
              seriesIndex: book.seriesIndex,
              description: book.description,
              publisher: book.publisher,
              publishedDate: book.publishedDate,
              language: book.language,
              isbn: book.isbn,
              rating: book.rating,
              readingStatus: "unread",
              tags: [...book.tags],
            });

            let savedCoverPath: string | null = null;
            yield* Effect.gen(function* () {
              for (const prepared of newFormats) {
                const stored = yield* storage.storeBookFormat({
                  bookId: created.id,
                  title: created.title,
                  extension: prepared.formatExt,
                  bytes: prepared.bytes,
                  sha256: prepared.sha256,
                });
                yield* repo.upsertFormat({
                  bookId: created.id,
                  format: prepared.formatExt,
                  filePath: stored.filePath,
                  sizeBytes: stored.sizeBytes,
                  sha256: stored.sha256,
                });
              }

              if (book.hasCover) {
                const coverResolved = yield* resolveConfinedFile(
                  validated.resolvedDir,
                  validated.realDir,
                  bookDir,
                  "cover.jpg",
                );
                if (coverResolved.status === "ok") {
                  const coverBytes = yield* storage.readFile(
                    coverResolved.filePath,
                  );
                  if (coverBytes.byteLength > 0) {
                    savedCoverPath = yield* storage.storeCover({
                      bookId: created.id,
                      bytes: coverBytes,
                      extension: ".jpg",
                    });
                    yield* repo
                      .updateBook(created.id, { coverPath: savedCoverPath })
                      .pipe(
                        Effect.catchTag("BookNotFoundError", (err) =>
                          Effect.fail(
                            new DatabaseError({
                              message: `Book ${err.bookId} disappeared during Calibre import`,
                              operation: "calibreImport.updateCoverPath",
                            }),
                          ),
                        ),
                      );
                  }
                }
              }
            }).pipe(
              Effect.onError(() =>
                Effect.all([
                  storage
                    .deleteBookFiles(created.id, savedCoverPath)
                    .pipe(Effect.ignore),
                  repo.deleteBook(created.id).pipe(Effect.ignore),
                ]).pipe(Effect.asVoid),
              ),
            );
          });

          const persistResult = yield* persistBookEffect.pipe(Effect.either);
          if (persistResult._tag === "Left") {
            failed += 1;
            errors.push({
              title: book.title,
              message: persistResult.left.message,
            });
          } else {
            imported += 1;
          }
        }

        return {
          imported,
          skippedDuplicates,
          failed,
          errors,
        };
      });

    return {
      preview,
      importLibrary,
    };
  }),
);
