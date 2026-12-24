import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  Effect,
  JSONSchema,
  Layer,
  ManagedRuntime,
  ParseResult,
  Schema,
} from "effect";
import {
  Book,
  BookNotFoundError,
  CalibreImportPreview,
  CalibreImportRequest,
  CalibreImportResult,
  CalibreMissingError,
  Collection,
  CollectionNotFoundError,
  ConversionError,
  CreateBookInput,
  DatabaseError,
  DeviceProfile,
  HighlightNotFoundError,
  ImportBookResponse,
  ImportClippingsInput,
  ImportClippingsResult,
  ImportFolderResult,
  KindleTransportError,
  LibraryAuditReport,
  LibraryFacets,
  ListBooksQuery,
  ListHighlightsQuery,
  McpApplyMetadataInput,
  McpBatchUpdateBooksInput,
  McpBatchUpdateBooksOutput,
  McpDeleteBookInput,
  McpDeleteHighlightInput,
  McpDeleteHighlightOutput,
  McpEmptyInput,
  McpGetBookInput,
  McpGetBookTocInput,
  McpGetBookTocOutput,
  McpImportBookInput,
  McpImportFolderInput,
  McpListBooksOutput,
  McpListCollectionsOutput,
  McpListHighlightsOutput,
  McpManageCollectionInput,
  McpReadBookChapterInput,
  McpReadBookChapterOutput,
  McpSearchMetadataOutput,
  McpSyncBookInput,
  McpUpdateBookInput,
  McpUpdateReadingProgressInput,
  MetadataFetchError,
  MetadataSearchQuery,
  ReadingProgress,
  StorageError,
  SyncStatus,
  UpdateDeviceProfileInput,
  ValidationError,
  type ApplyMetadataInput,
  type ErrorResponse,
  type UpdateBookInput,
  type UpdateCollectionInput,
  type UpdateReadingProgressInput,
} from "@folio/schema";
import packageJson from "../package.json";
import { LibraryService } from "./library-service";

type ToolExecutionError =
  | ValidationError
  | BookNotFoundError
  | CollectionNotFoundError
  | HighlightNotFoundError
  | MetadataFetchError
  | CalibreMissingError
  | ConversionError
  | KindleTransportError
  | StorageError
  | DatabaseError;

export interface FolioMcpServerOptions {
  readonly version?: string;
}

export interface FolioMcpServer {
  readonly server: Server;
  readonly connect: (transport: Transport) => Promise<void>;
  readonly close: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function extractPropertiesMap(
  value: unknown,
): Record<string, object> | undefined {
  if (!isPlainRecord(value)) {
    return undefined;
  }
  const properties: Record<string, object> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isPlainRecord(entry)) {
      properties[key] = entry;
    }
  }
  return properties;
}

function toToolObjectSchema<A, I>(
  schema: Schema.Schema<A, I>,
): Tool["inputSchema"] {
  const generated: unknown = JSONSchema.make(schema);
  if (!isPlainRecord(generated) || generated["type"] !== "object") {
    throw new Error("MCP tool schema must generate a JSON Schema object");
  }

  const properties = extractPropertiesMap(generated["properties"]);
  const required = isStringArray(generated["required"])
    ? generated["required"]
    : undefined;
  const defs = isPlainRecord(generated["$defs"])
    ? generated["$defs"]
    : undefined;
  const additionalProperties =
    typeof generated["additionalProperties"] === "boolean"
      ? generated["additionalProperties"]
      : undefined;

  return {
    type: "object",
    ...(properties !== undefined ? { properties } : {}),
    ...(required !== undefined ? { required } : {}),
    ...(defs !== undefined ? { $defs: defs } : {}),
    ...(additionalProperties !== undefined ? { additionalProperties } : {}),
  };
}

function decodeToolArgs<A, I>(
  schema: Schema.Schema<A, I>,
  rawArgs: unknown,
): Effect.Effect<A, ValidationError> {
  const normalized = rawArgs === undefined ? {} : rawArgs;
  return Schema.decodeUnknown(schema)(normalized, {
    onExcessProperty: "error",
  }).pipe(
    Effect.mapError(
      (err) =>
        new ValidationError({
          message: ParseResult.TreeFormatter.formatErrorSync(err),
        }),
    ),
  );
}

