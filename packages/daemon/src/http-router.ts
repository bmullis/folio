import { Effect, Layer, ManagedRuntime, ParseResult, Schema } from "effect";
import {
  ApplyMetadataInput,
  BookNotFoundError,
  CalibreImportRequest,
  CalibreMissingError,
  CollectionBooksInput,
  CollectionNotFoundError,
  ConversionError,
  CreateBookInput,
  CreateCollectionInput,
  DatabaseError,
  ErrorResponse,
  HighlightNotFoundError,
  ImportBookInput,
  ImportClippingsInput,
  KindleTransportError,
  ListBooksQuery,
  ListHighlightsQuery,
  MetadataFetchError,
  MetadataSearchQuery,
  StorageError,
  SyncBookInput,
  UpdateBookInput,
  UpdateCollectionInput,
  UpdateDeviceProfileInput,
  UpdateReadingProgressInput,
  ValidationError,
} from "@folio/schema";
import {
  LibraryService,
  type ImportBookServiceInput,
} from "./library-service";

type RouteError =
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function errorResponse(
  status: number,
  error: string,
  message: string,
  details?: unknown,
): Response {
  const payload: ErrorResponse =
    details !== undefined ? { error, message, details } : { error, message };
  return jsonResponse(payload, status);
}

function parsePositiveIntId(
  rawId: string,
  entityName: string,
): Effect.Effect<number, ValidationError> {
  if (!/^\d+$/.test(rawId)) {
    return Effect.fail(
      new ValidationError({
        message: `Invalid ${entityName} id: "${rawId}"`,
        field: "id",
      }),
    );
  }
  const parsed = Number.parseInt(rawId, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return Effect.fail(
      new ValidationError({
        message: `Invalid ${entityName} id: "${rawId}"`,
        field: "id",
      }),
    );
  }
  return Effect.succeed(parsed);
}

function parseJsonBody(
  request: Request,
): Effect.Effect<unknown, ValidationError> {
  return Effect.tryPromise({
    try: () => request.json(),
    catch: () =>
      new ValidationError({
        message: "Request body must be valid JSON",
      }),
  });
}

function parseOptionalJsonBody(
  request: Request,
): Effect.Effect<unknown, ValidationError> {
  return Effect.tryPromise({
    try: async (): Promise<unknown> => {
      const text = await request.text();
      if (text.trim().length === 0) {
        return undefined;
      }
      return JSON.parse(text);
    },
    catch: () =>
      new ValidationError({
        message: "Request body must be valid JSON",
      }),
  });
}

function decodeInput<A, I>(
  schema: Schema.Schema<A, I>,
  value: unknown,
): Effect.Effect<A, ValidationError> {
  return Schema.decodeUnknown(schema)(value).pipe(
    Effect.mapError(
      (err) =>
        new ValidationError({
          message: ParseResult.TreeFormatter.formatErrorSync(err),
        }),
    ),
  );
}

function parseIntParam(raw: string): number | string {
  if (/^-?\d+$/.test(raw)) {
    return Number.parseInt(raw, 10);
  }
  return raw;
}

function parseBooleanParam(raw: string): boolean | string {
  const lower = raw.toLowerCase();
  if (lower === "true" || lower === "1") return true;
  if (lower === "false" || lower === "0") return false;
  return raw;
}

function parseListBooksQuery(
  searchParams: URLSearchParams,
): Effect.Effect<ListBooksQuery, ValidationError> {
  const raw: Record<string, unknown> = {};

  const search = searchParams.get("search");
  if (search !== null) raw.search = search;

  const collectionId = searchParams.get("collectionId");
  if (collectionId !== null) raw.collectionId = parseIntParam(collectionId);

  const tag = searchParams.get("tag");
  if (tag !== null) raw.tag = tag;

  const author = searchParams.get("author");
  if (author !== null) raw.author = author;

  const series = searchParams.get("series");
  if (series !== null) raw.series = series;

  const status = searchParams.get("status");
  if (status !== null) raw.status = status;

  const syncedOnly = searchParams.get("syncedOnly");
  if (syncedOnly !== null) raw.syncedOnly = parseBooleanParam(syncedOnly);

  const sortBy = searchParams.get("sortBy");
  if (sortBy !== null) raw.sortBy = sortBy;

  const sortDir = searchParams.get("sortDir");
  if (sortDir !== null) raw.sortDir = sortDir;

  const limit = searchParams.get("limit");
  if (limit !== null) raw.limit = parseIntParam(limit);

  const offset = searchParams.get("offset");
  if (offset !== null) raw.offset = parseIntParam(offset);

  return decodeInput(ListBooksQuery, raw);
}

