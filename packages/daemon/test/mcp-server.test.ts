import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  ErrorCode,
  McpError,
  type ReadResourceResult,
} from "@modelcontextprotocol/sdk/types.js";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import {
  Book,
  CalibreImportPreview,
  CalibreImportResult,
  CalibreMissingError,
  Collection,
  DatabaseError,
  DeviceProfile,
  ErrorResponse,
  ImportBookResponse,
  ImportClippingsResult,
  ImportFolderResult,
  LibraryAuditReport,
  LibraryFacets,
  McpBatchUpdateBooksOutput,
  McpDeleteHighlightOutput,
  McpGetBookTocOutput,
  McpListBooksOutput,
  McpListCollectionsOutput,
  McpListHighlightsOutput,
  McpReadBookChapterOutput,
  McpSearchMetadataOutput,
  MetadataFetchError,
  ReadingProgress,
  SyncStatus,
  type ActiveTransport,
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

function buildMultiChapterEpub(): {
  readonly bytes: Uint8Array;
  readonly longChapterParagraphs: ReadonlyArray<string>;
} {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Agentic Reader</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="ch1" href="chapters/ch1.xhtml" media-type="application/xhtml+xml" />
    <item id="ch2" href="chapters/ch2.xhtml" media-type="application/xhtml+xml" />
    <item id="ch3" href="chapters/ch3.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
    <itemref idref="ch2" />
    <itemref idref="ch3" />
  </spine>
</package>`;

  const navXml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/ops">
  <head><title>Table of Contents</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="chapters/ch1.xhtml#intro">Chapter 1: Entities &amp; Safety</a></li>
        <li><a href="chapters/ch2.xhtml#sec1">Chapter 2: Long Paginated Chapter</a></li>
        <li><a href="chapters/ch3.xhtml">Chapter 3: Epilogue</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const ch1Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>Chapter 1 &amp; Prologue</title>
    <style>body { color: crimson; }</style>
    <script>window.headInjected = true;</script>
  </head>
  <body>
    <!-- Secret editorial comment that should never appear -->
    <h1 id="intro">Chapter 1: Beginning</h1>
    <p>Hello &lt;world&gt; &amp; &quot;friends&quot; &#39;here&#39; &apos;now&apos;!</p>
    <p>Literal entity test: &amp;lt;tag&amp;gt; and &amp;#60;stay-escaped&amp;#62;.</p>
    <script type="text/javascript">alert("body-script-secret");</script>
    <style>.hidden { display: none; }</style>
    <blockquote>Line one<br/>Line two&nbsp;&#x2014;&nbsp;end.</blockquote>
  </body>
</html>`;

  const longChapterParagraphs = Array.from(
    { length: 20 },
    (_, i) =>
      `Paragraph ${String(i + 1).padStart(2, "0")}: The analytical engine weaves algebraic patterns just as the Jacquard loom weaves flowers and leaves.`,
  );
  const ch2Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Long Chapter</title></head>
  <body>
    <h1 id="sec1">Long Chapter</h1>
    ${longChapterParagraphs.map((p) => `<p>${p}</p>`).join("\n    ")}
  </body>
</html>`;

  const ch3Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head></head>
  <body>
    <p>Finis.</p>
  </body>
</html>`;

  return {
    bytes: zipSync({
      mimetype: strToU8("application/epub+zip"),
      "META-INF/container.xml": strToU8(containerXml),
      "OEBPS/content.opf": strToU8(opfXml),
      "OEBPS/nav.xhtml": strToU8(navXml),
      "OEBPS/chapters/ch1.xhtml": strToU8(ch1Xhtml),
      "OEBPS/chapters/ch2.xhtml": strToU8(ch2Xhtml),
      "OEBPS/chapters/ch3.xhtml": strToU8(ch3Xhtml),
    }),
    longChapterParagraphs,
  };
}

interface TestHarnessOptions {
  readonly metadataCandidates?: ReadonlyArray<MetadataCandidate>;
  readonly failMetadataWith?: MetadataFetchError;
  readonly calibreAvailable?: boolean;
  readonly usbAvailable?: boolean;
  readonly sshAvailable?: boolean;
  readonly deviceClippings?: string;
}

interface TestHarness {
  readonly client: Client;
  readonly mcpServer: FolioMcpServer;
  readonly runtime: ManagedRuntime.ManagedRuntime<LibraryService, DatabaseError>;
  readonly tmpDir: string;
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
    readClippings: () => Effect.succeed(options.deviceClippings ?? ""),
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
    tmpDir,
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

function parseResourceJson<A, I>(
  result: ReadResourceResult,
  expectedUri: string,
  schema: Schema.Schema<A, I>,
): A {
  expect(result.contents).toHaveLength(1);
  const first = result.contents[0];
  if (first === undefined || !("text" in first) || typeof first.text !== "string") {
    throw new Error("Expected MCP resource result with text content");
  }
  expect(first.uri).toBe(expectedUri);
  expect(first.mimeType).toBe("application/json");
  const raw: unknown = JSON.parse(first.text);
  return Schema.decodeUnknownSync(schema)(raw);
}

async function expectMcpError(
  promise: Promise<unknown>,
  expectedCode: ErrorCode,
  messageSubstring: string,
): Promise<void> {
  let caught: unknown = undefined;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(McpError);
  if (caught instanceof McpError) {
    expect(caught.code).toBe(expectedCode);
    expect(caught.message).toContain(messageSubstring);
  }
}

describe("Folio MCP Server", () => {
  test("listTools advertises all 26 Folio tools with valid object schemas and annotations", async () => {
    const { client } = await createTestHarness();
    const { tools } = await client.listTools();

    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "folio_apply_metadata",
      "folio_audit_library",
      "folio_batch_update_books",
      "folio_create_book",
      "folio_delete_book",
      "folio_delete_highlight",
      "folio_device_status",
      "folio_get_book",
      "folio_get_book_toc",
      "folio_get_device_profile",
      "folio_get_facets",
      "folio_import_book",
      "folio_import_calibre",
      "folio_import_clippings",
      "folio_import_folder",
      "folio_list_books",
      "folio_list_collections",
      "folio_list_highlights",
      "folio_manage_collection",
      "folio_preview_calibre_import",
      "folio_read_book_chapter",
      "folio_search_metadata",
      "folio_sync_book",
      "folio_update_book",
      "folio_update_device_profile",
      "folio_update_reading_progress",
    ]);

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("folio_delete_book")?.annotations?.destructiveHint).toBe(
      true,
    );
    expect(
      byName.get("folio_delete_highlight")?.annotations?.destructiveHint,
    ).toBe(true);
    expect(
      byName.get("folio_preview_calibre_import")?.annotations?.readOnlyHint,
    ).toBe(true);
    expect(
      byName.get("folio_get_device_profile")?.annotations?.readOnlyHint,
    ).toBe(true);
    expect(
      byName.get("folio_get_book_toc")?.annotations?.readOnlyHint,
    ).toBe(true);
    expect(
      byName.get("folio_get_book_toc")?.annotations?.idempotentHint,
    ).toBe(true);
    expect(
      byName.get("folio_get_book_toc")?.annotations?.openWorldHint,
    ).toBe(false);
    expect(
      byName.get("folio_read_book_chapter")?.annotations?.readOnlyHint,
    ).toBe(true);
    expect(
      byName.get("folio_read_book_chapter")?.annotations?.idempotentHint,
    ).toBe(true);
    expect(
      byName.get("folio_read_book_chapter")?.annotations?.openWorldHint,
    ).toBe(false);
    expect(
      byName.get("folio_apply_metadata")?.annotations?.openWorldHint,
    ).toBe(true);
    expect(byName.get("folio_audit_library")?.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("folio_batch_update_books")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });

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

  test("folio_import_book imports local EPUB with tags/collections and deduplicates by SHA-256", async () => {
    const { client, runtime, tmpDir } = await createTestHarness();

    const col = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createCollection({ name: "Inbox", symbolName: "tray" }),
      ),
    );

    const epubPath = path.join(tmpDir, "dune-import.epub");
    fs.writeFileSync(epubPath, buildMinimalEpub("Dune", "Frank Herbert"));

    const first = parseToolJson(
      await client.callTool({
        name: "folio_import_book",
        arguments: {
          filePath: epubPath,
          tags: ["sci-fi", "desert"],
          collectionIds: [col.id],
        },
      }),
      ImportBookResponse,
    );
    expect(first.deduplicated).toBe(false);
    expect(first.book.title).toBe("Dune");
    expect(first.book.authors).toEqual(["Frank Herbert"]);
    expect(first.book.tags).toEqual(["desert", "sci-fi"]);
    expect(first.book.collectionIds).toEqual([col.id]);
    expect(first.book.formats).toHaveLength(1);

    const second = parseToolJson(
      await client.callTool({
        name: "folio_import_book",
        arguments: { filePath: epubPath },
      }),
      ImportBookResponse,
    );
    expect(second.deduplicated).toBe(true);
    expect(second.book.id).toBe(first.book.id);

    const missingErr = parseToolError(
      await client.callTool({
        name: "folio_import_book",
        arguments: { filePath: path.join(tmpDir, "missing.epub") },
      }),
    );
    expect(missingErr.error).toBe("StorageError");
  });

  test("folio_import_folder supports dryRun, recursive scanning, symlink containment, and SHA-256 dedup", async () => {
    const { client, tmpDir } = await createTestHarness();

    const scanDir = path.join(tmpDir, "ebooks");
    const subDir = path.join(scanDir, "nested");
    const outsideDir = path.join(tmpDir, "outside");
    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const epub1 = path.join(scanDir, "hyperion.epub");
    const pdf1 = path.join(scanDir, "manual.pdf");
    const emptyEpub = path.join(scanDir, "empty.epub");
    const ignoredTxt = path.join(scanDir, "readme.txt");
    const nestedEpub = path.join(subDir, "foundation.epub");
    const outsideEpub = path.join(outsideDir, "secret.epub");

    fs.writeFileSync(epub1, buildMinimalEpub("Hyperion", "Dan Simmons"));
    fs.writeFileSync(pdf1, new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    fs.writeFileSync(emptyEpub, new Uint8Array());
    fs.writeFileSync(ignoredTxt, "not an ebook");
    fs.writeFileSync(
      nestedEpub,
      buildMinimalEpub("Foundation", "Isaac Asimov"),
    );
    fs.writeFileSync(
      outsideEpub,
      buildMinimalEpub("Outside Secret", "Escaped Author"),
    );
    fs.symlinkSync(outsideEpub, path.join(scanDir, "escape.epub"));

    // Non-recursive dryRun makes zero mutations
    const dryTop = parseToolJson(
      await client.callTool({
        name: "folio_import_folder",
        arguments: { dirPath: scanDir, dryRun: true, recursive: false },
      }),
      ImportFolderResult,
    );
    expect(dryTop.dryRun).toBe(true);
    expect(dryTop.scanned).toBe(3);
    expect(dryTop.imported).toBe(2);
    expect(dryTop.skippedDuplicates).toBe(0);
    expect(dryTop.failed).toBe(1);
    expect(
      dryTop.files.filter((f) => f.status === "would_import"),
    ).toHaveLength(2);
    expect(dryTop.files.find((f) => f.status === "failed")?.filePath).toBe(
      emptyEpub,
    );

    const facetsAfterDry = parseToolJson(
      await client.callTool({ name: "folio_get_facets", arguments: {} }),
      LibraryFacets,
    );
    expect(facetsAfterDry.totalBooks).toBe(0);

    // Recursive actual import ingests all 3 valid ebooks and skips empty + escaping symlink
    const imported = parseToolJson(
      await client.callTool({
        name: "folio_import_folder",
        arguments: {
          dirPath: scanDir,
          recursive: true,
          dryRun: false,
          tags: ["batch-import"],
        },
      }),
      ImportFolderResult,
    );
    expect(imported.dryRun).toBe(false);
    expect(imported.scanned).toBe(4);
    expect(imported.imported).toBe(3);
    expect(imported.skippedDuplicates).toBe(0);
    expect(imported.failed).toBe(1);

    const books = parseToolJson(
      await client.callTool({
        name: "folio_list_books",
        arguments: { tag: "batch-import" },
      }),
      McpListBooksOutput,
    );
    expect(books.count).toBe(3);

    // Subsequent dryRun & live run detect all 3 as duplicates
    const secondDry = parseToolJson(
      await client.callTool({
        name: "folio_import_folder",
        arguments: { dirPath: scanDir, recursive: true, dryRun: true },
      }),
      ImportFolderResult,
    );
    expect(secondDry.imported).toBe(0);
    expect(secondDry.skippedDuplicates).toBe(3);
    expect(secondDry.failed).toBe(1);

    const secondLive = parseToolJson(
      await client.callTool({
        name: "folio_import_folder",
        arguments: { dirPath: scanDir, recursive: true, dryRun: false },
      }),
      ImportFolderResult,
    );
    expect(secondLive.imported).toBe(0);
    expect(secondLive.skippedDuplicates).toBe(3);
    expect(secondLive.failed).toBe(1);

    // Missing directory returns ValidationError
    const missingDirErr = parseToolError(
      await client.callTool({
        name: "folio_import_folder",
        arguments: { dirPath: path.join(tmpDir, "does-not-exist") },
      }),
    );
    expect(missingDirErr.error).toBe("ValidationError");

    // File path instead of directory returns ValidationError
    const fileAsDirErr = parseToolError(
      await client.callTool({
        name: "folio_import_folder",
        arguments: { dirPath: epub1 },
      }),
    );
    expect(fileAsDirErr.error).toBe("ValidationError");
  });

  test("folio_create_book and folio_delete_book create and permanently delete Books", async () => {
    const { client } = await createTestHarness();

    const created = parseToolJson(
      await client.callTool({
        name: "folio_create_book",
        arguments: {
          title: "The Dispossessed",
          authors: ["Ursula K. Le Guin"],
          series: "Hainish Cycle",
          seriesIndex: 1,
          tags: ["sci-fi", "anarchism"],
        },
      }),
      Book,
    );
    expect(created.title).toBe("The Dispossessed");
    expect(created.readingStatus).toBe("unread");
    expect(created.tags).toEqual(["anarchism", "sci-fi"]);

    const deleted = parseToolJson(
      await client.callTool({
        name: "folio_delete_book",
        arguments: { bookId: created.id },
      }),
      Book,
    );
    expect(deleted.id).toBe(created.id);

    const getAfterDelete = parseToolError(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: created.id },
      }),
    );
    expect(getAfterDelete.error).toBe("BookNotFoundError");

    const deleteMissing = parseToolError(
      await client.callTool({
        name: "folio_delete_book",
        arguments: { bookId: 99999 },
      }),
    );
    expect(deleteMissing.error).toBe("BookNotFoundError");
  });

  test("folio_apply_metadata updates Book metadata fields and downloads Cover", async () => {
    const { client } = await createTestHarness();

    const book = parseToolJson(
      await client.callTool({
        name: "folio_create_book",
        arguments: { title: "Untitled Draft" },
      }),
      Book,
    );

    const enriched = parseToolJson(
      await client.callTool({
        name: "folio_apply_metadata",
        arguments: {
          bookId: book.id,
          title: "Solaris",
          authors: ["Stanislaw Lem"],
          publisher: "Harcourt",
          publishedDate: "1961",
          isbn: "9780156027601",
          description: "First contact with an oceanic intelligence.",
          tags: ["sci-fi", "classic"],
          coverUrl: "https://example.org/solaris.jpg",
        },
      }),
      Book,
    );
    expect(enriched.title).toBe("Solaris");
    expect(enriched.authors).toEqual(["Stanislaw Lem"]);
    expect(enriched.isbn).toBe("9780156027601");
    expect(enriched.hasCover).toBe(true);
    expect(enriched.coverPath).not.toBeNull();
    if (enriched.coverPath !== null) {
      expect(fs.existsSync(enriched.coverPath)).toBe(true);
    }

    const missingErr = parseToolError(
      await client.callTool({
        name: "folio_apply_metadata",
        arguments: { bookId: 40404, title: "Nope" },
      }),
    );
    expect(missingErr.error).toBe("BookNotFoundError");
  });

  test("folio_preview_calibre_import and folio_import_calibre inspect and import Calibre libraries", async () => {
    const { client, tmpDir } = await createTestHarness();

    const calibreDir = path.join(tmpDir, "calibre-lib");
    const bookRelDir = path.join("Frank Herbert", "Dune (1)");
    fs.mkdirSync(path.join(calibreDir, bookRelDir), { recursive: true });
    fs.writeFileSync(
      path.join(calibreDir, bookRelDir, "Dune - Frank Herbert.epub"),
      buildMinimalEpub("Dune", "Frank Herbert"),
    );

    const calibreDb = new Database(path.join(calibreDir, "metadata.db"));
    calibreDb.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        pubdate TIMESTAMP DEFAULT '0101-01-01 00:00:00+00:00',
        series_index REAL NOT NULL DEFAULT 1.0,
        isbn TEXT DEFAULT '',
        path TEXT NOT NULL DEFAULT '',
        has_cover INTEGER DEFAULT 0
      );
      CREATE TABLE authors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, author INTEGER NOT NULL);
      CREATE TABLE data (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, format TEXT NOT NULL, name TEXT NOT NULL);
      CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE books_tags_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, tag INTEGER NOT NULL);
      CREATE TABLE series (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE books_series_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, series INTEGER NOT NULL);
      CREATE TABLE publishers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE books_publishers_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, publisher INTEGER NOT NULL);
      CREATE TABLE ratings (id INTEGER PRIMARY KEY AUTOINCREMENT, rating INTEGER);
      CREATE TABLE books_ratings_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, rating INTEGER NOT NULL);
      CREATE TABLE comments (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL UNIQUE, text TEXT NOT NULL);
      CREATE TABLE identifiers (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, type TEXT NOT NULL, val TEXT NOT NULL);
      CREATE TABLE languages (id INTEGER PRIMARY KEY AUTOINCREMENT, lang_code TEXT NOT NULL UNIQUE);
      CREATE TABLE books_languages_link (id INTEGER PRIMARY KEY AUTOINCREMENT, book INTEGER NOT NULL, lang_code INTEGER NOT NULL);

      INSERT INTO books (id, title, pubdate, series_index, isbn, path, has_cover)
        VALUES (1, 'Dune', '1965-08-01 00:00:00+00:00', 1.0, '9780441172719', '${bookRelDir}', 0);
      INSERT INTO authors (id, name) VALUES (1, 'Frank Herbert');
      INSERT INTO books_authors_link (book, author) VALUES (1, 1);
      INSERT INTO data (book, format, name) VALUES (1, 'EPUB', 'Dune - Frank Herbert');
      INSERT INTO tags (id, name) VALUES (1, 'Sci-Fi');
      INSERT INTO books_tags_link (book, tag) VALUES (1, 1);
      INSERT INTO series (id, name) VALUES (1, 'Dune Chronicles');
      INSERT INTO books_series_link (book, series) VALUES (1, 1);
    `);
    calibreDb.close();

    const preview = parseToolJson(
      await client.callTool({
        name: "folio_preview_calibre_import",
        arguments: { calibreDir },
      }),
      CalibreImportPreview,
    );
    expect(preview.totalBooks).toBe(1);
    expect(preview.totalFormats).toBe(1);
    expect(preview.duplicateFormats).toBe(0);
    expect(preview.newBooks).toBe(1);
    expect(preview.sampleTitles).toEqual(["Dune"]);

    const imported = parseToolJson(
      await client.callTool({
        name: "folio_import_calibre",
        arguments: { calibreDir },
      }),
      CalibreImportResult,
    );
    expect(imported.imported).toBe(1);
    expect(imported.skippedDuplicates).toBe(0);
    expect(imported.failed).toBe(0);

    const previewAfter = parseToolJson(
      await client.callTool({
        name: "folio_preview_calibre_import",
        arguments: { calibreDir },
      }),
      CalibreImportPreview,
    );
    expect(previewAfter.duplicateFormats).toBe(1);
    expect(previewAfter.newBooks).toBe(0);

    const missingCalibreErr = parseToolError(
      await client.callTool({
        name: "folio_preview_calibre_import",
        arguments: { calibreDir: path.join(tmpDir, "missing-calibre") },
      }),
    );
    expect(missingCalibreErr.error).toBe("ValidationError");
  });

  test("folio_import_clippings (text & device) and folio_delete_highlight manage Highlights", async () => {
    const deviceClippings = [
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 200-205 | Added on Wednesday, January 3, 2024 12:00:00 PM",
      "",
      "The spice must flow.",
      "==========",
    ].join("\n");

    const { client } = await createTestHarness({ deviceClippings });

    await client.callTool({
      name: "folio_create_book",
      arguments: { title: "Dune", authors: ["Frank Herbert"] },
    });

    const textClippings = [
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 100-104 | Added on Monday, January 1, 2024 10:00:00 AM",
      "",
      "I must not fear. Fear is the mind-killer.",
      "==========",
    ].join("\n");

    const textResult = parseToolJson(
      await client.callTool({
        name: "folio_import_clippings",
        arguments: { source: "text", rawText: textClippings },
      }),
      ImportClippingsResult,
    );
    expect(textResult).toEqual({ inserted: 1, total: 1, linked: 1 });

    const deviceResult = parseToolJson(
      await client.callTool({
        name: "folio_import_clippings",
        arguments: { source: "device" },
      }),
      ImportClippingsResult,
    );
    expect(deviceResult).toEqual({ inserted: 1, total: 1, linked: 1 });

    const listed = parseToolJson(
      await client.callTool({ name: "folio_list_highlights", arguments: {} }),
      McpListHighlightsOutput,
    );
    expect(listed.count).toBe(2);

    const targetId = listed.highlights[0]?.id;
    expect(targetId).toBeDefined();
    if (targetId !== undefined) {
      const deleted = parseToolJson(
        await client.callTool({
          name: "folio_delete_highlight",
          arguments: { highlightId: targetId },
        }),
        McpDeleteHighlightOutput,
      );
      expect(deleted).toEqual({ deleted: true, highlightId: targetId });

      const deleteAgainErr = parseToolError(
        await client.callTool({
          name: "folio_delete_highlight",
          arguments: { highlightId: targetId },
        }),
      );
      expect(deleteAgainErr.error).toBe("HighlightNotFoundError");
    }

    const emptyTextErr = parseToolError(
      await client.callTool({
        name: "folio_import_clippings",
        arguments: { source: "text", rawText: "   " },
      }),
    );
    expect(emptyTextErr.error).toBe("ValidationError");
  });

  test("folio_get_device_profile and folio_update_device_profile read and persist DeviceProfile", async () => {
    const { client } = await createTestHarness();

    const initial = parseToolJson(
      await client.callTool({
        name: "folio_get_device_profile",
        arguments: {},
      }),
      DeviceProfile,
    );
    expect(initial.transport).toBe(DEFAULT_DEVICE_PROFILE.transport);

    const updated = parseToolJson(
      await client.callTool({
        name: "folio_update_device_profile",
        arguments: {
          name: "Travel E-Reader",
          transport: "ssh",
          readerMode: "koreader",
          sshHost: "192.0.2.42",
          sshPort: 2222,
          sshUser: "root",
          remoteRoot: "/mnt/us/books",
        },
      }),
      DeviceProfile,
    );
    expect(updated.name).toBe("Travel E-Reader");
    expect(updated.transport).toBe("ssh");
    expect(updated.readerMode).toBe("koreader");
    expect(updated.sshHost).toBe("192.0.2.42");
    expect(updated.sshPort).toBe(2222);

    const persisted = parseToolJson(
      await client.callTool({
        name: "folio_get_device_profile",
        arguments: {},
      }),
      DeviceProfile,
    );
    expect(persisted.name).toBe("Travel E-Reader");
    expect(persisted.sshHost).toBe("192.0.2.42");

    const invalidPortErr = parseToolError(
      await client.callTool({
        name: "folio_update_device_profile",
        arguments: { sshPort: 99999 },
      }),
    );
    expect(invalidPortErr.error).toBe("ValidationError");
  });

  test("folio_update_reading_progress saves ReadingProgress and transitions unread to reading", async () => {
    const { client } = await createTestHarness();

    const book = parseToolJson(
      await client.callTool({
        name: "folio_create_book",
        arguments: { title: "Piranesi", readingStatus: "unread" },
      }),
      Book,
    );
    expect(book.readingStatus).toBe("unread");

    const progress = parseToolJson(
      await client.callTool({
        name: "folio_update_reading_progress",
        arguments: {
          bookId: book.id,
          format: "epub",
          locator: "OEBPS/ch2.xhtml#0.42",
          percent: 37.5,
        },
      }),
      ReadingProgress,
    );
    expect(progress.bookId).toBe(book.id);
    expect(progress.format).toBe("epub");
    expect(progress.locator).toBe("OEBPS/ch2.xhtml#0.42");
    expect(progress.percent).toBe(37.5);

    const reloaded = parseToolJson(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: book.id },
      }),
      Book,
    );
    expect(reloaded.readingStatus).toBe("reading");
    expect(reloaded.readingProgress?.percent).toBe(37.5);

    const missingBookErr = parseToolError(
      await client.callTool({
        name: "folio_update_reading_progress",
        arguments: {
          bookId: 99999,
          format: "epub",
          locator: "ch1",
          percent: 10,
        },
      }),
    );
    expect(missingBookErr.error).toBe("BookNotFoundError");

    const invalidPercentErr = parseToolError(
      await client.callTool({
        name: "folio_update_reading_progress",
        arguments: {
          bookId: book.id,
          format: "epub",
          locator: "ch1",
          percent: 150,
        },
      }),
    );
    expect(invalidPercentErr.error).toBe("ValidationError");
  });

  test("folio_audit_library reports missing covers, descriptions, ISBNs, tags, unsynced reading books, and unlinked highlights", async () => {
    const { client, runtime, tmpDir } = await createTestHarness({
      usbAvailable: true,
      calibreAvailable: true,
    });

    const duneCoverPath = path.join(tmpDir, "dune-cover.jpg");
    const piranesiCoverPath = path.join(tmpDir, "piranesi-cover.jpg");
    await fsp.writeFile(duneCoverPath, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    await fsp.writeFile(
      piranesiCoverPath,
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    );

    // 1. Complete, synced reading book (should not appear in any diagnostic list)
    const importedSynced = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "bytes",
          fileName: "dune.epub",
          bytes: buildMinimalEpub("Dune", "Frank Herbert"),
        }),
      ),
    );
    const completeBook = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.updateBook(importedSynced.book.id, {
          description: "Desert planet politics and ecology.",
          isbn: "9780441172719",
          coverPath: duneCoverPath,
          tags: ["sci-fi"],
          readingStatus: "reading",
        }),
      ),
    );
    await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.syncBookToKindle(completeBook.id),
      ),
    );

    // 2. Incomplete, unsynced reading book (missing cover, description, isbn, tags + unsynced reading)
    const incompleteReading = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Neuromancer",
          authors: ["William Gibson"],
          readingStatus: "reading",
        }),
      ),
    );

    // 3. Partially complete unread book (has cover, isbn, tags; blank description; unread)
    const partialUnread = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Piranesi",
          authors: ["Susanna Clarke"],
          description: "   ",
          isbn: "9781635575637",
          coverPath: piranesiCoverPath,
          tags: ["fantasy"],
          readingStatus: "unread",
        }),
      ),
    );

    // Seed 1 linked highlight (Dune) and 2 unlinked highlights
    const clippings = [
      "Dune (Frank Herbert)",
      "- Your Highlight on Location 100-104 | Added on Monday, January 1, 2024 10:00:00 AM",
      "",
      "I must not fear.",
      "==========",
      "Unknown Essay A (Mystery Author)",
      "- Your Highlight on Location 10-12 | Added on Tuesday, January 2, 2024 11:00:00 AM",
      "",
      "First unlinked quote.",
      "==========",
      "Unknown Essay B (Another Author)",
      "- Your Highlight on Location 20-25 | Added on Wednesday, January 3, 2024 12:00:00 AM",
      "",
      "Second unlinked quote.",
      "==========",
    ].join("\n");

    await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importClippings({ source: "text", rawText: clippings }),
      ),
    );

    const allHighlights = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) => svc.listHighlights()),
    );
    const expectedUnlinkedIds = allHighlights
      .filter((h) => h.bookId === null)
      .map((h) => h.id)
      .sort((a, b) => a - b);
    expect(expectedUnlinkedIds).toHaveLength(2);

    const report = parseToolJson(
      await client.callTool({
        name: "folio_audit_library",
        arguments: {},
      }),
      LibraryAuditReport,
    );

    expect(report.totalBooks).toBe(3);
    expect(report.totalHighlights).toBe(3);
    expect(report.missingCover.map((b) => b.id)).toEqual([
      incompleteReading.id,
    ]);
    expect(report.missingDescription.map((b) => b.id)).toEqual([
      incompleteReading.id,
      partialUnread.id,
    ]);
    expect(report.missingIsbn.map((b) => b.id)).toEqual([incompleteReading.id]);
    expect(report.missingTags.map((b) => b.id)).toEqual([incompleteReading.id]);
    expect(report.unsyncedReadingBooks).toEqual([
      {
        id: incompleteReading.id,
        title: "Neuromancer",
        authors: ["William Gibson"],
        readingStatus: "reading",
      },
    ]);
    expect(report.unlinkedHighlightsCount).toBe(2);
    expect(report.unlinkedHighlightIds).toEqual(expectedUnlinkedIds);
  });

  test("folio_batch_update_books updates multiple Books, handles partial failures, deduplicates IDs, and enforces bounds", async () => {
    const { client, runtime } = await createTestHarness();

    const bookA = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Book Alpha",
          authors: ["Author A"],
          readingStatus: "unread",
          tags: ["inbox"],
        }),
      ),
    );
    const bookB = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createBook({
          title: "Book Beta",
          authors: ["Author B"],
          readingStatus: "unread",
          tags: ["inbox", "sci-fi"],
        }),
      ),
    );
    const collection = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.createCollection({ name: "Curated Batch", symbolName: "star" }),
      ),
    );

    // Partial failure + duplicate IDs: valid books are still updated, missing ID is reported in errors
    const result = parseToolJson(
      await client.callTool({
        name: "folio_batch_update_books",
        arguments: {
          bookIds: [bookA.id, 99999, bookB.id, bookA.id],
          readingStatus: "reading",
          addTags: ["triaged"],
          removeTags: ["inbox"],
          collectionIds: [collection.id],
        },
      }),
      McpBatchUpdateBooksOutput,
    );

    expect(result.updated).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.books.map((b) => b.id)).toEqual([bookA.id, bookB.id]);
    expect(result.books[0]?.readingStatus).toBe("reading");
    expect(result.books[0]?.tags).toEqual(["triaged"]);
    expect(result.books[0]?.collectionIds).toEqual([collection.id]);
    expect(result.books[1]?.readingStatus).toBe("reading");
    expect(result.books[1]?.tags).toEqual(["sci-fi", "triaged"]);
    expect(result.books[1]?.collectionIds).toEqual([collection.id]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.bookId).toBe(99999);
    expect(result.errors[0]?.error).toBe("BookNotFoundError");

    // Verify persistence via folio_get_book
    const fetchedA = parseToolJson(
      await client.callTool({
        name: "folio_get_book",
        arguments: { bookId: bookA.id },
      }),
      Book,
    );
    expect(fetchedA.readingStatus).toBe("reading");
    expect(fetchedA.tags).toEqual(["triaged"]);

    // Reject empty bookIds
    const emptyErr = parseToolError(
      await client.callTool({
        name: "folio_batch_update_books",
        arguments: {
          bookIds: [],
          readingStatus: "finished",
        },
      }),
    );
    expect(emptyErr.error).toBe("ValidationError");

    // Reject > 100 bookIds
    const overLimitErr = parseToolError(
      await client.callTool({
        name: "folio_batch_update_books",
        arguments: {
          bookIds: Array.from({ length: 101 }, (_, i) => i + 1),
          readingStatus: "finished",
        },
      }),
    );
    expect(overLimitErr.error).toBe("ValidationError");
  });

  test("folio_get_book_toc and folio_read_book_chapter read TOC, strip XHTML/scripts/styles, paginate, and report errors", async () => {
    const { client, runtime } = await createTestHarness();
    const fixture = buildMultiChapterEpub();

    const importedEpub = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "bytes",
          fileName: "agentic-reader.epub",
          bytes: fixture.bytes,
        }),
      ),
    );
    const epubBookId = importedEpub.book.id;

    const importedPdf = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "bytes",
          fileName: "manual.pdf",
          bytes: new TextEncoder().encode(
            "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n",
          ),
        }),
      ),
    );
    const pdfBookId = importedPdf.book.id;

    // 1. folio_get_book_toc returns spine, toc, and totalChapters
    const toc = parseToolJson(
      await client.callTool({
        name: "folio_get_book_toc",
        arguments: { bookId: epubBookId },
      }),
      McpGetBookTocOutput,
    );
    expect(toc.bookId).toBe(epubBookId);
    expect(toc.title).toBe("The Agentic Reader");
    expect(toc.opfDir).toBe("OEBPS");
    expect(toc.totalChapters).toBe(3);
    expect(toc.spine.map((s) => s.href)).toEqual([
      "OEBPS/chapters/ch1.xhtml",
      "OEBPS/chapters/ch2.xhtml",
      "OEBPS/chapters/ch3.xhtml",
    ]);
    expect(toc.toc).toEqual([
      {
        label: "Chapter 1: Entities & Safety",
        href: "OEBPS/chapters/ch1.xhtml#intro",
      },
      {
        label: "Chapter 2: Long Paginated Chapter",
        href: "OEBPS/chapters/ch2.xhtml#sec1",
      },
      {
        label: "Chapter 3: Epilogue",
        href: "OEBPS/chapters/ch3.xhtml",
      },
    ]);

    // 2. Read chapter 0 by default (omitting chapterIndex & href) and verify stripping + entity decoding
    const ch1Default = parseToolJson(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: { bookId: epubBookId },
      }),
      McpReadBookChapterOutput,
    );
    expect(ch1Default.bookId).toBe(epubBookId);
    expect(ch1Default.chapterIndex).toBe(0);
    expect(ch1Default.totalChapters).toBe(3);
    expect(ch1Default.href).toBe("OEBPS/chapters/ch1.xhtml");
    expect(ch1Default.title).toBe("Chapter 1 & Prologue");
    expect(ch1Default.offset).toBe(0);
    expect(ch1Default.truncated).toBe(false);
    expect(ch1Default.nextOffset).toBeNull();
    expect(ch1Default.totalChars).toBe(ch1Default.text.length);
    // Script, style, and comments stripped
    expect(ch1Default.text).not.toContain("headInjected");
    expect(ch1Default.text).not.toContain("body-script-secret");
    expect(ch1Default.text).not.toContain("crimson");
    expect(ch1Default.text).not.toContain("display: none");
    expect(ch1Default.text).not.toContain("Secret editorial comment");
    // Entities decoded without double-decoding
    expect(ch1Default.text).toContain('Hello <world> & "friends" \'here\' \'now\'!');
    expect(ch1Default.text).toContain(
      "Literal entity test: &lt;tag&gt; and &#60;stay-escaped&#62;.",
    );
    expect(ch1Default.text).toContain("Line one\nLine two \u2014 end.");

    // 3. Read chapter 0 by full TOC href with #fragment
    const ch1ByHref = parseToolJson(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: {
          bookId: epubBookId,
          href: "OEBPS/chapters/ch1.xhtml#intro",
        },
      }),
      McpReadBookChapterOutput,
    );
    expect(ch1ByHref).toEqual(ch1Default);

    // 4. Read chapter 1 by opfDir-relative href with #fragment and paginate with maxChars: 500
    const pages: string[] = [];
    let currentOffset = 0;
    let totalChars = 0;
    let pageCount = 0;
    while (true) {
      const page = parseToolJson(
        await client.callTool({
          name: "folio_read_book_chapter",
          arguments: {
            bookId: epubBookId,
            href: "chapters/ch2.xhtml#sec1",
            offset: currentOffset,
            maxChars: 500,
          },
        }),
        McpReadBookChapterOutput,
      );
      expect(page.chapterIndex).toBe(1);
      expect(page.href).toBe("OEBPS/chapters/ch2.xhtml");
      expect(page.title).toBe("Long Chapter");
      expect(page.offset).toBe(currentOffset);
      expect(page.text.length).toBeLessThanOrEqual(500);
      totalChars = page.totalChars;
      pages.push(page.text);
      pageCount += 1;

      if (!page.truncated) {
        expect(page.nextOffset).toBeNull();
        break;
      }
      expect(page.nextOffset).toBe(currentOffset + page.text.length);
      if (page.nextOffset === null) {
        break;
      }
      currentOffset = page.nextOffset;
    }

    expect(pageCount).toBeGreaterThanOrEqual(3);
    const reassembled = pages.join("");
    expect(reassembled.length).toBe(totalChars);
    expect(reassembled).toContain(fixture.longChapterParagraphs[0] ?? "");
    expect(reassembled).toContain(
      fixture.longChapterParagraphs[fixture.longChapterParagraphs.length - 1] ??
        "",
    );

    // 5. Read chapter 2 by chapterIndex (falls back to TOC label when <title> is missing)
    const ch3 = parseToolJson(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: { bookId: epubBookId, chapterIndex: 2 },
      }),
      McpReadBookChapterOutput,
    );
    expect(ch3.chapterIndex).toBe(2);
    expect(ch3.title).toBe("Chapter 3: Epilogue");
    expect(ch3.text).toBe("Finis.");
    expect(ch3.truncated).toBe(false);
    expect(ch3.nextOffset).toBeNull();

    // 6. Error handling: PDF-only Book, missing Book, out-of-range chapterIndex, unknown href, path traversal
    const pdfTocErr = parseToolError(
      await client.callTool({
        name: "folio_get_book_toc",
        arguments: { bookId: pdfBookId },
      }),
    );
    expect(pdfTocErr.error).toBe("ValidationError");
    expect(pdfTocErr.message).toContain("EPUB");

    const pdfChapterErr = parseToolError(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: { bookId: pdfBookId },
      }),
    );
    expect(pdfChapterErr.error).toBe("ValidationError");
    expect(pdfChapterErr.message).toContain("EPUB");

    const missingBookTocErr = parseToolError(
      await client.callTool({
        name: "folio_get_book_toc",
        arguments: { bookId: 99999 },
      }),
    );
    expect(missingBookTocErr.error).toBe("BookNotFoundError");

    const missingBookChapterErr = parseToolError(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: { bookId: 99999, chapterIndex: 0 },
      }),
    );
    expect(missingBookChapterErr.error).toBe("BookNotFoundError");

    const outOfRangeErr = parseToolError(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: { bookId: epubBookId, chapterIndex: 99 },
      }),
    );
    expect(outOfRangeErr.error).toBe("ValidationError");
    expect(outOfRangeErr.message).toContain("out of range");

    const unknownHrefErr = parseToolError(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: {
          bookId: epubBookId,
          href: "OEBPS/chapters/does-not-exist.xhtml",
        },
      }),
    );
    expect(unknownHrefErr.error).toBe("ValidationError");

    const traversalHrefErr = parseToolError(
      await client.callTool({
        name: "folio_read_book_chapter",
        arguments: {
          bookId: epubBookId,
          href: "../etc/passwd",
        },
      }),
    );
    expect(traversalHrefErr.error).toBe("ValidationError");
  });

  test("MCP resources and resource templates list and resolve static and dynamic folio:// URIs", async () => {
    const { client, runtime, tmpDir } = await createTestHarness();

    // Advertised capabilities include tools, resources, and prompts
    const capabilities = client.getServerCapabilities();
    expect(capabilities?.tools).toBeDefined();
    expect(capabilities?.resources).toBeDefined();
    expect(capabilities?.prompts).toBeDefined();

    // 1. List static resources
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual([
      "folio://library/facets",
      "folio://library/audit",
      "folio://device/status",
      "folio://device/profile",
    ]);
    for (const resource of resources) {
      expect(resource.mimeType).toBe("application/json");
      expect(resource.name.length).toBeGreaterThan(0);
    }

    // 2. List resource templates
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toEqual([
      "folio://books/{bookId}",
      "folio://books/{bookId}/highlights",
      "folio://books/{bookId}/toc",
    ]);
    for (const template of resourceTemplates) {
      expect(template.mimeType).toBe("application/json");
      expect(template.name.length).toBeGreaterThan(0);
    }

    // Seed an EPUB Book, a PDF-only Book, and a linked Highlight
    const epubFixture = buildMultiChapterEpub();
    const epubPath = path.join(tmpDir, "agentic-reader.epub");
    fs.writeFileSync(epubPath, epubFixture.bytes);
    const importedEpub = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "filePath",
          filePath: epubPath,
          tags: ["computing"],
        }),
      ),
    );
    const epubBookId = importedEpub.book.id;

    const pdfPath = path.join(tmpDir, "notes.pdf");
    fs.writeFileSync(pdfPath, new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    const importedPdf = await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importBook({
          kind: "filePath",
          filePath: pdfPath,
        }),
      ),
    );
    const pdfBookId = importedPdf.book.id;

    const clippingsText = [
      "The Agentic Reader (Ada Lovelace)",
      "- Your Highlight on Location 42-45 | Added on Monday, January 1, 2024 10:00:00 AM",
      "",
      "The analytical engine weaves algebraic patterns.",
      "==========",
    ].join("\n");
    await runtime.runPromise(
      Effect.flatMap(LibraryService, (svc) =>
        svc.importClippings({ source: "text", rawText: clippingsText }),
      ),
    );

    // 3. Read all 4 static resources
    const facets = parseResourceJson(
      await client.readResource({ uri: "folio://library/facets" }),
      "folio://library/facets",
      LibraryFacets,
    );
    expect(facets.totalBooks).toBe(2);
    expect(facets.highlightsCount).toBe(1);

    const audit = parseResourceJson(
      await client.readResource({ uri: "folio://library/audit" }),
      "folio://library/audit",
      LibraryAuditReport,
    );
    expect(audit.totalBooks).toBe(2);
    expect(audit.totalHighlights).toBe(1);

    const deviceStatus = parseResourceJson(
      await client.readResource({ uri: "folio://device/status" }),
      "folio://device/status",
      SyncStatus,
    );
    expect(deviceStatus.connected).toBe(true);
    expect(deviceStatus.activeTransport).toBe("usb");

    const deviceProfile = parseResourceJson(
      await client.readResource({ uri: "folio://device/profile" }),
      "folio://device/profile",
      DeviceProfile,
    );
    expect(deviceProfile.transport).toBe("auto");

    // 4. Read all 3 dynamic book resource templates
    const bookUri = `folio://books/${epubBookId}`;
    const book = parseResourceJson(
      await client.readResource({ uri: bookUri }),
      bookUri,
      Book,
    );
    expect(book.id).toBe(epubBookId);
    expect(book.title).toBe("The Agentic Reader");

    const highlightsUri = `folio://books/${epubBookId}/highlights`;
    const highlights = parseResourceJson(
      await client.readResource({ uri: highlightsUri }),
      highlightsUri,
      McpListHighlightsOutput,
    );
    expect(highlights.count).toBe(1);
    expect(highlights.highlights[0]?.content).toContain("algebraic patterns");

    const tocUri = `folio://books/${epubBookId}/toc`;
    const toc = parseResourceJson(
      await client.readResource({ uri: tocUri }),
      tocUri,
      McpGetBookTocOutput,
    );
    expect(toc.bookId).toBe(epubBookId);
    expect(toc.totalChapters).toBe(3);

    // 5. Error handling: invalid URIs, non-positive bookIds, missing book, non-EPUB toc
    await expectMcpError(
      client.readResource({ uri: "folio://unknown/resource" }),
      ErrorCode.InvalidParams,
      "Unknown resource URI",
    );
    await expectMcpError(
      client.readResource({ uri: `folio://books/${epubBookId}/unknown` }),
      ErrorCode.InvalidParams,
      "Unknown resource URI",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/0" }),
      ErrorCode.InvalidParams,
      "positive integer",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/-5" }),
      ErrorCode.InvalidParams,
      "positive integer",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/abc" }),
      ErrorCode.InvalidParams,
      "positive integer",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/99999" }),
      ErrorCode.InvalidParams,
      "99999",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/99999/highlights" }),
      ErrorCode.InvalidParams,
      "99999",
    );
    await expectMcpError(
      client.readResource({ uri: "folio://books/99999/toc" }),
      ErrorCode.InvalidParams,
      "99999",
    );
    await expectMcpError(
      client.readResource({ uri: `folio://books/${pdfBookId}/toc` }),
      ErrorCode.InvalidParams,
      "EPUB",
    );
  });

  test("MCP prompts list and render all 4 workflow prompts with argument validation", async () => {
    const { client } = await createTestHarness();

    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual([
      "triage_library",
      "kindle_sync_session",
      "summarize_highlights",
      "reading_recap",
    ]);

    const byName = new Map(prompts.map((p) => [p.name, p]));
    expect(byName.get("reading_recap")?.arguments).toEqual([
      {
        name: "bookId",
        description: expect.any(String),
        required: true,
      },
    ]);
    expect(
      byName.get("summarize_highlights")?.arguments?.map((a) => ({
        name: a.name,
        required: a.required,
      })),
    ).toEqual([
      { name: "bookId", required: false },
      { name: "tag", required: false },
    ]);

    // 1. triage_library
    const triage = await client.getPrompt({ name: "triage_library" });
    expect(triage.description).toBeDefined();
    expect(triage.messages).toHaveLength(1);
    const triageFirst = triage.messages[0];
    expect(triageFirst?.role).toBe("user");
    expect(triageFirst?.content.type).toBe("text");
    if (triageFirst?.content.type === "text") {
      expect(triageFirst.content.text).toContain("folio_audit_library");
      expect(triageFirst.content.text).toContain("folio_search_metadata");
      expect(triageFirst.content.text).toContain("folio_apply_metadata");
      expect(triageFirst.content.text).toContain("folio_batch_update_books");
      expect(triageFirst.content.text).toContain("folio_manage_collection");
    }

    // 2. kindle_sync_session
    const syncPrompt = await client.getPrompt({ name: "kindle_sync_session" });
    expect(syncPrompt.messages).toHaveLength(1);
    const syncFirst = syncPrompt.messages[0];
    if (syncFirst?.content.type === "text") {
      expect(syncFirst.content.text).toContain("folio_device_status");
      expect(syncFirst.content.text).toContain("folio_get_device_profile");
      expect(syncFirst.content.text).toContain("folio_import_clippings");
      expect(syncFirst.content.text).toContain("folio_audit_library");
      expect(syncFirst.content.text).toContain(
        "folio_list_books({ syncedOnly: true })",
      );
      expect(syncFirst.content.text).toContain("folio_sync_book");
    }

    // 3. summarize_highlights (no args, bookId, tag, both)
    const hlAll = await client.getPrompt({ name: "summarize_highlights" });
    if (hlAll.messages[0]?.content.type === "text") {
      expect(hlAll.messages[0].content.text).toContain("folio_list_highlights");
    }

    const hlByBook = await client.getPrompt({
      name: "summarize_highlights",
      arguments: { bookId: "42" },
    });
    if (hlByBook.messages[0]?.content.type === "text") {
      expect(hlByBook.messages[0].content.text).toContain("bookId: 42");
    }

    const hlByTag = await client.getPrompt({
      name: "summarize_highlights",
      arguments: { tag: 'sci-"fi"' },
    });
    if (hlByTag.messages[0]?.content.type === "text") {
      expect(hlByTag.messages[0].content.text).toContain(
        'tag: "sci-\\"fi\\""',
      );
    }

    // 4. reading_recap
    const recap = await client.getPrompt({
      name: "reading_recap",
      arguments: { bookId: "7" },
    });
    expect(recap.messages).toHaveLength(1);
    if (recap.messages[0]?.content.type === "text") {
      expect(recap.messages[0].content.text).toContain("Book 7");
      expect(recap.messages[0].content.text).toContain("folio_get_book");
      expect(recap.messages[0].content.text).toContain("folio_get_book_toc");
      expect(recap.messages[0].content.text).toContain("folio_list_highlights");
      expect(recap.messages[0].content.text).toContain(
        "folio_read_book_chapter",
      );
      expect(recap.messages[0].content.text).toContain("spoiler-free");
    }

    // 5. Validation errors
    await expectMcpError(
      client.getPrompt({ name: "does_not_exist" }),
      ErrorCode.InvalidParams,
      "Unknown prompt",
    );
    await expectMcpError(
      client.getPrompt({ name: "reading_recap" }),
      ErrorCode.InvalidParams,
      "bookId",
    );
    await expectMcpError(
      client.getPrompt({
        name: "reading_recap",
        arguments: { bookId: "0" },
      }),
      ErrorCode.InvalidParams,
      "positive integer",
    );
    await expectMcpError(
      client.getPrompt({
        name: "summarize_highlights",
        arguments: { bookId: "not-a-number" },
      }),
      ErrorCode.InvalidParams,
      "positive integer",
    );
    await expectMcpError(
      client.getPrompt({
        name: "summarize_highlights",
        arguments: { tag: "   " },
      }),
      ErrorCode.InvalidParams,
      "non-empty",
    );
  });

  test("stdio entrypoint via `bun run mcp` advertises tools, resources, and prompts, serves requests, and exits cleanly on stdin EOF without stdout pollution", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-mcp-stdio-"));
    const repoRoot = path.resolve(import.meta.dir, "../../..");
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", "mcp"],
      cwd: repoRoot,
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

    const capabilities = client.getServerCapabilities();
    expect(capabilities?.tools).toBeDefined();
    expect(capabilities?.resources).toBeDefined();
    expect(capabilities?.prompts).toBeDefined();

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(26);

    const { resources } = await client.listResources();
    expect(resources).toHaveLength(4);

    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates).toHaveLength(3);

    const { prompts } = await client.listPrompts();
    expect(prompts).toHaveLength(4);

    const facetsFromTool = parseToolJson(
      await client.callTool({
        name: "folio_get_facets",
        arguments: {},
      }),
      LibraryFacets,
    );
    expect(facetsFromTool.totalBooks).toBe(0);

    const facetsFromResource = parseResourceJson(
      await client.readResource({ uri: "folio://library/facets" }),
      "folio://library/facets",
      LibraryFacets,
    );
    expect(facetsFromResource.totalBooks).toBe(0);

    const triagePrompt = await client.getPrompt({ name: "triage_library" });
    expect(triagePrompt.messages).toHaveLength(1);

    const recapPrompt = await client.getPrompt({
      name: "reading_recap",
      arguments: { bookId: "1" },
    });
    expect(recapPrompt.messages).toHaveLength(1);

    // Close client (closes stdin on the child process)
    await client.close();

    // Verify clean stdin-EOF shutdown with exit code 0 and zero stdout pollution
    const eofProc = Bun.spawn(["bun", "run", "mcp"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        FOLIO_DATA_DIR: tmpDir,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    await eofProc.stdin.end();
    const [exitCode, stdoutText] = await Promise.all([
      eofProc.exited,
      new Response(eofProc.stdout).text(),
    ]);
    expect(exitCode).toBe(0);
    expect(stdoutText).toBe("");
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
