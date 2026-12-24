import { describe, expect, test } from "bun:test";
import type {
  Book,
  CalibreImportPreview,
  CalibreImportResult,
  Collection,
  DeviceProfile,
  EpubManifest,
  HealthResponse,
  Highlight,
  ImportBookResponse,
  ImportClippingsResult,
  LibraryFacets,
  MetadataCandidate,
  ReadingProgress,
  SyncStatus,
} from "@folio/schema";
import {
  ApiError,
  DaemonConnectionError,
  FolioClient,
  SchemaDecodeError,
  type FetchLike,
} from "../src/client/folio-client";

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 1,
    title: "The Left Hand of Darkness",
    sortTitle: "left hand of darkness, the",
    authors: ["Ursula K. Le Guin"],
    series: "Hainish Cycle",
    seriesIndex: 4,
    description: "A science fiction classic.",
    publisher: "Ace Books",
    publishedDate: "1969",
    language: "en",
    isbn: "9780441478125",
    rating: 5,
    readingStatus: "reading",
    coverPath: "/tmp/covers/1.jpg",
    hasCover: true,
    tags: ["sci-fi", "classic"],
    collectionIds: [10],
    collectionNames: ["Favorites"],
    formats: [
      {
        id: 100,
        bookId: 1,
        format: "epub",
        filePath: "/tmp/books/1/left-hand.epub",
        sizeBytes: 512000,
        sha256: "abc123",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    syncedToKindle: true,
    kindleRemotePath: "/documents/left-hand.azw3",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function makeHealth(): HealthResponse {
  return {
    ok: true,
    service: "folio-daemon",
    version: "0.1.0",
    dataDir: "/tmp/folio",
    bookCount: 12,
    calibreAvailable: true,
  };
}

function makeFacets(): LibraryFacets {
  return {
    totalBooks: 12,
    readingCount: 2,
    unreadCount: 6,
    finishedCount: 4,
    syncedCount: 3,
    highlightsCount: 24,
    collections: [
      { id: 10, name: "Favorites", symbolName: "star", bookCount: 5 },
    ],
    authors: [{ name: "Ursula K. Le Guin", count: 3 }],
    series: [{ name: "Hainish Cycle", count: 2 }],
    tags: [{ name: "sci-fi", count: 7 }],
  };
}

function makeCollection(): Collection {
  return {
    id: 10,
    name: "Favorites",
    symbolName: "star",
    bookCount: 1,
    bookIds: [1],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("FolioClient", () => {
  test("getHealth decodes HealthResponse and normalizes trailing slashes", async () => {
    let requestedUrl = "";
    const stubFetch: FetchLike = async (input) => {
      requestedUrl = String(input);
      return jsonRes(makeHealth());
    };

    const client = new FolioClient({
      baseUrl: "http://127.0.0.1:4747///",
      fetch: stubFetch,
    });
    const health = await client.getHealth();

    expect(requestedUrl).toBe("http://127.0.0.1:4747/health");
    expect(health.service).toBe("folio-daemon");
    expect(health.bookCount).toBe(12);
    expect(client.getCoverUrl(42)).toBe(
      "http://127.0.0.1:4747/api/books/42/cover",
    );
  });

  test("getFacets decodes LibraryFacets", async () => {
    const stubFetch: FetchLike = async () => jsonRes(makeFacets());
    const client = new FolioClient({ fetch: stubFetch });
    const facets = await client.getFacets();

    expect(facets.totalBooks).toBe(12);
    expect(facets.collections[0]?.name).toBe("Favorites");
    expect(facets.tags[0]?.name).toBe("sci-fi");
  });

  test("listBooks serializes all query params and decodes Book array", async () => {
    let requestedUrl = "";
    const stubFetch: FetchLike = async (input) => {
      requestedUrl = String(input);
      return jsonRes([makeBook()]);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const books = await client.listBooks({
      search: "darkness",
      collectionId: 10,
      tag: "sci-fi",
      author: "Ursula K. Le Guin",
      series: "Hainish Cycle",
      status: "reading",
      syncedOnly: true,
      sortBy: "title",
      sortDir: "asc",
      limit: 50,
      offset: 10,
    });

    const parsed = new URL(requestedUrl);
    expect(parsed.pathname).toBe("/api/books");
    expect(parsed.searchParams.get("search")).toBe("darkness");
    expect(parsed.searchParams.get("collectionId")).toBe("10");
    expect(parsed.searchParams.get("tag")).toBe("sci-fi");
    expect(parsed.searchParams.get("author")).toBe("Ursula K. Le Guin");
    expect(parsed.searchParams.get("series")).toBe("Hainish Cycle");
    expect(parsed.searchParams.get("status")).toBe("reading");
    expect(parsed.searchParams.get("syncedOnly")).toBe("true");
    expect(parsed.searchParams.get("sortBy")).toBe("title");
    expect(parsed.searchParams.get("sortDir")).toBe("asc");
    expect(parsed.searchParams.get("limit")).toBe("50");
    expect(parsed.searchParams.get("offset")).toBe("10");
    expect(books).toHaveLength(1);
    expect(books[0]?.title).toBe("The Left Hand of Darkness");
  });

  test("listBooks omits empty search and undefined filters", async () => {
    let requestedUrl = "";
    const stubFetch: FetchLike = async (input) => {
      requestedUrl = String(input);
      return jsonRes([]);
    };

    const client = new FolioClient({ fetch: stubFetch });
    await client.listBooks({ search: "   ", sortBy: "updated_at", sortDir: "desc" });

    const parsed = new URL(requestedUrl);
    expect(parsed.searchParams.has("search")).toBe(false);
    expect(parsed.searchParams.get("sortBy")).toBe("updated_at");
    expect(parsed.searchParams.get("sortDir")).toBe("desc");
  });

  test("getBook, createBook, updateBook, deleteBook send expected HTTP methods and payloads", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const stubFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return jsonRes(makeBook());
    };

    const client = new FolioClient({ fetch: stubFetch });
    await client.getBook(1);
    await client.createBook({ title: "Dune", authors: ["Frank Herbert"] });
    await client.updateBook(1, { readingStatus: "finished", rating: 5 });
    await client.deleteBook(1);

    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:4747/api/books/1",
      method: "GET",
      body: undefined,
    });
    expect(calls[1]).toEqual({
      url: "http://127.0.0.1:4747/api/books",
      method: "POST",
      body: { title: "Dune", authors: ["Frank Herbert"] },
    });
    expect(calls[2]).toEqual({
      url: "http://127.0.0.1:4747/api/books/1",
      method: "PATCH",
      body: { readingStatus: "finished", rating: 5 },
    });
    expect(calls[3]).toEqual({
      url: "http://127.0.0.1:4747/api/books/1",
      method: "DELETE",
      body: undefined,
    });
  });

  test("importBookByPath posts filePath and optional tags/collectionIds and decodes ImportBookResponse", async () => {
    let capturedBody: unknown;
    const responsePayload: ImportBookResponse = {
      book: makeBook(),
      deduplicated: false,
    };
    const stubFetch: FetchLike = async (_input, init) => {
      capturedBody =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return jsonRes(responsePayload, 201);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const imported = await client.importBookByPath("/tmp/sample.epub", {
      tags: ["sci-fi"],
      collectionIds: [10],
    });

    expect(capturedBody).toEqual({
      filePath: "/tmp/sample.epub",
      tags: ["sci-fi"],
      collectionIds: [10],
    });
    expect(imported.deduplicated).toBe(false);
    expect(imported.book.id).toBe(1);
  });

  test("listCollections and createCollection decode Collection responses", async () => {
    const stubFetch: FetchLike = async (input, init) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return jsonRes([makeCollection()]);
      return jsonRes(makeCollection(), 201);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const list = await client.listCollections();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe("Favorites");

    const created = await client.createCollection({
      name: "Favorites",
      symbolName: "star",
    });
    expect(created.id).toBe(10);
  });

  test("updateCollection, deleteCollection, addBooksToCollection, and removeBooksFromCollection send expected HTTP requests", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const stubFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return jsonRes(makeCollection());
    };

    const client = new FolioClient({ fetch: stubFetch });
    const renamed = await client.updateCollection(10, {
      name: "All-Time Favorites",
      symbolName: "heart",
    });
    const added = await client.addBooksToCollection(10, [1, 2]);
    const removed = await client.removeBooksFromCollection(10, [2]);
    const deleted = await client.deleteCollection(10);

    expect(renamed.id).toBe(10);
    expect(added.id).toBe(10);
    expect(removed.id).toBe(10);
    expect(deleted.id).toBe(10);

    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4747/api/collections/10",
        method: "PATCH",
        body: { name: "All-Time Favorites", symbolName: "heart" },
      },
      {
        url: "http://127.0.0.1:4747/api/collections/10/books",
        method: "POST",
        body: { bookIds: [1, 2] },
      },
      {
        url: "http://127.0.0.1:4747/api/collections/10/books",
        method: "DELETE",
        body: { bookIds: [2] },
      },
      {
        url: "http://127.0.0.1:4747/api/collections/10",
        method: "DELETE",
        body: undefined,
      },
    ]);
  });

  test("searchMetadata serializes non-empty query params and decodes MetadataCandidate array", async () => {
    let requestedUrl = "";
    const candidate: MetadataCandidate = {
      source: "openlibrary",
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      publisher: "Ace Books",
      publishedDate: "1969",
      description: "A science fiction classic.",
      isbn: "9780441478125",
      tags: ["sci-fi"],
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
    };
    const stubFetch: FetchLike = async (input) => {
      requestedUrl = String(input);
      return jsonRes([candidate]);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const results = await client.searchMetadata({
      title: "  The Left Hand of Darkness  ",
      author: "Ursula K. Le Guin",
      isbn: "   ",
      limit: 8,
    });

    const parsed = new URL(requestedUrl);
    expect(parsed.pathname).toBe("/api/metadata/search");
    expect(parsed.searchParams.get("title")).toBe("The Left Hand of Darkness");
    expect(parsed.searchParams.get("author")).toBe("Ursula K. Le Guin");
    expect(parsed.searchParams.has("isbn")).toBe(false);
    expect(parsed.searchParams.get("limit")).toBe("8");
    expect(results).toHaveLength(1);
    expect(results[0]?.source).toBe("openlibrary");
    expect(results[0]?.coverUrl).toBe(
      "https://covers.openlibrary.org/b/id/123-L.jpg",
    );
  });

  test("applyMetadata posts ApplyMetadataInput and decodes updated Book", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedBody: unknown;
    const stubFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "GET";
      capturedBody =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return jsonRes(makeBook({ title: "Updated Title" }));
    };

    const client = new FolioClient({ fetch: stubFetch });
    const updated = await client.applyMetadata(1, {
      title: "Updated Title",
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
      downloadCover: true,
    });

    expect(capturedUrl).toBe(
      "http://127.0.0.1:4747/api/books/1/apply-metadata",
    );
    expect(capturedMethod).toBe("POST");
    expect(capturedBody).toEqual({
      title: "Updated Title",
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
      downloadCover: true,
    });
    expect(updated.title).toBe("Updated Title");
  });

  test("getCoverUrl supports optional cacheBust parameter", () => {
    const client = new FolioClient();
    expect(client.getCoverUrl(42)).toBe(
      "http://127.0.0.1:4747/api/books/42/cover",
    );
    expect(client.getCoverUrl(42, "2026-01-02T00:00:00.000Z")).toBe(
      "http://127.0.0.1:4747/api/books/42/cover?v=2026-01-02T00%3A00%3A00.000Z",
    );
  });

  test("throws DaemonConnectionError when fetch rejects", async () => {
    const stubFetch: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };

    const client = new FolioClient({ fetch: stubFetch });
    try {
      await client.getHealth();
      expect.unreachable("Expected DaemonConnectionError");
    } catch (err) {
      expect(err).toBeInstanceOf(DaemonConnectionError);
      if (err instanceof DaemonConnectionError) {
        expect(err._tag).toBe("DaemonConnectionError");
        expect(err.baseUrl).toBe("http://127.0.0.1:4747");
      }
    }
  });

  test("throws structured ApiError on 400 and 404 daemon error responses", async () => {
    const stubFetch: FetchLike = async (input) => {
      if (String(input).includes("/api/books/999")) {
        return jsonRes(
          {
            error: "BookNotFoundError",
            message: "Book 999 not found",
            details: { bookId: 999 },
          },
          404,
        );
      }
      return jsonRes(
        {
          error: "ValidationError",
          message: "filePath must not be empty",
          details: { field: "filePath" },
        },
        400,
      );
    };

    const client = new FolioClient({ fetch: stubFetch });

    try {
      await client.getBook(999);
      expect.unreachable("Expected 404 ApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      if (err instanceof ApiError) {
        expect(err.status).toBe(404);
        expect(err.errorTag).toBe("BookNotFoundError");
        expect(err.message).toBe("Book 999 not found");
      }
    }

    try {
      await client.importBookByPath("");
      expect.unreachable("Expected 400 ApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      if (err instanceof ApiError) {
        expect(err.status).toBe(400);
        expect(err.errorTag).toBe("ValidationError");
      }
    }
  });

  test("throws SchemaDecodeError when 200 payload violates @folio/schema", async () => {
    const stubFetch: FetchLike = async () =>
      jsonRes({ ok: true, service: "wrong-service" }, 200);

    const client = new FolioClient({ fetch: stubFetch });
    try {
      await client.getHealth();
      expect.unreachable("Expected SchemaDecodeError");
    } catch (err) {
      expect(err).toBeInstanceOf(SchemaDecodeError);
      if (err instanceof SchemaDecodeError) {
        expect(err._tag).toBe("SchemaDecodeError");
        expect(err.endpoint).toBe("/health");
      }
    }
  });

  test("listHighlights serializes query params and decodes Highlight array", async () => {
    let requestedUrl = "";
    const highlight: Highlight = {
      id: 7,
      bookId: 1,
      bookTitle: "The Left Hand of Darkness",
      author: "Ursula K. Le Guin",
      clippingType: "highlight",
      location: "120-125",
      page: "42",
      addedAt: "2026-01-05T10:00:00.000Z",
      content: "Light is the left hand of darkness.",
      fingerprint: "fp-123",
      createdAt: "2026-01-05T10:05:00.000Z",
    };
    const stubFetch: FetchLike = async (input) => {
      requestedUrl = String(input);
      return jsonRes([highlight]);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const results = await client.listHighlights({
      bookId: 1,
      search: "  left hand  ",
      limit: 100,
    });

    const parsed = new URL(requestedUrl);
    expect(parsed.pathname).toBe("/api/highlights");
    expect(parsed.searchParams.get("bookId")).toBe("1");
    expect(parsed.searchParams.get("search")).toBe("left hand");
    expect(parsed.searchParams.get("limit")).toBe("100");
    expect(results).toHaveLength(1);
    expect(results[0]?.content).toBe("Light is the left hand of darkness.");
  });

  test("importClippings posts device or text source and decodes ImportClippingsResult", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const expected: ImportClippingsResult = {
      inserted: 3,
      total: 5,
      linked: 2,
    };
    const stubFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return jsonRes(expected);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const fromDevice = await client.importClippings({ source: "device" });
    const fromText = await client.importClippings({
      source: "text",
      rawText: "Dune\n- Your Highlight...\n\nFear is the mind-killer.\n==========",
    });

    expect(fromDevice).toEqual(expected);
    expect(fromText).toEqual(expected);
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4747/api/highlights/import",
        method: "POST",
        body: { source: "device" },
      },
      {
        url: "http://127.0.0.1:4747/api/highlights/import",
        method: "POST",
        body: {
          source: "text",
          rawText:
            "Dune\n- Your Highlight...\n\nFear is the mind-killer.\n==========",
        },
      },
    ]);
  });

  test("deleteHighlight sends DELETE /api/highlights/:id and decodes Highlight", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    const highlight: Highlight = {
      id: 7,
      bookId: null,
      bookTitle: "Unlinked Book",
      author: null,
      clippingType: "note",
      location: "55",
      page: null,
      addedAt: null,
      content: "Remember this chapter.",
      fingerprint: "fp-456",
      createdAt: "2026-01-05T10:05:00.000Z",
    };
    const stubFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "GET";
      return jsonRes(highlight);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const deleted = await client.deleteHighlight(7);

    expect(capturedUrl).toBe("http://127.0.0.1:4747/api/highlights/7");
    expect(capturedMethod).toBe("DELETE");
    expect(deleted.id).toBe(7);
  });

  test("getDeviceProfile, updateDeviceProfile, and getDeviceStatus use expected endpoints and decode schemas", async () => {
    const profile: DeviceProfile = {
      name: "My Kindle",
      transport: "auto",
      readerMode: "stock",
      usbMount: "/Volumes/Kindle",
      sshHost: "kindle.local",
      sshPort: 22,
      sshUser: "root",
      sshKeyPath: "/Users/example/.ssh/id_ed25519",
      remoteRoot: "/mnt/us/documents",
      updatedAt: "2026-01-06T00:00:00.000Z",
    };
    const status: SyncStatus = {
      connected: true,
      activeTransport: "usb",
      usbAvailable: true,
      sshAvailable: false,
      deviceName: "My Kindle",
      syncedCount: 4,
      calibreAvailable: true,
      message: "Connected via USB",
    };
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const stubFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (url.endsWith("/api/device/status")) {
        return jsonRes(status);
      }
      return jsonRes(profile);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const gotProfile = await client.getDeviceProfile();
    const updatedProfile = await client.updateDeviceProfile({
      name: "My Kindle",
      transport: "ssh",
      sshPort: 2222,
    });
    const gotStatus = await client.getDeviceStatus();

    expect(gotProfile.name).toBe("My Kindle");
    expect(updatedProfile.sshPort).toBe(22);
    expect(gotStatus.activeTransport).toBe("usb");
    expect(gotStatus.calibreAvailable).toBe(true);
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4747/api/device/profile",
        method: "GET",
        body: undefined,
      },
      {
        url: "http://127.0.0.1:4747/api/device/profile",
        method: "PUT",
        body: { name: "My Kindle", transport: "ssh", sshPort: 2222 },
      },
      {
        url: "http://127.0.0.1:4747/api/device/status",
        method: "GET",
        body: undefined,
      },
    ]);
  });

  test("syncBookToKindle and unsyncBookFromKindle send POST and DELETE to /api/books/:id/sync", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const stubFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const isDelete = init?.method === "DELETE";
      return jsonRes(
        makeBook({
          syncedToKindle: !isDelete,
          kindleRemotePath: isDelete ? null : "/documents/left-hand.azw3",
        }),
      );
    };

    const client = new FolioClient({ fetch: stubFetch });
    const synced = await client.syncBookToKindle(1);
    const syncedWithInput = await client.syncBookToKindle(1, {
      transport: "usb",
    });
    const unsynced = await client.unsyncBookFromKindle(1);

    expect(synced.syncedToKindle).toBe(true);
    expect(syncedWithInput.syncedToKindle).toBe(true);
    expect(unsynced.syncedToKindle).toBe(false);
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4747/api/books/1/sync",
        method: "POST",
        body: undefined,
      },
      {
        url: "http://127.0.0.1:4747/api/books/1/sync",
        method: "POST",
        body: { transport: "usb" },
      },
      {
        url: "http://127.0.0.1:4747/api/books/1/sync",
        method: "DELETE",
        body: undefined,
      },
    ]);
  });

  test("syncBookToKindle preserves CalibreMissingError tag on 422 responses", async () => {
    const stubFetch: FetchLike = async () =>
      jsonRes(
        {
          error: "CalibreMissingError",
          message:
            "ebook-convert is required to convert EPUB to AZW3 for stock Kindle.",
          details: { searchedPaths: ["/Applications/calibre.app/Contents/MacOS/ebook-convert"] },
        },
        422,
      );

    const client = new FolioClient({ fetch: stubFetch });
    try {
      await client.syncBookToKindle(1);
      expect.unreachable("Expected 422 CalibreMissingError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      if (err instanceof ApiError) {
        expect(err.status).toBe(422);
        expect(err.errorTag).toBe("CalibreMissingError");
        expect(err.message).toContain("ebook-convert");
      }
    }
  });

  test("previewCalibreImport posts calibreDir and decodes CalibreImportPreview", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedBody: unknown;
    const expected: CalibreImportPreview = {
      calibreDir: "/Users/example/Calibre Library",
      totalBooks: 12,
      totalFormats: 15,
      duplicateFormats: 2,
      newBooks: 10,
      tagsCount: 8,
      seriesCount: 3,
      sampleTitles: ["Dune", "The Left Hand of Darkness"],
    };
    const stubFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "GET";
      capturedBody =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return jsonRes(expected);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const preview = await client.previewCalibreImport(
      "/Users/example/Calibre Library",
    );

    expect(capturedUrl).toBe(
      "http://127.0.0.1:4747/api/import/calibre/preview",
    );
    expect(capturedMethod).toBe("POST");
    expect(capturedBody).toEqual({
      calibreDir: "/Users/example/Calibre Library",
    });
    expect(preview).toEqual(expected);
  });

  test("importCalibreLibrary posts calibreDir and decodes CalibreImportResult", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedBody: unknown;
    const expected: CalibreImportResult = {
      imported: 10,
      skippedDuplicates: 2,
      failed: 1,
      errors: [{ title: "Broken Book", message: "Missing EPUB file" }],
    };
    const stubFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "GET";
      capturedBody =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return jsonRes(expected);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const result = await client.importCalibreLibrary(
      "/Users/example/Calibre Library",
    );

    expect(capturedUrl).toBe("http://127.0.0.1:4747/api/import/calibre");
    expect(capturedMethod).toBe("POST");
    expect(capturedBody).toEqual({
      calibreDir: "/Users/example/Calibre Library",
    });
    expect(result).toEqual(expected);
  });

  test("previewCalibreImport throws SchemaDecodeError on malformed payload", async () => {
    const stubFetch: FetchLike = async () =>
      jsonRes({ calibreDir: "/tmp/calibre", totalBooks: -1 });

    const client = new FolioClient({ fetch: stubFetch });
    try {
      await client.previewCalibreImport("/tmp/calibre");
      expect.unreachable("Expected SchemaDecodeError");
    } catch (err) {
      expect(err).toBeInstanceOf(SchemaDecodeError);
      if (err instanceof SchemaDecodeError) {
        expect(err.endpoint).toBe("/api/import/calibre/preview");
      }
    }
  });

  test("getFormatFileUrl and getEpubResourceUrl build properly encoded daemon URLs", () => {
    const client = new FolioClient({ baseUrl: "http://127.0.0.1:4747/" });

    expect(client.getFormatFileUrl(42, "PDF")).toBe(
      "http://127.0.0.1:4747/api/books/42/formats/pdf/file",
    );
    expect(client.getFormatFileUrl(42, " epub ")).toBe(
      "http://127.0.0.1:4747/api/books/42/formats/epub/file",
    );
    expect(
      client.getEpubResourceUrl(42, "/OEBPS/Text/chapter 1.xhtml#sec-2"),
    ).toBe(
      "http://127.0.0.1:4747/api/books/42/epub/resource/OEBPS/Text/chapter%201.xhtml#sec-2",
    );
    expect(
      client.getEpubResourceUrl(42, "OEBPS/chapter%201.xhtml"),
    ).toBe(
      "http://127.0.0.1:4747/api/books/42/epub/resource/OEBPS/chapter%201.xhtml",
    );
  });

  test("getReadingProgress and updateReadingProgress call /api/books/:id/progress and decode ReadingProgress", async () => {
    const progress: ReadingProgress = {
      bookId: 1,
      format: "epub",
      locator: "OEBPS/ch1.xhtml#0.5000",
      percent: 25,
      updatedAt: "2026-01-10T12:00:00.000Z",
    };
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    let returnNull = true;
    const stubFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if ((init?.method ?? "GET") === "GET" && returnNull) {
        return jsonRes(null);
      }
      return jsonRes(progress);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const initial = await client.getReadingProgress(1);
    expect(initial).toBeNull();

    returnNull = false;
    const saved = await client.updateReadingProgress(1, {
      format: "epub",
      locator: "OEBPS/ch1.xhtml#0.5000",
      percent: 25,
    });
    const fetched = await client.getReadingProgress(1);

    expect(saved).toEqual(progress);
    expect(fetched).toEqual(progress);
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4747/api/books/1/progress",
        method: "GET",
        body: undefined,
      },
      {
        url: "http://127.0.0.1:4747/api/books/1/progress",
        method: "PUT",
        body: {
          format: "epub",
          locator: "OEBPS/ch1.xhtml#0.5000",
          percent: 25,
        },
      },
      {
        url: "http://127.0.0.1:4747/api/books/1/progress",
        method: "GET",
        body: undefined,
      },
    ]);
  });

  test("getEpubManifest calls GET /api/books/:id/epub/manifest and decodes EpubManifest", async () => {
    let capturedUrl = "";
    const manifest: EpubManifest = {
      bookId: 1,
      title: "The Left Hand of Darkness",
      opfDir: "OEBPS",
      spine: [
        {
          id: "ch1",
          href: "OEBPS/ch1.xhtml",
          mediaType: "application/xhtml+xml",
        },
      ],
      toc: [{ label: "Chapter 1", href: "OEBPS/ch1.xhtml" }],
    };
    const stubFetch: FetchLike = async (input) => {
      capturedUrl = String(input);
      return jsonRes(manifest);
    };

    const client = new FolioClient({ fetch: stubFetch });
    const result = await client.getEpubManifest(1);

    expect(capturedUrl).toBe("http://127.0.0.1:4747/api/books/1/epub/manifest");
    expect(result).toEqual(manifest);
  });
});
