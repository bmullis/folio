import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import {
  Book,
  CalibreMissingError,
  ErrorResponse,
  ImportBookResponse,
  StorageError,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import { LibraryRepo, makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractor, EpubExtractorLive } from "../src/epub";
import { FileStorage, makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import { KindleTransportLive } from "../src/kindle-transport";
import {
  LibraryService,
  makeLibraryServiceLayer,
} from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";

// Minimal 1x1 transparent PNG
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

interface BuildEpubOptions {
  readonly title: string;
  readonly authors?: ReadonlyArray<string>;
  readonly series?: string;
  readonly seriesIndex?: number;
  readonly description?: string;
  readonly publisher?: string;
  readonly publishedDate?: string;
  readonly language?: string;
  readonly isbn?: string;
  readonly subjects?: ReadonlyArray<string>;
  readonly coverBytes?: Uint8Array;
  readonly coverFileName?: string;
  readonly coverMediaType?: string;
  readonly useEpub3CoverProperty?: boolean;
}

function buildMinimalEpub(options: BuildEpubOptions): Uint8Array {
  const authorsXml = (options.authors ?? [])
    .map((a) => `<dc:creator>${a}</dc:creator>`)
    .join("\n    ");
  const subjectsXml = (options.subjects ?? [])
    .map((s) => `<dc:subject>${s}</dc:subject>`)
    .join("\n    ");
  const coverFileName = options.coverFileName ?? "images/cover.png";
  const coverMediaType = options.coverMediaType ?? "image/png";
  const hasCover = options.coverBytes !== undefined;

  const coverMetaXml =
    hasCover && !options.useEpub3CoverProperty
      ? `<meta name="cover" content="cover-img" />`
      : "";
  const coverItemXml = hasCover
    ? options.useEpub3CoverProperty
      ? `<item id="cover-img" href="${coverFileName}" media-type="${coverMediaType}" properties="cover-image" />`
      : `<item id="cover-img" href="${coverFileName}" media-type="${coverMediaType}" />`
    : "";

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${options.title}</dc:title>
    ${authorsXml}
    ${options.description ? `<dc:description>${options.description}</dc:description>` : ""}
    ${options.publisher ? `<dc:publisher>${options.publisher}</dc:publisher>` : ""}
    ${options.publishedDate ? `<dc:date>${options.publishedDate}</dc:date>` : ""}
    ${options.language ? `<dc:language>${options.language}</dc:language>` : ""}
    ${options.isbn ? `<dc:identifier>urn:isbn:${options.isbn}</dc:identifier>` : ""}
    ${subjectsXml}
    ${options.series ? `<meta name="calibre:series" content="${options.series}" />` : ""}
    ${options.seriesIndex !== undefined ? `<meta name="calibre:series_index" content="${options.seriesIndex}" />` : ""}
    ${coverMetaXml}
  </metadata>
  <manifest>
    ${coverItemXml}
  </manifest>
</package>`;

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  const entries: Record<string, Uint8Array> = {
    "mimetype": strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opfXml),
  };

  if (options.coverBytes !== undefined) {
    entries[`OEBPS/${coverFileName}`] = options.coverBytes;
  }

  return zipSync(entries);
}

interface IngestionTestContext {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly tempDir: string;
  readonly booksDir: string;
  readonly coversDir: string;
  readonly fixturesDir: string;
}

function makeTestContext(): IngestionTestContext {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-ingestion-"));
  const booksDir = path.join(tempDir, "books");
  const coversDir = path.join(tempDir, "covers");
  const fixturesDir = path.join(tempDir, "fixtures");
  fs.mkdirSync(fixturesDir, { recursive: true });

  const db = new Database(":memory:");
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({ booksDir, coversDir });
  const unavailableCalibreLayer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.succeed(false),
    convert: () =>
      Effect.fail(new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE })),
  });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: tempDir,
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
    booksDir,
    coversDir,
    fixturesDir,
  };
}

describe("Managed ebook ingestion, Cover serving & cleanup", () => {
  let ctx: IngestionTestContext;

  beforeEach(() => {
    ctx = makeTestContext();
  });

  afterEach(async () => {
    await ctx.router.dispose();
    ctx.db.close();
    fs.rmSync(ctx.tempDir, { recursive: true, force: true });
  });

  test("imports local EPUB via JSON POST /api/books/import, extracts metadata & cover, serves cover, and cleans up on DELETE", async () => {
    // Trigger lazy ManagedRuntime initialization so migrations have run
    const healthRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/health"),
    );
    expect(healthRes.status).toBe(200);

    ctx.db.run(
      "INSERT INTO collections (id, name, symbol_name) VALUES (7, 'Sci-Fi', 'sparkles')",
    );

    const epubBytes = buildMinimalEpub({
      title: "Dune &amp; Arrakis",
      authors: ["Frank Herbert"],
      series: "Dune Chronicles",
      seriesIndex: 1,
      description: "<p>Desert planet &amp; spice.</p>",
      publisher: "Chilton Books",
      publishedDate: "1965-08-01",
      language: "en",
      isbn: "978-0-441-17271-9",
      subjects: ["Science Fiction", "Ecology"],
      coverBytes: TINY_PNG,
      coverFileName: "images/cover.png",
      coverMediaType: "image/png",
    });

    const sourcePath = path.join(ctx.fixturesDir, "dune-original.epub");
    fs.writeFileSync(sourcePath, epubBytes);

    const importRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filePath: sourcePath,
          tags: ["classic"],
          collectionIds: [7],
        }),
      }),
    );

    expect(importRes.status).toBe(201);
    const imported = Schema.decodeUnknownSync(ImportBookResponse)(
      await importRes.json(),
    );

    expect(imported.deduplicated).toBe(false);
    expect(imported.book.title).toBe("Dune & Arrakis");
    expect(imported.book.authors).toEqual(["Frank Herbert"]);
    expect(imported.book.series).toBe("Dune Chronicles");
    expect(imported.book.seriesIndex).toBe(1);
    expect(imported.book.description).toBe("Desert planet & spice.");
    expect(imported.book.publisher).toBe("Chilton Books");
    expect(imported.book.publishedDate).toBe("1965-08-01");
    expect(imported.book.language).toBe("en");
    expect(imported.book.isbn).toBe("9780441172719");
    expect(imported.book.tags).toEqual(["classic", "Ecology", "Science Fiction"]);
    expect(imported.book.collectionIds).toEqual([7]);
    expect(imported.book.hasCover).toBe(true);
    expect(imported.book.coverPath).toBe(
      path.join(ctx.coversDir, `book-${imported.book.id}.png`),
    );

    // Verify managed format file on disk
    expect(imported.book.formats).toHaveLength(1);
    const format = imported.book.formats[0];
    expect(format).toBeDefined();
    expect(format?.format).toBe("epub");
    expect(format?.sizeBytes).toBe(epubBytes.byteLength);
    expect(format?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(format?.filePath).toBe(
      path.join(ctx.booksDir, String(imported.book.id), "dune-arrakis.epub"),
    );
    expect(fs.existsSync(format?.filePath ?? "")).toBe(true);
    expect(fs.existsSync(imported.book.coverPath ?? "")).toBe(true);

    // Verify GET /api/books/:id/cover serves exact bytes + content-type
    const coverRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${imported.book.id}/cover`,
      ),
    );
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get("content-type")).toBe("image/png");
    expect(coverRes.headers.get("cache-control")).toContain("max-age=");
    const servedBytes = new Uint8Array(await coverRes.arrayBuffer());
    expect(servedBytes).toEqual(TINY_PNG);

    // Verify FTS5 search finds the imported book
    const searchRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books?search=Arrakis"),
    );
    expect(searchRes.status).toBe(200);
    const foundBooks = Schema.decodeUnknownSync(Schema.Array(Book))(
      await searchRes.json(),
    );
    expect(foundBooks.map((b) => b.id)).toEqual([imported.book.id]);

    // Verify DELETE /api/books/:id cleans up managed book directory & cover
    const deleteRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.book.id}`, {
        method: "DELETE",
      }),
    );
    expect(deleteRes.status).toBe(200);

    expect(
      fs.existsSync(path.join(ctx.booksDir, String(imported.book.id))),
    ).toBe(false);
    expect(fs.existsSync(imported.book.coverPath ?? "")).toBe(false);
    // Original source file outside the managed library is untouched
    expect(fs.existsSync(sourcePath)).toBe(true);

    // Cover endpoint now returns 404
    const missingCoverRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${imported.book.id}/cover`,
      ),
    );
    expect(missingCoverRes.status).toBe(404);
  });

  test("deduplicates identical SHA-256 imports across local path and multipart upload", async () => {
    const epubBytes = buildMinimalEpub({
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      coverBytes: TINY_PNG,
      useEpub3CoverProperty: true,
    });

    const sourcePath = path.join(ctx.fixturesDir, "left-hand.epub");
    fs.writeFileSync(sourcePath, epubBytes);

    // First import via local file path -> 201
    const firstRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filePath: sourcePath }),
      }),
    );
    expect(firstRes.status).toBe(201);
    const first = Schema.decodeUnknownSync(ImportBookResponse)(
      await firstRes.json(),
    );
    expect(first.deduplicated).toBe(false);

    // Second import via local file path -> 200 deduplicated
    const secondRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filePath: sourcePath }),
      }),
    );
    expect(secondRes.status).toBe(200);
    const second = Schema.decodeUnknownSync(ImportBookResponse)(
      await secondRes.json(),
    );
    expect(second.deduplicated).toBe(true);
    expect(second.book.id).toBe(first.book.id);

    // Third import via multipart upload with different filename but identical bytes -> 200 deduplicated
    const form = new FormData();
    form.append(
      "file",
      new File([Buffer.from(epubBytes)], "renamed-copy.epub", {
        type: "application/epub+zip",
      }),
    );
    const thirdRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: form,
      }),
    );
    expect(thirdRes.status).toBe(200);
    const third = Schema.decodeUnknownSync(ImportBookResponse)(
      await thirdRes.json(),
    );
    expect(third.deduplicated).toBe(true);
    expect(third.book.id).toBe(first.book.id);

    // Confirm only 1 book directory and 1 DB row exist
    const listRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books"),
    );
    const allBooks = Schema.decodeUnknownSync(Schema.Array(Book))(
      await listRes.json(),
    );
    expect(allBooks).toHaveLength(1);
    expect(fs.readdirSync(ctx.booksDir)).toEqual([String(first.book.id)]);
  });

  test("imports EPUB via multipart/form-data upload with optional tags", async () => {
    const epubBytes = buildMinimalEpub({
      title: "Piranesi",
      authors: ["Susanna Clarke"],
      coverBytes: TINY_PNG,
      useEpub3CoverProperty: true,
    });

    const form = new FormData();
    form.append(
      "file",
      new File([Buffer.from(epubBytes)], "piranesi.epub", {
        type: "application/epub+zip",
      }),
    );
    form.append("tags", "fantasy, mystery");

    const res = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: form,
      }),
    );
    expect(res.status).toBe(201);
    const imported = Schema.decodeUnknownSync(ImportBookResponse)(
      await res.json(),
    );
    expect(imported.deduplicated).toBe(false);
    expect(imported.book.title).toBe("Piranesi");
    expect(imported.book.authors).toEqual(["Susanna Clarke"]);
    expect(imported.book.tags).toEqual(["fantasy", "mystery"]);
    expect(imported.book.hasCover).toBe(true);

    const coverRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${imported.book.id}/cover`,
      ),
    );
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await coverRes.arrayBuffer())).toEqual(TINY_PNG);
  });

  test("falls back to filename parsing for non-EPUB and malformed EPUB files and returns 404 for missing cover", async () => {
    // Non-EPUB PDF with "Author - Title" pattern
    const pdfForm = new FormData();
    pdfForm.append(
      "file",
      new File(
        [new TextEncoder().encode("%PDF-1.4 fake pdf content")],
        "Octavia Butler - Kindred.pdf",
        { type: "application/pdf" },
      ),
    );
    const pdfRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: pdfForm,
      }),
    );
    expect(pdfRes.status).toBe(201);
    const pdfImported = Schema.decodeUnknownSync(ImportBookResponse)(
      await pdfRes.json(),
    );
    expect(pdfImported.book.title).toBe("Kindred");
    expect(pdfImported.book.authors).toEqual(["Octavia Butler"]);
    expect(pdfImported.book.hasCover).toBe(false);
    expect(pdfImported.book.formats[0]?.format).toBe("pdf");

    // Cover endpoint returns 404 when book has no cover
    const coverRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${pdfImported.book.id}/cover`,
      ),
    );
    expect(coverRes.status).toBe(404);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await coverRes.json()).error,
    ).toBe("NotFoundError");

    // Malformed EPUB (corrupt zip bytes) falls back cleanly
    const corruptForm = new FormData();
    corruptForm.append(
      "file",
      new File(
        [new TextEncoder().encode("not a valid zip archive")],
        "broken_archive_notes.epub",
        { type: "application/epub+zip" },
      ),
    );
    const corruptRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: corruptForm,
      }),
    );
    expect(corruptRes.status).toBe(201);
    const corruptImported = Schema.decodeUnknownSync(ImportBookResponse)(
      await corruptRes.json(),
    );
    expect(corruptImported.book.title).toBe("broken archive notes");
    expect(corruptImported.book.authors).toEqual(["Unknown"]);
    expect(corruptImported.book.hasCover).toBe(false);
  });

  test("validates import and cover endpoints with proper 400, 404, 405, and 500 responses", async () => {
    // 405 on unsupported method for /api/books/import
    const importGet = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", { method: "GET" }),
    );
    expect(importGet.status).toBe(405);

    // 405 on unsupported method for /api/books/:id/cover (even with invalid id)
    const coverPost = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/abc/cover", {
        method: "POST",
      }),
    );
    expect(coverPost.status).toBe(405);

    // 400 on invalid book ID for cover
    const badCoverId = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/abc/cover"),
    );
    expect(badCoverId.status).toBe(400);

    // 404 on missing book for cover
    const missingBookCover = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/99999/cover"),
    );
    expect(missingBookCover.status).toBe(404);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await missingBookCover.json())
        .error,
    ).toBe("BookNotFoundError");

    // 400 on multipart without file field
    const emptyForm = new FormData();
    emptyForm.append("tags", "test");
    const noFileRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: emptyForm,
      }),
    );
    expect(noFileRes.status).toBe(400);

    // 400 on empty uploaded file
    const zeroForm = new FormData();
    zeroForm.append("file", new File([], "empty.epub"));
    const zeroRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        body: zeroForm,
      }),
    );
    expect(zeroRes.status).toBe(400);

    // 500 StorageError when local filePath does not exist
    const missingFileRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filePath: path.join(ctx.fixturesDir, "does-not-exist.epub"),
        }),
      }),
    );
    expect(missingFileRes.status).toBe(500);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await missingFileRes.json())
        .error,
    ).toBe("StorageError");
  });

  test("rolls back created DB record and files if storage fails mid-import", async () => {
    const epubBytes = buildMinimalEpub({
      title: "Rollback Test",
      authors: ["Test Author"],
      coverBytes: TINY_PNG,
    });

    const db = new Database(":memory:");
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-rollback-"));
    try {
      const realStorageLayer = makeFileStorageLayer({
        booksDir: path.join(tempDir, "books"),
        coversDir: path.join(tempDir, "covers"),
      });

      const failingCoverStorageLayer = Layer.effect(
        FileStorage,
        Effect.gen(function* () {
          const real = yield* FileStorage;
          return {
            ...real,
            storeCover: () =>
              Effect.fail(
                new StorageError({
                  message: "Simulated disk full on cover write",
                  path: path.join(tempDir, "covers"),
                }),
              ),
          };
        }),
      ).pipe(Layer.provide(realStorageLayer));

      const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
      const unavailableCalibreLayer = Layer.succeed(CalibreConverter, {
        isAvailable: () => Effect.succeed(false),
        convert: () =>
          Effect.fail(
            new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE }),
          ),
      });
      const serviceLayer = makeLibraryServiceLayer({
        dataDir: tempDir,
        version: "0.1.0",
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            repoLayer,
            failingCoverStorageLayer,
            EpubExtractorLive,
            MetadataFetcherLive,
            unavailableCalibreLayer,
            CalibreImporterLive.pipe(
              Layer.provide(Layer.mergeAll(repoLayer, failingCoverStorageLayer)),
            ),
            KindleTransportLive,
          ),
        ),
      );

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const svc = yield* LibraryService;
          return yield* svc.importBook({
            kind: "bytes",
            fileName: "rollback.epub",
            bytes: epubBytes,
          });
        }).pipe(Effect.provide(serviceLayer)),
      );

      expect(exit._tag).toBe("Failure");

      // Verify no book row remains in DB and no book directory remains on disk
      const count = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* LibraryRepo;
          return yield* repo.countBooks();
        }).pipe(Effect.provide(repoLayer)),
      );
      expect(count).toBe(0);

      const booksDir = path.join(tempDir, "books");
      const remainingEntries = fs.existsSync(booksDir)
        ? fs.readdirSync(booksDir)
        : [];
      expect(remainingEntries).toEqual([]);
    } finally {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("FileStorage handles cover content types and ignores ENOENT on readCover and deleteBookFiles", async () => {
    const storageLayer = makeFileStorageLayer({
      booksDir: ctx.booksDir,
      coversDir: ctx.coversDir,
    });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const storage = yield* FileStorage;

        // readCover returns null for missing file
        const missing = yield* storage.readCover(
          path.join(ctx.coversDir, "book-999.jpg"),
        );
        expect(missing).toBeNull();

        // deleteBookFiles ignores missing directory & cover
        yield* storage.deleteBookFiles(
          999,
          path.join(ctx.coversDir, "book-999.jpg"),
        );

        // storeCover + readCover for jpeg, webp, gif
        const jpgPath = yield* storage.storeCover({
          bookId: 1,
          bytes: new Uint8Array([0xff, 0xd8, 0xff]),
          extension: ".jpeg",
        });
        const webpPath = yield* storage.storeCover({
          bookId: 2,
          bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
          extension: "webp",
        });
        const gifPath = yield* storage.storeCover({
          bookId: 3,
          bytes: new Uint8Array([0x47, 0x49, 0x46]),
          extension: ".gif",
        });

        const jpg = yield* storage.readCover(jpgPath);
        const webp = yield* storage.readCover(webpPath);
        const gif = yield* storage.readCover(gifPath);

        return { jpg, webp, gif };
      }).pipe(Effect.provide(storageLayer)),
    );

    expect(result.jpg?.contentType).toBe("image/jpeg");
    expect(result.webp?.contentType).toBe("image/webp");
    expect(result.gif?.contentType).toBe("image/gif");
  });

  test("EpubExtractor service extracts from file path and falls back cleanly on missing file", async () => {
    const epubBytes = buildMinimalEpub({
      title: "Earthsea",
      authors: ["Ursula K. Le Guin"],
    });
    const epubPath = path.join(ctx.fixturesDir, "earthsea.epub");
    fs.writeFileSync(epubPath, epubBytes);

    const extracted = await Effect.runPromise(
      Effect.gen(function* () {
        const extractor = yield* EpubExtractor;
        const fromReal = yield* extractor.extractFromFile(epubPath);
        const fromMissing = yield* extractor.extractFromFile(
          path.join(ctx.fixturesDir, "Isaac Asimov - Foundation.epub"),
        );
        return { fromReal, fromMissing };
      }).pipe(Effect.provide(EpubExtractorLive)),
    );

    expect(extracted.fromReal.title).toBe("Earthsea");
    expect(extracted.fromReal.authors).toEqual(["Ursula K. Le Guin"]);
    expect(extracted.fromMissing.title).toBe("Foundation");
    expect(extracted.fromMissing.authors).toEqual(["Isaac Asimov"]);
  });

  test("confines coverPath inside coversDir: refuses to read or delete external or traversal paths", async () => {
    const externalFile = path.join(ctx.fixturesDir, "external-secret.png");
    fs.writeFileSync(externalFile, TINY_PNG);

    const epubBytes = buildMinimalEpub({
      title: "Confined Book",
      authors: ["Author"],
    });
    const sourcePath = path.join(ctx.fixturesDir, "confined.epub");
    fs.writeFileSync(sourcePath, epubBytes);

    const importWithCoverPath = async (
      coverPath: string,
      uniqueSuffix: string,
    ): Promise<void> => {
      const uniqueBytes = buildMinimalEpub({
        title: `Confined ${uniqueSuffix}`,
        authors: ["Author"],
      });
      const uniqueSource = path.join(ctx.fixturesDir, `${uniqueSuffix}.epub`);
      fs.writeFileSync(uniqueSource, uniqueBytes);

      const importRes = await ctx.router.handle(
        new Request("http://127.0.0.1:4747/api/books/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ filePath: uniqueSource }),
        }),
      );
      expect(importRes.status).toBe(201);
      const { book } = Schema.decodeUnknownSync(ImportBookResponse)(
        await importRes.json(),
      );
      const managedBookDir = path.join(ctx.booksDir, String(book.id));
      expect(fs.existsSync(managedBookDir)).toBe(true);

      // Point book.coverPath outside coversDir (via PATCH)
      const patchRes = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${book.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ coverPath }),
        }),
      );
      expect(patchRes.status).toBe(200);

      // GET /api/books/:id/cover must return 404 and never serve the external file
      const coverRes = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${book.id}/cover`),
      );
      expect(coverRes.status).toBe(404);

      // DELETE /api/books/:id must remove managed book dir but NEVER delete external file
      const deleteRes = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${book.id}`, {
          method: "DELETE",
        }),
      );
      expect(deleteRes.status).toBe(200);
      expect(fs.existsSync(managedBookDir)).toBe(false);
      expect(fs.existsSync(externalFile)).toBe(true);
    };

    // Case 1: absolute path outside coversDir
    await importWithCoverPath(externalFile, "abs-external");

    // Case 2: .. traversal path escaping coversDir
    const traversalPath = path.join(
      ctx.coversDir,
      "..",
      "fixtures",
      "external-secret.png",
    );
    await importWithCoverPath(traversalPath, "dotdot-traversal");

    // Case 3: symlink inside coversDir pointing outside coversDir
    fs.mkdirSync(ctx.coversDir, { recursive: true });
    const symlinkPath = path.join(ctx.coversDir, "evil-link.png");
    fs.symlinkSync(externalFile, symlinkPath);
    await importWithCoverPath(symlinkPath, "symlink-escape");
  });

  test("rejects 0-byte local file import with 400 ValidationError", async () => {
    const emptyFile = path.join(ctx.fixturesDir, "empty-local.epub");
    fs.writeFileSync(emptyFile, new Uint8Array());

    const res = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filePath: emptyFile }),
      }),
    );
    expect(res.status).toBe(400);
    const err = Schema.decodeUnknownSync(ErrorResponse)(await res.json());
    expect(err.error).toBe("ValidationError");
  });

  test("decodes XML entities in OPF meta content attributes without double-decoding &amp;lt;", async () => {
    const epubBytes = buildMinimalEpub({
      title: "A &amp; B &amp;lt;Edition&amp;gt;",
      authors: ["Jane Doe"],
      series: "Fire &amp; Blood &amp;lt;1&amp;gt;",
      seriesIndex: 1,
    });

    const extracted = await Effect.runPromise(
      Effect.gen(function* () {
        const extractor = yield* EpubExtractor;
        return yield* extractor.extractFromBytes(epubBytes, "entities.epub");
      }).pipe(Effect.provide(EpubExtractorLive)),
    );

    expect(extracted.title).toBe("A & B &lt;Edition&gt;");
    expect(extracted.series).toBe("Fire & Blood &lt;1&gt;");
  });
});
