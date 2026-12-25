import type {
  Book,
  BookSortField,
  HealthResponse,
  LibraryFacets,
  ListBooksQueryEncoded,
  ReadingStatus,
  SortDirection,
} from "@folio/schema";

export type SidebarSelection =
  | { readonly kind: "all" }
  | { readonly kind: "status"; readonly status: ReadingStatus }
  | { readonly kind: "synced" }
  | { readonly kind: "highlights" }
  | { readonly kind: "kindle" }
  | { readonly kind: "collection"; readonly collectionId: number }
  | { readonly kind: "author"; readonly author: string }
  | { readonly kind: "series"; readonly series: string }
  | { readonly kind: "tag"; readonly tag: string };

export type ViewMode = "grid" | "list";
export type DaemonConnectionState = "connecting" | "connected" | "disconnected";

export interface SidebarItemDescriptor {
  readonly id: string;
  readonly parentId?: string;
  readonly label: string;
  readonly symbolName?: string;
  readonly badge?: string;
  readonly isSection?: boolean;
}

export interface LibraryState {
  readonly connectionState: DaemonConnectionState;
  readonly connectionError: string | null;
  readonly health: HealthResponse | null;
  readonly facets: LibraryFacets | null;
  readonly books: readonly Book[];
  readonly loadingBooks: boolean;
  readonly booksError: string | null;
  readonly selection: SidebarSelection;
  readonly viewMode: ViewMode;
  readonly searchQuery: string;
  readonly sortBy: BookSortField;
  readonly sortDir: SortDirection;
  readonly selectedBookId: number | null;
}

export type LibraryAction =
  | { readonly type: "CONNECTION_CHECKING" }
  | { readonly type: "CONNECTION_SUCCEEDED"; readonly health: HealthResponse }
  | { readonly type: "CONNECTION_FAILED"; readonly message: string }
  | { readonly type: "FACETS_LOADED"; readonly facets: LibraryFacets }
  | { readonly type: "BOOKS_LOADING" }
  | { readonly type: "BOOKS_LOADED"; readonly books: readonly Book[] }
  | { readonly type: "BOOKS_LOAD_FAILED"; readonly message: string }
  | { readonly type: "SELECT_SIDEBAR"; readonly selection: SidebarSelection }
  | { readonly type: "SET_VIEW_MODE"; readonly viewMode: ViewMode }
  | { readonly type: "SET_SEARCH_QUERY"; readonly searchQuery: string }
  | { readonly type: "SET_SORT_BY"; readonly sortBy: BookSortField }
  | { readonly type: "SET_SORT_DIR"; readonly sortDir: SortDirection }
  | { readonly type: "TOGGLE_SORT_DIR" }
  | { readonly type: "SELECT_BOOK"; readonly bookId: number | null }
  | { readonly type: "BOOK_UPDATED"; readonly book: Book }
  | { readonly type: "BOOK_DELETED"; readonly bookId: number };

export function createInitialLibraryState(): LibraryState {
  return {
    connectionState: "connecting",
    connectionError: null,
    health: null,
    facets: null,
    books: [],
    loadingBooks: false,
    booksError: null,
    selection: { kind: "all" },
    viewMode: "grid",
    searchQuery: "",
    sortBy: "updated_at",
    sortDir: "desc",
    selectedBookId: null,
  };
}

export function defaultSortDirForField(field: BookSortField): SortDirection {
  switch (field) {
    case "title":
    case "authors":
    case "series":
      return "asc";
    case "updated_at":
    case "created_at":
    case "rating":
      return "desc";
  }
}

