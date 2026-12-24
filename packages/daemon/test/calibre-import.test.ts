import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import {
  Book,
  CalibreImportPreview,
  CalibreImportResult,
  CalibreMissingError,
  ErrorResponse,
  LibraryFacets,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import {
  CalibreImporterLive,
  convertCalibreRating,
  stripHtmlToPlainText,
} from "../src/calibre-importer";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import { KindleTransportLive } from "../src/kindle-transport";
import { makeLibraryServiceLayer } from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";

// Minimal valid JPEG header bytes for testing cover copy & serving
const FAKE_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

const CALIBRE_SCHEMA_SQL = `
  CREATE TABLE books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT 'Unknown',
    pubdate TIMESTAMP DEFAULT '0101-01-01 00:00:00+00:00',
    series_index REAL NOT NULL DEFAULT 1.0,
    isbn TEXT DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    has_cover INTEGER DEFAULT 0
  );

  CREATE TABLE authors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE books_authors_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    author INTEGER NOT NULL
  );

  CREATE TABLE data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    format TEXT NOT NULL,
    name TEXT NOT NULL
  );

  CREATE TABLE tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE books_tags_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    tag INTEGER NOT NULL
  );

  CREATE TABLE series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE books_series_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    series INTEGER NOT NULL
  );

  CREATE TABLE publishers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE books_publishers_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    publisher INTEGER NOT NULL
  );

  CREATE TABLE ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rating INTEGER
  );

  CREATE TABLE books_ratings_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    rating INTEGER NOT NULL
  );

  CREATE TABLE comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL UNIQUE,
    text TEXT NOT NULL
  );

  CREATE TABLE identifiers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    type TEXT NOT NULL,
    val TEXT NOT NULL
  );

  CREATE TABLE languages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lang_code TEXT NOT NULL UNIQUE
  );

  CREATE TABLE books_languages_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book INTEGER NOT NULL,
    lang_code INTEGER NOT NULL
  );
`;

interface TestHarness {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly rootDir: string;
  readonly folioDir: string;
  readonly booksDir: string;
  readonly coversDir: string;
  readonly calibreDir: string;
  readonly outsideSecretFile: string;
}

const activeHarnesses: TestHarness[] = [];

function hashFileSync(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

function buildCalibreFixture(rootDir: string): {
  calibreDir: string;
  outsideSecretFile: string;
} {
  const calibreDir = path.join(rootDir, "Calibre Library");
  fs.mkdirSync(calibreDir, { recursive: true });

  // Place a secret file outside the Calibre directory to verify path traversal confinement
  const outsideDir = path.join(rootDir, "outside-secret");
  fs.mkdirSync(outsideDir, { recursive: true });
  const outsideSecretFile = path.join(outsideDir, "secret.epub");
  fs.writeFileSync(outsideSecretFile, "TOP-SECRET-OUTSIDE-CALIBRE");

  const metaDbPath = path.join(calibreDir, "metadata.db");
  const metaDb = new Database(metaDbPath);
  try {
    metaDb.run(CALIBRE_SCHEMA_SQL);

    // Book 1: Multi-format book with series, rating 10 (-> 5), HTML comments, tags, ISBN identifier, cover.jpg
    const duneDir = path.join(calibreDir, "Frank Herbert", "Dune (1)");
    fs.mkdirSync(duneDir, { recursive: true });
    fs.writeFileSync(
      path.join(duneDir, "Dune - Frank Herbert.epub"),
      "FAKE-EPUB-BYTES-DUNE-V1",
    );
    fs.writeFileSync(
      path.join(duneDir, "Dune - Frank Herbert.pdf"),
      "%PDF-1.4 FAKE-PDF-BYTES-DUNE-V1",
    );
    fs.writeFileSync(path.join(duneDir, "cover.jpg"), FAKE_JPEG_BYTES);

    metaDb.run(
      `INSERT INTO books (id, title, pubdate, series_index, isbn, path, has_cover)
       VALUES (1, 'Dune', '1965-08-01 00:00:00+00:00', 1.5, '0000000000', 'Frank Herbert/Dune (1)', 1)`,
    );
    metaDb.run(`INSERT INTO authors (id, name) VALUES (1, 'Frank Herbert')`);
    metaDb.run(
      `INSERT INTO books_authors_link (book, author) VALUES (1, 1)`,
    );
    metaDb.run(
      `INSERT INTO data (book, format, name) VALUES (1, 'EPUB', 'Dune - Frank Herbert')`,
    );
    metaDb.run(
      `INSERT INTO data (book, format, name) VALUES (1, 'PDF', 'Dune - Frank Herbert')`,
    );
    metaDb.run(`INSERT INTO tags (id, name) VALUES (1, 'Sci-Fi'), (2, 'Classic')`);
    metaDb.run(
      `INSERT INTO books_tags_link (book, tag) VALUES (1, 1), (1, 2)`,
    );
    metaDb.run(`INSERT INTO series (id, name) VALUES (1, 'Dune')`);
    metaDb.run(`INSERT INTO books_series_link (book, series) VALUES (1, 1)`);
    metaDb.run(
      `INSERT INTO publishers (id, name) VALUES (1, 'Chilton Books')`,
    );
    metaDb.run(
      `INSERT INTO books_publishers_link (book, publisher) VALUES (1, 1)`,
    );
    metaDb.run(`INSERT INTO ratings (id, rating) VALUES (1, 10)`);
    metaDb.run(`INSERT INTO books_ratings_link (book, rating) VALUES (1, 1)`);
    metaDb.run(
      `INSERT INTO comments (book, text) VALUES (1, '<p>Fear is the <b>mind-killer</b> &amp; more.</p><p>Arrakis &mdash; desert planet.</p>')`,
    );
    metaDb.run(
      `INSERT INTO identifiers (book, type, val) VALUES (1, 'isbn', '9780441172719')`,
    );
    metaDb.run(`INSERT INTO languages (id, lang_code) VALUES (1, 'eng')`);
    metaDb.run(
      `INSERT INTO books_languages_link (book, lang_code) VALUES (1, 1)`,
    );

    // Book 2: Single-format book with odd rating (7 -> 4), fallback books.isbn, sentinel pubdate, no cover
    const leguinDir = path.join(
      calibreDir,
      "Ursula K. Le Guin",
      "The Left Hand of Darkness (2)",
    );
    fs.mkdirSync(leguinDir, { recursive: true });
    fs.writeFileSync(
      path.join(leguinDir, "Left Hand - Ursula K. Le Guin.epub"),
      "FAKE-EPUB-BYTES-LEFT-HAND-V1",
    );

    metaDb.run(
      `INSERT INTO books (id, title, pubdate, series_index, isbn, path, has_cover)
       VALUES (2, 'The Left Hand of Darkness', '0101-01-01 00:00:00+00:00', 4.0, '9780441478125', 'Ursula K. Le Guin/The Left Hand of Darkness (2)', 0)`,
    );
    metaDb.run(
      `INSERT INTO authors (id, name) VALUES (2, 'Ursula K. Le Guin')`,
    );
    metaDb.run(
      `INSERT INTO books_authors_link (book, author) VALUES (2, 2)`,
    );
    metaDb.run(
      `INSERT INTO data (book, format, name) VALUES (2, 'EPUB', 'Left Hand - Ursula K. Le Guin')`,
    );
    metaDb.run(`INSERT INTO tags (id, name) VALUES (3, 'Anthropology')`);
    metaDb.run(
      `INSERT INTO books_tags_link (book, tag) VALUES (2, 1), (2, 3)`,
    );
    metaDb.run(`INSERT INTO series (id, name) VALUES (2, 'Hainish Cycle')`);
    metaDb.run(`INSERT INTO books_series_link (book, series) VALUES (2, 2)`);
    metaDb.run(`INSERT INTO ratings (id, rating) VALUES (2, 7)`);
    metaDb.run(`INSERT INTO books_ratings_link (book, rating) VALUES (2, 2)`);

    // Book 3: Malicious path traversal row attempting to escape calibreDir
    metaDb.run(
      `INSERT INTO books (id, title, pubdate, series_index, isbn, path, has_cover)
       VALUES (3, 'Escaping Secret', '2024-01-01', 1.0, '', '../outside-secret', 0)`,
    );
    metaDb.run(
      `INSERT INTO data (book, format, name) VALUES (3, 'EPUB', 'secret')`,
    );
  } finally {
    metaDb.close();
  }

  return { calibreDir, outsideSecretFile };
}

function makeTestHarness(): TestHarness {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-calibre-test-"));
  const folioDir = path.join(rootDir, "folio");
  const booksDir = path.join(folioDir, "books");
  const coversDir = path.join(folioDir, "covers");
  fs.mkdirSync(booksDir, { recursive: true });
  fs.mkdirSync(coversDir, { recursive: true });

  const { calibreDir, outsideSecretFile } = buildCalibreFixture(rootDir);

  const db = new Database(":memory:");
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({ booksDir, coversDir });
  const unavailableCalibreLayer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.succeed(false),
    convert: () =>
      Effect.fail(new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE })),
  });
  const coreLayer = Layer.mergeAll(repoLayer, storageLayer);
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: folioDir,
    version: "0.1.0-test",
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        coreLayer,
        EpubExtractorLive,
        MetadataFetcherLive,
        unavailableCalibreLayer,
        CalibreImporterLive.pipe(Layer.provide(coreLayer)),
        KindleTransportLive,
      ),
    ),
  );

  const harness: TestHarness = {
    db,
    router: createRouter(serviceLayer),
    rootDir,
    folioDir,
    booksDir,
    coversDir,
    calibreDir,
    outsideSecretFile,
  };
  activeHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const h = activeHarnesses.pop();
    if (!h) continue;
    await h.router.dispose();
    h.db.close();
    fs.rmSync(h.rootDir, { recursive: true, force: true });
  }
});

