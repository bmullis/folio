import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import {
  Book,
  ErrorResponse,
  Highlight,
  ImportClippingsResult,
  KindleTransportError,
  LibraryFacets,
  type DeviceProfile,
} from "@folio/schema";
import { makeCalibreConverterLayer } from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import {
  matchClippingToBookId,
  parseMyClippings,
  type BookMatchCandidate,
} from "../src/clippings";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import {
  KindleTransport,
  type KindleTransportShape,
} from "../src/kindle-transport";
import { makeLibraryServiceLayer } from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";

interface FakeClippingsTransportState {
  clippingsText: string;
  failReadClippingsWith?: KindleTransportError;
  readonly readClippingsCalls: DeviceProfile[];
}

function makeFakeKindleTransport(
  initial: Partial<FakeClippingsTransportState> = {},
): {
  readonly state: FakeClippingsTransportState;
  readonly layer: Layer.Layer<KindleTransport>;
} {
  const state: FakeClippingsTransportState = {
    clippingsText: initial.clippingsText ?? "",
    ...(initial.failReadClippingsWith !== undefined
      ? { failReadClippingsWith: initial.failReadClippingsWith }
      : {}),
    readClippingsCalls: [],
  };

  const impl: KindleTransportShape = {
    probe: (profile) =>
      Effect.succeed({
        connected: true,
        activeTransport: "usb",
        usbAvailable: true,
        sshAvailable: false,
        deviceName: profile.name,
        syncedCount: 0,
        calibreAvailable: false,
        message: "Connected via fake USB",
      }),
    uploadFile: (_profile, _localPath, remoteFileName) =>
      Effect.succeed({
        remotePath: `/Volumes/Kindle/documents/Folio/${remoteFileName}`,
        transport: "usb",
      }),
    deleteFile: () => Effect.void,
    readClippings: (profile) => {
      state.readClippingsCalls.push(profile);
      if (state.failReadClippingsWith !== undefined) {
        return Effect.fail(state.failReadClippingsWith);
      }
      return Effect.succeed(state.clippingsText);
    },
  };

  return {
    state,
    layer: Layer.succeed(KindleTransport, impl),
  };
}

interface TestHarness {
  readonly db: Database;
  readonly tmpDir: string;
  readonly router: HttpRouter;
  readonly transportState: FakeClippingsTransportState;
}

const harnesses: TestHarness[] = [];

function setupTestHarness(
  initialTransport: Partial<FakeClippingsTransportState> = {},
): TestHarness {
  const db = new Database(":memory:");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-highlights-"));
  const booksDir = path.join(tmpDir, "books");
  const coversDir = path.join(tmpDir, "covers");
  fs.mkdirSync(booksDir, { recursive: true });
  fs.mkdirSync(coversDir, { recursive: true });

  const fakeTransport = makeFakeKindleTransport(initialTransport);
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({ booksDir, coversDir });
  const calibreLayer = makeCalibreConverterLayer({
    resolveBinary: () => null,
  });

  const serviceLayer = makeLibraryServiceLayer({
    dataDir: tmpDir,
    version: "0.1.0-test",
  }).pipe(
    Layer.provide(repoLayer),
    Layer.provide(storageLayer),
    Layer.provide(EpubExtractorLive),
    Layer.provide(MetadataFetcherLive),
    Layer.provide(calibreLayer),
    Layer.provide(
      CalibreImporterLive.pipe(
        Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
      ),
    ),
    Layer.provide(fakeTransport.layer),
  );

  const router = createRouter(serviceLayer);
  const harness: TestHarness = {
    db,
    tmpDir,
    router,
    transportState: fakeTransport.state,
  };
  harnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop();
    if (!h) continue;
    await h.router.dispose();
    h.db.close();
    fs.rmSync(h.tmpDir, { recursive: true, force: true });
  }
});

async function apiRequest(
  router: HttpRouter,
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<Response> {
  const headers = new Headers();
  let serialized: string | undefined;
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    serialized = JSON.stringify(body);
  }
  const req = new Request(`http://127.0.0.1:4747${urlPath}`, {
    method,
    headers,
    ...(serialized !== undefined ? { body: serialized } : {}),
  });
  return router.handle(req);
}

