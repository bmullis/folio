import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Effect, Layer, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import {
  Book,
  CalibreMissingError,
  EpubManifest,
  ErrorResponse,
  ImportBookResponse,
  McpListBooksOutput,
  ReadingProgress,
  ValidationError,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractor, EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import { KindleTransportLive } from "../src/kindle-transport";
import {
  LibraryService,
  makeLibraryServiceLayer,
} from "../src/library-service";
import { createFolioMcpServer } from "../src/mcp-server";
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

const MINIMAL_PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n",
);

const CHAPTER_1_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>Chapter 1</title>
    <link rel="stylesheet" type="text/css" href="../styles/main.css" />
  </head>
  <body>
    <h1 id="intro">Chapter 1: Beginning</h1>
    <p>In the beginning there were books.</p>
    <img src="../images/fig1.png" alt="Figure 1" />
  </body>
</html>`;

const CHAPTER_2_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 2</title></head>
  <body>
    <h1>Chapter 2: Continuation</h1>
    <p>The reading continues.</p>
  </body>
</html>`;

const MAIN_CSS = `body { font-family: serif; line-height: 1.6; }\n`;
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>`;
const FAKE_WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x02]);

function buildEpub3Fixture(): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Reader Test Book</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="ch1" href="chapters/ch1.xhtml" media-type="application/xhtml+xml" />
    <item id="ch2" href="chapters/ch2.xhtml" media-type="application/xhtml+xml" />
    <item id="css" href="styles/main.css" media-type="text/css" />
    <item id="fig1" href="images/fig1.png" media-type="image/png" />
    <item id="icon" href="images/icon.svg" media-type="image/svg+xml" />
    <item id="font1" href="fonts/body.woff2" media-type="font/woff2" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
    <itemref idref="ch2" />
  </spine>
</package>`;

  const navXml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Table of Contents</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="chapters/ch1.xhtml#intro">Chapter 1: Beginning</a></li>
        <li><a href="chapters/ch2.xhtml">Chapter 2: Continuation</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opfXml),
    "OEBPS/nav.xhtml": strToU8(navXml),
    "OEBPS/chapters/ch1.xhtml": strToU8(CHAPTER_1_XHTML),
    "OEBPS/chapters/ch2.xhtml": strToU8(CHAPTER_2_XHTML),
    "OEBPS/styles/main.css": strToU8(MAIN_CSS),
    "OEBPS/images/fig1.png": TINY_PNG,
    "OEBPS/images/icon.svg": strToU8(ICON_SVG),
    "OEBPS/fonts/body.woff2": FAKE_WOFF2,
  });
}

function buildEpub2NcxFixture(): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>EPUB2 Classic</dc:title>
    <dc:creator>Charles Babbage</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
    <item id="p1" href="text/part1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine toc="ncx">
    <itemref idref="p1" />
  </spine>
</package>`;

  const ncxXml = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>Part One</text></navLabel>
      <content src="text/part1.xhtml" />
      <navPoint id="np-2" playOrder="2">
        <navLabel><text>Section 1.1</text></navLabel>
        <content src="text/part1.xhtml#s1" />
      </navPoint>
    </navPoint>
  </navMap>
</ncx>`;

  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(containerXml),
    "OPS/book.opf": strToU8(opfXml),
    "OPS/toc.ncx": strToU8(ncxXml),
    "OPS/text/part1.xhtml": strToU8(CHAPTER_1_XHTML),
  });
}

interface ReaderTestContext {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly serviceLayer: Layer.Layer<LibraryService, unknown>;
  readonly tempDir: string;
  readonly booksDir: string;
  readonly coversDir: string;
  readonly fixturesDir: string;
}

function makeTestContext(): ReaderTestContext {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-reader-api-"));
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
      Effect.fail(
        new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE }),
      ),
  });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: tempDir,
    version: "0.2.0",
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

  const router = createRouter(serviceLayer);
  return {
    db,
    router,
    serviceLayer,
    tempDir,
    booksDir,
    coversDir,
    fixturesDir,
  };
}

function req(
  pathname: string,
  init: RequestInit = {},
): Request {
  return new Request(`http://127.0.0.1:4747${pathname}`, init);
}

