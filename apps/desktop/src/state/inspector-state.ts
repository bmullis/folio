import type {
  ApplyMetadataInputEncoded,
  Book,
  MetadataCandidate,
  MetadataSource,
  ReadingStatus,
  UpdateBookInput,
} from "@folio/schema";

export interface BookDraft {
  readonly title: string;
  readonly authorsText: string;
  readonly series: string;
  readonly seriesIndexText: string;
  readonly rating: number | null;
  readonly readingStatus: ReadingStatus;
  readonly description: string;
  readonly publisher: string;
  readonly publishedDate: string;
  readonly isbn: string;
  readonly tags: readonly string[];
  readonly collectionIds: readonly number[];
}

export interface BookDraftDiffResult {
  readonly input: UpdateBookInput;
  readonly hasChanges: boolean;
  readonly error: string | null;
}

export function createBookDraft(book: Book): BookDraft {
  return {
    title: book.title,
    authorsText: book.authors.join(", "),
    series: book.series ?? "",
    seriesIndexText: book.seriesIndex !== null ? String(book.seriesIndex) : "",
    rating: book.rating !== null && book.rating > 0 ? book.rating : null,
    readingStatus: book.readingStatus,
    description: book.description ?? "",
    publisher: book.publisher ?? "",
    publishedDate: book.publishedDate ?? "",
    isbn: book.isbn ?? "",
    tags: [...book.tags],
    collectionIds: [...book.collectionIds],
  };
}

