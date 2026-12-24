import { Either, ParseResult, Schema } from "effect";
import {
  Book,
  CalibreImportPreview,
  CalibreImportResult,
  Collection,
  DeviceProfile,
  EpubManifest,
  ErrorResponse,
  HealthResponse,
  Highlight,
  ImportBookResponse,
  ImportClippingsResult,
  LibraryFacets,
  MetadataCandidate,
  ReadingProgress,
  SyncStatus,
  type ApplyMetadataInputEncoded,
  type CreateBookInputEncoded,
  type CreateCollectionInputEncoded,
  type ImportClippingsInputEncoded,
  type ListBooksQueryEncoded,
  type ListHighlightsQueryEncoded,
  type MetadataSearchQueryEncoded,
  type SyncBookInput,
  type UpdateBookInput,
  type UpdateCollectionInput,
  type UpdateDeviceProfileInput,
  type UpdateReadingProgressInput,
} from "@folio/schema";

export const DEFAULT_DAEMON_BASE_URL = "http://127.0.0.1:4747";

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface FetchRequestInit {
  readonly method?: HttpMethod;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (
  input: string,
  init?: FetchRequestInit,
) => Promise<FetchResponseLike>;

export interface FolioClientOptions {
  readonly baseUrl?: string;
  readonly fetch?: FetchLike;
}

export interface ImportBookOptions {
  readonly collectionIds?: readonly number[];
  readonly tags?: readonly string[];
}

export class DaemonConnectionError extends Error {
  readonly _tag = "DaemonConnectionError";
  readonly baseUrl: string;
  override readonly cause?: unknown;

  constructor(baseUrl: string, cause?: unknown) {
    super(
      `Cannot reach Folio daemon at ${baseUrl}. Start it with \`bun run daemon\`.`,
    );
    this.name = "DaemonConnectionError";
    this.baseUrl = baseUrl;
    this.cause = cause;
  }
}

export class ApiError extends Error {
  readonly _tag = "ApiError";
  readonly status: number;
  readonly errorTag: string;
  readonly details?: unknown;

  constructor(
    status: number,
    errorTag: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errorTag = errorTag;
    this.details = details;
  }
}

export class SchemaDecodeError extends Error {
  readonly _tag = "SchemaDecodeError";
  readonly endpoint: string;
  override readonly cause?: unknown;

  constructor(endpoint: string, message: string, cause?: unknown) {
    super(`Invalid response from ${endpoint}: ${message}`);
    this.name = "SchemaDecodeError";
    this.endpoint = endpoint;
    this.cause = cause;
  }
}

export type FolioClientError =
  | DaemonConnectionError
  | ApiError
  | SchemaDecodeError;

const BooksArraySchema = Schema.Array(Book);
const CollectionsArraySchema = Schema.Array(Collection);
const HighlightsArraySchema = Schema.Array(Highlight);
const MetadataCandidatesArraySchema = Schema.Array(MetadataCandidate);
const NullableReadingProgressSchema = Schema.NullOr(ReadingProgress);

function encodeRelativeResourcePath(resourcePath: string): string {
  const hashIndex = resourcePath.indexOf("#");
  const rawPath =
    hashIndex >= 0 ? resourcePath.slice(0, hashIndex) : resourcePath;
  const fragment = hashIndex >= 0 ? resourcePath.slice(hashIndex + 1) : null;
  const trimmed = rawPath.replace(/^\/+/, "");
  const encodedPath = trimmed
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
  return fragment !== null && fragment.length > 0
    ? `${encodedPath}#${fragment}`
    : encodedPath;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.replace(/\/+$/, "");
}

function buildListHighlightsSearchParams(
  query?: Partial<ListHighlightsQueryEncoded>,
): string {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.bookId !== undefined) {
    params.set("bookId", String(query.bookId));
  }
  if (query.search !== undefined) {
    const trimmed = query.search.trim();
    if (trimmed.length > 0) {
      params.set("search", trimmed);
    }
  }
  if (query.limit !== undefined) {
    params.set("limit", String(query.limit));
  }
  const serialized = params.toString();
  return serialized.length > 0 ? `?${serialized}` : "";
}

function buildMetadataSearchParams(
  query: Partial<MetadataSearchQueryEncoded>,
): string {
  const params = new URLSearchParams();
  if (query.title !== undefined) {
    const trimmed = query.title.trim();
    if (trimmed.length > 0) params.set("title", trimmed);
  }
  if (query.author !== undefined) {
    const trimmed = query.author.trim();
    if (trimmed.length > 0) params.set("author", trimmed);
  }
  if (query.isbn !== undefined) {
    const trimmed = query.isbn.trim();
    if (trimmed.length > 0) params.set("isbn", trimmed);
  }
  if (query.limit !== undefined) {
    params.set("limit", String(query.limit));
  }
  const serialized = params.toString();
  return serialized.length > 0 ? `?${serialized}` : "";
}

