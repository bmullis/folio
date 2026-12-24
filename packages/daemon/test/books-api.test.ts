import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import {
  Book,
  DatabaseError,
  ErrorResponse,
  HealthResponse,
  LibraryFacets,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import {
  LibraryRepo,
  makeLibraryRepoFromDatabaseLayer,
  makeLibraryRepoLayer,
} from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { KindleTransportLive } from "../src/kindle-transport";
import {
  LibraryService,
  makeLibraryServiceLayer,
} from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";
import { createRouter, type HttpRouter } from "../src/http-router";
import { CalibreMissingError } from "@folio/schema";

const BooksArray = Schema.Array(Book);

interface TestContext {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly tempDir: string;
}

function makeTestContext(): TestContext {
  const db = new Database(":memory:");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-books-api-"));
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({
    booksDir: path.join(tempDir, "books"),
    coversDir: path.join(tempDir, "covers"),
  });
  const unavailableCalibreLayer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.succeed(false),
    convert: () =>
      Effect.fail(new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE })),
  });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: "/tmp/folio-test",
    version: "0.1.0",
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        repoLayer,
        storageLayer,
        EpubExtractorLive,
        MetadataFetcherLive,
        unavailableCalibreLayer,
        CalibreImporterLive.pipe(
          Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
        ),
        KindleTransportLive,
      ),
    ),
  );

  return {
    db,
    router: createRouter(serviceLayer),
    tempDir,
  };
}