function parseMetadataSearchQuery(
  searchParams: URLSearchParams,
): Effect.Effect<MetadataSearchQuery, ValidationError> {
  const raw: Record<string, unknown> = {};

  const title = searchParams.get("title");
  if (title !== null) raw.title = title;

  const author = searchParams.get("author");
  if (author !== null) raw.author = author;

  const isbn = searchParams.get("isbn");
  if (isbn !== null) raw.isbn = isbn;

  const limit = searchParams.get("limit");
  if (limit !== null) raw.limit = parseIntParam(limit);

  return decodeInput(MetadataSearchQuery, raw);
}

function parseListHighlightsQuery(
  searchParams: URLSearchParams,
): Effect.Effect<ListHighlightsQuery, ValidationError> {
  const raw: Record<string, unknown> = {};

  const bookId = searchParams.get("bookId");
  if (bookId !== null) raw.bookId = parseIntParam(bookId);

  const search = searchParams.get("search");
  if (search !== null) raw.search = search;

  const limit = searchParams.get("limit");
  if (limit !== null) raw.limit = parseIntParam(limit);

  return decodeInput(ListHighlightsQuery, raw);
}

function parseMultipartListField<A, I>(
  entries: ReadonlyArray<FormDataEntryValue>,
  field: string,
  schema: Schema.Schema<ReadonlyArray<A>, ReadonlyArray<I>>,
  parseToken: (token: string) => unknown,
): Effect.Effect<ReadonlyArray<A> | undefined, ValidationError> {
  if (entries.length === 0) {
    return Effect.succeed(undefined);
  }
  const collected: unknown[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") {
      return Effect.fail(
        new ValidationError({
          message: `Multipart field '${field}' must be text`,
          field,
        }),
      );
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) {
          return Effect.fail(
            new ValidationError({
              message: `Multipart field '${field}' JSON must be an array`,
              field,
            }),
          );
        }
        collected.push(...parsed);
      } catch {
        return Effect.fail(
          new ValidationError({
            message: `Multipart field '${field}' contains invalid JSON`,
            field,
          }),
        );
      }
    } else {
      for (const part of trimmed.split(",")) {
        const clean = part.trim();
        if (clean.length > 0) collected.push(parseToken(clean));
      }
    }
  }
  return decodeInput(schema, collected);
}

function parseMultipartTags(
  entries: ReadonlyArray<FormDataEntryValue>,
): Effect.Effect<ReadonlyArray<string> | undefined, ValidationError> {
  return parseMultipartListField(
    entries,
    "tags",
    Schema.Array(Schema.String),
    (token) => token,
  );
}

function parseMultipartCollectionIds(
  entries: ReadonlyArray<FormDataEntryValue>,
): Effect.Effect<ReadonlyArray<number> | undefined, ValidationError> {
  return parseMultipartListField(
    entries,
    "collectionIds",
    Schema.Array(Schema.Int),
    parseIntParam,
  );
}

