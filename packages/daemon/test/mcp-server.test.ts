import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import {
  Book,
  CalibreMissingError,
  Collection,
  DatabaseError,
  ErrorResponse,
  LibraryFacets,
  McpListBooksOutput,
  McpListCollectionsOutput,
  McpListHighlightsOutput,
  McpSearchMetadataOutput,
  MetadataFetchError,
  SyncStatus,
  type ActiveTransport,
  type DeviceProfile,
  type MetadataCandidate,
} from "@folio/schema";
import { CalibreConverter } from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import { DEFAULT_DEVICE_PROFILE } from "../src/config";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import {
  KindleTransport,
  type KindleTransportShape,
  type UploadResult,
} from "../src/kindle-transport";
import { LibraryService, makeLibraryServiceLayer } from "../src/library-service";
import { createFolioMcpServer, type FolioMcpServer } from "../src/mcp-server";
import { MetadataFetcher } from "../src/metadata-fetch";

function buildMinimalEpub(title: string, author = "Ada Lovelace"): Uint8Array {
  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest></manifest>
</package>`;

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opfXml),
  });
}

interface TestHarnessOptions {
  readonly metadataCandidates?: ReadonlyArray<MetadataCandidate>;
  readonly failMetadataWith?: MetadataFetchError;
  readonly calibreAvailable?: boolean;
  readonly usbAvailable?: boolean;
  readonly sshAvailable?: boolean;
}

interface TestHarness {
  readonly client: Client;
  readonly mcpServer: FolioMcpServer;
  readonly runtime: ManagedRuntime.ManagedRuntime<LibraryService, DatabaseError>;
  readonly uploads: Array<{ remoteFileName: string; remotePath: string }>;
  readonly deletions: Array<{ remotePath: string }>;
  readonly conversions: Array<{ inputPath: string; outputPath: string }>;
  readonly cleanup: () => Promise<void>;
}

const activeCleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    if (fn !== undefined) {
      await fn();
    }
  }
});

async function createTestHarness(
  options: TestHarnessOptions = {},
): Promise<TestHarness> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-mcp-test-"));
  const booksDir = path.join(tmpDir, "books");
  const coversDir = path.join(tmpDir, "covers");
  const db = new Database(":memory:");

  const uploads: Array<{ remoteFileName: string; remotePath: string }> = [];
  const deletions: Array<{ remotePath: string }> = [];
  const conversions: Array<{ inputPath: string; outputPath: string }> = [];

  const usbAvailable = options.usbAvailable ?? true;
  const sshAvailable = options.sshAvailable ?? false;
  const calibreAvailable = options.calibreAvailable ?? true;

  const metadataLayer = Layer.succeed(MetadataFetcher, {
    searchOnlineMetadata: () => {
      if (options.failMetadataWith !== undefined) {
        return Effect.fail(options.failMetadataWith);
      }
      return Effect.succeed(options.metadataCandidates ?? []);
    },
    downloadCover: () =>
      Effect.succeed({
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        ext: ".jpg",
      }),
  });

  const calibreLayer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.succeed(calibreAvailable),
    convert: (inputPath, outputPath) => {
      if (!calibreAvailable) {
        return Effect.fail(
          new CalibreMissingError({
            message: "Calibre ebook-convert is not installed",
            searchedPaths: ["/opt/homebrew/bin/ebook-convert"],
          }),
        );
      }
      conversions.push({ inputPath, outputPath });
      return Effect.tryPromise({
        try: async () => {
          await fsp.writeFile(outputPath, new Uint8Array([0x41, 0x5a, 0x57, 0x33]));
        },
        catch: () =>
          new CalibreMissingError({
            message: "Failed to write converted AZW3 fixture",
          }),
      });
    },
  });

  const kindleService: KindleTransportShape = {
    probe: (profile: DeviceProfile) => {
      const activeTransport: ActiveTransport | null =
        profile.transport === "usb"
          ? usbAvailable
            ? "usb"
            : null
          : profile.transport === "ssh"
            ? sshAvailable
              ? "ssh"
              : null
            : usbAvailable
              ? "usb"
              : sshAvailable
                ? "ssh"
                : null;
      return Effect.succeed({
        connected: activeTransport !== null,
        activeTransport,
        usbAvailable,
        sshAvailable,
        deviceName: profile.name,
        syncedCount: 0,
        calibreAvailable,
        message:
          activeTransport !== null
            ? `Connected over ${activeTransport}`
            : "No Kindle transport reachable",
      });
    },
    uploadFile: (_profile, _localPath, remoteFileName) => {
      const remotePath = `/Volumes/Kindle/documents/${remoteFileName}`;
      uploads.push({ remoteFileName, remotePath });
      const result: UploadResult = {
        transport: "usb",
        remotePath,
      };
      return Effect.succeed(result);
    },
    deleteFile: (_profile, remotePath) => {
      deletions.push({ remotePath });
      return Effect.void;
    },
    readClippings: () => Effect.succeed(""),
  };

  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({ booksDir, coversDir });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: tmpDir,
    version: "0.1.0-test",
    defaultDeviceProfile: DEFAULT_DEVICE_PROFILE,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        repoLayer,
        storageLayer,
        EpubExtractorLive,
        metadataLayer,
        calibreLayer,
        CalibreImporterLive.pipe(
          Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
        ),
        Layer.succeed(KindleTransport, kindleService),
      ),
    ),
  );

  const runtime = ManagedRuntime.make(serviceLayer);
  const mcpServer = createFolioMcpServer(serviceLayer, {
    version: "0.1.0-test",
  });

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: "folio-mcp-test-client",
    version: "1.0.0",
  });

  await Promise.all([
    mcpServer.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  const cleanup = async (): Promise<void> => {
    await client.close().catch(() => undefined);
    await mcpServer.close().catch(() => undefined);
    await runtime.dispose().catch(() => undefined);
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  activeCleanups.push(cleanup);

  return {
    client,
    mcpServer,
    runtime,
    uploads,
    deletions,
    conversions,
    cleanup,
  };
}

function getResultFields(result: unknown): {
  readonly isError: boolean | undefined;
  readonly content: unknown;
  readonly structuredContent: unknown;
} {
  if (typeof result !== "object" || result === null) {
    throw new Error("Expected MCP tool result object");
  }
  const isError =
    "isError" in result && typeof result.isError === "boolean"
      ? result.isError
      : undefined;
  const content = "content" in result ? result.content : undefined;
  const structuredContent =
    "structuredContent" in result ? result.structuredContent : undefined;
  return { isError, content, structuredContent };
}

function getFirstTextContent(content: unknown): string {
  if (!Array.isArray(content)) {
    throw new Error("Expected MCP tool result content array");
  }
  const first = content[0];
  if (
    typeof first !== "object" ||
    first === null ||
    !("type" in first) ||
    first.type !== "text" ||
    !("text" in first) ||
    typeof first.text !== "string"
  ) {
    throw new Error("Expected first MCP tool content block to be text");
  }
  return first.text;
}

function parseToolJson<A, I>(
  result: unknown,
  schema: Schema.Schema<A, I>,
): A {
  const fields = getResultFields(result);
  expect(fields.isError).not.toBe(true);
  const raw: unknown = JSON.parse(getFirstTextContent(fields.content));
  const decoded = Schema.decodeUnknownSync(schema)(raw);
  if (fields.structuredContent !== undefined) {
    expect(Schema.decodeUnknownSync(schema)(fields.structuredContent)).toEqual(
      decoded,
    );
  }
  return decoded;
}

function parseToolError(result: unknown): ErrorResponse {
  const fields = getResultFields(result);
  expect(fields.isError).toBe(true);
  const raw: unknown = JSON.parse(getFirstTextContent(fields.content));
  return Schema.decodeUnknownSync(ErrorResponse)(raw);
}

describe("Folio MCP Server", () => {
  test("listTools advertises all 10 Folio tools with valid object schemas", async () => {
    const { client } = await createTestHarness();
    const { tools } = await client.listTools();

    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "folio_device_status",
      "folio_get_book",
      "folio_get_facets",
      "folio_list_books",
      "folio_list_collections",
      "folio_list_highlights",
      "folio_manage_collection",
      "folio_search_metadata",
      "folio_sync_book",
      "folio_update_book",
    ]);

    for (const tool of tools) {
      expect(tool.description).toBeDefined();
      expect(tool.description?.length).toBeGreaterThan(10);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  test("folio_list_books, folio_get_book, and folio_get_facets support FTS5 search, filters, and counts", async () => {
    const { client, runtime } = await createTestHarness();

    const dune = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Dune",
          authors: ["Frank Herbert"],
          series: "Dune Chronicles",
          seriesIndex: 1,
          isbn: "9780441172719",
          rating: 5,
          readingStatus: "finished",
          tags: ["sci-fi", "classic"],
        }),
      ),
    );
    await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Piranesi",
          authors: ["Susanna Clarke"],
          rating: 4,
          readingStatus: "reading",
          tags: ["fantasy"],
        }),
      ),
    );

    const searchResult = await client.callTool({
      name: "folio_list_books",
      arguments: { search: "Herbert" },
    });
    const searched = parseToolJson(searchResult, McpListBooksOutput);
    expect(searched.count).toBe(1);
    expect(searched.books[0]?.title).toBe("Dune");

    const filteredResult = await client.callTool({
      name: "folio_list_books",
      arguments: { status: "reading", tag: "fantasy" },
    });
    const filtered = parseToolJson(filteredResult, McpListBooksOutput);
    expect(filtered.count).toBe(1);
    expect(filtered.books[0]?.title).toBe("Piranesi");

    const getResult = await client.callTool({
      name: "folio_get_book",
      arguments: { bookId: dune.id },
    });
    const fetched = parseToolJson(getResult, Book);
    expect(fetched.id).toBe(dune.id);
    expect(fetched.isbn).toBe("9780441172719");

    const facetsResult = await client.callTool({
      name: "folio_get_facets",
      arguments: {},
    });
    const facets = parseToolJson(facetsResult, LibraryFacets);
    expect(facets.totalBooks).toBe(2);
    expect(facets.finishedCount).toBe(1);
    expect(facets.readingCount).toBe(1);
    expect(facets.unreadCount).toBe(0);
    expect(facets.tags.map((t) => t.name).sort()).toEqual([
      "classic",
      "fantasy",
      "sci-fi",
    ]);
  });

  test("folio_update_book updates metadata, Reading Status, rating, and Tags", async () => {
    const { client, runtime } = await createTestHarness();

    const book = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "The Left Hand of Darkness",
          authors: ["Ursula K. Le Guin"],
          readingStatus: "unread",
          tags: ["tbr", "sci-fi"],
        }),
      ),
    );

    const updateResult = await client.callTool({
      name: "folio_update_book",
      arguments: {
        bookId: book.id,
        series: "Hainish Cycle",
        seriesIndex: 4,
        rating: 5,
        readingStatus: "finished",
        addTags: ["hugo-winner"],
        removeTags: ["tbr"],
      },
    });
    const updated = parseToolJson(updateResult, Book);
    expect(updated.series).toBe("Hainish Cycle");
    expect(updated.seriesIndex).toBe(4);
    expect(updated.rating).toBe(5);
    expect(updated.readingStatus).toBe("finished");
    expect(updated.tags).toEqual(["hugo-winner", "sci-fi"]);
  });

  test("folio_manage_collection and folio_list_collections cover full Collection lifecycle", async () => {
    const { client, runtime } = await createTestHarness();

    const bookA = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({ title: "Book A", readingStatus: "unread" }),
      ),
    );
    const bookB = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({ title: "Book B", readingStatus: "unread" }),
      ),
    );

    const created = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "create",
          name: "Weekend Queue",
          symbolName: "bookmark",
        },
      }),
      Collection,
    );
    expect(created.name).toBe("Weekend Queue");
    expect(created.symbolName).toBe("bookmark");

    const renamed = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "rename",
          collectionId: created.id,
          name: "Top Reads",
          symbolName: "star",
        },
      }),
      Collection,
    );
    expect(renamed.name).toBe("Top Reads");
    expect(renamed.symbolName).toBe("star");

    const added = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "add_books",
          collectionId: created.id,
          bookIds: [bookA.id, bookB.id],
        },
      }),
      Collection,
    );
    expect(added.bookIds).toEqual([bookA.id, bookB.id]);

    const reordered = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "reorder_books",
          collectionId: created.id,
          bookIds: [bookB.id, bookA.id],
        },
      }),
      Collection,
    );
    expect(reordered.bookIds).toEqual([bookB.id, bookA.id]);

    const removed = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "remove_books",
          collectionId: created.id,
          bookIds: [bookA.id],
        },
      }),
      Collection,
    );
    expect(removed.bookIds).toEqual([bookB.id]);

    const listed = parseToolJson(
      await client.callTool({
        name: "folio_list_collections",
        arguments: {},
      }),
      McpListCollectionsOutput,
    );
    expect(listed.count).toBe(1);
    expect(listed.collections[0]?.id).toBe(created.id);

    const deleted = parseToolJson(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: {
          action: "delete",
          collectionId: created.id,
        },
      }),
      Collection,
    );
    expect(deleted.id).toBe(created.id);

    const afterDelete = parseToolJson(
      await client.callTool({
        name: "folio_list_collections",
        arguments: {},
      }),
      McpListCollectionsOutput,
    );
    expect(afterDelete.count).toBe(0);
  });

  test("folio_search_metadata queries MetadataFetcher and surfaces provider errors cleanly", async () => {
    const candidate: MetadataCandidate = {
      source: "openlibrary",
      title: "Hyperion",
      authors: ["Dan Simmons"],
      publisher: "Doubleday",
      publishedDate: "1989",
      isbn: "9780553283686",
      tags: ["sci-fi"],
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
    };

    const { client } = await createTestHarness({
      metadataCandidates: [candidate],
    });

    const result = parseToolJson(
      await client.callTool({
        name: "folio_search_metadata",
        arguments: { title: "Hyperion", author: "Dan Simmons", limit: 5 },
      }),
      McpSearchMetadataOutput,
    );
    expect(result.count).toBe(1);
    expect(result.candidates[0]?.title).toBe("Hyperion");
    expect(result.candidates[0]?.source).toBe("openlibrary");

    const failingHarness = await createTestHarness({
      failMetadataWith: new MetadataFetchError({
        message: "Upstream timeout",
        provider: "openlibrary",
      }),
    });
    const error = parseToolError(
      await failingHarness.client.callTool({
        name: "folio_search_metadata",
        arguments: { title: "Hyperion" },
      }),
    );
    expect(error.error).toBe("MetadataFetchError");
    expect(error.message).toContain("Upstream timeout");
  });

  test("folio_list_highlights lists and filters imported Kindle Highlights", async () => {
    const { client, runtime } = await createTestHarness();

    const dune = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Dune",
          authors: ["Frank Herbert"],
          readingStatus: "reading",
        }),
      ),
    );

    const clippings = [
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 100-104 | Added on Monday, January 1, 2024 10:00:00 AM",
      "",
      "I must not fear. Fear is the mind-killer.",
      "==========",
      "Unmatched Essay (Unknown Author)",
      "- Your Highlight on Location 12-15 | Added on Tuesday, January 2, 2024 11:00:00 AM",
      "",
      "Systems thinking requires observing feedback loops.",
      "==========",
    ].join("\n");

    await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importClippings({ source: "text", rawText: clippings }),
      ),
    );

    const allHighlights = parseToolJson(
      await client.callTool({
        name: "folio_list_highlights",
        arguments: {},
      }),
      McpListHighlightsOutput,
    );
    expect(allHighlights.count).toBe(2);

    const byBook = parseToolJson(
      await client.callTool({
        name: "folio_list_highlights",
        arguments: { bookId: dune.id },
      }),
      McpListHighlightsOutput,
    );
    expect(byBook.count).toBe(1);
    expect(byBook.highlights[0]?.content).toContain("mind-killer");

    const bySearch = parseToolJson(
      await client.callTool({
        name: "folio_list_highlights",
        arguments: { search: "feedback loops" },
      }),
      McpListHighlightsOutput,
    );
    expect(bySearch.count).toBe(1);
    expect(bySearch.highlights[0]?.bookTitle).toBe("Unmatched Essay");
  });

  test("folio_device_status and folio_sync_book sync and unsync Books on Kindle", async () => {
    const { client, runtime, uploads, deletions, conversions } =
      await createTestHarness({
        usbAvailable: true,
        calibreAvailable: true,
      });

    const initialStatus = parseToolJson(
      await client.callTool({
        name: "folio_device_status",
        arguments: {},
      }),
      SyncStatus,
    );
    expect(initialStatus.connected).toBe(true);
    expect(initialStatus.activeTransport).toBe("usb");
    expect(initialStatus.calibreAvailable).toBe(true);
    expect(initialStatus.syncedCount).toBe(0);

    const imported = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "bytes",
          fileName: "neuromancer.epub",
          bytes: buildMinimalEpub("Neuromancer", "William Gibson"),
        }),
      ),
    );

    const synced = parseToolJson(
      await client.callTool({
        name: "folio_sync_book",
        arguments: { bookId: imported.book.id, action: "sync" },
      }),
      Book,
    );
    expect(synced.syncedToKindle).toBe(true);
    expect(synced.kindleRemotePath).toBe("/Volumes/Kindle/documents/neuromancer.azw3");
    expect(conversions).toHaveLength(1);
    expect(uploads).toHaveLength(1);

    const afterSyncStatus = parseToolJson(
      await client.callTool({
        name: "folio_device_status",
        arguments: {},
      }),
      SyncStatus,
    );
    expect(afterSyncStatus.syncedCount).toBe(1);

    const unsynced = parseToolJson(
      await client.callTool({
        name: "folio_sync_book",
        arguments: { bookId: imported.book.id, action: "unsync" },
      }),
      Book,
    );
    expect(unsynced.syncedToKindle).toBe(false);
    expect(unsynced.kindleRemotePath).toBeNull();
    expect(deletions).toHaveLength(1);

    // Verify CalibreMissingError surfaces cleanly when Calibre is unavailable
    const noCalibre = await createTestHarness({
      usbAvailable: true,
      calibreAvailable: false,
    });
    const epubOnly = await noCalibre.runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "bytes",
          fileName: "snow-crash.epub",
          bytes: buildMinimalEpub("Snow Crash", "Neal Stephenson"),
        }),
      ),
    );
    const calibreErr = parseToolError(
      await noCalibre.client.callTool({
        name: "folio_sync_book",
        arguments: { bookId: epubOnly.book.id },
      }),
    );
    expect(calibreErr.error).toBe("CalibreMissingError");
  });

  test("invalid arguments, missing entities, and unknown tools return clean isError responses", async () => {
    const { client } = await createTestHarness();

    const missingBookErr = parseToolError(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: 9999 },
      }),
    );
    expect(missingBookErr.error).toBe("BookNotFoundError");

    const invalidBookIdErr = parseToolError(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: -5 },
      }),
    );
    expect(invalidBookIdErr.error).toBe("ValidationError");

    const excessFieldErr = parseToolError(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: 1, unexpectedField: true },
      }),
    );
    expect(excessFieldErr.error).toBe("ValidationError");

    const missingCollectionNameErr = parseToolError(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: { action: "create" },
      }),
    );
    expect(missingCollectionNameErr.error).toBe("ValidationError");

    const missingCollectionErr = parseToolError(
      await client.callTool({
        name: "folio_manage_collection",
        arguments: { action: "delete", collectionId: 404 },
      }),
    );
    expect(missingCollectionErr.error).toBe("CollectionNotFoundError");

    const unknownToolErr = parseToolError(
      await client.callTool({
        name: "folio_nonexistent_tool",
        arguments: {},
      }),
    );
    expect(unknownToolErr.error).toBe("UnknownToolError");
  });

  test("stdio entrypoint src/mcp.ts serves MCP over stdio without polluting stdout", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-mcp-stdio-"));
    const daemonDir = path.resolve(import.meta.dir, "..");
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", "src/mcp.ts"],
      cwd: daemonDir,
      env: {
        ...process.env,
        FOLIO_DATA_DIR: tmpDir,
      },
      stderr: "pipe",
    });

    const client = new Client({
      name: "folio-stdio-smoke-client",
      version: "1.0.0",
    });

    activeCleanups.push(async () => {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    await client.connect(transport);

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(10);

    const facets = parseToolJson(
      await client.callTool({
        name: "folio_get_facets",
        arguments: {},
      }),
      LibraryFacets,
    );
    expect(facets.totalBooks).toBe(0);
  });

  test("disposes ManagedRuntime when transport closes", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-mcp-close-"));
    const db = new Database(":memory:");
    let finalizedCount = 0;

    const scopedRepoLayer = Layer.scoped(
      LibraryService,
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            finalizedCount += 1;
          }),
        );
        return yield* LibraryService;
      }),
    ).pipe(
      Layer.provide(
        makeLibraryServiceLayer({
          dataDir: tmpDir,
          version: "0.1.0-test",
          defaultDeviceProfile: DEFAULT_DEVICE_PROFILE,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              makeLibraryRepoFromDatabaseLayer(db),
              makeFileStorageLayer({
                booksDir: path.join(tmpDir, "books"),
                coversDir: path.join(tmpDir, "covers"),
              }),
              EpubExtractorLive,
              Layer.succeed(MetadataFetcher, {
                searchOnlineMetadata: () => Effect.succeed([]),
                downloadCover: () =>
                  Effect.succeed({ bytes: new Uint8Array(), ext: ".jpg" }),
              }),
              Layer.succeed(CalibreConverter, {
                isAvailable: () => Effect.succeed(false),
                convert: () =>
                  Effect.fail(
                    new CalibreMissingError({ message: "not installed" }),
                  ),
              }),
              CalibreImporterLive.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    makeLibraryRepoFromDatabaseLayer(db),
                    makeFileStorageLayer({
                      booksDir: path.join(tmpDir, "books"),
                      coversDir: path.join(tmpDir, "covers"),
                    }),
                  ),
                ),
              ),
              Layer.succeed(KindleTransport, {
                probe: (profile) =>
                  Effect.succeed({
                    connected: false,
                    activeTransport: null,
                    usbAvailable: false,
                    sshAvailable: false,
                    deviceName: profile.name,
                    syncedCount: 0,
                    calibreAvailable: false,
                  }),
                uploadFile: () =>
                  Effect.succeed({ transport: "usb", remotePath: "/tmp/x" }),
                deleteFile: () => Effect.void,
                readClippings: () => Effect.succeed(""),
              }),
            ),
          ),
        ),
      ),
    );

    const mcpServer = createFolioMcpServer(scopedRepoLayer);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "folio-close-test-client",
      version: "1.0.0",
    });

    activeCleanups.push(async () => {
      await client.close().catch(() => undefined);
      await mcpServer.close().catch(() => undefined);
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    await Promise.all([
      mcpServer.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    // Trigger runtime initialization via a tool call
    parseToolJson(
      await client.callTool({ name: "folio_get_facets", arguments: {} }),
      LibraryFacets,
    );
    expect(finalizedCount).toBe(0);

    // Closing the client transport should trigger server.onclose -> dispose()
    await client.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(finalizedCount).toBe(1);

    // Calling close() again must be idempotent
    await mcpServer.close();
    expect(finalizedCount).toBe(1);
  });
});
