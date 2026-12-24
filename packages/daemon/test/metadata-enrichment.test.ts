import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import {
  Book,
  CalibreMissingError,
  ErrorResponse,
  MetadataCandidate,
  MetadataFetchError,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import { KindleTransportLive } from "../src/kindle-transport";
import { makeLibraryServiceLayer } from "../src/library-service";
import {
  MetadataFetcher,
  makeMetadataFetcherLayer,
  type MetadataFetcherShape,
} from "../src/metadata-fetch";

const MetadataCandidatesArray = Schema.Array(MetadataCandidate);
const BooksArray = Schema.Array(Book);

// Minimal 1x1 transparent PNG
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// Minimal JPEG header bytes
const TINY_JPG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0xff, 0xd9,
]);

interface EnrichmentTestContext {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly tempDir: string;
  readonly coversDir: string;
}

const activeContexts: EnrichmentTestContext[] = [];

function makeTestContext(
  metadataLayer: Layer.Layer<MetadataFetcher>,
): EnrichmentTestContext {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-metadata-"));
  const booksDir = path.join(tempDir, "books");
  const coversDir = path.join(tempDir, "covers");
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
        metadataLayer,
        unavailableCalibreLayer,
        CalibreImporterLive.pipe(
          Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
        ),
        KindleTransportLive,
      ),
    ),
  );

  const ctx: EnrichmentTestContext = {
    db,
    router: createRouter(serviceLayer),
    tempDir,
    coversDir,
  };
  activeContexts.push(ctx);
  return ctx;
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

function makeFakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof globalThis.fetch {
  return Object.assign(
    (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      return handler(url, init);
    },
    { preconnect: globalThis.fetch.preconnect },
  );
}