function parseImportRequest(
  request: Request,
): Effect.Effect<ImportBookServiceInput, ValidationError> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";

  if (contentType.includes("multipart/form-data")) {
    return Effect.gen(function* () {
      const formData = yield* Effect.tryPromise({
        try: () => request.formData(),
        catch: () =>
          new ValidationError({
            message: "Request body must be valid multipart/form-data",
          }),
      });

      const fileEntry = formData.get("file");
      if (!(fileEntry instanceof File)) {
        return yield* Effect.fail(
          new ValidationError({
            message: 'Multipart form must include a "file" field',
            field: "file",
          }),
        );
      }

      const bytes = yield* Effect.tryPromise({
        try: async () => new Uint8Array(await fileEntry.arrayBuffer()),
        catch: () =>
          new ValidationError({
            message: "Failed to read uploaded file bytes",
            field: "file",
          }),
      });

      const tags = yield* parseMultipartTags(formData.getAll("tags"));
      const collectionIds = yield* parseMultipartCollectionIds(
        formData.getAll("collectionIds"),
      );

      return {
        kind: "bytes",
        fileName: fileEntry.name,
        bytes,
        ...(tags !== undefined ? { tags } : {}),
        ...(collectionIds !== undefined ? { collectionIds } : {}),
      };
    });
  }

  return Effect.gen(function* () {
    const rawBody = yield* parseJsonBody(request);
    const input = yield* decodeInput(ImportBookInput, rawBody);
    return {
      kind: "filePath",
      filePath: input.filePath,
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.collectionIds !== undefined
        ? { collectionIds: input.collectionIds }
        : {}),
    };
  });
}