async function createBookViaHttp(
  router: HttpRouter,
  payload: Record<string, unknown>,
): Promise<Book> {
  const res = await router.handle(
    new Request("http://127.0.0.1:4747/api/books", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  expect(res.status).toBe(201);
  return Schema.decodeUnknownSync(Book)(await res.json());
}

describe("HTTP daemon Books API", () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = makeTestContext();
  });

  afterEach(async () => {
    await ctx.router.dispose();
    ctx.db.close();
    fs.rmSync(ctx.tempDir, { recursive: true, force: true });
  });

  test("GET /health reports daemon status and live book count", async () => {
    const res = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/health"),
    );
    expect(res.status).toBe(200);

    const body = Schema.decodeUnknownSync(HealthResponse)(await res.json());
    expect(body).toEqual({
      ok: true,
      service: "folio-daemon",
      version: "0.1.0",
      dataDir: "/tmp/folio-test",
      bookCount: 0,
      calibreAvailable: false,
    });
  });

  test("POST /api/books creates a Book and GET /api/books/:id retrieves it", async () => {
    const created = await createBookViaHttp(ctx.router, {
      title: "  The Left Hand of Darkness  ",
      authors: ["Ursula K. Le Guin"],
      series: "Hainish Cycle",
      seriesIndex: 4,
      description: "Envoy Genly Ai visits Gethen.",
      publisher: "Ace Books",
      publishedDate: "1969",
      language: "en",
      isbn: "9780441478125",
      rating: 5,
      readingStatus: "finished",
      tags: ["sci-fi", "classic"],
    });

    expect(created.title).toBe("The Left Hand of Darkness");
    expect(created.sortTitle).toBe("left hand of darkness");
    expect(created.authors).toEqual(["Ursula K. Le Guin"]);
    expect(created.series).toBe("Hainish Cycle");
    expect(created.seriesIndex).toBe(4);
    expect(created.rating).toBe(5);
    expect(created.readingStatus).toBe("finished");
    expect(created.tags).toEqual(["classic", "sci-fi"]);
    expect(created.syncedToKindle).toBe(false);

    const getRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${created.id}`),
    );
    expect(getRes.status).toBe(200);
    const fetched = Schema.decodeUnknownSync(Book)(await getRes.json());
    expect(fetched).toEqual(created);

    const healthRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/health"),
    );
    const health = Schema.decodeUnknownSync(HealthResponse)(
      await healthRes.json(),
    );
    expect(health.bookCount).toBe(1);
  });

  test("FTS5 search matches title, authors, series, description, tags, and ISBN, and handles special characters safely", async () => {
    await createBookViaHttp(ctx.router, {
      title: "Dune",
      authors: ["Frank Herbert"],
      series: "Dune Chronicles",
      seriesIndex: 1,
      description: "Desert planet Arrakis and melange spice.",
      isbn: "9780441172719",
      tags: ["space-opera", "ecology"],
    });

    await createBookViaHttp(ctx.router, {
      title: "Piranesi",
      authors: ["Susanna Clarke"],
      description: "Labyrinthine house filled with statues and tides.",
      isbn: "9781635575637",
      tags: ["fantasy"],
    });

    const searchQueries: Array<[string, ReadonlyArray<string>]> = [
      ["Dune", ["Dune"]],
      ["Herbert", ["Dune"]],
      ["Chronicles", ["Dune"]],
      ["melange", ["Dune"]],
      ["ecology", ["Dune"]],
      ["9780441172719", ["Dune"]],
      ["statues", ["Piranesi"]],
      ['"Dune" (Arrakis) spice:melange', ["Dune"]],
      ["NOT OR AND", []],
      ["***", []],
      ['"""', []],
      ["---", []],
    ];

    for (const [q, expectedTitles] of searchQueries) {
      const url = new URL("http://127.0.0.1:4747/api/books");
      url.searchParams.set("search", q);
      const res = await ctx.router.handle(new Request(url));
      expect(res.status).toBe(200);
      const books = Schema.decodeUnknownSync(BooksArray)(await res.json());
      expect(books.map((b) => b.title)).toEqual([...expectedTitles]);
    }
  });

  test("GET /api/books supports filtering by status, tag, author, series, collectionId, and syncedOnly", async () => {
    const dune = await createBookViaHttp(ctx.router, {
      title: "Dune",
      authors: ["Frank Herbert"],
      series: "Dune",
      seriesIndex: 1,
      readingStatus: "finished",
      rating: 5,
      tags: ["Sci-Fi", "Classic"],
    });

    const messiah = await createBookViaHttp(ctx.router, {
      title: "Dune Messiah",
      authors: ["Frank Herbert"],
      series: "Dune",
      seriesIndex: 2,
      readingStatus: "reading",
      rating: 4,
      tags: ["sci-fi"],
    });

    await createBookViaHttp(ctx.router, {
      title: "Piranesi",
      authors: ["Susanna Clarke"],
      readingStatus: "unread",
      tags: ["fantasy"],
    });

    // Seed a collection and a device_sync record directly in SQLite to verify collectionId & syncedOnly filters
    ctx.db.run(
      "INSERT INTO collections (id, name, symbol_name) VALUES (10, 'Favorites', 'star')",
    );
    ctx.db.run(
      "INSERT INTO collection_books (collection_id, book_id) VALUES (10, ?)",
      [dune.id],
    );
    ctx.db.run(
      "INSERT INTO device_sync (book_id, device_name, remote_path, format) VALUES (?, 'Kindle', '/mnt/us/documents/dune.azw3', 'azw3')",
      [messiah.id],
    );

    const byStatus = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?status=reading"),
        )
      ).json(),
    );
    expect(byStatus.map((b) => b.title)).toEqual(["Dune Messiah"]);

    const byTag = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?tag=SCI-FI&sortBy=title&sortDir=asc"),
        )
      ).json(),
    );
    expect(byTag.map((b) => b.title)).toEqual(["Dune", "Dune Messiah"]);

    const byAuthor = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?author=Clarke"),
        )
      ).json(),
    );
    expect(byAuthor.map((b) => b.title)).toEqual(["Piranesi"]);

    const bySeries = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?series=dune&sortBy=series&sortDir=asc"),
        )
      ).json(),
    );
    expect(bySeries.map((b) => b.title)).toEqual(["Dune", "Dune Messiah"]);

    const byCollection = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?collectionId=10"),
        )
      ).json(),
    );
    expect(byCollection.map((b) => b.title)).toEqual(["Dune"]);
    expect(byCollection[0]?.collectionNames).toEqual(["Favorites"]);

    const bySynced = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?syncedOnly=true"),
        )
      ).json(),
    );
    expect(bySynced.map((b) => b.title)).toEqual(["Dune Messiah"]);
    expect(bySynced[0]?.syncedToKindle).toBe(true);
    expect(bySynced[0]?.kindleRemotePath).toBe("/mnt/us/documents/dune.azw3");
  });

  test("GET /api/books supports sorting and pagination", async () => {
    await createBookViaHttp(ctx.router, {
      title: "The Dispossessed",
      authors: ["Ursula K. Le Guin"],
      series: "Hainish",
      seriesIndex: 1,
      rating: 5,
    });
    await createBookViaHttp(ctx.router, {
      title: "A Wizard of Earthsea",
      authors: ["Ursula K. Le Guin"],
      series: "Earthsea",
      seriesIndex: 1,
      rating: 4,
    });
    await createBookViaHttp(ctx.router, {
      title: "Book of the New Sun",
      authors: ["Gene Wolfe"],
      rating: 3,
    });

    const byTitleAsc = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?sortBy=title&sortDir=asc"),
        )
      ).json(),
    );
    expect(byTitleAsc.map((b) => b.title)).toEqual([
      "Book of the New Sun",
      "The Dispossessed",
      "A Wizard of Earthsea",
    ]);

    const byAuthorsAsc = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?sortBy=authors&sortDir=asc"),
        )
      ).json(),
    );
    expect(byAuthorsAsc[0]?.authors).toEqual(["Gene Wolfe"]);

    const byRatingDesc = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?sortBy=rating&sortDir=desc"),
        )
      ).json(),
    );
    expect(byRatingDesc.map((b) => b.rating)).toEqual([5, 4, 3]);

    const bySeriesAsc = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?sortBy=series&sortDir=asc"),
        )
      ).json(),
    );
    expect(bySeriesAsc.map((b) => b.series)).toEqual(["Earthsea", "Hainish", null]);

    const paged = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request(
            "http://127.0.0.1:4747/api/books?sortBy=title&sortDir=asc&limit=1&offset=1",
          ),
        )
      ).json(),
    );
    expect(paged.map((b) => b.title)).toEqual(["The Dispossessed"]);
  });

  test("PATCH /api/books/:id updates metadata, tags, and keeps FTS5 in sync", async () => {
    const book = await createBookViaHttp(ctx.router, {
      title: "Original Title",
      authors: ["Initial Author"],
      tags: ["draft", "scifi"],
    });

    const patchRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Hyperion",
          authors: ["Dan Simmons"],
          readingStatus: "reading",
          rating: 5,
          addTags: ["pilgrimage"],
          removeTags: ["DRAFT"],
        }),
      }),
    );

    expect(patchRes.status).toBe(200);
    const updated = Schema.decodeUnknownSync(Book)(await patchRes.json());
    expect(updated.title).toBe("Hyperion");
    expect(updated.authors).toEqual(["Dan Simmons"]);
    expect(updated.readingStatus).toBe("reading");
    expect(updated.rating).toBe(5);
    expect(updated.tags).toEqual(["pilgrimage", "scifi"]);

    // Old title no longer matches FTS5
    const oldSearch = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?search=Original"),
        )
      ).json(),
    );
    expect(oldSearch).toHaveLength(0);

    // New title and added tag match FTS5
    const newSearch = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?search=pilgrimage"),
        )
      ).json(),
    );
    expect(newSearch.map((b) => b.id)).toEqual([book.id]);
  });

  test("DELETE /api/books/:id removes Book and cleans up FTS5 index", async () => {
    const book = await createBookViaHttp(ctx.router, {
      title: "Neuromancer",
      authors: ["William Gibson"],
      tags: ["cyberpunk"],
    });

    const deleteRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}`, {
        method: "DELETE",
      }),
    );
    expect(deleteRes.status).toBe(200);
    const deleted = Schema.decodeUnknownSync(Book)(await deleteRes.json());
    expect(deleted.id).toBe(book.id);

    const getRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}`),
    );
    expect(getRes.status).toBe(404);

    const searchRes = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?search=Neuromancer"),
        )
      ).json(),
    );
    expect(searchRes).toHaveLength(0);

    const ftsCount = ctx.db
      .query("SELECT COUNT(*) AS c FROM books_fts WHERE book_id = ?")
      .get(book.id);
    expect(ftsCount).toEqual({ c: 0 });
  });

  test("GET /api/facets returns accurate counts across statuses, collections, authors, series, tags, sync, and highlights", async () => {
    const dune = await createBookViaHttp(ctx.router, {
      title: "Dune",
      authors: ["Frank Herbert"],
      series: "Dune",
      readingStatus: "finished",
      tags: ["sci-fi", "classic"],
    });
    const messiah = await createBookViaHttp(ctx.router, {
      title: "Dune Messiah",
      authors: ["Frank Herbert"],
      series: "Dune",
      readingStatus: "reading",
      tags: ["sci-fi"],
    });
    await createBookViaHttp(ctx.router, {
      title: "Piranesi",
      authors: ["Susanna Clarke"],
      readingStatus: "unread",
      tags: ["fantasy"],
    });

    ctx.db.run(
      "INSERT INTO collections (id, name, symbol_name) VALUES (1, 'Favorites', 'star')",
    );
    ctx.db.run(
      "INSERT INTO collection_books (collection_id, book_id) VALUES (1, ?)",
      [dune.id],
    );
    ctx.db.run(
      "INSERT INTO device_sync (book_id, device_name, remote_path, format) VALUES (?, 'Kindle', '/mnt/us/documents/dune.azw3', 'azw3')",
      [messiah.id],
    );
    ctx.db.run(
      "INSERT INTO highlights (book_id, book_title, content, fingerprint) VALUES (?, 'Dune', 'I must not fear.', 'fp-1')",
      [dune.id],
    );

    const res = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/facets"),
    );
    expect(res.status).toBe(200);
    const facets = Schema.decodeUnknownSync(LibraryFacets)(await res.json());

    expect(facets).toEqual({
      totalBooks: 3,
      readingCount: 1,
      unreadCount: 1,
      finishedCount: 1,
      syncedCount: 1,
      highlightsCount: 1,
      collections: [
        { id: 1, name: "Favorites", symbolName: "star", bookCount: 1 },
      ],
      authors: [
        { name: "Frank Herbert", count: 2 },
        { name: "Susanna Clarke", count: 1 },
      ],
      series: [{ name: "Dune", count: 2 }],
      tags: [
        { name: "sci-fi", count: 2 },
        { name: "classic", count: 1 },
        { name: "fantasy", count: 1 },
      ],
    });
  });

  test("returns structured 400 and 404 errors on invalid inputs and missing resources", async () => {
    // Invalid JSON body
    const badJson = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(badJson.status).toBe(400);
    expect(Schema.decodeUnknownSync(ErrorResponse)(await badJson.json()).error).toBe(
      "ValidationError",
    );

    // Invalid body schema (empty title)
    const emptyTitle = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "   " }),
      }),
    );
    expect(emptyTitle.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await emptyTitle.json()).error,
    ).toBe("ValidationError");

    // Invalid rating on PATCH
    const book = await createBookViaHttp(ctx.router, { title: "Valid" });
    const badRating = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating: 9 }),
      }),
    );
    expect(badRating.status).toBe(400);

    // Invalid query params
    const badQueryUrls = [
      "http://127.0.0.1:4747/api/books?limit=0",
      "http://127.0.0.1:4747/api/books?limit=abc",
      "http://127.0.0.1:4747/api/books?offset=-1",
      "http://127.0.0.1:4747/api/books?status=archived",
      "http://127.0.0.1:4747/api/books?sortBy=unknown",
      "http://127.0.0.1:4747/api/books?syncedOnly=maybe",
      "http://127.0.0.1:4747/api/books?collectionId=abc",
    ];
    for (const url of badQueryUrls) {
      const res = await ctx.router.handle(new Request(url));
      expect(res.status).toBe(400);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("ValidationError");
    }

    // Invalid book IDs
    for (const badId of ["abc", "0", "-5"]) {
      const res = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${badId}`),
      );
      expect(res.status).toBe(400);
    }

    // Missing book on GET / PATCH / DELETE
    for (const method of ["GET", "PATCH", "DELETE"]) {
      const res = await ctx.router.handle(
        new Request("http://127.0.0.1:4747/api/books/99999", {
          method,
          ...(method === "PATCH"
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ title: "Updated" }),
              }
            : {}),
        }),
      );
      expect(res.status).toBe(404);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("BookNotFoundError");
    }

    // Unknown route
    const unknown = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/does-not-exist"),
    );
    expect(unknown.status).toBe(404);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await unknown.json()).error,
    ).toBe("NotFoundError");
  });

  test("LibraryRepo migrations are idempotent", async () => {
    const program = Effect.gen(function* () {
      const repo = yield* LibraryRepo;
      const created = yield* repo.createBook({
        title: "Idempotent Book",
        readingStatus: "unread",
      });
      yield* repo.runMigrations();
      yield* repo.runMigrations();
      const loaded = yield* repo.getBook(created.id);
      return loaded;
    }).pipe(Effect.provide(makeLibraryRepoLayer(":memory:")));

    const result = await Effect.runPromise(program);
    expect(result.title).toBe("Idempotent Book");
  });

  test("returns 405 consistently for unsupported methods on /api/books/:id regardless of id format", async () => {
    for (const idSegment of ["1", "abc"]) {
      const res = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${idSegment}`, {
          method: "PUT",
        }),
      );
      expect(res.status).toBe(405);
      const err = Schema.decodeUnknownSync(ErrorResponse)(await res.json());
      expect(err.error).toBe("MethodNotAllowedError");
    }
  });

  test("escapes LIKE wildcards in author filter", async () => {
    await createBookViaHttp(ctx.router, {
      title: "Regular Book",
      authors: ["Frank Herbert"],
    });
    await createBookViaHttp(ctx.router, {
      title: "Wildcard Author Book",
      authors: ["100%_Real Author"],
    });

    const percentUrl = new URL("http://127.0.0.1:4747/api/books");
    percentUrl.searchParams.set("author", "%");
    const percentRes = await ctx.router.handle(new Request(percentUrl));
    expect(percentRes.status).toBe(200);
    const percentBooks = Schema.decodeUnknownSync(BooksArray)(
      await percentRes.json(),
    );
    expect(percentBooks.map((b) => b.title)).toEqual(["Wildcard Author Book"]);

    const underscoreUrl = new URL("http://127.0.0.1:4747/api/books");
    underscoreUrl.searchParams.set("author", "_Real");
    const underscoreRes = await ctx.router.handle(new Request(underscoreUrl));
    expect(underscoreRes.status).toBe(200);
    const underscoreBooks = Schema.decodeUnknownSync(BooksArray)(
      await underscoreRes.json(),
    );
    expect(underscoreBooks.map((b) => b.title)).toEqual([
      "Wildcard Author Book",
    ]);
  });

  test("maps DatabaseError from LibraryService to 500 structured JSON error", async () => {
    const dbFailure = new DatabaseError({
      message: "SQLITE_BUSY: database is locked",
      operation: "listBooks",
    });

    const failingLayer = Layer.succeed(LibraryService, {
      listBooks: () => Effect.fail(dbFailure),
      getBook: () => Effect.fail(dbFailure),
      createBook: () => Effect.fail(dbFailure),
      updateBook: () => Effect.fail(dbFailure),
      deleteBook: () => Effect.fail(dbFailure),
      listCollections: () => Effect.fail(dbFailure),
      getCollection: () => Effect.fail(dbFailure),
      createCollection: () => Effect.fail(dbFailure),
      updateCollection: () => Effect.fail(dbFailure),
      deleteCollection: () => Effect.fail(dbFailure),
      addBooksToCollection: () => Effect.fail(dbFailure),
      removeBooksFromCollection: () => Effect.fail(dbFailure),
      setCollectionBooks: () => Effect.fail(dbFailure),
      importBook: () => Effect.fail(dbFailure),
      importFolder: () => Effect.fail(dbFailure),
      previewCalibreImport: () => Effect.fail(dbFailure),
      importCalibreLibrary: () => Effect.fail(dbFailure),
      getBookCover: () => Effect.fail(dbFailure),
      searchMetadata: () => Effect.succeed([]),
      applyMetadata: () => Effect.fail(dbFailure),
      getFacets: () => Effect.fail(dbFailure),
      auditLibrary: () => Effect.fail(dbFailure),
      batchUpdateBooks: () =>
        Effect.succeed({ updated: 0, failed: 0, books: [], errors: [] }),
      getHealth: () => Effect.fail(dbFailure),
      getDeviceProfile: () => Effect.fail(dbFailure),
      updateDeviceProfile: () => Effect.fail(dbFailure),
      getDeviceStatus: () => Effect.fail(dbFailure),
      syncBookToKindle: () => Effect.fail(dbFailure),
      unsyncBookFromKindle: () => Effect.fail(dbFailure),
      importClippings: () => Effect.fail(dbFailure),
      listHighlights: () => Effect.fail(dbFailure),
      deleteHighlight: () => Effect.fail(dbFailure),
      getReadingProgress: () => Effect.fail(dbFailure),
      updateReadingProgress: () => Effect.fail(dbFailure),
      getBookFormatFile: () => Effect.fail(dbFailure),
      getEpubManifest: () => Effect.fail(dbFailure),
      getEpubResource: () => Effect.fail(dbFailure),
      readBookChapter: () => Effect.fail(dbFailure),
    });

    const failingRouter = createRouter(failingLayer);
    try {
      const res = await failingRouter.handle(
        new Request("http://127.0.0.1:4747/api/books"),
      );
      expect(res.status).toBe(500);
      const err = Schema.decodeUnknownSync(ErrorResponse)(await res.json());
      expect(err.error).toBe("DatabaseError");
      expect(err.message).toBe("SQLITE_BUSY: database is locked");
      expect(err.details).toEqual({ operation: "listBooks" });
    } finally {
      await failingRouter.dispose();
    }
  });
});