describe("Online metadata & Cover enrichment", () => {
  afterEach(async () => {
    while (activeContexts.length > 0) {
      const ctx = activeContexts.pop();
      if (ctx !== undefined) {
        await ctx.router.dispose();
        ctx.db.close();
        fs.rmSync(ctx.tempDir, { recursive: true, force: true });
      }
    }
  });

  test("GET /api/metadata/search aggregates Open Library and Google Books via fake fetch Layer", async () => {
    const requestedUrls: string[] = [];
    const fakeFetch = makeFakeFetch(async (url) => {
      requestedUrls.push(url);
      if (url.startsWith("https://openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                title: "Dune",
                author_name: ["Frank Herbert"],
                publisher: ["Chilton Books"],
                first_publish_year: 1965,
                isbn: ["0441172717", "9780441172719"],
                subject: [
                  "Science Fiction",
                  "Desert",
                  "Arrakis",
                  "Politics",
                  "Ecology",
                  "Space",
                  "Extra Seventh Tag",
                ],
                cover_i: 8101356,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.startsWith("https://www.googleapis.com/books/v1/volumes")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                volumeInfo: {
                  title: "Dune (Ace Edition)",
                  authors: ["Frank Herbert"],
                  publisher: "Ace",
                  publishedDate: "1990-09-01",
                  description: "Set on the desert planet Arrakis.",
                  categories: ["Fiction", "Sci-Fi"],
                  industryIdentifiers: [
                    { type: "ISBN_10", identifier: "0441172717" },
                    { type: "ISBN_13", identifier: "9780441172719" },
                  ],
                  imageLinks: {
                    thumbnail:
                      "http://books.google.com/books/content?id=123&edge=curl",
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: fakeFetch }),
    );

    const res = await ctx.router.handle(
      new Request(
        "http://127.0.0.1:4747/api/metadata/search?title=Dune&author=Frank+Herbert&limit=5",
      ),
    );
    expect(res.status).toBe(200);
    const candidates = Schema.decodeUnknownSync(MetadataCandidatesArray)(
      await res.json(),
    );

    expect(requestedUrls).toHaveLength(2);
    const gbUrl = requestedUrls.find((u) =>
      u.startsWith("https://www.googleapis.com/books/v1/volumes"),
    );
    expect(gbUrl).toBeDefined();
    expect(gbUrl).not.toContain("%2B");
    expect(new URL(gbUrl ?? "").searchParams.get("q")).toBe(
      "intitle:Dune inauthor:Frank Herbert",
    );
    expect(candidates).toHaveLength(2);

    const gb = candidates.find((c) => c.source === "googlebooks");
    const ol = candidates.find((c) => c.source === "openlibrary");
    expect(gb).toBeDefined();
    expect(ol).toBeDefined();

    expect(gb?.title).toBe("Dune (Ace Edition)");
    expect(gb?.authors).toEqual(["Frank Herbert"]);
    expect(gb?.publisher).toBe("Ace");
    expect(gb?.publishedDate).toBe("1990-09-01");
    expect(gb?.description).toBe("Set on the desert planet Arrakis.");
    expect(gb?.isbn).toBe("9780441172719");
    expect(gb?.coverUrl).toBe(
      "https://books.google.com/books/content?id=123",
    );

    expect(ol?.title).toBe("Dune");
    expect(ol?.authors).toEqual(["Frank Herbert"]);
    expect(ol?.publisher).toBe("Chilton Books");
    expect(ol?.publishedDate).toBe("1965");
    expect(ol?.isbn).toBe("9780441172719");
    expect(ol?.tags).toHaveLength(6);
    expect(ol?.coverUrl).toBe(
      "https://covers.openlibrary.org/b/id/8101356-L.jpg",
    );
  });

  test("GET /api/metadata/search supports ISBN lookup and returns empty array when query has no criteria", async () => {
    const requestedUrls: string[] = [];
    const fakeFetch = makeFakeFetch(async (url) => {
      requestedUrls.push(url);
      if (url.startsWith("https://openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [{ title: "The Left Hand of Darkness", author_name: ["Ursula K. Le Guin"] }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: fakeFetch }),
    );

    // Empty query should not call providers
    const emptyRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search"),
    );
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual([]);
    expect(requestedUrls).toHaveLength(0);

    // ISBN lookup cleans hyphens
    const isbnRes = await ctx.router.handle(
      new Request(
        "http://127.0.0.1:4747/api/metadata/search?isbn=978-0-441-47812-5",
      ),
    );
    expect(isbnRes.status).toBe(200);
    const candidates = Schema.decodeUnknownSync(MetadataCandidatesArray)(
      await isbnRes.json(),
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.title).toBe("The Left Hand of Darkness");
    expect(
      requestedUrls.some((u) => u.includes("isbn=9780441478125")),
    ).toBe(true);
    expect(
      requestedUrls.some((u) => u.includes("isbn%3A9780441478125")),
    ).toBe(true);
  });

  test("GET /api/metadata/search handles partial provider failure gracefully and returns 502 when all providers fail", async () => {
    // 1) Open Library fails with 503, Google Books succeeds
    const olFailingFetch = makeFakeFetch(async (url) => {
      if (url.startsWith("https://openlibrary.org/search.json")) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              volumeInfo: {
                title: "Neuromancer",
                authors: ["William Gibson"],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const ctx1 = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: olFailingFetch }),
    );
    const res1 = await ctx1.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search?title=Neuromancer"),
    );
    expect(res1.status).toBe(200);
    const c1 = Schema.decodeUnknownSync(MetadataCandidatesArray)(
      await res1.json(),
    );
    expect(c1).toHaveLength(1);
    expect(c1[0]?.source).toBe("googlebooks");
    expect(c1[0]?.title).toBe("Neuromancer");

    // 2) Google Books throws network error, Open Library succeeds
    const gbFailingFetch = makeFakeFetch(async (url) => {
      if (url.startsWith("https://www.googleapis.com/books/v1/volumes")) {
        throw new Error("Simulated network timeout");
      }
      return new Response(
        JSON.stringify({
          docs: [{ title: "Snow Crash", author_name: ["Neal Stephenson"] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const ctx2 = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: gbFailingFetch }),
    );
    const res2 = await ctx2.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search?title=Snow+Crash"),
    );
    expect(res2.status).toBe(200);
    const c2 = Schema.decodeUnknownSync(MetadataCandidatesArray)(
      await res2.json(),
    );
    expect(c2).toHaveLength(1);
    expect(c2[0]?.source).toBe("openlibrary");
    expect(c2[0]?.title).toBe("Snow Crash");

    // 3) Both providers fail -> 502 MetadataFetchError
    const bothFailingFetch = makeFakeFetch(async () => {
      return new Response("Bad Gateway", { status: 502 });
    });

    const ctx3 = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: bothFailingFetch }),
    );
    const res3 = await ctx3.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search?title=Hyperion"),
    );
    expect(res3.status).toBe(502);
    const err = Schema.decodeUnknownSync(ErrorResponse)(await res3.json());
    expect(err.error).toBe("MetadataFetchError");
  });

  test("POST /api/books/:id/apply-metadata updates fields, downloads & serves Cover, and replaces old managed Cover cleanly", async () => {
    const coverResponses: Record<string, { bytes: Uint8Array; type: string }> =
      {
        "https://covers.example.com/dune.png": {
          bytes: TINY_PNG,
          type: "image/png",
        },
        "https://covers.example.com/dune-v2.jpg": {
          bytes: TINY_JPG,
          type: "image/jpeg",
        },
      };

    const fakeFetch = makeFakeFetch(async (url) => {
      const match = coverResponses[url];
      if (match !== undefined) {
        return new Response(Buffer.from(match.bytes), {
          status: 200,
          headers: { "content-type": match.type },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: fakeFetch }),
    );

    const book = await createBookViaHttp(ctx.router, {
      title: "dune_draft",
      authors: ["Unknown"],
    });
    expect(book.hasCover).toBe(false);

    // Apply full metadata + PNG cover
    const applyRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: "Dune",
            authors: ["Frank Herbert"],
            series: "Dune Chronicles",
            seriesIndex: 1,
            description: "Epic science fiction novel set on Arrakis.",
            publisher: "Chilton Books",
            publishedDate: "1965",
            language: "en",
            isbn: "9780441172719",
            tags: ["Science Fiction", "Classic"],
            coverUrl: "https://covers.example.com/dune.png",
          }),
        },
      ),
    );
    expect(applyRes.status).toBe(200);
    const enriched = Schema.decodeUnknownSync(Book)(await applyRes.json());

    expect(enriched.title).toBe("Dune");
    expect(enriched.authors).toEqual(["Frank Herbert"]);
    expect(enriched.series).toBe("Dune Chronicles");
    expect(enriched.seriesIndex).toBe(1);
    expect(enriched.description).toBe(
      "Epic science fiction novel set on Arrakis.",
    );
    expect(enriched.publisher).toBe("Chilton Books");
    expect(enriched.publishedDate).toBe("1965");
    expect(enriched.language).toBe("en");
    expect(enriched.isbn).toBe("9780441172719");
    expect(enriched.tags).toEqual(["Classic", "Science Fiction"]);
    expect(enriched.hasCover).toBe(true);
    expect(enriched.coverPath).toBe(
      path.join(ctx.coversDir, `book-${book.id}.png`),
    );

    // Verify cover is served via GET /api/books/:id/cover
    const coverRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}/cover`),
    );
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get("content-type")).toBe("image/png");
    const servedBytes = new Uint8Array(await coverRes.arrayBuffer());
    expect(servedBytes).toEqual(TINY_PNG);

    // Verify FTS5 index was updated with new metadata
    const searchRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books?search=Arrakis"),
    );
    expect(searchRes.status).toBe(200);
    const searchBooks = Schema.decodeUnknownSync(BooksArray)(
      await searchRes.json(),
    );
    expect(searchBooks.map((b) => b.id)).toEqual([book.id]);

    // Replace cover with a JPG cover -> old PNG file should be removed cleanly
    const replaceRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/dune-v2.jpg",
          }),
        },
      ),
    );
    expect(replaceRes.status).toBe(200);
    const replaced = Schema.decodeUnknownSync(Book)(await replaceRes.json());
    const oldPngPath = path.join(ctx.coversDir, `book-${book.id}.png`);
    const newJpgPath = path.join(ctx.coversDir, `book-${book.id}.jpg`);
    expect(replaced.coverPath).toBe(newJpgPath);
    expect(fs.existsSync(newJpgPath)).toBe(true);
    expect(fs.existsSync(oldPngPath)).toBe(false);

    const coverRes2 = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}/cover`),
    );
    expect(coverRes2.status).toBe(200);
    expect(coverRes2.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await coverRes2.arrayBuffer())).toEqual(TINY_JPG);
  });

  test("POST /api/books/:id/apply-metadata replaces same-extension (.jpg -> .jpg) Cover without deleting the new file", async () => {
    const firstJpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x11, 0x22, 0xff, 0xd9,
    ]);
    const secondJpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0xaa, 0xbb, 0xcc, 0xdd, 0xff, 0xd9,
    ]);

    const fakeFetch = makeFakeFetch(async (url) => {
      if (url === "https://covers.example.com/first.jpg") {
        return new Response(Buffer.from(firstJpg), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url === "https://covers.example.com/second.jpg") {
        return new Response(Buffer.from(secondJpg), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({ fetchFn: fakeFetch }),
    );
    const book = await createBookViaHttp(ctx.router, { title: "Same Ext" });

    const firstApply = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/first.jpg",
          }),
        },
      ),
    );
    expect(firstApply.status).toBe(200);
    const expectedPath = path.join(ctx.coversDir, `book-${book.id}.jpg`);
    expect(fs.existsSync(expectedPath)).toBe(true);

    const secondApply = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/second.jpg",
          }),
        },
      ),
    );
    expect(secondApply.status).toBe(200);
    const updated = Schema.decodeUnknownSync(Book)(await secondApply.json());
    expect(updated.coverPath).toBe(expectedPath);
    expect(fs.existsSync(expectedPath)).toBe(true);

    const coverRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}/cover`),
    );
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await coverRes.arrayBuffer())).toEqual(secondJpg);
  });

  test("POST /api/books/:id/apply-metadata respects downloadCover: false", async () => {
    let downloadCalled = false;
    const fakeFetcher: MetadataFetcherShape = {
      searchOnlineMetadata: () => Effect.succeed([]),
      downloadCover: () => {
        downloadCalled = true;
        return Effect.succeed({ bytes: TINY_PNG, ext: ".png" });
      },
    };

    const ctx = makeTestContext(Layer.succeed(MetadataFetcher, fakeFetcher));
    const book = await createBookViaHttp(ctx.router, { title: "Original" });

    const res = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: "Updated Title",
            coverUrl: "https://covers.example.com/ignored.png",
            downloadCover: false,
          }),
        },
      ),
    );
    expect(res.status).toBe(200);
    const updated = Schema.decodeUnknownSync(Book)(await res.json());
    expect(updated.title).toBe("Updated Title");
    expect(updated.hasCover).toBe(false);
    expect(downloadCalled).toBe(false);
  });

  test("downloadCover rejects non-http(s) URLs and oversized payloads with 502 MetadataFetchError", async () => {
    let fetchCalls = 0;
    const fakeFetch = makeFakeFetch(async (url) => {
      fetchCalls += 1;
      if (url.includes("too-big-header")) {
        return new Response(Buffer.from(TINY_PNG), {
          status: 200,
          headers: {
            "content-type": "image/png",
            "content-length": "999999",
          },
        });
      }
      if (url.includes("too-big-body")) {
        return new Response(new Uint8Array(2048), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({
        fetchFn: fakeFetch,
        maxCoverBytes: 1024,
      }),
    );
    const book = await createBookViaHttp(ctx.router, { title: "Cover Guard" });

    // Non-http(s) scheme rejected before fetch
    const fileSchemeRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ coverUrl: "file:///etc/passwd" }),
        },
      ),
    );
    expect(fileSchemeRes.status).toBe(502);
    const fileErr = Schema.decodeUnknownSync(ErrorResponse)(
      await fileSchemeRes.json(),
    );
    expect(fileErr.error).toBe("MetadataFetchError");
    expect(fetchCalls).toBe(0);

    // Oversized Content-Length header
    const bigHeaderRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/too-big-header.png",
          }),
        },
      ),
    );
    expect(bigHeaderRes.status).toBe(502);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await bigHeaderRes.json()).error,
    ).toBe("MetadataFetchError");

    // Oversized body without Content-Length
    const bigBodyRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/too-big-body.jpg",
          }),
        },
      ),
    );
    expect(bigBodyRes.status).toBe(502);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await bigBodyRes.json()).error,
    ).toBe("MetadataFetchError");
  });

  test("downloadCover aborts mid-stream when ReadableStream exceeds maxCoverBytes without Content-Length", async () => {
    let chunksPulled = 0;
    let streamCancelled = false;

    const fakeFetch = makeFakeFetch(async () => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1;
          // Each chunk is 400 bytes; 3rd chunk reaches 1200 > 1024 cap
          if (chunksPulled <= 10) {
            controller.enqueue(new Uint8Array(400).fill(chunksPulled));
          } else {
            controller.close();
          }
        },
        cancel() {
          streamCancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });

    const ctx = makeTestContext(
      makeMetadataFetcherLayer({
        fetchFn: fakeFetch,
        maxCoverBytes: 1024,
      }),
    );
    const book = await createBookViaHttp(ctx.router, { title: "Stream Cap" });

    const res = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            coverUrl: "https://covers.example.com/streaming-huge.jpg",
          }),
        },
      ),
    );
    expect(res.status).toBe(502);
    const err = Schema.decodeUnknownSync(ErrorResponse)(await res.json());
    expect(err.error).toBe("MetadataFetchError");
    expect(err.message).toContain("exceeds maximum size");
    expect(streamCancelled).toBe(true);
    expect(chunksPulled).toBeLessThan(10);
  });

  test("returns structured 400, 404, 405, and 502 errors on metadata endpoints", async () => {
    const failingFetcher: MetadataFetcherShape = {
      searchOnlineMetadata: () =>
        Effect.fail(
          new MetadataFetchError({
            provider: "openlibrary",
            message: "Upstream metadata service unavailable",
          }),
        ),
      downloadCover: () =>
        Effect.fail(
          new MetadataFetchError({
            message: "Upstream cover server timed out",
          }),
        ),
    };

    const ctx = makeTestContext(Layer.succeed(MetadataFetcher, failingFetcher));
    const book = await createBookViaHttp(ctx.router, { title: "Error Test" });

    // 400 on invalid search limit
    const badLimit = await ctx.router.handle(
      new Request(
        "http://127.0.0.1:4747/api/metadata/search?title=Dune&limit=100",
      ),
    );
    expect(badLimit.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await badLimit.json()).error,
    ).toBe("ValidationError");

    const nonIntLimit = await ctx.router.handle(
      new Request(
        "http://127.0.0.1:4747/api/metadata/search?title=Dune&limit=abc",
      ),
    );
    expect(nonIntLimit.status).toBe(400);

    // 502 on MetadataFetchError from search
    const search502 = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search?title=Dune"),
    );
    expect(search502.status).toBe(502);
    const searchErr = Schema.decodeUnknownSync(ErrorResponse)(
      await search502.json(),
    );
    expect(searchErr.error).toBe("MetadataFetchError");
    expect(searchErr.details).toEqual({ provider: "openlibrary" });

    // 405 on unsupported method for /api/metadata/search
    const search405 = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/metadata/search", {
        method: "POST",
      }),
    );
    expect(search405.status).toBe(405);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await search405.json()).error,
    ).toBe("MethodNotAllowedError");

    // 405 on unsupported method for /api/books/:id/apply-metadata
    const apply405 = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        { method: "GET" },
      ),
    );
    expect(apply405.status).toBe(405);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await apply405.json()).error,
    ).toBe("MethodNotAllowedError");

    // 400 on invalid book id
    const badBookId = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/not-a-num/apply-metadata", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Valid" }),
      }),
    );
    expect(badBookId.status).toBe(400);

    // 400 on invalid JSON body
    const badJson = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        },
      ),
    );
    expect(badJson.status).toBe(400);

    // 400 on empty title in ApplyMetadataInput
    const emptyTitle = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "   " }),
        },
      ),
    );
    expect(emptyTitle.status).toBe(400);

    // 404 on missing book
    const missingBook = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/books/99999/apply-metadata", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Ghost Book" }),
      }),
    );
    expect(missingBook.status).toBe(404);
    const missingErr = Schema.decodeUnknownSync(ErrorResponse)(
      await missingBook.json(),
    );
    expect(missingErr.error).toBe("BookNotFoundError");

    // 502 on MetadataFetchError during cover download
    const cover502 = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books/${book.id}/apply-metadata`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: "Should Not Apply",
            coverUrl: "https://covers.example.com/timeout.jpg",
          }),
        },
      ),
    );
    expect(cover502.status).toBe(502);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await cover502.json()).error,
    ).toBe("MetadataFetchError");

    // Verify book title was NOT modified when cover download failed
    const unchangedRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${book.id}`),
    );
    const unchanged = Schema.decodeUnknownSync(Book)(await unchangedRes.json());
    expect(unchanged.title).toBe("Error Test");
  });
});