function extractRawPathname(rawUrl: string): string {
  const withoutOrigin = rawUrl.replace(
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/,
    "",
  );
  const cutIndex = withoutOrigin.search(/[?#]/);
  return cutIndex >= 0 ? withoutOrigin.slice(0, cutIndex) : withoutOrigin;
}

export function handleRequest(
  request: Request,
): Effect.Effect<Response, never, LibraryService> {
  const program: Effect.Effect<Response, RouteError, LibraryService> =
    Effect.gen(function* () {
      const library = yield* LibraryService;
      const url = new URL(request.url);
      const pathname = url.pathname;
      const method = request.method.toUpperCase();

      if (pathname === "/health") {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const health = yield* library.getHealth();
        return jsonResponse(health, 200);
      }

      if (pathname === "/api/facets") {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const facets = yield* library.getFacets();
        return jsonResponse(facets, 200);
      }

      if (pathname === "/api/metadata/search") {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const query = yield* parseMetadataSearchQuery(url.searchParams);
        const candidates = yield* library.searchMetadata(query);
        return jsonResponse(candidates, 200);
      }

      if (pathname === "/api/device/profile") {
        if (method === "GET") {
          const profile = yield* library.getDeviceProfile();
          return jsonResponse(profile, 200);
        }
        if (method === "PUT") {
          const rawBody = yield* parseJsonBody(request);
          const input = yield* decodeInput(UpdateDeviceProfileInput, rawBody);
          const updated = yield* library.updateDeviceProfile(input);
          return jsonResponse(updated, 200);
        }
        return errorResponse(
          405,
          "MethodNotAllowedError",
          `Method ${method} not allowed on ${pathname}`,
        );
      }

      if (pathname === "/api/device/status") {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const status = yield* library.getDeviceStatus();
        return jsonResponse(status, 200);
      }

      if (pathname === "/api/highlights/import") {
        if (method !== "POST") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(ImportClippingsInput, rawBody);
        const result = yield* library.importClippings(input);
        return jsonResponse(result, 200);
      }

      if (pathname === "/api/highlights") {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const query = yield* parseListHighlightsQuery(url.searchParams);
        const highlights = yield* library.listHighlights(query);
        return jsonResponse(highlights, 200);
      }

      const highlightMatch = /^\/api\/highlights\/([^/]+)$/.exec(pathname);
      const rawHighlightId = highlightMatch?.[1];
      if (rawHighlightId !== undefined) {
        if (method !== "DELETE") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const highlightId = yield* parsePositiveIntId(
          rawHighlightId,
          "highlight",
        );
        const deleted = yield* library.deleteHighlight(highlightId);
        return jsonResponse(deleted, 200);
      }

      if (pathname === "/api/books") {
        if (method === "GET") {
          const query = yield* parseListBooksQuery(url.searchParams);
          const books = yield* library.listBooks(query);
          return jsonResponse(books, 200);
        }
        if (method === "POST") {
          const rawBody = yield* parseJsonBody(request);
          const input = yield* decodeInput(CreateBookInput, rawBody);
          const created = yield* library.createBook(input);
          return jsonResponse(created, 201);
        }
        return errorResponse(
          405,
          "MethodNotAllowedError",
          `Method ${method} not allowed on ${pathname}`,
        );
      }

      if (pathname === "/api/books/import") {
        if (method !== "POST") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const importInput = yield* parseImportRequest(request);
        const result = yield* library.importBook(importInput);
        return jsonResponse(result, result.deduplicated ? 200 : 201);
      }

      if (pathname === "/api/import/calibre/preview") {
        if (method !== "POST") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(CalibreImportRequest, rawBody);
        const preview = yield* library.previewCalibreImport(input.calibreDir);
        return jsonResponse(preview, 200);
      }

      if (pathname === "/api/import/calibre") {
        if (method !== "POST") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(CalibreImportRequest, rawBody);
        const result = yield* library.importCalibreLibrary(input.calibreDir);
        return jsonResponse(result, 200);
      }

      const syncMatch = /^\/api\/books\/([^/]+)\/sync$/.exec(pathname);
      const rawSyncBookId = syncMatch?.[1];
      if (rawSyncBookId !== undefined) {
        if (method !== "POST" && method !== "DELETE") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawSyncBookId, "book");
        if (method === "POST") {
          const rawBody = yield* parseOptionalJsonBody(request);
          const syncInput =
            rawBody !== undefined
              ? yield* decodeInput(SyncBookInput, rawBody)
              : undefined;
          const synced = yield* library.syncBookToKindle(bookId, syncInput);
          return jsonResponse(synced, 200);
        }
        const unsynced = yield* library.unsyncBookFromKindle(bookId);
        return jsonResponse(unsynced, 200);
      }

      const coverMatch = /^\/api\/books\/([^/]+)\/cover$/.exec(pathname);
      const rawCoverBookId = coverMatch?.[1];
      if (rawCoverBookId !== undefined) {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawCoverBookId, "book");
        const cover = yield* library.getBookCover(bookId);
        if (cover === null) {
          return errorResponse(
            404,
            "NotFoundError",
            `Cover for book ${bookId} not found`,
          );
        }
        return new Response(Buffer.from(cover.bytes), {
          status: 200,
          headers: {
            "content-type": cover.contentType,
            "cache-control": "public, max-age=3600",
          },
        });
      }

      const progressMatch = /^\/api\/books\/([^/]+)\/progress$/.exec(pathname);
      const rawProgressBookId = progressMatch?.[1];
      if (rawProgressBookId !== undefined) {
        if (method !== "GET" && method !== "PUT") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawProgressBookId, "book");
        if (method === "GET") {
          const progress = yield* library.getReadingProgress(bookId);
          return jsonResponse(progress, 200);
        }
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(UpdateReadingProgressInput, rawBody);
        const saved = yield* library.updateReadingProgress(bookId, input);
        return jsonResponse(saved, 200);
      }

      const formatFileMatch =
        /^\/api\/books\/([^/]+)\/formats\/([^/]+)\/file$/.exec(pathname);
      const rawFormatFileBookId = formatFileMatch?.[1];
      const rawFormatName = formatFileMatch?.[2];
      if (rawFormatFileBookId !== undefined && rawFormatName !== undefined) {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawFormatFileBookId, "book");
        const formatFile = yield* library.getBookFormatFile(
          bookId,
          rawFormatName,
        );
        if (formatFile === null) {
          return errorResponse(
            404,
            "NotFoundError",
            `Format "${rawFormatName}" for book ${bookId} not found`,
          );
        }
        return new Response(Buffer.from(formatFile.bytes), {
          status: 200,
          headers: {
            "content-type": formatFile.contentType,
            "content-disposition": "inline",
            "content-length": String(formatFile.sizeBytes),
            "x-content-type-options": "nosniff",
          },
        });
      }

      const epubManifestMatch =
        /^\/api\/books\/([^/]+)\/epub\/manifest$/.exec(pathname);
      const rawManifestBookId = epubManifestMatch?.[1];
      if (rawManifestBookId !== undefined) {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawManifestBookId, "book");
        const manifest = yield* library.getEpubManifest(bookId);
        if (manifest === null) {
          return errorResponse(
            404,
            "NotFoundError",
            `EPUB format for book ${bookId} not found`,
          );
        }
        return jsonResponse(manifest, 200);
      }

      const rawPathname = extractRawPathname(request.url);
      const epubResourceMatch =
        /^\/api\/books\/([^/]+)\/epub\/resource\/(.*)$/.exec(rawPathname) ??
        /^\/api\/books\/([^/]+)\/epub\/resource\/(.*)$/.exec(pathname);
      const rawResourceBookId = epubResourceMatch?.[1];
      const rawResourcePath = epubResourceMatch?.[2];
      if (rawResourceBookId !== undefined && rawResourcePath !== undefined) {
        if (method !== "GET") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawResourceBookId, "book");
        const resource = yield* library.getEpubResource(
          bookId,
          rawResourcePath,
        );
        if (resource === null) {
          return errorResponse(
            404,
            "NotFoundError",
            `EPUB resource "${rawResourcePath}" for book ${bookId} not found`,
          );
        }
        return new Response(Buffer.from(resource.bytes), {
          status: 200,
          headers: {
            "content-type": resource.contentType,
            "x-content-type-options": "nosniff",
            "content-security-policy":
              "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self'; object-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'",
          },
        });
      }

      const applyMetadataMatch =
        /^\/api\/books\/([^/]+)\/apply-metadata$/.exec(pathname);
      const rawApplyBookId = applyMetadataMatch?.[1];
      if (rawApplyBookId !== undefined) {
        if (method !== "POST") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }
        const bookId = yield* parsePositiveIntId(rawApplyBookId, "book");
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(ApplyMetadataInput, rawBody);
        const updated = yield* library.applyMetadata(bookId, input);
        return jsonResponse(updated, 200);
      }

      const bookMatch = /^\/api\/books\/([^/]+)$/.exec(pathname);
      const rawId = bookMatch?.[1];
      if (rawId !== undefined) {
        if (method !== "GET" && method !== "PATCH" && method !== "DELETE") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }

        const bookId = yield* parsePositiveIntId(rawId, "book");

        if (method === "GET") {
          const book = yield* library.getBook(bookId);
          return jsonResponse(book, 200);
        }
        if (method === "PATCH") {
          const rawBody = yield* parseJsonBody(request);
          const input = yield* decodeInput(UpdateBookInput, rawBody);
          const updated = yield* library.updateBook(bookId, input);
          return jsonResponse(updated, 200);
        }
        const deleted = yield* library.deleteBook(bookId);
        return jsonResponse(deleted, 200);
      }

      if (pathname === "/api/collections") {
        if (method === "GET") {
          const collections = yield* library.listCollections();
          return jsonResponse(collections, 200);
        }
        if (method === "POST") {
          const rawBody = yield* parseJsonBody(request);
          const input = yield* decodeInput(CreateCollectionInput, rawBody);
          const created = yield* library.createCollection(input);
          return jsonResponse(created, 201);
        }
        return errorResponse(
          405,
          "MethodNotAllowedError",
          `Method ${method} not allowed on ${pathname}`,
        );
      }

      const collectionBooksMatch =
        /^\/api\/collections\/([^/]+)\/books$/.exec(pathname);
      const rawCollectionBooksId = collectionBooksMatch?.[1];
      if (rawCollectionBooksId !== undefined) {
        if (method !== "POST" && method !== "DELETE" && method !== "PUT") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }

        const collectionId = yield* parsePositiveIntId(
          rawCollectionBooksId,
          "collection",
        );
        const rawBody = yield* parseJsonBody(request);
        const input = yield* decodeInput(CollectionBooksInput, rawBody);

        if (method === "POST") {
          const updated = yield* library.addBooksToCollection(
            collectionId,
            input.bookIds,
          );
          return jsonResponse(updated, 200);
        }
        if (method === "DELETE") {
          const updated = yield* library.removeBooksFromCollection(
            collectionId,
            input.bookIds,
          );
          return jsonResponse(updated, 200);
        }
        const updated = yield* library.setCollectionBooks(
          collectionId,
          input.bookIds,
        );
        return jsonResponse(updated, 200);
      }

      const collectionMatch = /^\/api\/collections\/([^/]+)$/.exec(pathname);
      const rawCollectionId = collectionMatch?.[1];
      if (rawCollectionId !== undefined) {
        if (method !== "GET" && method !== "PATCH" && method !== "DELETE") {
          return errorResponse(
            405,
            "MethodNotAllowedError",
            `Method ${method} not allowed on ${pathname}`,
          );
        }

        const collectionId = yield* parsePositiveIntId(
          rawCollectionId,
          "collection",
        );

        if (method === "GET") {
          const collection = yield* library.getCollection(collectionId);
          return jsonResponse(collection, 200);
        }
        if (method === "PATCH") {
          const rawBody = yield* parseJsonBody(request);
          const input = yield* decodeInput(UpdateCollectionInput, rawBody);
          const updated = yield* library.updateCollection(collectionId, input);
          return jsonResponse(updated, 200);
        }
        const deleted = yield* library.deleteCollection(collectionId);
        return jsonResponse(deleted, 200);
      }

      return errorResponse(
        404,
        "NotFoundError",
        `Route ${method} ${pathname} not found`,
      );
    });

  return program.pipe(
    Effect.catchTags({
      ValidationError: (err) =>
        Effect.succeed(
          errorResponse(
            400,
            err._tag,
            err.message,
            err.field !== undefined ? { field: err.field } : undefined,
          ),
        ),
      BookNotFoundError: (err) =>
        Effect.succeed(
          errorResponse(404, err._tag, err.message, { bookId: err.bookId }),
        ),
      CollectionNotFoundError: (err) =>
        Effect.succeed(
          errorResponse(404, err._tag, err.message, {
            collectionId: err.collectionId,
          }),
        ),
      HighlightNotFoundError: (err) =>
        Effect.succeed(
          errorResponse(404, err._tag, err.message, {
            highlightId: err.highlightId,
          }),
        ),
      MetadataFetchError: (err) =>
        Effect.succeed(
          errorResponse(
            502,
            err._tag,
            err.message,
            err.provider !== undefined ? { provider: err.provider } : undefined,
          ),
        ),
      CalibreMissingError: (err) =>
        Effect.succeed(
          errorResponse(
            422,
            err._tag,
            err.message,
            err.searchedPaths !== undefined
              ? { searchedPaths: err.searchedPaths }
              : undefined,
          ),
        ),
      ConversionError: (err) =>
        Effect.succeed(
          errorResponse(502, err._tag, err.message, {
            sourceFormat: err.sourceFormat,
            targetFormat: err.targetFormat,
          }),
        ),
      KindleTransportError: (err) =>
        Effect.succeed(
          errorResponse(
            502,
            err._tag,
            err.message,
            err.transport !== undefined
              ? { transport: err.transport }
              : undefined,
          ),
        ),
      StorageError: (err) =>
        Effect.succeed(
          errorResponse(
            500,
            err._tag,
            err.message,
            err.path !== undefined ? { path: err.path } : undefined,
          ),
        ),
      DatabaseError: (err) =>
        Effect.succeed(
          errorResponse(
            500,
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
        errorResponse(
          500,
          "InternalServerError",
          defect instanceof Error ? defect.message : String(defect),
        ),
      ),
    ),
  );
}

export interface HttpRouter {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

export function createRouter<E>(
  layer: Layer.Layer<LibraryService, E>,
): HttpRouter {
  const runtime = ManagedRuntime.make(layer);

  return {
    handle: (request: Request) =>
      runtime.runPromise(handleRequest(request)).catch((cause) =>
        errorResponse(
          500,
          "InternalServerError",
          cause instanceof Error ? cause.message : String(cause),
        ),
      ),
    dispose: () => runtime.dispose(),
  };
}