describe("parseMyClippings parser", () => {
  test("parses highlights, notes, and bookmarks with UTF-8 BOM, CRLF/LF, and varied headers", () => {
    const rawCrlf = [
      "\uFEFFDune (Dune Chronicles, Book 1) (Frank Herbert)",
      "- Your Highlight on page 42 | Location 612-615 | Added on Friday, March 15, 2024 10:23:45 PM",
      "",
      "I must not fear. Fear is the mind-killer.",
      "==========",
      "\uFEFFDune (Frank Herbert)",
      "- Your Note on Loc. 615 | Added on Tuesday, 19 March 2024 08:15:00",
      "",
      "Litany against fear",
      "==========",
      "The Left Hand of Darkness (Ursula K. Le Guin)",
      "- Your Bookmark on page xii | Added on invalid-date-value",
      "",
      "==========",
      "Empty Highlight Book (Nobody)",
      "- Your Highlight on Location 10 | Added on Friday, March 15, 2024 10:23:45 PM",
      "",
      "==========",
      "Personal Essay Without Author",
      "- Your Highlight on p. 7-8 | Added on 2024-04-01 12:00:00",
      "",
      "First paragraph.",
      "Second paragraph.",
      "==========",
    ].join("\r\n");

    const parsed = parseMyClippings(rawCrlf);
    expect(parsed).toHaveLength(4);

    const first = parsed[0];
    expect(first).toBeDefined();
    expect(first?.bookTitle).toBe("Dune (Dune Chronicles, Book 1)");
    expect(first?.author).toBe("Frank Herbert");
    expect(first?.clippingType).toBe("highlight");
    expect(first?.page).toBe("42");
    expect(first?.location).toBe("612-615");
    expect(first?.addedAt).toBe(
      new Date(Date.parse("Friday, March 15, 2024 10:23:45 PM")).toISOString(),
    );
    expect(first?.content).toBe("I must not fear. Fear is the mind-killer.");
    expect(first?.fingerprint).toMatch(/^[a-f0-9]{32}$/);

    const second = parsed[1];
    expect(second?.bookTitle).toBe("Dune");
    expect(second?.author).toBe("Frank Herbert");
    expect(second?.clippingType).toBe("note");
    expect(second?.page).toBeNull();
    expect(second?.location).toBe("615");
    expect(second?.content).toBe("Litany against fear");

    const third = parsed[2];
    expect(third?.bookTitle).toBe("The Left Hand of Darkness");
    expect(third?.author).toBe("Ursula K. Le Guin");
    expect(third?.clippingType).toBe("bookmark");
    expect(third?.page).toBe("xii");
    expect(third?.location).toBeNull();
    expect(third?.addedAt).toBe("invalid-date-value");
    expect(third?.content).toBe("(Bookmark at xii)");

    const fourth = parsed[3];
    expect(fourth?.bookTitle).toBe("Personal Essay Without Author");
    expect(fourth?.author).toBeNull();
    expect(fourth?.page).toBe("7-8");
    expect(fourth?.content).toBe("First paragraph.\nSecond paragraph.");

    // LF version produces identical deterministic fingerprints
    const parsedLf = parseMyClippings(rawCrlf.replaceAll("\r\n", "\n"));
    expect(parsedLf.map((c) => c.fingerprint)).toEqual(
      parsed.map((c) => c.fingerprint),
    );
  });

  test("returns empty array for blank or separator-only input", () => {
    expect(parseMyClippings("")).toEqual([]);
    expect(parseMyClippings("==========\n==========\n")).toEqual([]);
  });
});

