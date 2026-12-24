import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { Context, Effect, Exit, Layer, ParseResult, Schema } from "effect";
import {
  Book,
  BookFormat,
  BookNotFoundError,
  ClippingType,
  Collection,
  CollectionFacet,
  CollectionNotFoundError,
  CountFacet,
  CreateBookInput,
  type CreateCollectionInputEncoded,
  DatabaseError,
  DeviceProfile,
  DeviceSync,
  Highlight,
  HighlightNotFoundError,
  LibraryFacets,
  ListBooksQuery,
  type ListHighlightsQuery,
  NonNegativeInt,
  PortNumber,
  ProgressPercent,
  Rating,
  ReaderMode,
  ReadingProgress,
  ReadingStatus,
  TransportPreference,
  UpdateBookInput,
  UpdateCollectionInput,
  type UpdateReadingProgressInput,
  ValidationError,
} from "@folio/schema";

const BookRowSchema = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  sort_title: Schema.String,
  authors_json: Schema.String,
  series: Schema.NullOr(Schema.String),
  series_index: Schema.NullOr(Schema.Number),
  description: Schema.NullOr(Schema.String),
  publisher: Schema.NullOr(Schema.String),
  published_date: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  isbn: Schema.NullOr(Schema.String),
  rating: Schema.NullOr(Rating),
  reading_status: ReadingStatus,
  cover_path: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
});

const BookFormatRowSchema = Schema.Struct({
  id: Schema.Int,
  book_id: Schema.Int,
  format: Schema.NonEmptyString,
  file_path: Schema.NonEmptyString,
  size_bytes: NonNegativeInt,
  sha256: Schema.NullOr(Schema.String),
  created_at: Schema.String,
});

const BookTagRowSchema = Schema.Struct({
  book_id: Schema.Int,
  name: Schema.NonEmptyString,
});

const BookCollectionRowSchema = Schema.Struct({
  book_id: Schema.Int,
  id: Schema.Int,
  name: Schema.NonEmptyString,
});

const DeviceSyncRowSchema = Schema.Struct({
  book_id: Schema.Int,
  remote_path: Schema.String,
});

const ReadingProgressRowSchema = Schema.Struct({
  book_id: Schema.Int,
  format: Schema.NonEmptyString,
  locator: Schema.NonEmptyString,
  percent: ProgressPercent,
  updated_at: Schema.String,
});

const BookStatusRowSchema = Schema.Struct({
  id: Schema.Int,
  reading_status: ReadingStatus,
});

const FullDeviceSyncRowSchema = Schema.Struct({
  book_id: Schema.Int,
  device_name: Schema.NonEmptyString,
  remote_path: Schema.NonEmptyString,
  format: Schema.NonEmptyString,
  synced_at: Schema.String,
});

const DeviceProfileRowSchema = Schema.Struct({
  id: Schema.Int,
  name: Schema.NonEmptyString,
  transport: TransportPreference,
  reader_mode: ReaderMode,
  usb_mount: Schema.String,
  ssh_host: Schema.NullOr(Schema.String),
  ssh_port: PortNumber,
  ssh_user: Schema.NonEmptyString,
  ssh_key_path: Schema.NullOr(Schema.String),
  remote_root: Schema.NonEmptyString,
  updated_at: Schema.String,
});

const FtsSourceRowSchema = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  authors_text: Schema.String,
  series: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  isbn: Schema.NullOr(Schema.String),
});

const TagNameRowSchema = Schema.Struct({
  name: Schema.String,
});

const IdRowSchema = Schema.Struct({
  id: Schema.Int,
});

const CountRowSchema = Schema.Struct({
  c: NonNegativeInt,
});

const FacetCountsRowSchema = Schema.Struct({
  total: NonNegativeInt,
  reading: Schema.NullOr(NonNegativeInt),
  unread: Schema.NullOr(NonNegativeInt),
  finished: Schema.NullOr(NonNegativeInt),
});

const CollectionFacetRowSchema = Schema.Struct({
  id: Schema.Int,
  name: Schema.NonEmptyString,
  symbol_name: Schema.NonEmptyString,
  book_count: NonNegativeInt,
});

const CollectionRowSchema = Schema.Struct({
  id: Schema.Int,
  name: Schema.NonEmptyString,
  symbol_name: Schema.NonEmptyString,
  created_at: Schema.String,
  updated_at: Schema.String,
});

const CollectionBookRowSchema = Schema.Struct({
  collection_id: Schema.Int,
  book_id: Schema.Int,
});

const MaxSortOrderRowSchema = Schema.Struct({
  max_order: Schema.Int,
});

const AuthorsOnlyRowSchema = Schema.Struct({
  authors_json: Schema.String,
});

const HighlightRowSchema = Schema.Struct({
  id: Schema.Int,
  book_id: Schema.NullOr(Schema.Int),
  book_title: Schema.NonEmptyString,
  author: Schema.NullOr(Schema.String),
  clipping_type: ClippingType,
  location: Schema.NullOr(Schema.String),
  page: Schema.NullOr(Schema.String),
  added_at: Schema.NullOr(Schema.String),
  content: Schema.NonEmptyString,
  fingerprint: Schema.NonEmptyString,
  created_at: Schema.String,
});

const AuthorsJsonSchema = Schema.parseJson(Schema.Array(Schema.String));

const MIGRATIONS_SQL = `
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    sort_title TEXT NOT NULL,
    authors_json TEXT NOT NULL DEFAULT '[]',
    authors_text TEXT NOT NULL DEFAULT '',
    series TEXT,
    series_index REAL,
    description TEXT,
    publisher TEXT,
    published_date TEXT,
    language TEXT,
    isbn TEXT,
    rating INTEGER,
    reading_status TEXT NOT NULL DEFAULT 'unread',
    cover_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS book_formats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    format TEXT NOT NULL,
    file_path TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(book_id, format)
  );

  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );

  CREATE TABLE IF NOT EXISTS book_tags (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    symbol_name TEXT NOT NULL DEFAULT 'folder',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS collection_books (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (collection_id, book_id)
  );

  CREATE TABLE IF NOT EXISTS highlights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
    book_title TEXT NOT NULL,
    author TEXT,
    clipping_type TEXT NOT NULL DEFAULT 'highlight',
    location TEXT,
    page TEXT,
    added_at TEXT,
    content TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS device_sync (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,
    remote_path TEXT NOT NULL,
    format TEXT NOT NULL,
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (book_id, device_name)
  );

  CREATE TABLE IF NOT EXISTS device_profiles (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    transport TEXT NOT NULL DEFAULT 'auto',
    reader_mode TEXT NOT NULL DEFAULT 'stock',
    usb_mount TEXT NOT NULL DEFAULT '',
    ssh_host TEXT,
    ssh_port INTEGER NOT NULL DEFAULT 2222,
    ssh_user TEXT NOT NULL DEFAULT 'root',
    ssh_key_path TEXT,
    remote_root TEXT NOT NULL DEFAULT '/mnt/us',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS reading_progress (
    book_id INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    format TEXT NOT NULL,
    locator TEXT NOT NULL,
    percent REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
    book_id UNINDEXED,
    title,
    authors,
    series,
    description,
    tags,
    isbn
  );
`;

function makeSortTitle(title: string): string {
  return title.replace(/^(the|a|an)\s+/i, "").trim().toLowerCase();
}