function encodeToolSuccess<A, I>(
  schema: Schema.Schema<A, I>,
  value: A,
): Effect.Effect<CallToolResult, ValidationError> {
  return Schema.encode(schema)(value).pipe(
    Effect.mapError(
      (err) =>
        new ValidationError({
          message: `Failed to encode MCP tool output: ${ParseResult.TreeFormatter.formatErrorSync(err)}`,
        }),
    ),
    Effect.map((encoded): CallToolResult => {
      const text = JSON.stringify(encoded, null, 2);
      if (isPlainRecord(encoded)) {
        return {
          content: [{ type: "text", text }],
          structuredContent: encoded,
        };
      }
      return {
        content: [{ type: "text", text }],
      };
    }),
  );
}

function toolErrorResult(
  error: string,
  message: string,
  details?: unknown,
): CallToolResult {
  const payload: ErrorResponse =
    details !== undefined ? { error, message, details } : { error, message };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

interface ToolDefinition {
  readonly spec: Tool;
  readonly execute: (
    rawArgs: unknown,
  ) => Effect.Effect<CallToolResult, ToolExecutionError, LibraryService>;
}

function makeToolDefinitions(): ReadonlyArray<ToolDefinition> {
  return [
    {
      spec: {
        name: "folio_get_facets",
        description:
          "Get Library Facets summary including Book counts by Reading Status, synced count, Highlights count, Collections, authors, series, and Tags.",
        inputSchema: toToolObjectSchema(McpEmptyInput),
        outputSchema: toToolObjectSchema(LibraryFacets),
        annotations: {
          title: "Get Library Facets",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          yield* decodeToolArgs(McpEmptyInput, rawArgs);
          const library = yield* LibraryService;
          const facets = yield* library.getFacets();
          return yield* encodeToolSuccess(LibraryFacets, facets);
        }),
    },
    {
      spec: {
        name: "folio_list_books",
        description:
          "List, search (FTS5 across title, authors, series, description, Tags, ISBN), filter, and sort Books in the Library.",
        inputSchema: toToolObjectSchema(ListBooksQuery),
        outputSchema: toToolObjectSchema(McpListBooksOutput),
        annotations: {
          title: "List and Search Books",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const query = yield* decodeToolArgs(ListBooksQuery, rawArgs);
          const library = yield* LibraryService;
          const books = yield* library.listBooks(query);
          return yield* encodeToolSuccess(McpListBooksOutput, {
            books,
            count: books.length,
          });
        }),
    },
    {
      spec: {
        name: "folio_get_book",
        description:
          "Get full details for a single Book by ID, including metadata, Tags, Collections, Book Formats, Reading Progress, and Kindle Device Sync status.",
        inputSchema: toToolObjectSchema(McpGetBookInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Get Book Details",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpGetBookInput, rawArgs);
          const library = yield* LibraryService;
          const book = yield* library.getBook(input.bookId);
          return yield* encodeToolSuccess(Book, book);
        }),
    },
    {
      spec: {
        name: "folio_update_book",
        description:
          "Update a Book's metadata, Reading Status, rating, Tags (replace with tags, or addTags/removeTags), or Collection memberships.",
        inputSchema: toToolObjectSchema(McpUpdateBookInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Update Book",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpUpdateBookInput, rawArgs);
          const { bookId, ...rest } = input;
          const updatePayload: UpdateBookInput = rest;
          const library = yield* LibraryService;
          const updated = yield* library.updateBook(bookId, updatePayload);
          return yield* encodeToolSuccess(Book, updated);
        }),
    },
    {
      spec: {
        name: "folio_list_collections",
        description:
          "List all Collections in the Library with their SF Symbol icons, Book counts, and ordered Book IDs.",
        inputSchema: toToolObjectSchema(McpEmptyInput),
        outputSchema: toToolObjectSchema(McpListCollectionsOutput),
        annotations: {
          title: "List Collections",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          yield* decodeToolArgs(McpEmptyInput, rawArgs);
          const library = yield* LibraryService;
          const collections = yield* library.listCollections();
          return yield* encodeToolSuccess(McpListCollectionsOutput, {
            collections,
            count: collections.length,
          });
        }),
    },
    {
      spec: {
        name: "folio_manage_collection",
        description:
          "Create, rename, or delete a Collection, or add, remove, or reorder Books in a Collection.",
        inputSchema: toToolObjectSchema(McpManageCollectionInput),
        outputSchema: toToolObjectSchema(Collection),
        annotations: {
          title: "Manage Collection",
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(
            McpManageCollectionInput,
            rawArgs,
          );
          const library = yield* LibraryService;

          const requireCollectionId = (): Effect.Effect<
            number,
            ValidationError
          > =>
            input.collectionId !== undefined
              ? Effect.succeed(input.collectionId)
              : Effect.fail(
                  new ValidationError({
                    message: `Field "collectionId" is required for action "${input.action}"`,
                    field: "collectionId",
                  }),
                );

          const requireBookIds = (): Effect.Effect<
            ReadonlyArray<number>,
            ValidationError
          > =>
            input.bookIds !== undefined
              ? Effect.succeed(input.bookIds)
              : Effect.fail(
                  new ValidationError({
                    message: `Field "bookIds" is required for action "${input.action}"`,
                    field: "bookIds",
                  }),
                );

          switch (input.action) {
            case "create": {
              if (input.name === undefined) {
                return yield* Effect.fail(
                  new ValidationError({
                    message: 'Field "name" is required for action "create"',
                    field: "name",
                  }),
                );
              }
              const created = yield* library.createCollection({
                name: input.name,
                ...(input.symbolName !== undefined
                  ? { symbolName: input.symbolName }
                  : {}),
              });
              return yield* encodeToolSuccess(Collection, created);
            }

            case "rename": {
              const collectionId = yield* requireCollectionId();
              if (input.name === undefined && input.symbolName === undefined) {
                return yield* Effect.fail(
                  new ValidationError({
                    message:
                      'At least one of "name" or "symbolName" is required for action "rename"',
                    field: "name",
                  }),
                );
              }
              const updatePayload: UpdateCollectionInput = {
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.symbolName !== undefined
                  ? { symbolName: input.symbolName }
                  : {}),
              };
              const updated = yield* library.updateCollection(
                collectionId,
                updatePayload,
              );
              return yield* encodeToolSuccess(Collection, updated);
            }

            case "delete": {
              const collectionId = yield* requireCollectionId();
              const deleted = yield* library.deleteCollection(collectionId);
              return yield* encodeToolSuccess(Collection, deleted);
            }

            case "add_books": {
              const collectionId = yield* requireCollectionId();
              const bookIds = yield* requireBookIds();
              const updated = yield* library.addBooksToCollection(
                collectionId,
                bookIds,
              );
              return yield* encodeToolSuccess(Collection, updated);
            }

            case "remove_books": {
              const collectionId = yield* requireCollectionId();
              const bookIds = yield* requireBookIds();
              const updated = yield* library.removeBooksFromCollection(
                collectionId,
                bookIds,
              );
              return yield* encodeToolSuccess(Collection, updated);
            }

            case "reorder_books": {
              const collectionId = yield* requireCollectionId();
              const bookIds = yield* requireBookIds();
              const reordered = yield* library.setCollectionBooks(
                collectionId,
                bookIds,
              );
              return yield* encodeToolSuccess(Collection, reordered);
            }

            default: {
              const exhaustiveCheck: never = input.action;
              return exhaustiveCheck;
            }
          }
        }),
    },
    {
      spec: {
        name: "folio_search_metadata",
        description:
          "Search Open Library and Google Books for Metadata Candidates by title, author, or ISBN.",
        inputSchema: toToolObjectSchema(MetadataSearchQuery),
        outputSchema: toToolObjectSchema(McpSearchMetadataOutput),
        annotations: {
          title: "Search Online Metadata",
          readOnlyHint: true,
          openWorldHint: true,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const query = yield* decodeToolArgs(MetadataSearchQuery, rawArgs);
          const library = yield* LibraryService;
          const candidates = yield* library.searchMetadata(query);
          return yield* encodeToolSuccess(McpSearchMetadataOutput, {
            candidates,
            count: candidates.length,
          });
        }),
    },
    {
      spec: {
        name: "folio_list_highlights",
        description:
          "List or search imported Kindle Highlights, optionally filtered by Book ID or search query.",
        inputSchema: toToolObjectSchema(ListHighlightsQuery),
        outputSchema: toToolObjectSchema(McpListHighlightsOutput),
        annotations: {
          title: "List Kindle Highlights",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const query = yield* decodeToolArgs(ListHighlightsQuery, rawArgs);
          const library = yield* LibraryService;
          const highlights = yield* library.listHighlights(query);
          return yield* encodeToolSuccess(McpListHighlightsOutput, {
            highlights,
            count: highlights.length,
          });
        }),
    },
    {
      spec: {
        name: "folio_device_status",
        description:
          "Check Kindle reachability, active Transport (usb or ssh), Calibre availability, and synced Book count.",
        inputSchema: toToolObjectSchema(McpEmptyInput),
        outputSchema: toToolObjectSchema(SyncStatus),
        annotations: {
          title: "Check Kindle Device Status",
          readOnlyHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          yield* decodeToolArgs(McpEmptyInput, rawArgs);
          const library = yield* LibraryService;
          const status = yield* library.getDeviceStatus();
          return yield* encodeToolSuccess(SyncStatus, status);
        }),
    },
    {
      spec: {
        name: "folio_sync_book",
        description:
          "Sync a Book to the configured Kindle (converting EPUB to cached AZW3 when needed) or unsync a synced Book from the Kindle.",
        inputSchema: toToolObjectSchema(McpSyncBookInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Sync or Unsync Book on Kindle",
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpSyncBookInput, rawArgs);
          const library = yield* LibraryService;

          if (input.action === "unsync") {
            const unsynced = yield* library.unsyncBookFromKindle(input.bookId);
            return yield* encodeToolSuccess(Book, unsynced);
          }

          const syncOptions = {
            ...(input.transport !== undefined
              ? { transport: input.transport }
              : {}),
            ...(input.format !== undefined ? { format: input.format } : {}),
          };
          const synced = yield* library.syncBookToKindle(
            input.bookId,
            syncOptions,
          );
          return yield* encodeToolSuccess(Book, synced);
        }),
    },
    {
      spec: {
        name: "folio_import_book",
        description:
          "Import a single local ebook file (.epub, .pdf, .azw3, .mobi, .kfx) into the Library with SHA-256 deduplication and optional Tags and Collection memberships.",
        inputSchema: toToolObjectSchema(McpImportBookInput),
        outputSchema: toToolObjectSchema(ImportBookResponse),
        annotations: {
          title: "Import Book from File",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpImportBookInput, rawArgs);
          const library = yield* LibraryService;
          const result = yield* library.importBook({
            kind: "filePath",
            filePath: input.filePath,
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(input.collectionIds !== undefined
              ? { collectionIds: input.collectionIds }
              : {}),
          });
          return yield* encodeToolSuccess(ImportBookResponse, result);
        }),
    },
    {
      spec: {
        name: "folio_import_folder",
        description:
          "Scan a local directory for supported ebook files (.epub, .pdf, .azw3, .mobi, .kfx) and import them with SHA-256 deduplication. Supports recursive scanning and dryRun preview mode.",
        inputSchema: toToolObjectSchema(McpImportFolderInput),
        outputSchema: toToolObjectSchema(ImportFolderResult),
        annotations: {
          title: "Import Ebooks from Folder",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpImportFolderInput, rawArgs);
          const library = yield* LibraryService;
          const result = yield* library.importFolder({
            dirPath: input.dirPath,
            recursive: input.recursive,
            dryRun: input.dryRun,
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(input.collectionIds !== undefined
              ? { collectionIds: input.collectionIds }
              : {}),
          });
          return yield* encodeToolSuccess(ImportFolderResult, result);
        }),
    },
    {
      spec: {
        name: "folio_create_book",
        description:
          "Create a new Book record directly in the Library with bibliographic metadata, Tags, and Collection memberships.",
        inputSchema: toToolObjectSchema(CreateBookInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Create Book",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(CreateBookInput, rawArgs);
          const library = yield* LibraryService;
          const created = yield* library.createBook(input);
          return yield* encodeToolSuccess(Book, created);
        }),
    },
    {
      spec: {
        name: "folio_delete_book",
        description:
          "Permanently delete a Book and its managed Book Format files and Cover from the Library.",
        inputSchema: toToolObjectSchema(McpDeleteBookInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Delete Book",
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpDeleteBookInput, rawArgs);
          const library = yield* LibraryService;
          const deleted = yield* library.deleteBook(input.bookId);
          return yield* encodeToolSuccess(Book, deleted);
        }),
    },
    {
      spec: {
        name: "folio_apply_metadata",
        description:
          "Apply bibliographic metadata from a Metadata Candidate to a Book and optionally download and store its Cover image.",
        inputSchema: toToolObjectSchema(McpApplyMetadataInput),
        outputSchema: toToolObjectSchema(Book),
        annotations: {
          title: "Apply Metadata and Cover",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpApplyMetadataInput, rawArgs);
          const { bookId, ...rest } = input;
          const payload: ApplyMetadataInput = rest;
          const library = yield* LibraryService;
          const updated = yield* library.applyMetadata(bookId, payload);
          return yield* encodeToolSuccess(Book, updated);
        }),
    },
    {
      spec: {
        name: "folio_preview_calibre_import",
        description:
          "Run a read-only Calibre Import Preview on an existing Calibre library directory (metadata.db) to count Books, Book Formats, Tags, series, and SHA-256 duplicates before importing.",
        inputSchema: toToolObjectSchema(CalibreImportRequest),
        outputSchema: toToolObjectSchema(CalibreImportPreview),
        annotations: {
          title: "Preview Calibre Import",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(CalibreImportRequest, rawArgs);
          const library = yield* LibraryService;
          const preview = yield* library.previewCalibreImport(input.calibreDir);
          return yield* encodeToolSuccess(CalibreImportPreview, preview);
        }),
    },
    {
      spec: {
        name: "folio_import_calibre",
        description:
          "Import Books, Book Formats, Covers, Tags, series, and ratings from an existing Calibre library directory (metadata.db) with SHA-256 deduplication.",
        inputSchema: toToolObjectSchema(CalibreImportRequest),
        outputSchema: toToolObjectSchema(CalibreImportResult),
        annotations: {
          title: "Import Calibre Library",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(CalibreImportRequest, rawArgs);
          const library = yield* LibraryService;
          const result = yield* library.importCalibreLibrary(input.calibreDir);
          return yield* encodeToolSuccess(CalibreImportResult, result);
        }),
    },
    {
      spec: {
        name: "folio_import_clippings",
        description:
          "Import Kindle Clippings either from raw My Clippings.txt text (source: 'text') or directly from the connected Kindle device (source: 'device'), deduplicating by fingerprint and linking Highlights to matching Books.",
        inputSchema: toToolObjectSchema(ImportClippingsInput),
        outputSchema: toToolObjectSchema(ImportClippingsResult),
        annotations: {
          title: "Import Kindle Clippings",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(ImportClippingsInput, rawArgs);
          const library = yield* LibraryService;
          const result = yield* library.importClippings(input);
          return yield* encodeToolSuccess(ImportClippingsResult, result);
        }),
    },
    {
      spec: {
        name: "folio_delete_highlight",
        description: "Permanently delete a Highlight from the Library by ID.",
        inputSchema: toToolObjectSchema(McpDeleteHighlightInput),
        outputSchema: toToolObjectSchema(McpDeleteHighlightOutput),
        annotations: {
          title: "Delete Highlight",
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpDeleteHighlightInput, rawArgs);
          const library = yield* LibraryService;
          const deleted = yield* library.deleteHighlight(input.highlightId);
          const output: McpDeleteHighlightOutput = {
            deleted: true,
            highlightId: deleted.id,
          };
          return yield* encodeToolSuccess(McpDeleteHighlightOutput, output);
        }),
    },
    {
      spec: {
        name: "folio_get_device_profile",
        description:
          "Get the current Kindle Device Profile configuration including Transport preference, reader mode, USB mount path, and SSH settings.",
        inputSchema: toToolObjectSchema(McpEmptyInput),
        outputSchema: toToolObjectSchema(DeviceProfile),
        annotations: {
          title: "Get Device Profile",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          yield* decodeToolArgs(McpEmptyInput, rawArgs);
          const library = yield* LibraryService;
          const profile = yield* library.getDeviceProfile();
          return yield* encodeToolSuccess(DeviceProfile, profile);
        }),
    },
    {
      spec: {
        name: "folio_update_device_profile",
        description:
          "Update the Kindle Device Profile settings (name, Transport preference, reader mode, USB mount path, SSH host/port/user/key, and remote root).",
        inputSchema: toToolObjectSchema(UpdateDeviceProfileInput),
        outputSchema: toToolObjectSchema(DeviceProfile),
        annotations: {
          title: "Update Device Profile",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(
            UpdateDeviceProfileInput,
            rawArgs,
          );
          const library = yield* LibraryService;
          const updated = yield* library.updateDeviceProfile(input);
          return yield* encodeToolSuccess(DeviceProfile, updated);
        }),
    },
    {
      spec: {
        name: "folio_update_reading_progress",
        description:
          "Update Reading Progress (format, locator, and percent 0-100) for a Book, automatically transitioning Reading Status from unread to reading.",
        inputSchema: toToolObjectSchema(McpUpdateReadingProgressInput),
        outputSchema: toToolObjectSchema(ReadingProgress),
        annotations: {
          title: "Update Reading Progress",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(
            McpUpdateReadingProgressInput,
            rawArgs,
          );
          const { bookId, ...rest } = input;
          const payload: UpdateReadingProgressInput = rest;
          const library = yield* LibraryService;
          const progress = yield* library.updateReadingProgress(
            bookId,
            payload,
          );
          return yield* encodeToolSuccess(ReadingProgress, progress);
        }),
    },
    {
      spec: {
        name: "folio_audit_library",
        description:
          "Audit the Library in one call, reporting Books missing Covers, descriptions, ISBNs, or Tags, unsynced Books with Reading Status 'reading', and unlinked Kindle Highlights.",
        inputSchema: toToolObjectSchema(McpEmptyInput),
        outputSchema: toToolObjectSchema(LibraryAuditReport),
        annotations: {
          title: "Audit Library",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          yield* decodeToolArgs(McpEmptyInput, rawArgs);
          const library = yield* LibraryService;
          const report = yield* library.auditLibrary();
          return yield* encodeToolSuccess(LibraryAuditReport, report);
        }),
    },
    {
      spec: {
        name: "folio_batch_update_books",
        description:
          "Apply metadata, Reading Status, rating, Tags (tags/addTags/removeTags), or Collection updates to up to 100 Books in a single call, returning updated Books and per-Book errors without aborting valid Books.",
        inputSchema: toToolObjectSchema(McpBatchUpdateBooksInput),
        outputSchema: toToolObjectSchema(McpBatchUpdateBooksOutput),
        annotations: {
          title: "Batch Update Books",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(
            McpBatchUpdateBooksInput,
            rawArgs,
          );
          const { bookIds, ...rest } = input;
          const updatePayload: UpdateBookInput = rest;
          const library = yield* LibraryService;
          const result = yield* library.batchUpdateBooks(
            bookIds,
            updatePayload,
          );
          return yield* encodeToolSuccess(McpBatchUpdateBooksOutput, result);
        }),
    },
    {
      spec: {
        name: "folio_get_book_toc",
        description:
          "Get an EPUB Book's Table of Contents (TOC) and reading spine (ordered chapters with hrefs and totalChapters) so you can navigate and read specific chapters.",
        inputSchema: toToolObjectSchema(McpGetBookTocInput),
        outputSchema: toToolObjectSchema(McpGetBookTocOutput),
        annotations: {
          title: "Get Book Table of Contents",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(McpGetBookTocInput, rawArgs);
          const library = yield* LibraryService;
          const manifest = yield* library.getEpubManifest(input.bookId);
          if (manifest === null) {
            return yield* Effect.fail(
              new ValidationError({
                message: `Book ${input.bookId} does not have an EPUB format`,
                field: "bookId",
              }),
            );
          }
          const output: McpGetBookTocOutput = {
            bookId: manifest.bookId,
            title: manifest.title,
            opfDir: manifest.opfDir,
            spine: manifest.spine,
            toc: manifest.toc,
            totalChapters: manifest.spine.length,
          };
          return yield* encodeToolSuccess(McpGetBookTocOutput, output);
        }),
    },
    {
      spec: {
        name: "folio_read_book_chapter",
        description:
          "Read a bounded, clean plain-text slice of an EPUB Book chapter by 0-based chapterIndex or spine/TOC href (strips XHTML tags/scripts/styles, decodes entities, and supports offset/maxChars pagination).",
        inputSchema: toToolObjectSchema(McpReadBookChapterInput),
        outputSchema: toToolObjectSchema(McpReadBookChapterOutput),
        annotations: {
          title: "Read Book Chapter",
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      execute: (rawArgs) =>
        Effect.gen(function* () {
          const input = yield* decodeToolArgs(
            McpReadBookChapterInput,
            rawArgs,
          );
          const library = yield* LibraryService;
          const chapter = yield* library.readBookChapter(input);
          return yield* encodeToolSuccess(McpReadBookChapterOutput, chapter);
        }),
    },
  ];
}