describe("matchClippingToBookId", () => {
  const books: ReadonlyArray<BookMatchCandidate> = [
    { id: 1, title: "Dune", authors: ["Frank Herbert"] },
    {
      id: 2,
      title: "Thinking, Fast and Slow",
      authors: ["Daniel Kahneman"],
    },
    {
      id: 3,
      title: "The Pragmatic Programmer",
      authors: ["David Thomas", "Andrew Hunt"],
    },
    { id: 4, title: "Foundation", authors: ["Isaac Asimov"] },
  ];

  test("matches exact, normalized, Last-First author, subtitle, and series-tagged titles", () => {
    expect(
      matchClippingToBookId(
        { bookTitle: "Dune", author: "Frank Herbert" },
        books,
      ),
    ).toBe(1);

    expect(
      matchClippingToBookId(
        { bookTitle: "DUNE (Dune Chronicles, Book 1)", author: "Herbert, Frank" },
        books,
      ),
    ).toBe(1);

    expect(
      matchClippingToBookId(
        {
          bookTitle: "Thinking, Fast and Slow: A Guide to Decision Making",
          author: "Daniel Kahneman",
        },
        books,
      ),
    ).toBe(2);

    expect(
      matchClippingToBookId(
        {
          bookTitle: "Pragmatic Programmer, The",
          author: "Andrew Hunt",
        },
        books,
      ),
    ).toBe(3);

    expect(
      matchClippingToBookId({ bookTitle: "Foundation", author: null }, books),
    ).toBe(4);
  });

  test("returns null when no book matches or author conflicts", () => {
    expect(
      matchClippingToBookId(
        { bookTitle: "Neuromancer", author: "William Gibson" },
        books,
      ),
    ).toBeNull();

    expect(
      matchClippingToBookId(
        { bookTitle: "Foundation", author: "Completely Different Author" },
        books,
      ),
    ).toBeNull();
  });
});