describe("Calibre importer helpers", () => {
  test("convertCalibreRating maps 0-10 scale to Folio 1-5 stars or null", () => {
    expect(convertCalibreRating(null)).toBeNull();
    expect(convertCalibreRating(undefined)).toBeNull();
    expect(convertCalibreRating(0)).toBeNull();
    expect(convertCalibreRating(-2)).toBeNull();
    expect(convertCalibreRating(1)).toBe(1);
    expect(convertCalibreRating(2)).toBe(1);
    expect(convertCalibreRating(4)).toBe(2);
    expect(convertCalibreRating(6)).toBe(3);
    expect(convertCalibreRating(7)).toBe(4);
    expect(convertCalibreRating(8)).toBe(4);
    expect(convertCalibreRating(10)).toBe(5);
    expect(convertCalibreRating(12)).toBe(5);
  });

  test("stripHtmlToPlainText removes tags and decodes HTML entities cleanly", () => {
    expect(stripHtmlToPlainText(null)).toBeNull();
    expect(stripHtmlToPlainText("   <p>  </p>  ")).toBeNull();
    expect(
      stripHtmlToPlainText(
        "<p>Fear is the <b>mind-killer</b> &amp; more.</p><p>Arrakis &mdash; &quot;Dune&quot; &#39;65</p>",
      ),
    ).toBe('Fear is the mind-killer & more.\nArrakis \u2014 "Dune" \'65');
  });
});