export function parseAuthorsText(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function addTagToDraft(draft: BookDraft, rawTag: string): BookDraft {
  const trimmed = rawTag.trim();
  if (trimmed.length === 0) return draft;
  const lower = trimmed.toLowerCase();
  if (draft.tags.some((existing) => existing.toLowerCase() === lower)) {
    return draft;
  }
  return {
    ...draft,
    tags: [...draft.tags, trimmed],
  };
}

export function removeTagFromDraft(
  draft: BookDraft,
  tagToRemove: string,
): BookDraft {
  const lower = tagToRemove.toLowerCase();
  const next = draft.tags.filter((tag) => tag.toLowerCase() !== lower);
  if (next.length === draft.tags.length) return draft;
  return {
    ...draft,
    tags: next,
  };
}

export function toggleCollectionInDraft(
  draft: BookDraft,
  collectionId: number,
): BookDraft {
  const exists = draft.collectionIds.includes(collectionId);
  const next = exists
    ? draft.collectionIds.filter((id) => id !== collectionId)
    : [...draft.collectionIds, collectionId];
  return {
    ...draft,
    collectionIds: next,
  };
}

function normalizeNullableString(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function stringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizedTagArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  const normA = a.map((t) => t.trim().toLowerCase()).sort();
  const normB = b.map((t) => t.trim().toLowerCase()).sort();
  return stringArraysEqual(normA, normB);
}

function numberSetsEqual(a: readonly number[], b: readonly number[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const val of setA) {
    if (!setB.has(val)) return false;
  }
  return true;
}

export function buildUpdateBookDiff(
  book: Book,
  draft: BookDraft,
): BookDraftDiffResult {
  const trimmedTitle = draft.title.trim();
  if (trimmedTitle.length === 0) {
    return {
      input: {},
      hasChanges: false,
      error: "Title cannot be empty.",
    };
  }

  const trimmedSeriesIndex = draft.seriesIndexText.trim();
  let parsedSeriesIndex: number | null = null;
  if (trimmedSeriesIndex.length > 0) {
    const num = Number(trimmedSeriesIndex);
    if (!Number.isFinite(num)) {
      return {
        input: {},
        hasChanges: false,
        error: "Series index must be a valid number.",
      };
    }
    parsedSeriesIndex = num;
  }

  const patch: {
    title?: string;
    authors?: string[];
    series?: string | null;
    seriesIndex?: number | null;
    rating?: number | null;
    readingStatus?: ReadingStatus;
    description?: string | null;
    publisher?: string | null;
    publishedDate?: string | null;
    isbn?: string | null;
    tags?: string[];
    collectionIds?: number[];
  } = {};

  let hasChanges = false;

  if (trimmedTitle !== book.title) {
    patch.title = trimmedTitle;
    hasChanges = true;
  }

  const nextAuthors = parseAuthorsText(draft.authorsText);
  if (!stringArraysEqual(nextAuthors, book.authors)) {
    patch.authors = nextAuthors;
    hasChanges = true;
  }

  const nextSeries = normalizeNullableString(draft.series);
  const currentSeries = book.series !== null ? normalizeNullableString(book.series) : null;
  if (nextSeries !== currentSeries) {
    patch.series = nextSeries;
    hasChanges = true;
  }

  if (parsedSeriesIndex !== book.seriesIndex) {
    patch.seriesIndex = parsedSeriesIndex;
    hasChanges = true;
  }

  const currentRating =
    book.rating !== null && book.rating > 0 ? book.rating : null;
  const nextRating =
    draft.rating !== null && draft.rating > 0 ? draft.rating : null;
  if (nextRating !== currentRating) {
    patch.rating = nextRating;
    hasChanges = true;
  }

  if (draft.readingStatus !== book.readingStatus) {
    patch.readingStatus = draft.readingStatus;
    hasChanges = true;
  }

  const nextDescription = normalizeNullableString(draft.description);
  const currentDescription =
    book.description !== null ? normalizeNullableString(book.description) : null;
  if (nextDescription !== currentDescription) {
    patch.description = nextDescription;
    hasChanges = true;
  }

  const nextPublisher = normalizeNullableString(draft.publisher);
  const currentPublisher =
    book.publisher !== null ? normalizeNullableString(book.publisher) : null;
  if (nextPublisher !== currentPublisher) {
    patch.publisher = nextPublisher;
    hasChanges = true;
  }

  const nextPublishedDate = normalizeNullableString(draft.publishedDate);
  const currentPublishedDate =
    book.publishedDate !== null
      ? normalizeNullableString(book.publishedDate)
      : null;
  if (nextPublishedDate !== currentPublishedDate) {
    patch.publishedDate = nextPublishedDate;
    hasChanges = true;
  }

  const nextIsbn = normalizeNullableString(draft.isbn);
  const currentIsbn =
    book.isbn !== null ? normalizeNullableString(book.isbn) : null;
  if (nextIsbn !== currentIsbn) {
    patch.isbn = nextIsbn;
    hasChanges = true;
  }

  if (!normalizedTagArraysEqual(draft.tags, book.tags)) {
    patch.tags = [...draft.tags];
    hasChanges = true;
  }

  if (!numberSetsEqual(draft.collectionIds, book.collectionIds)) {
    patch.collectionIds = [...draft.collectionIds];
    hasChanges = true;
  }

  return {
    input: patch,
    hasChanges,
    error: null,
  };
}

export interface EnrichmentQuery {
  readonly title: string;
  readonly author: string;
  readonly isbn: string;
}

export interface EnrichmentFieldSelection {
  readonly title: boolean;
  readonly authors: boolean;
  readonly publisher: boolean;
  readonly publishedDate: boolean;
  readonly description: boolean;
  readonly isbn: boolean;
  readonly tags: boolean;
  readonly cover: boolean;
}

export type EnrichmentFieldKey = keyof EnrichmentFieldSelection;

export interface EnrichmentState {
  readonly open: boolean;
  readonly query: EnrichmentQuery;
  readonly searching: boolean;
  readonly hasSearched: boolean;
  readonly candidates: readonly MetadataCandidate[];
  readonly selectedIndex: number | null;
  readonly fields: EnrichmentFieldSelection;
  readonly applying: boolean;
  readonly error: string | null;
}

export type EnrichmentAction =
  | { readonly type: "OPEN"; readonly book: Book }
  | { readonly type: "CLOSE" }
  | {
      readonly type: "SET_QUERY_FIELD";
      readonly field: keyof EnrichmentQuery;
      readonly value: string;
    }
  | { readonly type: "SEARCH_STARTED" }
  | {
      readonly type: "SEARCH_SUCCEEDED";
      readonly candidates: readonly MetadataCandidate[];
    }
  | { readonly type: "SEARCH_FAILED"; readonly message: string }
  | { readonly type: "SELECT_CANDIDATE"; readonly index: number }
  | { readonly type: "TOGGLE_FIELD"; readonly field: EnrichmentFieldKey }
  | { readonly type: "APPLY_STARTED" }
  | { readonly type: "APPLY_SUCCEEDED" }
  | { readonly type: "APPLY_FAILED"; readonly message: string };

export function createDefaultEnrichmentFields(): EnrichmentFieldSelection {
  return {
    title: true,
    authors: true,
    publisher: true,
    publishedDate: true,
    description: true,
    isbn: true,
    tags: true,
    cover: true,
  };
}

export function createInitialEnrichmentState(
  book?: Book | null,
): EnrichmentState {
  return {
    open: false,
    query: {
      title: book?.title ?? "",
      author: book?.authors[0] ?? "",
      isbn: book?.isbn ?? "",
    },
    searching: false,
    hasSearched: false,
    candidates: [],
    selectedIndex: null,
    fields: createDefaultEnrichmentFields(),
    applying: false,
    error: null,
  };
}

export function enrichmentReducer(
  state: EnrichmentState,
  action: EnrichmentAction,
): EnrichmentState {
  switch (action.type) {
    case "OPEN":
      return {
        open: true,
        query: {
          title: action.book.title,
          author: action.book.authors[0] ?? "",
          isbn: action.book.isbn ?? "",
        },
        searching: false,
        hasSearched: false,
        candidates: [],
        selectedIndex: null,
        fields: createDefaultEnrichmentFields(),
        applying: false,
        error: null,
      };
    case "CLOSE":
      return {
        ...state,
        open: false,
        searching: false,
        applying: false,
        error: null,
      };
    case "SET_QUERY_FIELD":
      return {
        ...state,
        query: {
          ...state.query,
          [action.field]: action.value,
        },
      };
    case "SEARCH_STARTED":
      return {
        ...state,
        searching: true,
        error: null,
      };
    case "SEARCH_SUCCEEDED":
      return {
        ...state,
        searching: false,
        hasSearched: true,
        candidates: action.candidates,
        selectedIndex: action.candidates.length > 0 ? 0 : null,
        error: null,
      };
    case "SEARCH_FAILED":
      return {
        ...state,
        searching: false,
        hasSearched: true,
        error: action.message,
      };
    case "SELECT_CANDIDATE":
      return {
        ...state,
        selectedIndex:
          action.index >= 0 && action.index < state.candidates.length
            ? action.index
            : state.selectedIndex,
        error: null,
      };
    case "TOGGLE_FIELD":
      return {
        ...state,
        fields: {
          ...state.fields,
          [action.field]: !state.fields[action.field],
        },
      };
    case "APPLY_STARTED":
      return {
        ...state,
        applying: true,
        error: null,
      };
    case "APPLY_SUCCEEDED":
      return {
        ...state,
        open: false,
        applying: false,
        error: null,
      };
    case "APPLY_FAILED":
      return {
        ...state,
        applying: false,
        error: action.message,
      };
  }
}

export function buildApplyMetadataInput(
  candidate: MetadataCandidate,
  fields: EnrichmentFieldSelection,
): ApplyMetadataInputEncoded {
  const payload: {
    title?: string;
    authors?: string[];
    description?: string | null;
    publisher?: string | null;
    publishedDate?: string | null;
    isbn?: string | null;
    tags?: string[];
    coverUrl?: string;
    downloadCover: boolean;
  } = {
    downloadCover: false,
  };

  if (fields.title && candidate.title.trim().length > 0) {
    payload.title = candidate.title.trim();
  }
  if (fields.authors && candidate.authors.length > 0) {
    payload.authors = [...candidate.authors];
  }
  if (fields.publisher && candidate.publisher !== undefined) {
    payload.publisher = candidate.publisher;
  }
  if (fields.publishedDate && candidate.publishedDate !== undefined) {
    payload.publishedDate = candidate.publishedDate;
  }
  if (fields.description && candidate.description !== undefined) {
    payload.description = candidate.description;
  }
  if (fields.isbn && candidate.isbn !== undefined) {
    payload.isbn = candidate.isbn;
  }
  if (fields.tags && candidate.tags.length > 0) {
    payload.tags = [...candidate.tags];
  }
  if (fields.cover && candidate.coverUrl !== undefined) {
    payload.coverUrl = candidate.coverUrl;
    payload.downloadCover = true;
  }

  return payload;
}

export function hasApplicableEnrichmentFields(
  candidate: MetadataCandidate,
  fields: EnrichmentFieldSelection,
): boolean {
  return (
    (fields.title && candidate.title.trim().length > 0) ||
    (fields.authors && candidate.authors.length > 0) ||
    (fields.publisher && candidate.publisher !== undefined) ||
    (fields.publishedDate && candidate.publishedDate !== undefined) ||
    (fields.description && candidate.description !== undefined) ||
    (fields.isbn && candidate.isbn !== undefined) ||
    (fields.tags && candidate.tags.length > 0) ||
    (fields.cover && candidate.coverUrl !== undefined)
  );
}

export function getMetadataSourceLabel(source: MetadataSource): string {
  switch (source) {
    case "openlibrary":
      return "Open Library";
    case "googlebooks":
      return "Google Books";
  }
}

export type CollectionDialogState =
  | { readonly mode: "closed" }
  | {
      readonly mode: "create";
      readonly name: string;
      readonly symbolName: string;
      readonly submitting: boolean;
      readonly error: string | null;
    }
  | {
      readonly mode: "rename";
      readonly collectionId: number;
      readonly name: string;
      readonly symbolName: string;
      readonly submitting: boolean;
      readonly error: string | null;
    }
  | {
      readonly mode: "delete";
      readonly collectionId: number;
      readonly collectionName: string;
      readonly submitting: boolean;
      readonly error: string | null;
    };

export const COLLECTION_SYMBOL_OPTIONS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly symbolName: string;
}> = [
  { id: "folder", label: "Folder", symbolName: "folder" },
  { id: "star", label: "Star", symbolName: "star" },
  { id: "bookmark", label: "Bookmark", symbolName: "bookmark" },
  { id: "books.vertical", label: "Books", symbolName: "books.vertical" },
  { id: "heart", label: "Heart", symbolName: "heart" },
  { id: "sparkles", label: "Sparkles", symbolName: "sparkles" },
  { id: "flame", label: "Flame", symbolName: "flame" },
  { id: "graduationcap", label: "Study", symbolName: "graduationcap" },
  { id: "globe", label: "World", symbolName: "globe" },
];

export function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const kb = sizeBytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}