describe("Highlights & Clippings HTTP API", () => {
  test("imports clippings from raw text, links matching books, preserves unlinked highlights, and deduplicates re-imports", async () => {
    const { router } = setupTestHarness();

    const bookRes = await apiRequest(router, "POST", "/api/books", {
      title: "Dune",
      authors: ["Frank Herbert"],
    });
    expect(bookRes.status).toBe(201);
    const duneBook = Schema.decodeUnknownSync(Book)(await bookRes.json());

    const clippingsText = [
      "\uFEFFDune (Dune Chronicles, Book 1) (Herbert, Frank)",
      "- Your Highlight on page 42 | Location 612-615 | Added on Friday, March 15, 2024 10:23:45 PM",
      "",
      "I must not fear. Fear is the mind-killer.",
      "==========",
      "Dune (Frank Herbert)",
      "- Your Note on Location 615 | Added on Friday, March 15, 2024 10:25:00 PM",
      "",
      "Key mantra of the Bene Gesserit",
      "==========",
      "Unowned Book (Some Author)",
      "- Your Highlight on Location 100-105 | Added on Saturday, March 16, 2024 9:00:00 AM",
      "",
      "An unlinked quote from a book not yet in the Library.",
      "==========",
    ].join("\r\n");

    const firstImportRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "text", rawText: clippingsText },
    );
    expect(firstImportRes.status).toBe(200);
    const firstResult = Schema.decodeUnknownSync(ImportClippingsResult)(
      await firstImportRes.json(),
    );
    expect(firstResult).toEqual({ inserted: 3, total: 3, linked: 2 });

    // Re-importing identical clippings deduplicates cleanly
    const secondImportRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { rawText: clippingsText },
    );
    expect(secondImportRes.status).toBe(200);
    const secondResult = Schema.decodeUnknownSync(ImportClippingsResult)(
      await secondImportRes.json(),
    );
    expect(secondResult).toEqual({ inserted: 0, total: 3, linked: 2 });

    // Verify GET /api/highlights returns all 3 highlights with expected linking
    const listRes = await apiRequest(router, "GET", "/api/highlights");
    expect(listRes.status).toBe(200);
    const allHighlights = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await listRes.json(),
    );
    expect(allHighlights).toHaveLength(3);

    const linkedHighlights = allHighlights.filter(
      (h) => h.bookId === duneBook.id,
    );
    const unlinkedHighlights = allHighlights.filter((h) => h.bookId === null);
    expect(linkedHighlights).toHaveLength(2);
    expect(unlinkedHighlights).toHaveLength(1);
    expect(unlinkedHighlights[0]?.bookTitle).toBe("Unowned Book");

    // Verify GET /api/facets reflects highlightsCount
    const facetsRes = await apiRequest(router, "GET", "/api/facets");
    expect(facetsRes.status).toBe(200);
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.highlightsCount).toBe(3);
  });

  test("imports clippings directly from connected Kindle via KindleTransport", async () => {
    const deviceClippings = [
      "The Left Hand of Darkness (Ursula K. Le Guin)",
      "- Your Highlight on page 10 | Location 120-124 | Added on Monday, April 1, 2024 7:00:00 PM",
      "",
      "Light is the left hand of darkness and darkness the right hand of light.",
      "==========",
    ].join("\n");

    const { router, transportState } = setupTestHarness({
      clippingsText: deviceClippings,
    });

    const bookRes = await apiRequest(router, "POST", "/api/books", {
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
    });
    expect(bookRes.status).toBe(201);
    const book = Schema.decodeUnknownSync(Book)(await bookRes.json());

    const importRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "device" },
    );
    expect(importRes.status).toBe(200);
    const result = Schema.decodeUnknownSync(ImportClippingsResult)(
      await importRes.json(),
    );
    expect(result).toEqual({ inserted: 1, total: 1, linked: 1 });
    expect(transportState.readClippingsCalls).toHaveLength(1);

    const listRes = await apiRequest(
      router,
      "GET",
      `/api/highlights?bookId=${book.id}`,
    );
    expect(listRes.status).toBe(200);
    const highlights = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await listRes.json(),
    );
    expect(highlights).toHaveLength(1);
    expect(highlights[0]?.bookId).toBe(book.id);
    expect(highlights[0]?.content).toContain("left hand of darkness");
  });

  test("filters highlights by bookId, search (with LIKE wildcard escaping), and limit, and deletes highlights updating facets", async () => {
    const { router } = setupTestHarness();

    const bookARes = await apiRequest(router, "POST", "/api/books", {
      title: "Clean Architecture",
      authors: ["Robert C. Martin"],
    });
    const bookA = Schema.decodeUnknownSync(Book)(await bookARes.json());

    const bookBRes = await apiRequest(router, "POST", "/api/books", {
      title: "Dune",
      authors: ["Frank Herbert"],
    });
    const bookB = Schema.decodeUnknownSync(Book)(await bookBRes.json());

    const clippings = [
      "Clean Architecture (Robert C. Martin)",
      "- Your Highlight on Location 10 | Added on 2024-01-01 10:00:00",
      "",
      "100% test_coverage is not the goal.",
      "==========",
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 20 | Added on 2024-01-02 10:00:00",
      "",
      "The spice must flow.",
      "==========",
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 30 | Added on 2024-01-03 10:00:00",
      "",
      "Plans within plans.",
      "==========",
    ].join("\n");

    const importRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "text", rawText: clippings },
    );
    expect(importRes.status).toBe(200);

    // Filter by bookId
    const duneOnlyRes = await apiRequest(
      router,
      "GET",
      `/api/highlights?bookId=${bookB.id}`,
    );
    expect(duneOnlyRes.status).toBe(200);
    const duneOnly = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await duneOnlyRes.json(),
    );
    expect(duneOnly).toHaveLength(2);
    expect(duneOnly.every((h) => h.bookId === bookB.id)).toBe(true);

    // Limit bounds result count
    const limitedRes = await apiRequest(router, "GET", "/api/highlights?limit=1");
    expect(limitedRes.status).toBe(200);
    const limited = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await limitedRes.json(),
    );
    expect(limited).toHaveLength(1);
    expect(limited[0]?.content).toBe("Plans within plans.");

    // Search with LIKE wildcards (% and _) matches literally, not everything
    const percentSearchRes = await apiRequest(
      router,
      "GET",
      `/api/highlights?search=${encodeURIComponent("100%")}`,
    );
    expect(percentSearchRes.status).toBe(200);
    const percentMatches = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await percentSearchRes.json(),
    );
    expect(percentMatches).toHaveLength(1);
    expect(percentMatches[0]?.bookId).toBe(bookA.id);

    const underscoreSearchRes = await apiRequest(
      router,
      "GET",
      `/api/highlights?search=${encodeURIComponent("test_coverage")}`,
    );
    expect(underscoreSearchRes.status).toBe(200);
    const underscoreMatches = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await underscoreSearchRes.json(),
    );
    expect(underscoreMatches).toHaveLength(1);
    expect(underscoreMatches[0]?.bookId).toBe(bookA.id);

    // Search by author name
    const authorSearchRes = await apiRequest(
      router,
      "GET",
      `/api/highlights?search=${encodeURIComponent("Herbert")}`,
    );
    expect(authorSearchRes.status).toBe(200);
    const authorMatches = Schema.decodeUnknownSync(Schema.Array(Highlight))(
      await authorSearchRes.json(),
    );
    expect(authorMatches).toHaveLength(2);

    // Delete a highlight and verify facets count decreases
    const toDelete = percentMatches[0];
    expect(toDelete).toBeDefined();
    if (!toDelete) return;

    const deleteRes = await apiRequest(
      router,
      "DELETE",
      `/api/highlights/${toDelete.id}`,
    );
    expect(deleteRes.status).toBe(200);
    const deleted = Schema.decodeUnknownSync(Highlight)(await deleteRes.json());
    expect(deleted.id).toBe(toDelete.id);

    const facetsRes = await apiRequest(router, "GET", "/api/facets");
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.highlightsCount).toBe(2);

    // Deleting same highlight again returns 404
    const deleteAgainRes = await apiRequest(
      router,
      "DELETE",
      `/api/highlights/${toDelete.id}`,
    );
    expect(deleteAgainRes.status).toBe(404);
    const notFoundErr = Schema.decodeUnknownSync(ErrorResponse)(
      await deleteAgainRes.json(),
    );
    expect(notFoundErr.error).toBe("HighlightNotFoundError");
  });

  test("returns structured 400, 404, 405, and 502 errors on highlights endpoints", async () => {
    const { router } = setupTestHarness({
      failReadClippingsWith: new KindleTransportError({
        message: "Kindle USB mount is not available",
        transport: "usb",
      }),
    });

    // 400: missing rawText for source=text
    const missingTextRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "text" },
    );
    expect(missingTextRes.status).toBe(400);
    const missingTextErr = Schema.decodeUnknownSync(ErrorResponse)(
      await missingTextRes.json(),
    );
    expect(missingTextErr.error).toBe("ValidationError");

    // 400: invalid source literal
    const invalidSourceRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "ftp", rawText: "abc" },
    );
    expect(invalidSourceRes.status).toBe(400);

    // 502: KindleTransportError on device import
    const deviceErrRes = await apiRequest(
      router,
      "POST",
      "/api/highlights/import",
      { source: "device" },
    );
    expect(deviceErrRes.status).toBe(502);
    const deviceErr = Schema.decodeUnknownSync(ErrorResponse)(
      await deviceErrRes.json(),
    );
    expect(deviceErr.error).toBe("KindleTransportError");

    // 400: invalid query params on GET /api/highlights
    const invalidLimitRes = await apiRequest(
      router,
      "GET",
      "/api/highlights?limit=0",
    );
    expect(invalidLimitRes.status).toBe(400);

    const invalidBookIdRes = await apiRequest(
      router,
      "GET",
      "/api/highlights?bookId=notanint",
    );
    expect(invalidBookIdRes.status).toBe(400);

    // 400: invalid highlight id on DELETE
    const invalidDeleteIdRes = await apiRequest(
      router,
      "DELETE",
      "/api/highlights/abc",
    );
    expect(invalidDeleteIdRes.status).toBe(400);

    // 404: missing highlight id on DELETE
    const missingDeleteRes = await apiRequest(
      router,
      "DELETE",
      "/api/highlights/99999",
    );
    expect(missingDeleteRes.status).toBe(404);

    // 405: unsupported HTTP methods
    const methodNotAllowedCalls: Array<[string, string]> = [
      ["GET", "/api/highlights/import"],
      ["POST", "/api/highlights"],
      ["GET", "/api/highlights/1"],
      ["PATCH", "/api/highlights/1"],
    ];
    for (const [method, urlPath] of methodNotAllowedCalls) {
      const res = await apiRequest(router, method, urlPath);
      expect(res.status).toBe(405);
      const err = Schema.decodeUnknownSync(ErrorResponse)(await res.json());
      expect(err.error).toBe("MethodNotAllowedError");
    }
  });
});