function escapeLikePattern(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

export function buildFtsQuery(rawSearch: string): string | null {
  const tokens = rawSearch.match(/[\p{L}\p{N}]+/gu);
  if (!tokens || tokens.length === 0) {
    return null;
  }

  return tokens.map((token) => `"${token}"*`).join(" ");
}

function isUniqueConstraintError(cause: unknown): boolean {
  const msg = cause instanceof Error ? cause.message : String(cause);
  return msg.includes("UNIQUE constraint failed");
}

function tryDb<A>(
  operation: string,
  fn: () => A,
): Effect.Effect<A, DatabaseError> {
  return Effect.try({
    try: fn,
    catch: (cause) =>
      new DatabaseError({
        message: cause instanceof Error ? cause.message : String(cause),
        operation,
      }),
  });
}

function decodeUnknown<A, I>(
  schema: Schema.Schema<A, I>,
  value: unknown,
  operation: string,
): Effect.Effect<A, DatabaseError> {
  return Schema.decodeUnknown(schema)(value).pipe(
    Effect.mapError(
      (err) =>
        new DatabaseError({
          message: ParseResult.TreeFormatter.formatErrorSync(err),
          operation,
        }),
    ),
  );
}

function applyPragmasAndMigrations(db: Database): void {
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA foreign_keys = ON;");
  db.run("PRAGMA busy_timeout = 5000;");
  db.run(MIGRATIONS_SQL);
}

export interface UpsertBookFormatInput {
  readonly bookId: number;
  readonly format: string;
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string | null;
}

export interface MarkBookSyncedInput {
  readonly bookId: number;
  readonly deviceName: string;
  readonly remotePath: string;
  readonly format: string;
}

export interface UpsertHighlightItem {
  readonly bookId: number | null;
  readonly bookTitle: string;
  readonly author: string | null;
  readonly clippingType: ClippingType;
  readonly location: string | null;
  readonly page: string | null;
  readonly addedAt: string | null;
  readonly content: string;
  readonly fingerprint: string;
}

export interface UpsertHighlightsResult {
  readonly inserted: number;
  readonly total: number;
}

export interface LibraryRepoShape {
  readonly runMigrations: () => Effect.Effect<void, DatabaseError>;
  readonly countBooks: () => Effect.Effect<number, DatabaseError>;
  readonly listBooks: (
    query?: Partial<ListBooksQuery>,
  ) => Effect.Effect<ReadonlyArray<Book>, DatabaseError>;
  readonly getBook: (
    id: number,
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
  readonly createBook: (
    input: CreateBookInput,
  ) => Effect.Effect<Book, DatabaseError>;
  readonly updateBook: (
    id: number,
    input: UpdateBookInput,
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
  readonly deleteBook: (
    id: number,
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
  readonly listCollections: () => Effect.Effect<
    ReadonlyArray<Collection>,
    DatabaseError
  >;
  readonly getCollection: (
    id: number,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly createCollection: (
    input: CreateCollectionInputEncoded,
  ) => Effect.Effect<Collection, ValidationError | DatabaseError>;
  readonly updateCollection: (
    id: number,
    input: UpdateCollectionInput,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | ValidationError | DatabaseError
  >;
  readonly deleteCollection: (
    id: number,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly addBooksToCollection: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  >;
  readonly removeBooksFromCollection: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly setCollectionBooks: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  >;
  readonly findFormatBySha256: (
    sha256: string,
  ) => Effect.Effect<BookFormat | null, DatabaseError>;
  readonly upsertFormat: (
    input: UpsertBookFormatInput,
  ) => Effect.Effect<BookFormat, DatabaseError>;
  readonly getDeviceProfile: () => Effect.Effect<
    DeviceProfile | null,
    DatabaseError
  >;
  readonly upsertDeviceProfile: (
    profile: DeviceProfile,
  ) => Effect.Effect<DeviceProfile, DatabaseError>;
  readonly markBookSynced: (
    input: MarkBookSyncedInput,
  ) => Effect.Effect<DeviceSync, BookNotFoundError | DatabaseError>;
  readonly clearBookSynced: (
    bookId: number,
    deviceName?: string,
  ) => Effect.Effect<void, BookNotFoundError | DatabaseError>;
  readonly countSyncedBooks: () => Effect.Effect<number, DatabaseError>;
  readonly upsertHighlights: (
    items: ReadonlyArray<UpsertHighlightItem>,
  ) => Effect.Effect<UpsertHighlightsResult, DatabaseError>;
  readonly listHighlights: (
    query?: Partial<ListHighlightsQuery>,
  ) => Effect.Effect<ReadonlyArray<Highlight>, DatabaseError>;
  readonly countHighlights: () => Effect.Effect<number, DatabaseError>;
  readonly listUnlinkedHighlightIds: () => Effect.Effect<
    ReadonlyArray<number>,
    DatabaseError
  >;
  readonly deleteHighlight: (
    id: number,
  ) => Effect.Effect<Highlight, HighlightNotFoundError | DatabaseError>;
  readonly getReadingProgress: (
    bookId: number,
  ) => Effect.Effect<ReadingProgress | null, BookNotFoundError | DatabaseError>;
  readonly upsertReadingProgress: (
    bookId: number,
    input: UpdateReadingProgressInput,
  ) => Effect.Effect<ReadingProgress, BookNotFoundError | DatabaseError>;
  readonly getFacets: () => Effect.Effect<LibraryFacets, DatabaseError>;
}

export class LibraryRepo extends Context.Tag("@folio/daemon/LibraryRepo")<
  LibraryRepo,
  LibraryRepoShape
>() {}

function makeLibraryRepo(db: Database): LibraryRepoShape {
  const withTransaction = <A, E>(
    operation: string,
    effect: Effect.Effect<A, E>,
  ): Effect.Effect<A, E | DatabaseError> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* tryDb(`${operation}.begin`, () => {
          db.run("BEGIN IMMEDIATE");
        });

        const exit = yield* Effect.exit(restore(effect));
        if (Exit.isSuccess(exit)) {
          yield* tryDb(`${operation}.commit`, () => {
            db.run("COMMIT");
          }).pipe(
            Effect.tapError(() =>
              Effect.sync(() => {
                try {
                  db.run("ROLLBACK");
                } catch {
                  // Already rolled back or no active transaction
                }
              }),
            ),
          );
          return exit.value;
        }

        yield* Effect.sync(() => {
          try {
            db.run("ROLLBACK");
          } catch {
            // Already rolled back or no active transaction
          }
        });
        return yield* exit;
      }),
    );

  const syncFtsRow = (bookId: number): Effect.Effect<void, DatabaseError> =>
    Effect.gen(function* () {
      yield* tryDb("syncFtsRow.delete", () => {
        db.run("DELETE FROM books_fts WHERE book_id = ?", [bookId]);
      });

      const rawRow = yield* tryDb("syncFtsRow.selectBook", () =>
        db
          .query(
            "SELECT id, title, authors_text, series, description, isbn FROM books WHERE id = ?",
          )
          .get(bookId),
      );

      if (rawRow === null || rawRow === undefined) {
        return;
      }

      const row = yield* decodeUnknown(
        FtsSourceRowSchema,
        rawRow,
        "syncFtsRow.decodeBook",
      );

      const rawTagRows = yield* tryDb("syncFtsRow.selectTags", () =>
        db
          .query(
            "SELECT t.name FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = ?",
          )
          .all(bookId),
      );

      const tagRows = yield* decodeUnknown(
        Schema.Array(TagNameRowSchema),
        rawTagRows,
        "syncFtsRow.decodeTags",
      );
      const tagsText = tagRows.map((t) => t.name).join(" ");

      yield* tryDb("syncFtsRow.insert", () => {
        db.run(
          "INSERT INTO books_fts (book_id, title, authors, series, description, tags, isbn) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [
            row.id,
            row.title,
            row.authors_text,
            row.series ?? "",
            row.description ?? "",
            tagsText,
            row.isbn ?? "",
          ],
        );
      });
    });

  const pruneUnusedTags = (): Effect.Effect<void, DatabaseError> =>
    tryDb("pruneUnusedTags", () => {
      db.run(
        "DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM book_tags)",
      );
    });

  const setBookTags = (
    bookId: number,
    tagNames: ReadonlyArray<string>,
  ): Effect.Effect<void, DatabaseError> =>
    Effect.gen(function* () {
      yield* tryDb("setBookTags.clear", () => {
        db.run("DELETE FROM book_tags WHERE book_id = ?", [bookId]);
      });

      const unique = Array.from(
        new Set(tagNames.map((t) => t.trim()).filter(Boolean)),
      );

      for (const name of unique) {
        yield* tryDb("setBookTags.insertTag", () => {
          db.run("INSERT OR IGNORE INTO tags (name) VALUES (?)", [name]);
        });
        const rawTag = yield* tryDb("setBookTags.selectTag", () =>
          db
            .query("SELECT id FROM tags WHERE name = ? COLLATE NOCASE")
            .get(name),
        );
        const tag = yield* decodeUnknown(
          IdRowSchema,
          rawTag,
          "setBookTags.decodeTag",
        );
        yield* tryDb("setBookTags.link", () => {
          db.run(
            "INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)",
            [bookId, tag.id],
          );
        });
      }

      yield* pruneUnusedTags();
    });

  const setBookCollections = (
    bookId: number,
    collectionIds: ReadonlyArray<number>,
  ): Effect.Effect<void, DatabaseError> =>
    tryDb("setBookCollections", () => {
      db.run("DELETE FROM collection_books WHERE book_id = ?", [bookId]);
      for (const cid of Array.from(new Set(collectionIds))) {
        db.run(
          "INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)",
          [cid, bookId],
        );
      }
    });

  const hydrateBooks = (
    rawRows: ReadonlyArray<unknown>,
  ): Effect.Effect<ReadonlyArray<Book>, DatabaseError> =>
    Effect.gen(function* () {
      if (rawRows.length === 0) {
        return [];
      }

      const bookRows = yield* decodeUnknown(
        Schema.Array(BookRowSchema),
        rawRows,
        "hydrateBooks.decodeBooks",
      );

      const ids = bookRows.map((row) => row.id);
      const placeholders = ids.map(() => "?").join(",");

      const rawFormatRows = yield* tryDb("hydrateBooks.selectFormats", () =>
        db
          .query(
            `SELECT id, book_id, format, file_path, size_bytes, sha256, created_at FROM book_formats WHERE book_id IN (${placeholders}) ORDER BY id ASC`,
          )
          .all(...ids),
      );
      const formatRows = yield* decodeUnknown(
        Schema.Array(BookFormatRowSchema),
        rawFormatRows,
        "hydrateBooks.decodeFormats",
      );

      const formatsByBook = new Map<number, BookFormat[]>();
      for (const f of formatRows) {
        const formatRecord: BookFormat = {
          id: f.id,
          bookId: f.book_id,
          format: f.format,
          filePath: f.file_path,
          sizeBytes: f.size_bytes,
          sha256: f.sha256,
          createdAt: f.created_at,
        };
        const list = formatsByBook.get(f.book_id);
        if (list) {
          list.push(formatRecord);
        } else {
          formatsByBook.set(f.book_id, [formatRecord]);
        }
      }

      const rawTagRows = yield* tryDb("hydrateBooks.selectTags", () =>
        db
          .query(
            `SELECT bt.book_id, t.name FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id IN (${placeholders}) ORDER BY t.name COLLATE NOCASE ASC`,
          )
          .all(...ids),
      );
      const tagRows = yield* decodeUnknown(
        Schema.Array(BookTagRowSchema),
        rawTagRows,
        "hydrateBooks.decodeTags",
      );

      const tagsByBook = new Map<number, string[]>();
      for (const t of tagRows) {
        const list = tagsByBook.get(t.book_id);
        if (list) {
          list.push(t.name);
        } else {
          tagsByBook.set(t.book_id, [t.name]);
        }
      }

      const rawColRows = yield* tryDb("hydrateBooks.selectCollections", () =>
        db
          .query(
            `SELECT cb.book_id, c.id, c.name FROM collection_books cb JOIN collections c ON c.id = cb.collection_id WHERE cb.book_id IN (${placeholders}) ORDER BY c.name COLLATE NOCASE ASC`,
          )
          .all(...ids),
      );
      const colRows = yield* decodeUnknown(
        Schema.Array(BookCollectionRowSchema),
        rawColRows,
        "hydrateBooks.decodeCollections",
      );

      const colsByBook = new Map<number, Array<{ id: number; name: string }>>();
      for (const c of colRows) {
        const list = colsByBook.get(c.book_id);
        if (list) {
          list.push({ id: c.id, name: c.name });
        } else {
          colsByBook.set(c.book_id, [{ id: c.id, name: c.name }]);
        }
      }

      const rawSyncRows = yield* tryDb("hydrateBooks.selectSync", () =>
        db
          .query(
            `SELECT book_id, remote_path FROM device_sync WHERE book_id IN (${placeholders})`,
          )
          .all(...ids),
      );
      const syncRows = yield* decodeUnknown(
        Schema.Array(DeviceSyncRowSchema),
        rawSyncRows,
        "hydrateBooks.decodeSync",
      );

      const syncByBook = new Map<number, string>();
      for (const s of syncRows) {
        syncByBook.set(s.book_id, s.remote_path);
      }

      const rawProgressRows = yield* tryDb("hydrateBooks.selectProgress", () =>
        db
          .query(
            `SELECT book_id, format, locator, percent, updated_at FROM reading_progress WHERE book_id IN (${placeholders})`,
          )
          .all(...ids),
      );
      const progressRows = yield* decodeUnknown(
        Schema.Array(ReadingProgressRowSchema),
        rawProgressRows,
        "hydrateBooks.decodeProgress",
      );

      const progressByBook = new Map<number, ReadingProgress>();
      for (const p of progressRows) {
        const decodedProgress = yield* decodeUnknown(
          ReadingProgress,
          {
            bookId: p.book_id,
            format: p.format,
            locator: p.locator,
            percent: p.percent,
            updatedAt: p.updated_at,
          },
          "hydrateBooks.decodeProgressEntity",
        );
        progressByBook.set(p.book_id, decodedProgress);
      }

      const books: Book[] = [];
      for (const r of bookRows) {
        const authors = yield* decodeUnknown(
          AuthorsJsonSchema,
          r.authors_json,
          "hydrateBooks.decodeAuthors",
        );
        const cols = colsByBook.get(r.id) ?? [];
        const remotePath = syncByBook.get(r.id) ?? null;
        const candidate = {
          id: r.id,
          title: r.title,
          sortTitle: r.sort_title,
          authors,
          series: r.series,
          seriesIndex: r.series_index,
          description: r.description,
          publisher: r.publisher,
          publishedDate: r.published_date,
          language: r.language,
          isbn: r.isbn,
          rating: r.rating,
          readingStatus: r.reading_status,
          coverPath: r.cover_path,
          hasCover: Boolean(r.cover_path && fs.existsSync(r.cover_path)),
          tags: tagsByBook.get(r.id) ?? [],
          collectionIds: cols.map((c) => c.id),
          collectionNames: cols.map((c) => c.name),
          formats: formatsByBook.get(r.id) ?? [],
          syncedToKindle: remotePath !== null,
          kindleRemotePath: remotePath,
          readingProgress: progressByBook.get(r.id) ?? null,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        };
        const decodedBook = yield* decodeUnknown(
          Book,
          candidate,
          "hydrateBooks.decodeBookEntity",
        );
        books.push(decodedBook);
      }

      return books;
    });

  const getBook = (
    id: number,
  ): Effect.Effect<Book, BookNotFoundError | DatabaseError> =>
    Effect.gen(function* () {
      const rawRow = yield* tryDb("getBook", () =>
        db.query("SELECT * FROM books WHERE id = ?").get(id),
      );

      if (rawRow === null || rawRow === undefined) {
        return yield* Effect.fail(
          new BookNotFoundError({
            bookId: id,
            message: `Book ${id} not found`,
          }),
        );
      }

      const hydrated = yield* hydrateBooks([rawRow]);
      const first = hydrated[0];
      if (!first) {
        return yield* Effect.fail(
          new BookNotFoundError({
            bookId: id,
            message: `Book ${id} not found`,
          }),
        );
      }

      return first;
    });

  const createBook = (
    input: CreateBookInput,
  ): Effect.Effect<Book, DatabaseError> =>
    withTransaction(
      "createBook",
      Effect.gen(function* () {
        const cleanTitle = input.title.trim() || "Untitled";
        const cleanAuthors = (input.authors ?? ["Unknown"])
          .map((a) => a.trim())
          .filter(Boolean);
        const authorsList =
          cleanAuthors.length > 0 ? cleanAuthors : ["Unknown"];
        const now = new Date().toISOString();

        const res = yield* tryDb("createBook.insert", () =>
          db.run(
            `INSERT INTO books (
              title, sort_title, authors_json, authors_text, series, series_index,
              description, publisher, published_date, language, isbn, rating,
              reading_status, cover_path, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              cleanTitle,
              makeSortTitle(cleanTitle),
              JSON.stringify(authorsList),
              authorsList.join(", "),
              input.series ?? null,
              input.seriesIndex ?? null,
              input.description ?? null,
              input.publisher ?? null,
              input.publishedDate ?? null,
              input.language ?? null,
              input.isbn ?? null,
              input.rating ?? null,
              input.readingStatus ?? "unread",
              input.coverPath ?? null,
              now,
              now,
            ],
          ),
        );

        const bookId = Number(res.lastInsertRowid);
        if (input.tags && input.tags.length > 0) {
          yield* setBookTags(bookId, input.tags);
        }
        if (input.collectionIds && input.collectionIds.length > 0) {
          yield* setBookCollections(bookId, input.collectionIds);
        }
        yield* syncFtsRow(bookId);

        return yield* getBook(bookId).pipe(
          Effect.catchTag("BookNotFoundError", (err) =>
            Effect.fail(
              new DatabaseError({
                message: `Created book ${err.bookId} could not be loaded`,
                operation: "createBook.reload",
              }),
            ),
          ),
        );
      }),
    );

  const listBooks = (
    query: Partial<ListBooksQuery> = {},
  ): Effect.Effect<ReadonlyArray<Book>, DatabaseError> =>
    Effect.gen(function* () {
      const where: string[] = [];
      const params: Array<string | number> = [];

      if (query.search !== undefined && query.search.trim().length > 0) {
        const ftsQuery = buildFtsQuery(query.search);
        if (ftsQuery === null) {
          return [];
        }
        where.push(
          "b.id IN (SELECT book_id FROM books_fts WHERE books_fts MATCH ?)",
        );
        params.push(ftsQuery);
      }

      if (typeof query.collectionId === "number") {
        where.push(
          "b.id IN (SELECT book_id FROM collection_books WHERE collection_id = ?)",
        );
        params.push(query.collectionId);
      }

      if (query.tag !== undefined && query.tag.trim().length > 0) {
        where.push(
          "b.id IN (SELECT bt.book_id FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE t.name = ? COLLATE NOCASE)",
        );
        params.push(query.tag.trim());
      }

      if (query.author !== undefined && query.author.trim().length > 0) {
        where.push("b.authors_text LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLikePattern(query.author.trim())}%`);
      }

      if (query.series !== undefined && query.series.trim().length > 0) {
        where.push("b.series = ? COLLATE NOCASE");
        params.push(query.series.trim());
      }

      if (query.status !== undefined) {
        where.push("b.reading_status = ?");
        params.push(query.status);
      }

      if (query.syncedOnly === true) {
        where.push("b.id IN (SELECT book_id FROM device_sync)");
      }

      const sortDir = query.sortDir === "asc" ? "ASC" : "DESC";
      const sortBy = query.sortBy ?? "updated_at";
      let orderClause: string;
      switch (sortBy) {
        case "title":
          orderClause = `b.sort_title ${sortDir}`;
          break;
        case "authors":
          orderClause = `b.authors_text COLLATE NOCASE ${sortDir}`;
          break;
        case "created_at":
          orderClause = `b.created_at ${sortDir}`;
          break;
        case "updated_at":
          orderClause = `b.updated_at ${sortDir}`;
          break;
        case "rating":
          orderClause = `CASE WHEN b.rating IS NULL THEN 1 ELSE 0 END ASC, b.rating ${sortDir}`;
          break;
        case "series":
          orderClause = `CASE WHEN b.series IS NULL OR TRIM(b.series) = '' THEN 1 ELSE 0 END ASC, b.series COLLATE NOCASE ${sortDir}, COALESCE(b.series_index, 0) ${sortDir}`;
          break;
      }

      const limit = Math.min(Math.max(query.limit ?? 500, 1), 2000);
      const offset = Math.max(query.offset ?? 0, 0);

      const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const sql = `SELECT b.* FROM books b ${whereSql} ORDER BY ${orderClause}, b.id DESC LIMIT ? OFFSET ?`;

      const rawRows = yield* tryDb("listBooks", () =>
        db.query(sql).all(...params, limit, offset),
      );
      return yield* hydrateBooks(rawRows);
    });

  const updateBook = (
    id: number,
    input: UpdateBookInput,
  ): Effect.Effect<Book, BookNotFoundError | DatabaseError> =>
    withTransaction(
      "updateBook",
      Effect.gen(function* () {
        const existing = yield* getBook(id);

        const sets: string[] = [];
        const params: Array<string | number | null> = [];

        if (input.title !== undefined) {
          const clean = input.title.trim() || "Untitled";
          sets.push("title = ?", "sort_title = ?");
          params.push(clean, makeSortTitle(clean));
        }
        if (input.authors !== undefined) {
          const cleanAuthors = input.authors
            .map((a) => a.trim())
            .filter(Boolean);
          const list = cleanAuthors.length > 0 ? cleanAuthors : ["Unknown"];
          sets.push("authors_json = ?", "authors_text = ?");
          params.push(JSON.stringify(list), list.join(", "));
        }
        if (input.series !== undefined) {
          sets.push("series = ?");
          params.push(input.series);
        }
        if (input.seriesIndex !== undefined) {
          sets.push("series_index = ?");
          params.push(input.seriesIndex);
        }
        if (input.description !== undefined) {
          sets.push("description = ?");
          params.push(input.description);
        }
        if (input.publisher !== undefined) {
          sets.push("publisher = ?");
          params.push(input.publisher);
        }
        if (input.publishedDate !== undefined) {
          sets.push("published_date = ?");
          params.push(input.publishedDate);
        }
        if (input.language !== undefined) {
          sets.push("language = ?");
          params.push(input.language);
        }
        if (input.isbn !== undefined) {
          sets.push("isbn = ?");
          params.push(input.isbn);
        }
        if (input.rating !== undefined) {
          sets.push("rating = ?");
          params.push(input.rating);
        }
        if (input.readingStatus !== undefined) {
          sets.push("reading_status = ?");
          params.push(input.readingStatus);
        }
        if (input.coverPath !== undefined) {
          sets.push("cover_path = ?");
          params.push(input.coverPath);
        }

        sets.push("updated_at = ?");
        params.push(new Date().toISOString());

        yield* tryDb("updateBook.update", () => {
          db.run(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`, [
            ...params,
            id,
          ]);
        });

        if (
          input.tags !== undefined ||
          (input.addTags && input.addTags.length > 0) ||
          (input.removeTags && input.removeTags.length > 0)
        ) {
          const baseTags =
            input.tags !== undefined ? input.tags : existing.tags;
          const removeLower = new Set(
            (input.removeTags ?? []).map((t) => t.trim().toLowerCase()),
          );
          const tagMap = new Map<string, string>();
          for (const t of baseTags) {
            const clean = t.trim();
            if (clean && !removeLower.has(clean.toLowerCase())) {
              tagMap.set(clean.toLowerCase(), clean);
            }
          }
          for (const t of input.addTags ?? []) {
            const clean = t.trim();
            if (clean && !removeLower.has(clean.toLowerCase())) {
              if (!tagMap.has(clean.toLowerCase())) {
                tagMap.set(clean.toLowerCase(), clean);
              }
            }
          }
          yield* setBookTags(id, Array.from(tagMap.values()));
        }

        if (input.collectionIds !== undefined) {
          yield* setBookCollections(id, input.collectionIds);
        }

        yield* syncFtsRow(id);
        return yield* getBook(id);
      }),
    );

  const deleteBook = (
    id: number,
  ): Effect.Effect<Book, BookNotFoundError | DatabaseError> =>
    withTransaction(
      "deleteBook",
      Effect.gen(function* () {
        const existing = yield* getBook(id);
        yield* tryDb("deleteBook", () => {
          db.run("DELETE FROM books_fts WHERE book_id = ?", [id]);
          db.run("DELETE FROM books WHERE id = ?", [id]);
        });
        yield* pruneUnusedTags();
        return existing;
      }),
    );

  const hydrateCollections = (
    rawRows: ReadonlyArray<unknown>,
  ): Effect.Effect<ReadonlyArray<Collection>, DatabaseError> =>
    Effect.gen(function* () {
      if (rawRows.length === 0) {
        return [];
      }

      const collectionRows = yield* decodeUnknown(
        Schema.Array(CollectionRowSchema),
        rawRows,
        "hydrateCollections.decodeCollections",
      );

      const ids = collectionRows.map((row) => row.id);
      const placeholders = ids.map(() => "?").join(",");

      const rawMemberRows = yield* tryDb(
        "hydrateCollections.selectMembers",
        () =>
          db
            .query(
              `SELECT collection_id, book_id
               FROM collection_books
               WHERE collection_id IN (${placeholders})
               ORDER BY sort_order ASC, added_at ASC, book_id ASC`,
            )
            .all(...ids),
      );
      const memberRows = yield* decodeUnknown(
        Schema.Array(CollectionBookRowSchema),
        rawMemberRows,
        "hydrateCollections.decodeMembers",
      );

      const bookIdsByCollection = new Map<number, number[]>();
      for (const row of memberRows) {
        const list = bookIdsByCollection.get(row.collection_id);
        if (list) {
          list.push(row.book_id);
        } else {
          bookIdsByCollection.set(row.collection_id, [row.book_id]);
        }
      }

      const collections: Collection[] = [];
      for (const row of collectionRows) {
        const bookIds = bookIdsByCollection.get(row.id) ?? [];
        const decoded = yield* decodeUnknown(
          Collection,
          {
            id: row.id,
            name: row.name,
            symbolName: row.symbol_name,
            bookCount: bookIds.length,
            bookIds,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          },
          "hydrateCollections.decodeEntity",
        );
        collections.push(decoded);
      }

      return collections;
    });

  const assertBooksExist = (
    bookIds: ReadonlyArray<number>,
  ): Effect.Effect<void, BookNotFoundError | DatabaseError> =>
    Effect.gen(function* () {
      const uniqueIds = Array.from(new Set(bookIds));
      if (uniqueIds.length === 0) {
        return;
      }

      const placeholders = uniqueIds.map(() => "?").join(",");
      const rawRows = yield* tryDb("assertBooksExist.select", () =>
        db
          .query(`SELECT id FROM books WHERE id IN (${placeholders})`)
          .all(...uniqueIds),
      );
      const existingRows = yield* decodeUnknown(
        Schema.Array(IdRowSchema),
        rawRows,
        "assertBooksExist.decode",
      );
      const existingSet = new Set(existingRows.map((row) => row.id));
      for (const bookId of uniqueIds) {
        if (!existingSet.has(bookId)) {
          return yield* Effect.fail(
            new BookNotFoundError({
              bookId,
              message: `Book ${bookId} not found`,
            }),
          );
        }
      }
    });

  const listCollections = (): Effect.Effect<
    ReadonlyArray<Collection>,
    DatabaseError
  > =>
    Effect.gen(function* () {
      const rawRows = yield* tryDb("listCollections", () =>
        db
          .query(
            "SELECT id, name, symbol_name, created_at, updated_at FROM collections ORDER BY name COLLATE NOCASE ASC, id ASC",
          )
          .all(),
      );
      return yield* hydrateCollections(rawRows);
    });

  const getCollection = (
    id: number,
  ): Effect.Effect<Collection, CollectionNotFoundError | DatabaseError> =>
    Effect.gen(function* () {
      const rawRow = yield* tryDb("getCollection", () =>
        db
          .query(
            "SELECT id, name, symbol_name, created_at, updated_at FROM collections WHERE id = ?",
          )
          .get(id),
      );
      if (rawRow === null || rawRow === undefined) {
        return yield* Effect.fail(
          new CollectionNotFoundError({
            collectionId: id,
            message: `Collection ${id} not found`,
          }),
        );
      }

      const hydrated = yield* hydrateCollections([rawRow]);
      const first = hydrated[0];
      if (!first) {
        return yield* Effect.fail(
          new CollectionNotFoundError({
            collectionId: id,
            message: `Collection ${id} not found`,
          }),
        );
      }
      return first;
    });

  const createCollection = (
    input: CreateCollectionInputEncoded,
  ): Effect.Effect<Collection, ValidationError | DatabaseError> =>
    withTransaction(
      "createCollection",
      Effect.gen(function* () {
        const cleanName = input.name.trim();
        if (cleanName.length === 0) {
          return yield* Effect.fail(
            new ValidationError({
              message: "Collection name cannot be empty",
              field: "name",
            }),
          );
        }

        const cleanSymbol =
          input.symbolName !== undefined ? input.symbolName.trim() : "folder";
        if (cleanSymbol.length === 0) {
          return yield* Effect.fail(
            new ValidationError({
              message: "Collection symbolName cannot be empty",
              field: "symbolName",
            }),
          );
        }

        const now = new Date().toISOString();
        const res = yield* Effect.try({
          try: () =>
            db.run(
              "INSERT INTO collections (name, symbol_name, created_at, updated_at) VALUES (?, ?, ?, ?)",
              [cleanName, cleanSymbol, now, now],
            ),
          catch: (cause): ValidationError | DatabaseError =>
            isUniqueConstraintError(cause)
              ? new ValidationError({
                  message: `Collection "${cleanName}" already exists`,
                  field: "name",
                })
              : new DatabaseError({
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  operation: "createCollection.insert",
                }),
        });

        const collectionId = Number(res.lastInsertRowid);
        return yield* getCollection(collectionId).pipe(
          Effect.catchTag("CollectionNotFoundError", (err) =>
            Effect.fail(
              new DatabaseError({
                message: `Created collection ${err.collectionId} could not be loaded`,
                operation: "createCollection.reload",
              }),
            ),
          ),
        );
      }),
    );

  const updateCollection = (
    id: number,
    input: UpdateCollectionInput,
  ): Effect.Effect<
    Collection,
    CollectionNotFoundError | ValidationError | DatabaseError
  > =>
    withTransaction(
      "updateCollection",
      Effect.gen(function* () {
        yield* getCollection(id);

        const sets: string[] = [];
        const params: Array<string | number> = [];
        let updatedName: string | undefined;

        if (input.name !== undefined) {
          const cleanName = input.name.trim();
          if (cleanName.length === 0) {
            return yield* Effect.fail(
              new ValidationError({
                message: "Collection name cannot be empty",
                field: "name",
              }),
            );
          }
          updatedName = cleanName;
          sets.push("name = ?");
          params.push(cleanName);
        }

        if (input.symbolName !== undefined) {
          const cleanSymbol = input.symbolName.trim();
          if (cleanSymbol.length === 0) {
            return yield* Effect.fail(
              new ValidationError({
                message: "Collection symbolName cannot be empty",
                field: "symbolName",
              }),
            );
          }
          sets.push("symbol_name = ?");
          params.push(cleanSymbol);
        }

        sets.push("updated_at = ?");
        params.push(new Date().toISOString());

        yield* Effect.try({
          try: () => {
            db.run(`UPDATE collections SET ${sets.join(", ")} WHERE id = ?`, [
              ...params,
              id,
            ]);
          },
          catch: (cause): ValidationError | DatabaseError =>
            isUniqueConstraintError(cause)
              ? new ValidationError({
                  message: `Collection "${updatedName ?? ""}" already exists`,
                  field: "name",
                })
              : new DatabaseError({
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  operation: "updateCollection.update",
                }),
        });

        return yield* getCollection(id);
      }),
    );

  const deleteCollection = (
    id: number,
  ): Effect.Effect<Collection, CollectionNotFoundError | DatabaseError> =>
    withTransaction(
      "deleteCollection",
      Effect.gen(function* () {
        const existing = yield* getCollection(id);
        yield* tryDb("deleteCollection.delete", () => {
          db.run("DELETE FROM collections WHERE id = ?", [id]);
        });
        return existing;
      }),
    );

  const addBooksToCollection = (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ): Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  > =>
    withTransaction(
      "addBooksToCollection",
      Effect.gen(function* () {
        yield* getCollection(collectionId);
        const uniqueBookIds = Array.from(new Set(bookIds));
        yield* assertBooksExist(uniqueBookIds);

        const rawMax = yield* tryDb("addBooksToCollection.maxOrder", () =>
          db
            .query(
              "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM collection_books WHERE collection_id = ?",
            )
            .get(collectionId),
        );
        const maxRow = yield* decodeUnknown(
          MaxSortOrderRowSchema,
          rawMax,
          "addBooksToCollection.decodeMaxOrder",
        );

        let nextOrder = maxRow.max_order + 1;
        yield* tryDb("addBooksToCollection.insert", () => {
          for (const bookId of uniqueBookIds) {
            const res = db.run(
              "INSERT OR IGNORE INTO collection_books (collection_id, book_id, sort_order) VALUES (?, ?, ?)",
              [collectionId, bookId, nextOrder],
            );
            if (res.changes > 0) {
              nextOrder += 1;
            }
          }
          db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
            new Date().toISOString(),
            collectionId,
          ]);
        });

        return yield* getCollection(collectionId);
      }),
    );

  const removeBooksFromCollection = (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ): Effect.Effect<Collection, CollectionNotFoundError | DatabaseError> =>
    withTransaction(
      "removeBooksFromCollection",
      Effect.gen(function* () {
        yield* getCollection(collectionId);
        const uniqueBookIds = Array.from(new Set(bookIds));

        yield* tryDb("removeBooksFromCollection.delete", () => {
          for (const bookId of uniqueBookIds) {
            db.run(
              "DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?",
              [collectionId, bookId],
            );
          }
          db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
            new Date().toISOString(),
            collectionId,
          ]);
        });

        return yield* getCollection(collectionId);
      }),
    );

  const setCollectionBooks = (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ): Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  > =>
    withTransaction(
      "setCollectionBooks",
      Effect.gen(function* () {
        yield* getCollection(collectionId);
        const uniqueBookIds = Array.from(new Set(bookIds));
        yield* assertBooksExist(uniqueBookIds);

        yield* tryDb("setCollectionBooks.replace", () => {
          db.run("DELETE FROM collection_books WHERE collection_id = ?", [
            collectionId,
          ]);
          for (let i = 0; i < uniqueBookIds.length; i += 1) {
            const bookId = uniqueBookIds[i];
            if (bookId !== undefined) {
              db.run(
                "INSERT INTO collection_books (collection_id, book_id, sort_order) VALUES (?, ?, ?)",
                [collectionId, bookId, i],
              );
            }
          }
          db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
            new Date().toISOString(),
            collectionId,
          ]);
        });

        return yield* getCollection(collectionId);
      }),
    );

  const countBooks = (): Effect.Effect<number, DatabaseError> =>
    Effect.gen(function* () {
      const raw = yield* tryDb("countBooks", () =>
        db.query("SELECT COUNT(*) AS c FROM books").get(),
      );
      const decoded = yield* decodeUnknown(CountRowSchema, raw, "countBooks");
      return decoded.c;
    });

  const getFacets = (): Effect.Effect<LibraryFacets, DatabaseError> =>
    Effect.gen(function* () {
      const rawCounts = yield* tryDb("getFacets.counts", () =>
        db
          .query(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN reading_status = 'reading' THEN 1 ELSE 0 END) AS reading,
              SUM(CASE WHEN reading_status = 'unread' THEN 1 ELSE 0 END) AS unread,
              SUM(CASE WHEN reading_status = 'finished' THEN 1 ELSE 0 END) AS finished
             FROM books`,
          )
          .get(),
      );
      const counts = yield* decodeUnknown(
        FacetCountsRowSchema,
        rawCounts,
        "getFacets.decodeCounts",
      );

      const rawSynced = yield* tryDb("getFacets.synced", () =>
        db.query("SELECT COUNT(DISTINCT book_id) AS c FROM device_sync").get(),
      );
      const synced = yield* decodeUnknown(
        CountRowSchema,
        rawSynced,
        "getFacets.decodeSynced",
      );

      const rawHighlights = yield* tryDb("getFacets.highlights", () =>
        db.query("SELECT COUNT(*) AS c FROM highlights").get(),
      );
      const highlights = yield* decodeUnknown(
        CountRowSchema,
        rawHighlights,
        "getFacets.decodeHighlights",
      );

      const rawCollections = yield* tryDb("getFacets.collections", () =>
        db
          .query(
            `SELECT c.id, c.name, c.symbol_name, COUNT(cb.book_id) AS book_count
             FROM collections c
             LEFT JOIN collection_books cb ON cb.collection_id = c.id
             GROUP BY c.id
             ORDER BY c.name COLLATE NOCASE ASC`,
          )
          .all(),
      );
      const collectionRows = yield* decodeUnknown(
        Schema.Array(CollectionFacetRowSchema),
        rawCollections,
        "getFacets.decodeCollections",
      );
      const collections: CollectionFacet[] = collectionRows.map((c) => ({
        id: c.id,
        name: c.name,
        symbolName: c.symbol_name,
        bookCount: c.book_count,
      }));

      const rawAuthors = yield* tryDb("getFacets.authors", () =>
        db.query("SELECT authors_json FROM books").all(),
      );
      const authorRows = yield* decodeUnknown(
        Schema.Array(AuthorsOnlyRowSchema),
        rawAuthors,
        "getFacets.decodeAuthorRows",
      );
      const authorCounts = new Map<string, number>();
      for (const row of authorRows) {
        const list = yield* decodeUnknown(
          AuthorsJsonSchema,
          row.authors_json,
          "getFacets.decodeAuthorsJson",
        );
        for (const a of list) {
          const clean = a.trim();
          if (clean) {
            authorCounts.set(clean, (authorCounts.get(clean) ?? 0) + 1);
          }
        }
      }
      const authors = Array.from(authorCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

      const rawSeries = yield* tryDb("getFacets.series", () =>
        db
          .query(
            `SELECT series AS name, COUNT(*) AS count FROM books
             WHERE series IS NOT NULL AND TRIM(series) != ''
             GROUP BY series COLLATE NOCASE
             ORDER BY count DESC, series COLLATE NOCASE ASC`,
          )
          .all(),
      );
      const series = yield* decodeUnknown(
        Schema.Array(CountFacet),
        rawSeries,
        "getFacets.decodeSeries",
      );

      const rawTags = yield* tryDb("getFacets.tags", () =>
        db
          .query(
            `SELECT t.name, COUNT(bt.book_id) AS count
             FROM tags t
             JOIN book_tags bt ON bt.tag_id = t.id
             GROUP BY t.id
             ORDER BY count DESC, t.name COLLATE NOCASE ASC`,
          )
          .all(),
      );
      const tags = yield* decodeUnknown(
        Schema.Array(CountFacet),
        rawTags,
        "getFacets.decodeTags",
      );

      return yield* decodeUnknown(
        LibraryFacets,
        {
          totalBooks: counts.total,
          readingCount: counts.reading ?? 0,
          unreadCount: counts.unread ?? 0,
          finishedCount: counts.finished ?? 0,
          syncedCount: synced.c,
          highlightsCount: highlights.c,
          collections,
          authors,
          series,
          tags,
        },
        "getFacets.decodeEntity",
      );
    });

  const decodeBookFormatRow = (
    raw: unknown,
    operation: string,
  ): Effect.Effect<BookFormat, DatabaseError> =>
    Effect.gen(function* () {
      const row = yield* decodeUnknown(BookFormatRowSchema, raw, operation);
      return yield* decodeUnknown(
        BookFormat,
        {
          id: row.id,
          bookId: row.book_id,
          format: row.format,
          filePath: row.file_path,
          sizeBytes: row.size_bytes,
          sha256: row.sha256,
          createdAt: row.created_at,
        },
        `${operation}.entity`,
      );
    });

  const findFormatBySha256 = (
    sha256: string,
  ): Effect.Effect<BookFormat | null, DatabaseError> =>
    Effect.gen(function* () {
      const raw = yield* tryDb("findFormatBySha256", () =>
        db
          .query(
            "SELECT id, book_id, format, file_path, size_bytes, sha256, created_at FROM book_formats WHERE sha256 = ? LIMIT 1",
          )
          .get(sha256),
      );
      if (raw === null || raw === undefined) {
        return null;
      }
      return yield* decodeBookFormatRow(raw, "findFormatBySha256.decode");
    });

  const upsertFormat = (
    input: UpsertBookFormatInput,
  ): Effect.Effect<BookFormat, DatabaseError> =>
    withTransaction(
      "upsertFormat",
      Effect.gen(function* () {
        const now = new Date().toISOString();
        const normalizedFormat = input.format.trim().toLowerCase();

        yield* tryDb("upsertFormat.insert", () => {
          db.run(
            `INSERT INTO book_formats (book_id, format, file_path, size_bytes, sha256, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(book_id, format) DO UPDATE SET
               file_path = excluded.file_path,
               size_bytes = excluded.size_bytes,
               sha256 = excluded.sha256`,
            [
              input.bookId,
              normalizedFormat,
              input.filePath,
              input.sizeBytes,
              input.sha256,
              now,
            ],
          );
        });

        const raw = yield* tryDb("upsertFormat.select", () =>
          db
            .query(
              "SELECT id, book_id, format, file_path, size_bytes, sha256, created_at FROM book_formats WHERE book_id = ? AND format = ?",
            )
            .get(input.bookId, normalizedFormat),
        );

        return yield* decodeBookFormatRow(raw, "upsertFormat.decode");
      }),
    );

  const getDeviceProfile = (): Effect.Effect<
    DeviceProfile | null,
    DatabaseError
  > =>
    Effect.gen(function* () {
      const raw = yield* tryDb("getDeviceProfile", () =>
        db
          .query(
            `SELECT id, name, transport, reader_mode, usb_mount, ssh_host,
                    ssh_port, ssh_user, ssh_key_path, remote_root, updated_at
             FROM device_profiles
             WHERE id = 1`,
          )
          .get(),
      );
      if (raw === null || raw === undefined) {
        return null;
      }
      const row = yield* decodeUnknown(
        DeviceProfileRowSchema,
        raw,
        "getDeviceProfile.decodeRow",
      );
      return yield* decodeUnknown(
        DeviceProfile,
        {
          name: row.name,
          transport: row.transport,
          readerMode: row.reader_mode,
          usbMount: row.usb_mount,
          sshHost: row.ssh_host,
          sshPort: row.ssh_port,
          sshUser: row.ssh_user,
          sshKeyPath: row.ssh_key_path,
          remoteRoot: row.remote_root,
          updatedAt: row.updated_at,
        },
        "getDeviceProfile.decodeEntity",
      );
    });

  const upsertDeviceProfile = (
    profile: DeviceProfile,
  ): Effect.Effect<DeviceProfile, DatabaseError> =>
    withTransaction(
      "upsertDeviceProfile",
      Effect.gen(function* () {
        const now = new Date().toISOString();
        yield* tryDb("upsertDeviceProfile.upsert", () => {
          db.run(
            `INSERT INTO device_profiles (
              id, name, transport, reader_mode, usb_mount, ssh_host,
              ssh_port, ssh_user, ssh_key_path, remote_root, updated_at
            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              transport = excluded.transport,
              reader_mode = excluded.reader_mode,
              usb_mount = excluded.usb_mount,
              ssh_host = excluded.ssh_host,
              ssh_port = excluded.ssh_port,
              ssh_user = excluded.ssh_user,
              ssh_key_path = excluded.ssh_key_path,
              remote_root = excluded.remote_root,
              updated_at = excluded.updated_at`,
            [
              profile.name,
              profile.transport,
              profile.readerMode,
              profile.usbMount,
              profile.sshHost,
              profile.sshPort,
              profile.sshUser,
              profile.sshKeyPath,
              profile.remoteRoot,
              now,
            ],
          );
        });

        const saved = yield* getDeviceProfile();
        if (saved === null) {
          return yield* Effect.fail(
            new DatabaseError({
              message: "Saved device profile could not be reloaded",
              operation: "upsertDeviceProfile.reload",
            }),
          );
        }
        return saved;
      }),
    );

  const markBookSynced = (
    input: MarkBookSyncedInput,
  ): Effect.Effect<DeviceSync, BookNotFoundError | DatabaseError> =>
    withTransaction(
      "markBookSynced",
      Effect.gen(function* () {
        yield* assertBooksExist([input.bookId]);
        const now = new Date().toISOString();
        const normalizedFormat = input.format.trim().toLowerCase();

        yield* tryDb("markBookSynced.upsert", () => {
          db.run(
            `INSERT INTO device_sync (book_id, device_name, remote_path, format, synced_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(book_id, device_name) DO UPDATE SET
               remote_path = excluded.remote_path,
               format = excluded.format,
               synced_at = excluded.synced_at`,
            [
              input.bookId,
              input.deviceName,
              input.remotePath,
              normalizedFormat,
              now,
            ],
          );
        });

        const raw = yield* tryDb("markBookSynced.select", () =>
          db
            .query(
              `SELECT book_id, device_name, remote_path, format, synced_at
               FROM device_sync
               WHERE book_id = ? AND device_name = ?`,
            )
            .get(input.bookId, input.deviceName),
        );
        const row = yield* decodeUnknown(
          FullDeviceSyncRowSchema,
          raw,
          "markBookSynced.decodeRow",
        );
        return yield* decodeUnknown(
          DeviceSync,
          {
            bookId: row.book_id,
            deviceName: row.device_name,
            remotePath: row.remote_path,
            format: row.format,
            syncedAt: row.synced_at,
          },
          "markBookSynced.decodeEntity",
        );
      }),
    );

  const clearBookSynced = (
    bookId: number,
    deviceName?: string,
  ): Effect.Effect<void, BookNotFoundError | DatabaseError> =>
    withTransaction(
      "clearBookSynced",
      Effect.gen(function* () {
        yield* assertBooksExist([bookId]);
        yield* tryDb("clearBookSynced.delete", () => {
          if (deviceName !== undefined) {
            db.run(
              "DELETE FROM device_sync WHERE book_id = ? AND device_name = ?",
              [bookId, deviceName],
            );
          } else {
            db.run("DELETE FROM device_sync WHERE book_id = ?", [bookId]);
          }
        });
      }),
    );

  const countSyncedBooks = (): Effect.Effect<number, DatabaseError> =>
    Effect.gen(function* () {
      const raw = yield* tryDb("countSyncedBooks", () =>
        db.query("SELECT COUNT(DISTINCT book_id) AS c FROM device_sync").get(),
      );
      const decoded = yield* decodeUnknown(
        CountRowSchema,
        raw,
        "countSyncedBooks.decode",
      );
      return decoded.c;
    });

  const decodeHighlightRow = (
    raw: unknown,
    operation: string,
  ): Effect.Effect<Highlight, DatabaseError> =>
    Effect.gen(function* () {
      const row = yield* decodeUnknown(HighlightRowSchema, raw, operation);
      return yield* decodeUnknown(
        Highlight,
        {
          id: row.id,
          bookId: row.book_id,
          bookTitle: row.book_title,
          author: row.author,
          clippingType: row.clipping_type,
          location: row.location,
          page: row.page,
          addedAt: row.added_at,
          content: row.content,
          fingerprint: row.fingerprint,
          createdAt: row.created_at,
        },
        `${operation}.entity`,
      );
    });

  const upsertHighlights = (
    items: ReadonlyArray<UpsertHighlightItem>,
  ): Effect.Effect<UpsertHighlightsResult, DatabaseError> =>
    withTransaction(
      "upsertHighlights",
      Effect.gen(function* () {
        if (items.length === 0) {
          return { inserted: 0, total: 0 };
        }
        const now = new Date().toISOString();
        let inserted = 0;
        for (const item of items) {
          const res = yield* tryDb("upsertHighlights.insert", () =>
            db.run(
              `INSERT OR IGNORE INTO highlights (
                book_id, book_title, author, clipping_type, location,
                page, added_at, content, fingerprint, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                item.bookId,
                item.bookTitle,
                item.author,
                item.clippingType,
                item.location,
                item.page,
                item.addedAt,
                item.content,
                item.fingerprint,
                now,
              ],
            ),
          );
          if (res.changes > 0) {
            inserted += res.changes;
          }
        }
        return { inserted, total: items.length };
      }),
    );

  const listHighlights = (
    query?: Partial<ListHighlightsQuery>,
  ): Effect.Effect<ReadonlyArray<Highlight>, DatabaseError> =>
    Effect.gen(function* () {
      const clauses: string[] = [];
      const params: Array<string | number> = [];

      if (query?.bookId !== undefined) {
        clauses.push("book_id = ?");
        params.push(query.bookId);
      }

      const trimmedSearch = query?.search?.trim();
      if (trimmedSearch !== undefined && trimmedSearch.length > 0) {
        const pattern = `%${escapeLikePattern(trimmedSearch)}%`;
        clauses.push(
          "(content LIKE ? ESCAPE '\\' OR book_title LIKE ? ESCAPE '\\' OR COALESCE(author, '') LIKE ? ESCAPE '\\')",
        );
        params.push(pattern, pattern, pattern);
      }

      const rawLimit = query?.limit ?? 500;
      const limit = Math.max(1, Math.min(2000, Math.trunc(rawLimit)));

      const whereSql =
        clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

      const rawRows = yield* tryDb("listHighlights.select", () =>
        db
          .query(
            `SELECT id, book_id, book_title, author, clipping_type, location,
                    page, added_at, content, fingerprint, created_at
             FROM highlights
             ${whereSql}
             ORDER BY COALESCE(added_at, created_at) DESC, id DESC
             LIMIT ?`,
          )
          .all(...params, limit),
      );

      const highlights: Highlight[] = [];
      for (const raw of rawRows) {
        const decoded = yield* decodeHighlightRow(raw, "listHighlights.decode");
        highlights.push(decoded);
      }
      return highlights;
    });

  const countHighlights = (): Effect.Effect<number, DatabaseError> =>
    Effect.gen(function* () {
      const raw = yield* tryDb("countHighlights", () =>
        db.query("SELECT COUNT(*) AS c FROM highlights").get(),
      );
      const decoded = yield* decodeUnknown(
        CountRowSchema,
        raw,
        "countHighlights",
      );
      return decoded.c;
    });

  const listUnlinkedHighlightIds = (): Effect.Effect<
    ReadonlyArray<number>,
    DatabaseError
  > =>
    Effect.gen(function* () {
      const rawRows = yield* tryDb("listUnlinkedHighlightIds.select", () =>
        db
          .query(
            "SELECT id FROM highlights WHERE book_id IS NULL ORDER BY id ASC",
          )
          .all(),
      );
      const ids: number[] = [];
      for (const raw of rawRows) {
        const decoded = yield* decodeUnknown(
          IdRowSchema,
          raw,
          "listUnlinkedHighlightIds.decode",
        );
        ids.push(decoded.id);
      }
      return ids;
    });

  const deleteHighlight = (
    id: number,
  ): Effect.Effect<Highlight, HighlightNotFoundError | DatabaseError> =>
    withTransaction(
      "deleteHighlight",
      Effect.gen(function* () {
        const raw = yield* tryDb("deleteHighlight.select", () =>
          db
            .query(
              `SELECT id, book_id, book_title, author, clipping_type, location,
                      page, added_at, content, fingerprint, created_at
               FROM highlights
               WHERE id = ?`,
            )
            .get(id),
        );
        if (raw === null || raw === undefined) {
          return yield* Effect.fail(
            new HighlightNotFoundError({
              highlightId: id,
              message: `Highlight ${id} not found`,
            }),
          );
        }
        const existing = yield* decodeHighlightRow(
          raw,
          "deleteHighlight.decode",
        );
        yield* tryDb("deleteHighlight.delete", () => {
          db.run("DELETE FROM highlights WHERE id = ?", [id]);
        });
        return existing;
      }),
    );

  const getReadingProgress = (
    bookId: number,
  ): Effect.Effect<ReadingProgress | null, BookNotFoundError | DatabaseError> =>
    Effect.gen(function* () {
      const bookExists = yield* tryDb("getReadingProgress.checkBook", () =>
        db.query("SELECT id FROM books WHERE id = ?").get(bookId),
      );
      if (bookExists === null || bookExists === undefined) {
        return yield* Effect.fail(
          new BookNotFoundError({
            bookId,
            message: `Book ${bookId} not found`,
          }),
        );
      }

      const raw = yield* tryDb("getReadingProgress.select", () =>
        db
          .query(
            "SELECT book_id, format, locator, percent, updated_at FROM reading_progress WHERE book_id = ?",
          )
          .get(bookId),
      );
      if (raw === null || raw === undefined) {
        return null;
      }

      const row = yield* decodeUnknown(
        ReadingProgressRowSchema,
        raw,
        "getReadingProgress.decodeRow",
      );
      return yield* decodeUnknown(
        ReadingProgress,
        {
          bookId: row.book_id,
          format: row.format,
          locator: row.locator,
          percent: row.percent,
          updatedAt: row.updated_at,
        },
        "getReadingProgress.decodeEntity",
      );
    });

  const upsertReadingProgress = (
    bookId: number,
    input: UpdateReadingProgressInput,
  ): Effect.Effect<ReadingProgress, BookNotFoundError | DatabaseError> =>
    withTransaction(
      "upsertReadingProgress",
      Effect.gen(function* () {
        const rawBook = yield* tryDb("upsertReadingProgress.selectBook", () =>
          db
            .query("SELECT id, reading_status FROM books WHERE id = ?")
            .get(bookId),
        );
        if (rawBook === null || rawBook === undefined) {
          return yield* Effect.fail(
            new BookNotFoundError({
              bookId,
              message: `Book ${bookId} not found`,
            }),
          );
        }

        const bookRow = yield* decodeUnknown(
          BookStatusRowSchema,
          rawBook,
          "upsertReadingProgress.decodeBook",
        );

        const now = new Date().toISOString();
        const normalizedFormat = input.format.trim().toLowerCase();
        const normalizedLocator = input.locator.trim();

        yield* tryDb("upsertReadingProgress.upsert", () => {
          db.run(
            `INSERT INTO reading_progress (book_id, format, locator, percent, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(book_id) DO UPDATE SET
               format = excluded.format,
               locator = excluded.locator,
               percent = excluded.percent,
               updated_at = excluded.updated_at`,
            [bookId, normalizedFormat, normalizedLocator, input.percent, now],
          );
        });

        if (bookRow.reading_status === "unread") {
          yield* tryDb("upsertReadingProgress.autoTransition", () => {
            db.run(
              "UPDATE books SET reading_status = 'reading', updated_at = ? WHERE id = ?",
              [now, bookId],
            );
          });
        }

        return yield* decodeUnknown(
          ReadingProgress,
          {
            bookId,
            format: normalizedFormat,
            locator: normalizedLocator,
            percent: input.percent,
            updatedAt: now,
          },
          "upsertReadingProgress.decodeEntity",
        );
      }),
    );

  const runMigrations = (): Effect.Effect<void, DatabaseError> =>
    tryDb("runMigrations", () => {
      applyPragmasAndMigrations(db);
    });

  return {
    runMigrations,
    countBooks,
    listBooks,
    getBook,
    createBook,
    updateBook,
    deleteBook,
    listCollections,
    getCollection,
    createCollection,
    updateCollection,
    deleteCollection,
    addBooksToCollection,
    removeBooksFromCollection,
    setCollectionBooks,
    findFormatBySha256,
    upsertFormat,
    getDeviceProfile,
    upsertDeviceProfile,
    markBookSynced,
    clearBookSynced,
    countSyncedBooks,
    upsertHighlights,
    listHighlights,
    countHighlights,
    listUnlinkedHighlightIds,
    deleteHighlight,
    getReadingProgress,
    upsertReadingProgress,
    getFacets,
  };
}

export function makeLibraryRepoFromDatabaseLayer(
  db: Database,
): Layer.Layer<LibraryRepo, DatabaseError> {
  return Layer.effect(
    LibraryRepo,
    Effect.gen(function* () {
      yield* tryDb("initDatabase", () => {
        applyPragmasAndMigrations(db);
      });
      return makeLibraryRepo(db);
    }),
  );
}

export function makeLibraryRepoLayer(
  dbPath: string,
): Layer.Layer<LibraryRepo, DatabaseError> {
  return Layer.scoped(
    LibraryRepo,
    Effect.gen(function* () {
      const db = yield* Effect.acquireRelease(
        tryDb("openDatabase", () => {
          if (dbPath !== ":memory:") {
            fs.mkdirSync(path.dirname(dbPath), { recursive: true });
          }
          const instance = new Database(dbPath);
          applyPragmasAndMigrations(instance);
          return instance;
        }),
        (instance) =>
          Effect.sync(() => {
            instance.close();
          }),
      );
      return makeLibraryRepo(db);
    }),
  );
}