describe("Calibre metadata.db preview & bulk importer API", () => {
  test("POST /api/import/calibre/preview scans read-only without mutating Folio or Calibre", async () => {
    const h = makeTestHarness();
    const metaDbPath = path.join(h.calibreDir, "metadata.db");
    const dbHashBefore = hashFileSync(metaDbPath);
    const calibreEntriesBefore = fs.readdirSync(h.calibreDir).sort();

    const previewRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: h.calibreDir }),
      }),
    );

    expect(previewRes.status).toBe(200);
    const preview = Schema.decodeUnknownSync(CalibreImportPreview)(
      await previewRes.json(),
    );

    expect(preview.calibreDir).toBe(path.resolve(h.calibreDir));
    expect(preview.totalBooks).toBe(3);
    // 2 formats from Dune + 1 from Left Hand of Darkness; traversal row excluded
    expect(preview.totalFormats).toBe(3);
    expect(preview.duplicateFormats).toBe(0);
    expect(preview.newBooks).toBe(2);
    expect(preview.tagsCount).toBe(3);
    expect(preview.seriesCount).toBe(2);
    expect(preview.sampleTitles).toEqual([
      "Dune",
      "The Left Hand of Darkness",
      "Escaping Secret",
    ]);

    // Verify Folio library is still completely empty
    const booksRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books"),
    );
    expect(booksRes.status).toBe(200);
    const books = Schema.decodeUnknownSync(Schema.Array(Book))(
      await booksRes.json(),
    );
    expect(books).toHaveLength(0);
    expect(fs.readdirSync(h.booksDir)).toHaveLength(0);
    expect(fs.readdirSync(h.coversDir)).toHaveLength(0);

    // Verify Calibre directory & metadata.db were never mutated
    expect(hashFileSync(metaDbPath)).toBe(dbHashBefore);
    expect(fs.readdirSync(h.calibreDir).sort()).toEqual(calibreEntriesBefore);
  });

  test("POST /api/import/calibre imports books, preserves metadata/covers/FTS5/facets, blocks traversal, and deduplicates on re-import", async () => {
    const h = makeTestHarness();
    const metaDbPath = path.join(h.calibreDir, "metadata.db");
    const dbHashBefore = hashFileSync(metaDbPath);

    const importRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: h.calibreDir }),
      }),
    );

    expect(importRes.status).toBe(200);
    const result = Schema.decodeUnknownSync(CalibreImportResult)(
      await importRes.json(),
    );
    expect(result.imported).toBe(2);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.title).toBe("Escaping Secret");
    expect(result.errors[0]?.message).toContain("escapes");

    // Verify imported books and all preserved metadata
    const listRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books?sortBy=title&sortDir=asc"),
    );
    expect(listRes.status).toBe(200);
    const books = Schema.decodeUnknownSync(Schema.Array(Book))(
      await listRes.json(),
    );
    expect(books).toHaveLength(2);

    const dune = books.find((b) => b.title === "Dune");
    const leftHand = books.find(
      (b) => b.title === "The Left Hand of Darkness",
    );
    expect(dune).toBeDefined();
    expect(leftHand).toBeDefined();

    if (dune !== undefined) {
      expect(dune.authors).toEqual(["Frank Herbert"]);
      expect(dune.series).toBe("Dune");
      expect(dune.seriesIndex).toBe(1.5);
      expect(dune.rating).toBe(5);
      expect(dune.publisher).toBe("Chilton Books");
      expect(dune.publishedDate).toBe("1965-08-01");
      expect(dune.language).toBe("eng");
      expect(dune.isbn).toBe("9780441172719");
      expect(dune.description).toBe(
        "Fear is the mind-killer & more.\nArrakis \u2014 desert planet.",
      );
      expect(dune.tags).toEqual(["Classic", "Sci-Fi"]);
      expect(dune.hasCover).toBe(true);
      expect(dune.formats.map((f) => f.format).sort()).toEqual(["epub", "pdf"]);

      // Verify cover is served via GET /api/books/:id/cover
      const coverRes = await h.router.handle(
        new Request(`http://127.0.0.1:4747/api/books/${dune.id}/cover`),
      );
      expect(coverRes.status).toBe(200);
      expect(coverRes.headers.get("content-type")).toBe("image/jpeg");
      const servedCover = new Uint8Array(await coverRes.arrayBuffer());
      expect(servedCover).toEqual(FAKE_JPEG_BYTES);
    }

    if (leftHand !== undefined) {
      expect(leftHand.authors).toEqual(["Ursula K. Le Guin"]);
      expect(leftHand.series).toBe("Hainish Cycle");
      expect(leftHand.seriesIndex).toBe(4);
      expect(leftHand.rating).toBe(4);
      expect(leftHand.isbn).toBe("9780441478125");
      expect(leftHand.publishedDate).toBeNull();
      expect(leftHand.hasCover).toBe(false);
      expect(leftHand.tags).toEqual(["Anthropology", "Sci-Fi"]);
      expect(leftHand.formats.map((f) => f.format)).toEqual(["epub"]);
    }

    // Verify FTS5 indexing (search by description and tag)
    const ftsDescRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books?search=mind-killer"),
    );
    const ftsDescBooks = Schema.decodeUnknownSync(Schema.Array(Book))(
      await ftsDescRes.json(),
    );
    expect(ftsDescBooks.map((b) => b.title)).toEqual(["Dune"]);

    const ftsTagRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books?search=Anthropology"),
    );
    const ftsTagBooks = Schema.decodeUnknownSync(Schema.Array(Book))(
      await ftsTagRes.json(),
    );
    expect(ftsTagBooks.map((b) => b.title)).toEqual([
      "The Left Hand of Darkness",
    ]);

    // Verify facets updated
    const facetsRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/facets"),
    );
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.totalBooks).toBe(2);
    expect(facets.series.map((s) => s.name).sort()).toEqual([
      "Dune",
      "Hainish Cycle",
    ]);
    expect(facets.tags.find((t) => t.name === "Sci-Fi")?.count).toBe(2);

    // Verify preview now sees all 3 formats as duplicates and 0 new books
    const previewAfterRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: h.calibreDir }),
      }),
    );
    expect(previewAfterRes.status).toBe(200);
    const previewAfter = Schema.decodeUnknownSync(CalibreImportPreview)(
      await previewAfterRes.json(),
    );
    expect(previewAfter.duplicateFormats).toBe(3);
    expect(previewAfter.newBooks).toBe(0);

    // Re-running import skips all duplicates without creating duplicate books
    const reimportRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: h.calibreDir }),
      }),
    );
    expect(reimportRes.status).toBe(200);
    const reimport = Schema.decodeUnknownSync(CalibreImportResult)(
      await reimportRes.json(),
    );
    expect(reimport.imported).toBe(0);
    expect(reimport.skippedDuplicates).toBe(3);
    expect(reimport.failed).toBe(1);

    // Calibre metadata.db still completely untouched
    expect(hashFileSync(metaDbPath)).toBe(dbHashBefore);
  });

  test("returns 400 on missing/invalid calibreDir and 405 on unsupported HTTP methods", async () => {
    const h = makeTestHarness();

    // Missing directory
    const missingRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          calibreDir: path.join(h.rootDir, "does-not-exist"),
        }),
      }),
    );
    expect(missingRes.status).toBe(400);
    const missingErr = Schema.decodeUnknownSync(ErrorResponse)(
      await missingRes.json(),
    );
    expect(missingErr.error).toBe("ValidationError");

    // Existing directory without metadata.db
    const emptyDir = path.join(h.rootDir, "empty-dir");
    fs.mkdirSync(emptyDir, { recursive: true });
    const noDbRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: emptyDir }),
      }),
    );
    expect(noDbRes.status).toBe(400);
    const noDbErr = Schema.decodeUnknownSync(ErrorResponse)(
      await noDbRes.json(),
    );
    expect(noDbErr.error).toBe("ValidationError");

    // Blank calibreDir
    const blankRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calibreDir: "   " }),
      }),
    );
    expect(blankRes.status).toBe(400);

    // Unsupported HTTP methods return 405
    const getPreviewRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre/preview", {
        method: "GET",
      }),
    );
    expect(getPreviewRes.status).toBe(405);
    const getPreviewErr = Schema.decodeUnknownSync(ErrorResponse)(
      await getPreviewRes.json(),
    );
    expect(getPreviewErr.error).toBe("MethodNotAllowedError");

    const getImportRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/import/calibre", {
        method: "GET",
      }),
    );
    expect(getImportRes.status).toBe(405);
  });
});