async function importFixture(
  ctx: ReaderTestContext,
  fileName: string,
  bytes: Uint8Array,
): Promise<Book> {
  const fixturePath = path.join(ctx.fixturesDir, fileName);
  fs.writeFileSync(fixturePath, bytes);
  const res = await ctx.router.handle(
    req("/api/books/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filePath: fixturePath }),
    }),
  );
  expect(res.status).toBe(201);
  const decoded = Schema.decodeUnknownSync(ImportBookResponse)(
    await res.json(),
  );
  return decoded.book;
}

describe("Reading Progress & Reader Serving API", () => {
  let ctx: ReaderTestContext;

  beforeEach(() => {
    ctx = makeTestContext();
  });

  afterEach(async () => {
    await ctx.router.dispose();
    ctx.db.close();
    fs.rmSync(ctx.tempDir, { recursive: true, force: true });
  });

  test("persists Reading Progress, auto-transitions unread -> reading, and hydrates Book + MCP", async () => {
    const createRes = await ctx.router.handle(
      req("/api/books", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Dune",
          authors: ["Frank Herbert"],
          readingStatus: "unread",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = Schema.decodeUnknownSync(Book)(await createRes.json());
    expect(created.readingStatus).toBe("unread");
    expect(created.readingProgress).toBeNull();

    // Initially null
    const initialProgressRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`),
    );
    expect(initialProgressRes.status).toBe(200);
    expect(await initialProgressRes.json()).toBeNull();

    // Unsupported method -> 405
    const badMethodRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`, { method: "DELETE" }),
    );
    expect(badMethodRes.status).toBe(405);

    // Invalid payload -> 400
    const badPercentRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format: "epub",
          locator: "OEBPS/chapters/ch1.xhtml#0.25",
          percent: 120,
        }),
      }),
    );
    expect(badPercentRes.status).toBe(400);

    // Missing book -> 404
    const missingGetRes = await ctx.router.handle(
      req("/api/books/99999/progress"),
    );
    expect(missingGetRes.status).toBe(404);
    const missingPutRes = await ctx.router.handle(
      req("/api/books/99999/progress", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format: "epub",
          locator: "OEBPS/ch1.xhtml#0.1",
          percent: 10,
        }),
      }),
    );
    expect(missingPutRes.status).toBe(404);

    // Upsert progress on unread book -> auto-transitions to reading
    const putRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format: "EPUB",
          locator: "OEBPS/chapters/ch1.xhtml#0.42",
          percent: 42.5,
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const saved = Schema.decodeUnknownSync(ReadingProgress)(
      await putRes.json(),
    );
    expect(saved.bookId).toBe(created.id);
    expect(saved.format).toBe("epub");
    expect(saved.locator).toBe("OEBPS/chapters/ch1.xhtml#0.42");
    expect(saved.percent).toBe(42.5);

    // GET progress reflects saved record
    const getProgressRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`),
    );
    expect(getProgressRes.status).toBe(200);
    expect(
      Schema.decodeUnknownSync(ReadingProgress)(await getProgressRes.json()),
    ).toEqual(saved);

    // Book GET hydrates readingProgress and transitioned readingStatus
    const bookRes = await ctx.router.handle(req(`/api/books/${created.id}`));
    expect(bookRes.status).toBe(200);
    const hydratedBook = Schema.decodeUnknownSync(Book)(await bookRes.json());
    expect(hydratedBook.readingStatus).toBe("reading");
    expect(hydratedBook.readingProgress).toEqual(saved);

    // MCP folio_get_book and folio_list_books expose readingProgress
    const mcpServer = createFolioMcpServer(ctx.serviceLayer);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "reader-test", version: "1.0.0" });
    try {
      await mcpServer.connect(serverTransport);
      await mcpClient.connect(clientTransport);

      const getBookToolRes = await mcpClient.callTool({
        name: "folio_get_book",
        arguments: { bookId: created.id },
      });
      expect(getBookToolRes.isError).not.toBe(true);
      const mcpBook = Schema.decodeUnknownSync(Book)(
        getBookToolRes.structuredContent,
      );
      expect(mcpBook.readingProgress).toEqual(saved);

      const listBooksToolRes = await mcpClient.callTool({
        name: "folio_list_books",
        arguments: {},
      });
      expect(listBooksToolRes.isError).not.toBe(true);
      const mcpList = Schema.decodeUnknownSync(McpListBooksOutput)(
        listBooksToolRes.structuredContent,
      );
      expect(mcpList.books[0]?.readingProgress).toEqual(saved);
    } finally {
      await mcpClient.close();
      await mcpServer.close();
    }

    // Finished book stays finished when progress is updated again
    const finishRes = await ctx.router.handle(
      req(`/api/books/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ readingStatus: "finished" }),
      }),
    );
    expect(finishRes.status).toBe(200);

    const putFinishedRes = await ctx.router.handle(
      req(`/api/books/${created.id}/progress`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format: "epub",
          locator: "OEBPS/chapters/ch2.xhtml#1.0",
          percent: 100,
        }),
      }),
    );
    expect(putFinishedRes.status).toBe(200);

    const afterFinishBook = Schema.decodeUnknownSync(Book)(
      await (await ctx.router.handle(req(`/api/books/${created.id}`))).json(),
    );
    expect(afterFinishBook.readingStatus).toBe("finished");
    expect(afterFinishBook.readingProgress?.percent).toBe(100);
  });

  test("streams PDF and EPUB format files and enforces booksDir confinement", async () => {
    const pdfBook = await importFixture(ctx, "Manual.pdf", MINIMAL_PDF);
    const epubBytes = buildEpub3Fixture();
    const epubBook = await importFixture(ctx, "Reader.epub", epubBytes);

    // Stream PDF
    const pdfRes = await ctx.router.handle(
      req(`/api/books/${pdfBook.id}/formats/pdf/file`),
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(pdfRes.headers.get("content-disposition")).toBe("inline");
    expect(pdfRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(pdfRes.headers.get("content-length")).toBe(
      String(MINIMAL_PDF.byteLength),
    );
    expect(new Uint8Array(await pdfRes.arrayBuffer())).toEqual(MINIMAL_PDF);

    // Stream EPUB
    const epubRes = await ctx.router.handle(
      req(`/api/books/${epubBook.id}/formats/epub/file`),
    );
    expect(epubRes.status).toBe(200);
    expect(epubRes.headers.get("content-type")).toBe("application/epub+zip");
    expect(epubRes.headers.get("content-disposition")).toBe("inline");
    expect(
      Buffer.from(await epubRes.arrayBuffer()).equals(Buffer.from(epubBytes)),
    ).toBe(true);

    // Missing format / book -> 404, non-GET -> 405
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${pdfBook.id}/formats/epub/file`),
        )
      ).status,
    ).toBe(404);
    expect(
      (await ctx.router.handle(req("/api/books/99999/formats/pdf/file")))
        .status,
    ).toBe(404);
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${pdfBook.id}/formats/pdf/file`, { method: "POST" }),
        )
      ).status,
    ).toBe(405);

    // Confinement: external file outside booksDir is blocked
    const outsideSecretPath = path.join(ctx.tempDir, "secret.pdf");
    fs.writeFileSync(outsideSecretPath, MINIMAL_PDF);
    ctx.db.run(
      "UPDATE book_formats SET file_path = ? WHERE book_id = ? AND format = 'pdf'",
      [outsideSecretPath, pdfBook.id],
    );
    const externalAttemptRes = await ctx.router.handle(
      req(`/api/books/${pdfBook.id}/formats/pdf/file`),
    );
    expect(externalAttemptRes.status).toBe(404);

    // Confinement: traversal path escaping booksDir is blocked
    ctx.db.run(
      "UPDATE book_formats SET file_path = ? WHERE book_id = ? AND format = 'pdf'",
      ["../secret.pdf", pdfBook.id],
    );
    const traversalAttemptRes = await ctx.router.handle(
      req(`/api/books/${pdfBook.id}/formats/pdf/file`),
    );
    expect(traversalAttemptRes.status).toBe(404);

    // Confinement: symlink inside booksDir pointing outside is blocked
    const symlinkDir = path.join(ctx.booksDir, String(pdfBook.id));
    fs.mkdirSync(symlinkDir, { recursive: true });
    const symlinkPath = path.join(symlinkDir, "escape-link.pdf");
    fs.symlinkSync(outsideSecretPath, symlinkPath);
    ctx.db.run(
      "UPDATE book_formats SET file_path = ? WHERE book_id = ? AND format = 'pdf'",
      [symlinkPath, pdfBook.id],
    );
    const symlinkAttemptRes = await ctx.router.handle(
      req(`/api/books/${pdfBook.id}/formats/pdf/file`),
    );
    expect(symlinkAttemptRes.status).toBe(404);
  });

  test("serves EPUB3 and EPUB2 manifests, archive resources, and rejects path traversal", async () => {
    const epub3Book = await importFixture(
      ctx,
      "ReaderEpub3.epub",
      buildEpub3Fixture(),
    );
    const epub2Book = await importFixture(
      ctx,
      "ClassicEpub2.epub",
      buildEpub2NcxFixture(),
    );
    const pdfOnlyBook = await importFixture(ctx, "OnlyPdf.pdf", MINIMAL_PDF);

    // EPUB3 manifest (spine + nav.xhtml TOC)
    const manifest3Res = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/manifest`),
    );
    expect(manifest3Res.status).toBe(200);
    const manifest3 = Schema.decodeUnknownSync(EpubManifest)(
      await manifest3Res.json(),
    );
    expect(manifest3.bookId).toBe(epub3Book.id);
    expect(manifest3.title).toBe("The Reader Test Book");
    expect(manifest3.opfDir).toBe("OEBPS");
    expect(manifest3.spine).toEqual([
      {
        id: "ch1",
        href: "OEBPS/chapters/ch1.xhtml",
        mediaType: "application/xhtml+xml",
      },
      {
        id: "ch2",
        href: "OEBPS/chapters/ch2.xhtml",
        mediaType: "application/xhtml+xml",
      },
    ]);
    expect(manifest3.toc).toEqual([
      {
        label: "Chapter 1: Beginning",
        href: "OEBPS/chapters/ch1.xhtml#intro",
      },
      {
        label: "Chapter 2: Continuation",
        href: "OEBPS/chapters/ch2.xhtml",
      },
    ]);

    // EPUB2 manifest (spine + toc.ncx fallback including nested navPoints)
    const manifest2Res = await ctx.router.handle(
      req(`/api/books/${epub2Book.id}/epub/manifest`),
    );
    expect(manifest2Res.status).toBe(200);
    const manifest2 = Schema.decodeUnknownSync(EpubManifest)(
      await manifest2Res.json(),
    );
    expect(manifest2.title).toBe("EPUB2 Classic");
    expect(manifest2.opfDir).toBe("OPS");
    expect(manifest2.spine).toEqual([
      {
        id: "p1",
        href: "OPS/text/part1.xhtml",
        mediaType: "application/xhtml+xml",
      },
    ]);
    expect(manifest2.toc).toEqual([
      { label: "Part One", href: "OPS/text/part1.xhtml" },
      { label: "Section 1.1", href: "OPS/text/part1.xhtml#s1" },
    ]);

    // PDF-only book or missing book -> 404, non-GET -> 405
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${pdfOnlyBook.id}/epub/manifest`),
        )
      ).status,
    ).toBe(404);
    expect(
      (await ctx.router.handle(req("/api/books/99999/epub/manifest"))).status,
    ).toBe(404);
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${epub3Book.id}/epub/manifest`, { method: "POST" }),
        )
      ).status,
    ).toBe(405);

    // Serve chapter XHTML, CSS, PNG, SVG, WOFF2 resources
    const ch1Res = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/chapters/ch1.xhtml`),
    );
    expect(ch1Res.status).toBe(200);
    expect(ch1Res.headers.get("content-type")).toBe(
      "application/xhtml+xml; charset=utf-8",
    );
    expect(ch1Res.headers.get("x-content-type-options")).toBe("nosniff");
    const csp = ch1Res.headers.get("content-security-policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'none'");
    expect(await ch1Res.text()).toBe(CHAPTER_1_XHTML);

    const cssRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/styles/main.css`),
    );
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(await cssRes.text()).toBe(MAIN_CSS);

    const pngRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/images/fig1.png`),
    );
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await pngRes.arrayBuffer())).toEqual(TINY_PNG);

    const svgRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/images/icon.svg`),
    );
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");
    expect(await svgRes.text()).toBe(ICON_SVG);

    const fontRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/fonts/body.woff2`),
    );
    expect(fontRes.status).toBe(200);
    expect(fontRes.headers.get("content-type")).toBe("font/woff2");
    expect(new Uint8Array(await fontRes.arrayBuffer())).toEqual(FAKE_WOFF2);

    // Missing resource -> 404
    const missingResourceRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/OEBPS/chapters/ch99.xhtml`),
    );
    expect(missingResourceRes.status).toBe(404);

    // Path traversal attempts that reach the EPUB resource route -> 400 ValidationError
    for (const badResourcePath of [
      "%2e%2e%2fsecret.txt",
      "OEBPS/%2e%2e%2f%2e%2e%2fetc/passwd",
      "%2fetc/passwd",
      "OEBPS%5cchapters%5cch1.xhtml",
      "OEBPS/ch1.xhtml%00.png",
    ]) {
      const badRes = await ctx.router.handle(
        req(`/api/books/${epub3Book.id}/epub/resource/${badResourcePath}`),
      );
      expect(badRes.status).toBe(400);
      const errBody = Schema.decodeUnknownSync(ErrorResponse)(
        await badRes.json(),
      );
      expect(errBody.error).toBe("ValidationError");
    }

    // Dot-segment URLs normalized by WHATWG Request before routing never resolve to a resource
    const collapsedRes = await ctx.router.handle(
      req(`/api/books/${epub3Book.id}/epub/resource/%2e%2e/secret.txt`),
    );
    expect(collapsedRes.status).toBe(404);

    // Direct EpubExtractor.readResource traversal check with raw ".." and absolute paths
    const epubFormat = epub3Book.formats[0];
    expect(epubFormat).toBeDefined();
    if (epubFormat !== undefined) {
      for (const rawBad of [
        "../secret.txt",
        "OEBPS/../../etc/passwd",
        "/etc/passwd",
        "OEBPS\\ch1.xhtml",
        "OEBPS/ch1.xhtml\0",
      ]) {
        const result = await Effect.runPromise(
          Effect.gen(function* () {
            const extractor = yield* EpubExtractor;
            return yield* extractor.readResource(epubFormat.filePath, rawBad);
          }).pipe(Effect.either, Effect.provide(EpubExtractorLive)),
        );
        expect(result._tag).toBe("Left");
        if (result._tag === "Left") {
          expect(result.left).toBeInstanceOf(ValidationError);
        }
      }
    }

    // Confinement: external or traversal EPUB filePath is blocked for both manifest and resource
    const externalEpubPath = path.join(ctx.tempDir, "outside.epub");
    fs.writeFileSync(externalEpubPath, buildEpub3Fixture());
    ctx.db.run(
      "UPDATE book_formats SET file_path = ? WHERE book_id = ? AND format = 'epub'",
      [externalEpubPath, epub3Book.id],
    );
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${epub3Book.id}/epub/manifest`),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await ctx.router.handle(
          req(
            `/api/books/${epub3Book.id}/epub/resource/OEBPS/chapters/ch1.xhtml`,
          ),
        )
      ).status,
    ).toBe(404);

    ctx.db.run(
      "UPDATE book_formats SET file_path = ? WHERE book_id = ? AND format = 'epub'",
      ["../outside.epub", epub3Book.id],
    );
    expect(
      (
        await ctx.router.handle(
          req(`/api/books/${epub3Book.id}/epub/manifest`),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await ctx.router.handle(
          req(
            `/api/books/${epub3Book.id}/epub/resource/OEBPS/chapters/ch1.xhtml`,
          ),
        )
      ).status,
    ).toBe(404);
  });
});