export function libraryReducer(
  state: LibraryState,
  action: LibraryAction,
): LibraryState {
  switch (action.type) {
    case "CONNECTION_CHECKING":
      if (state.connectionState === "connected") {
        return state;
      }
      return {
        ...state,
        connectionState: "connecting",
        connectionError: null,
      };
    case "CONNECTION_SUCCEEDED":
      return {
        ...state,
        connectionState: "connected",
        connectionError: null,
        health: action.health,
      };
    case "CONNECTION_FAILED":
      return {
        ...state,
        connectionState: "disconnected",
        connectionError: action.message,
        loadingBooks: false,
      };
    case "FACETS_LOADED":
      return {
        ...state,
        facets: action.facets,
      };
    case "BOOKS_LOADING":
      return {
        ...state,
        loadingBooks: true,
        booksError: null,
      };
    case "BOOKS_LOADED":
      return {
        ...state,
        books: action.books,
        loadingBooks: false,
        booksError: null,
      };
    case "BOOKS_LOAD_FAILED":
      return {
        ...state,
        loadingBooks: false,
        booksError: action.message,
      };
    case "SELECT_SIDEBAR":
      return {
        ...state,
        selection: action.selection,
        selectedBookId:
          action.selection.kind === "highlights" ||
          action.selection.kind === "kindle"
            ? null
            : state.selectedBookId,
      };
    case "SET_VIEW_MODE":
      return {
        ...state,
        viewMode: action.viewMode,
      };
    case "SET_SEARCH_QUERY":
      return {
        ...state,
        searchQuery: action.searchQuery,
      };
    case "SET_SORT_BY":
      return {
        ...state,
        sortBy: action.sortBy,
        sortDir: defaultSortDirForField(action.sortBy),
      };
    case "SET_SORT_DIR":
      return {
        ...state,
        sortDir: action.sortDir,
      };
    case "TOGGLE_SORT_DIR":
      return {
        ...state,
        sortDir: state.sortDir === "asc" ? "desc" : "asc",
      };
    case "SELECT_BOOK":
      return {
        ...state,
        selectedBookId: action.bookId,
      };
    case "BOOK_UPDATED":
      return {
        ...state,
        books: state.books.map((existing) =>
          existing.id === action.book.id ? action.book : existing,
        ),
      };
    case "BOOK_DELETED":
      return {
        ...state,
        books: state.books.filter((existing) => existing.id !== action.bookId),
        selectedBookId:
          state.selectedBookId === action.bookId ? null : state.selectedBookId,
      };
  }
}

export function sidebarSelectionToId(selection: SidebarSelection): string {
  switch (selection.kind) {
    case "all":
      return "all";
    case "status":
      return `status:${selection.status}`;
    case "synced":
      return "synced";
    case "highlights":
      return "highlights";
    case "kindle":
      return "kindle";
    case "collection":
      return `collection:${selection.collectionId}`;
    case "author":
      return `author:${selection.author}`;
    case "series":
      return `series:${selection.series}`;
    case "tag":
      return `tag:${selection.tag}`;
  }
}

export function parseSidebarSelectionId(id: string): SidebarSelection | null {
  if (id === "all") return { kind: "all" };
  if (id === "synced") return { kind: "synced" };
  if (id === "highlights") return { kind: "highlights" };
  if (id === "kindle") return { kind: "kindle" };

  const colonIdx = id.indexOf(":");
  if (colonIdx === -1) return null;

  const prefix = id.slice(0, colonIdx);
  const value = id.slice(colonIdx + 1);
  if (value.length === 0) return null;

  switch (prefix) {
    case "status":
      if (value === "reading" || value === "unread" || value === "finished") {
        return { kind: "status", status: value };
      }
      return null;
    case "collection": {
      if (!/^\d+$/.test(value)) return null;
      const collectionId = Number.parseInt(value, 10);
      return Number.isSafeInteger(collectionId)
        ? { kind: "collection", collectionId }
        : null;
    }
    case "author":
      return { kind: "author", author: value };
    case "series":
      return { kind: "series", series: value };
    case "tag":
      return { kind: "tag", tag: value };
    default:
      return null;
  }
}

export function buildListBooksQuery(
  state: Pick<LibraryState, "selection" | "searchQuery" | "sortBy" | "sortDir">,
): Partial<ListBooksQueryEncoded> | null {
  if (
    state.selection.kind === "highlights" ||
    state.selection.kind === "kindle"
  ) {
    return null;
  }

  const query: {
    search?: string;
    collectionId?: number;
    tag?: string;
    author?: string;
    series?: string;
    status?: ReadingStatus;
    syncedOnly?: boolean;
    sortBy: BookSortField;
    sortDir: SortDirection;
  } = {
    sortBy: state.sortBy,
    sortDir: state.sortDir,
  };

  const trimmedSearch = state.searchQuery.trim();
  if (trimmedSearch.length > 0) {
    query.search = trimmedSearch;
  }

  switch (state.selection.kind) {
    case "all":
      break;
    case "status":
      query.status = state.selection.status;
      break;
    case "synced":
      query.syncedOnly = true;
      break;
    case "collection":
      query.collectionId = state.selection.collectionId;
      break;
    case "author":
      query.author = state.selection.author;
      break;
    case "series":
      query.series = state.selection.series;
      break;
    case "tag":
      query.tag = state.selection.tag;
      break;
  }

  return query;
}