function handleToolError(
  effect: Effect.Effect<CallToolResult, ToolExecutionError, LibraryService>,
): Effect.Effect<CallToolResult, never, LibraryService> {
  return effect.pipe(
    Effect.catchTags({
      ValidationError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.field !== undefined ? { field: err.field } : undefined,
          ),
        ),
      BookNotFoundError: (err) =>
        Effect.succeed(
          toolErrorResult(err._tag, err.message, { bookId: err.bookId }),
        ),
      CollectionNotFoundError: (err) =>
        Effect.succeed(
          toolErrorResult(err._tag, err.message, {
            collectionId: err.collectionId,
          }),
        ),
      HighlightNotFoundError: (err) =>
        Effect.succeed(
          toolErrorResult(err._tag, err.message, {
            highlightId: err.highlightId,
          }),
        ),
      MetadataFetchError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.provider !== undefined ? { provider: err.provider } : undefined,
          ),
        ),
      CalibreMissingError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.searchedPaths !== undefined
              ? { searchedPaths: err.searchedPaths }
              : undefined,
          ),
        ),
      ConversionError: (err) =>
        Effect.succeed(
          toolErrorResult(err._tag, err.message, {
            sourceFormat: err.sourceFormat,
            targetFormat: err.targetFormat,
          }),
        ),
      KindleTransportError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.transport !== undefined
              ? { transport: err.transport }
              : undefined,
          ),
        ),
      StorageError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.path !== undefined ? { path: err.path } : undefined,
          ),
        ),
      DatabaseError: (err) =>
        Effect.succeed(
          toolErrorResult(
            err._tag,
            err.message,
            err.operation !== undefined
              ? { operation: err.operation }
              : undefined,
          ),
        ),
    }),
    Effect.catchAllDefect((defect) =>
      Effect.succeed(
        toolErrorResult(
          "InternalServerError",
          defect instanceof Error ? defect.message : String(defect),
        ),
      ),
    ),
  );
}