function buildListBooksSearchParams(
  query?: Partial<ListBooksQueryEncoded>,
): string {
  if (!query) return "";
  const params = new URLSearchParams();

  if (query.search !== undefined) {
    const trimmed = query.search.trim();
    if (trimmed.length > 0) {
      params.set("search", trimmed);
    }
  }
  if (query.collectionId !== undefined) {
    params.set("collectionId", String(query.collectionId));
  }
  if (query.tag !== undefined) {
    params.set("tag", query.tag);
  }
  if (query.author !== undefined) {
    params.set("author", query.author);
  }
  if (query.series !== undefined) {
    params.set("series", query.series);
  }
  if (query.status !== undefined) {
    params.set("status", query.status);
  }
  if (query.syncedOnly !== undefined) {
    params.set("syncedOnly", String(query.syncedOnly));
  }
  if (query.sortBy !== undefined) {
    params.set("sortBy", query.sortBy);
  }
  if (query.sortDir !== undefined) {
    params.set("sortDir", query.sortDir);
  }
  if (query.limit !== undefined) {
    params.set("limit", String(query.limit));
  }
  if (query.offset !== undefined) {
    params.set("offset", String(query.offset));
  }

  const serialized = params.toString();
  return serialized.length > 0 ? `?${serialized}` : "";
}