function formatBadge(count: number | undefined): string | undefined {
  if (count === undefined || count <= 0) return undefined;
  return String(count);
}

export function buildSidebarItems(
  facets: LibraryFacets | null,
): SidebarItemDescriptor[] {
  const items: SidebarItemDescriptor[] = [
    { id: "section:library", label: "Library", isSection: true },
    {
      id: "all",
      parentId: "section:library",
      label: "All Books",
      symbolName: "books.vertical",
      badge: formatBadge(facets?.totalBooks),
    },
    {
      id: "status:reading",
      parentId: "section:library",
      label: "Reading",
      symbolName: "book",
      badge: formatBadge(facets?.readingCount),
    },
    {
      id: "status:unread",
      parentId: "section:library",
      label: "Unread",
      symbolName: "book.closed",
      badge: formatBadge(facets?.unreadCount),
    },
    {
      id: "status:finished",
      parentId: "section:library",
      label: "Finished",
      symbolName: "checkmark.circle",
      badge: formatBadge(facets?.finishedCount),
    },
    {
      id: "synced",
      parentId: "section:library",
      label: "Synced to Kindle",
      symbolName: "arrow.triangle.2.circlepath",
      badge: formatBadge(facets?.syncedCount),
    },
    {
      id: "highlights",
      parentId: "section:library",
      label: "Highlights",
      symbolName: "highlighter",
      badge: formatBadge(facets?.highlightsCount),
    },
    {
      id: "kindle",
      parentId: "section:library",
      label: "Kindle & Sync",
      symbolName: "gearshape",
    },
  ];

  if (facets && facets.collections.length > 0) {
    items.push({
      id: "section:collections",
      label: "Collections",
      isSection: true,
    });
    for (const col of facets.collections) {
      items.push({
        id: `collection:${col.id}`,
        parentId: "section:collections",
        label: col.name,
        symbolName: col.symbolName,
        badge: formatBadge(col.bookCount),
      });
    }
  }

  if (facets && facets.authors.length > 0) {
    items.push({ id: "section:authors", label: "Authors", isSection: true });
    for (const author of facets.authors) {
      items.push({
        id: `author:${author.name}`,
        parentId: "section:authors",
        label: author.name,
        symbolName: "person",
        badge: formatBadge(author.count),
      });
    }
  }

  if (facets && facets.series.length > 0) {
    items.push({ id: "section:series", label: "Series", isSection: true });
    for (const series of facets.series) {
      items.push({
        id: `series:${series.name}`,
        parentId: "section:series",
        label: series.name,
        symbolName: "list.number",
        badge: formatBadge(series.count),
      });
    }
  }

  if (facets && facets.tags.length > 0) {
    items.push({ id: "section:tags", label: "Tags", isSection: true });
    for (const tag of facets.tags) {
      items.push({
        id: `tag:${tag.name}`,
        parentId: "section:tags",
        label: tag.name,
        symbolName: "tag",
        badge: formatBadge(tag.count),
      });
    }
  }

  return items;
}

export function getSelectionHeading(
  selection: SidebarSelection,
  facets: LibraryFacets | null,
): string {
  switch (selection.kind) {
    case "all":
      return "All Books";
    case "status":
      switch (selection.status) {
        case "reading":
          return "Reading";
        case "unread":
          return "Unread";
        case "finished":
          return "Finished";
      }
    case "synced":
      return "Synced to Kindle";
    case "highlights":
      return "Highlights";
    case "kindle":
      return "Kindle Sync & Settings";
    case "collection": {
      const found = facets?.collections.find(
        (c) => c.id === selection.collectionId,
      );
      return found ? found.name : `Collection #${selection.collectionId}`;
    }
    case "author":
      return selection.author;
    case "series":
      return selection.series;
    case "tag":
      return `#${selection.tag}`;
  }
}

export const BOOK_SORT_OPTIONS: ReadonlyArray<{
  readonly id: BookSortField;
  readonly label: string;
}> = [
  { id: "updated_at", label: "Recently Updated" },
  { id: "created_at", label: "Recently Added" },
  { id: "title", label: "Title" },
  { id: "authors", label: "Authors" },
  { id: "rating", label: "Rating" },
  { id: "series", label: "Series" },
];