export function createFolioMcpServer<E>(
  layer: Layer.Layer<LibraryService, E>,
  options: FolioMcpServerOptions = {},
): FolioMcpServer {
  const runtime = ManagedRuntime.make(layer);
  const tools = makeToolDefinitions();
  const toolMap = new Map<string, ToolDefinition>(
    tools.map((tool) => [tool.spec.name, tool]),
  );

  const server = new Server(
    {
      name: "folio",
      version: options.version ?? packageJson.version,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions:
        "Folio local-first book Library manager. Use the folio_* tools to inspect Library Facets, audit Library hygiene, ingest local ebooks or folders or Calibre libraries, create/search/update/batch-update/delete Books, curate Collections, search and apply online Metadata Candidates and Covers, import/browse/delete Kindle Clippings and Highlights, inspect or update the Kindle Device Profile, inspect EPUB Tables of Contents and read paginated chapter text, update Reading Progress, and sync Books to a Kindle.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => tool.spec),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = toolMap.get(request.params.name);
    if (tool === undefined) {
      return toolErrorResult(
        "UnknownToolError",
        `Unknown tool: "${request.params.name}"`,
      );
    }

    return runtime
      .runPromise(handleToolError(tool.execute(request.params.arguments)))
      .catch((cause) =>
        toolErrorResult(
          "InternalServerError",
          cause instanceof Error ? cause.message : String(cause),
        ),
      );
  });

  let disposed = false;
  const dispose = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    disposed = true;
    await runtime.dispose();
  };

  server.onclose = () => {
    void dispose();
  };

  const close = async (): Promise<void> => {
    try {
      await server.close();
    } finally {
      await dispose();
    }
  };

  return {
    server,
    connect: (transport: Transport) => server.connect(transport),
    close,
    dispose,
  };
}