export class FolioClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: FolioClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(
      options.baseUrl ?? DEFAULT_DAEMON_BASE_URL,
    );
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  getCoverUrl(bookId: number, cacheBust?: string | number): string {
    const base = `${this.baseUrl}/api/books/${bookId}/cover`;
    if (cacheBust === undefined) return base;
    return `${base}?v=${encodeURIComponent(String(cacheBust))}`;
  }

  getFormatFileUrl(bookId: number, format: string): string {
    const normalized = format.trim().toLowerCase();
    return `${this.baseUrl}/api/books/${bookId}/formats/${encodeURIComponent(normalized)}/file`;
  }

  getEpubResourceUrl(bookId: number, resourcePath: string): string {
    const encoded = encodeRelativeResourcePath(resourcePath);
    return `${this.baseUrl}/api/books/${bookId}/epub/resource/${encoded}`;
  }

  async getReadingProgress(bookId: number): Promise<ReadingProgress | null> {
    return this.request(
      `/api/books/${bookId}/progress`,
      NullableReadingProgressSchema,
    );
  }

  async updateReadingProgress(
    bookId: number,
    input: UpdateReadingProgressInput,
  ): Promise<ReadingProgress> {
    return this.request(`/api/books/${bookId}/progress`, ReadingProgress, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  async getEpubManifest(bookId: number): Promise<EpubManifest> {
    return this.request(`/api/books/${bookId}/epub/manifest`, EpubManifest);
  }

  async getHealth(): Promise<HealthResponse> {
    return this.request("/health", HealthResponse);
  }

  async getFacets(): Promise<LibraryFacets> {
    return this.request("/api/facets", LibraryFacets);
  }

  async listBooks(
    query?: Partial<ListBooksQueryEncoded>,
  ): Promise<readonly Book[]> {
    const qs = buildListBooksSearchParams(query);
    return this.request(`/api/books${qs}`, BooksArraySchema);
  }

  async getBook(id: number): Promise<Book> {
    return this.request(`/api/books/${id}`, Book);
  }

  async createBook(input: CreateBookInputEncoded): Promise<Book> {
    return this.request("/api/books", Book, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async updateBook(id: number, input: UpdateBookInput): Promise<Book> {
    return this.request(`/api/books/${id}`, Book, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  }

  async deleteBook(id: number): Promise<Book> {
    return this.request(`/api/books/${id}`, Book, {
      method: "DELETE",
    });
  }

  async importBookByPath(
    filePath: string,
    options?: ImportBookOptions,
  ): Promise<ImportBookResponse> {
    const payload: Record<string, unknown> = { filePath };
    if (options?.collectionIds !== undefined) {
      payload.collectionIds = options.collectionIds;
    }
    if (options?.tags !== undefined) {
      payload.tags = options.tags;
    }
    return this.request("/api/books/import", ImportBookResponse, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async previewCalibreImport(
    calibreDir: string,
  ): Promise<CalibreImportPreview> {
    return this.request("/api/import/calibre/preview", CalibreImportPreview, {
      method: "POST",
      body: JSON.stringify({ calibreDir }),
    });
  }

  async importCalibreLibrary(calibreDir: string): Promise<CalibreImportResult> {
    return this.request("/api/import/calibre", CalibreImportResult, {
      method: "POST",
      body: JSON.stringify({ calibreDir }),
    });
  }

  async listCollections(): Promise<readonly Collection[]> {
    return this.request("/api/collections", CollectionsArraySchema);
  }

  async createCollection(
    input: CreateCollectionInputEncoded,
  ): Promise<Collection> {
    return this.request("/api/collections", Collection, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async updateCollection(
    id: number,
    input: UpdateCollectionInput,
  ): Promise<Collection> {
    return this.request(`/api/collections/${id}`, Collection, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  }

  async deleteCollection(id: number): Promise<Collection> {
    return this.request(`/api/collections/${id}`, Collection, {
      method: "DELETE",
    });
  }

  async addBooksToCollection(
    collectionId: number,
    bookIds: readonly number[],
  ): Promise<Collection> {
    return this.request(`/api/collections/${collectionId}/books`, Collection, {
      method: "POST",
      body: JSON.stringify({ bookIds }),
    });
  }

  async removeBooksFromCollection(
    collectionId: number,
    bookIds: readonly number[],
  ): Promise<Collection> {
    return this.request(`/api/collections/${collectionId}/books`, Collection, {
      method: "DELETE",
      body: JSON.stringify({ bookIds }),
    });
  }

  async searchMetadata(
    query: Partial<MetadataSearchQueryEncoded>,
  ): Promise<readonly MetadataCandidate[]> {
    const qs = buildMetadataSearchParams(query);
    return this.request(
      `/api/metadata/search${qs}`,
      MetadataCandidatesArraySchema,
    );
  }

  async applyMetadata(
    bookId: number,
    input: ApplyMetadataInputEncoded,
  ): Promise<Book> {
    return this.request(`/api/books/${bookId}/apply-metadata`, Book, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async listHighlights(
    query?: Partial<ListHighlightsQueryEncoded>,
  ): Promise<readonly Highlight[]> {
    const qs = buildListHighlightsSearchParams(query);
    return this.request(`/api/highlights${qs}`, HighlightsArraySchema);
  }

  async importClippings(
    input: ImportClippingsInputEncoded,
  ): Promise<ImportClippingsResult> {
    return this.request("/api/highlights/import", ImportClippingsResult, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async deleteHighlight(id: number): Promise<Highlight> {
    return this.request(`/api/highlights/${id}`, Highlight, {
      method: "DELETE",
    });
  }

  async getDeviceProfile(): Promise<DeviceProfile> {
    return this.request("/api/device/profile", DeviceProfile);
  }

  async updateDeviceProfile(
    input: UpdateDeviceProfileInput,
  ): Promise<DeviceProfile> {
    return this.request("/api/device/profile", DeviceProfile, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  async getDeviceStatus(): Promise<SyncStatus> {
    return this.request("/api/device/status", SyncStatus);
  }

  async syncBookToKindle(
    bookId: number,
    input?: SyncBookInput,
  ): Promise<Book> {
    return this.request(
      `/api/books/${bookId}/sync`,
      Book,
      input !== undefined
        ? {
            method: "POST",
            body: JSON.stringify(input),
          }
        : {
            method: "POST",
          },
    );
  }

  async unsyncBookFromKindle(bookId: number): Promise<Book> {
    return this.request(`/api/books/${bookId}/sync`, Book, {
      method: "DELETE",
    });
  }

  private async request<A, I>(
    path: string,
    schema: Schema.Schema<A, I>,
    init?: FetchRequestInit,
  ): Promise<A> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...init?.headers,
    };
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers,
      });
    } catch (cause) {
      throw new DaemonConnectionError(this.baseUrl, cause);
    }

    if (!response.ok) {
      throw await this.buildApiError(response);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch (cause) {
      throw new SchemaDecodeError(path, "Response body is not valid JSON", cause);
    }

    const decoded = Schema.decodeUnknownEither(schema)(json);
    if (Either.isLeft(decoded)) {
      throw new SchemaDecodeError(
        path,
        ParseResult.TreeFormatter.formatErrorSync(decoded.left),
        decoded.left,
      );
    }
    return decoded.right;
  }

  private async buildApiError(response: FetchResponseLike): Promise<ApiError> {
    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }

    if (rawBody !== null) {
      const parsed = Schema.decodeUnknownEither(ErrorResponse)(rawBody);
      if (Either.isRight(parsed)) {
        return new ApiError(
          response.status,
          parsed.right.error,
          parsed.right.message,
          parsed.right.details,
        );
      }
    }

    return new ApiError(
      response.status,
      "HttpError",
      `Request failed with status ${response.status}`,
    );
  }
}
