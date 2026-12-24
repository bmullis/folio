import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { BookSortField } from "@folio/schema";
import {
  Button,
  ProgressIndicator,
  WindowToolbar,
  isDesktopSupported,
  type SelectOption,
  type ToolbarItemConfig,
} from "nitro-ui-desktop";
import { Text, View, useColorScheme } from "nitro-ui-renderer";
import {
  ApiError,
  DaemonConnectionError,
  FolioClient,
} from "./client/folio-client";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { HighlightsPlaceholder } from "./components/HighlightsPlaceholder";
import { ImportBookBar } from "./components/ImportBookBar";
import { LibraryGrid } from "./components/LibraryGrid";
import { LibraryList } from "./components/LibraryList";
import { LibrarySidebar } from "./components/LibrarySidebar";
import { getFolioTheme } from "./components/theme";
import {
  BOOK_SORT_OPTIONS,
  buildListBooksQuery,
  createInitialLibraryState,
  getSelectionHeading,
  libraryReducer,
  type SidebarSelection,
} from "./state/library-state";

function isBookSortField(value: string): value is BookSortField {
  return BOOK_SORT_OPTIONS.some((option) => option.id === value);
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof DaemonConnectionError) {
    return error.message;
  }
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function App() {
  const colorScheme = useColorScheme();
  const theme = useMemo(() => getFolioTheme(colorScheme), [colorScheme]);
  const client = useMemo(() => new FolioClient(), []);

  const [state, dispatch] = useReducer(
    libraryReducer,
    undefined,
    createInitialLibraryState,
  );
  const [showImportBar, setShowImportBar] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const booksRequestSeq = useRef(0);

  const checkHealthAndFacets = useCallback(async () => {
    dispatch({ type: "CONNECTION_CHECKING" });
    try {
      const health = await client.getHealth();
      dispatch({ type: "CONNECTION_SUCCEEDED", health });
      const facets = await client.getFacets();
      dispatch({ type: "FACETS_LOADED", facets });
    } catch (error) {
      dispatch({
        type: "CONNECTION_FAILED",
        message: formatErrorMessage(error),
      });
    }
  }, [client]);

  const refreshFacets = useCallback(async () => {
    try {
      const facets = await client.getFacets();
      dispatch({ type: "FACETS_LOADED", facets });
    } catch (error) {
      if (error instanceof DaemonConnectionError) {
        dispatch({ type: "CONNECTION_FAILED", message: error.message });
      }
    }
  }, [client]);

  useEffect(() => {
    void checkHealthAndFacets();
  }, [checkHealthAndFacets]);

  const booksQuery = useMemo(
    () =>
      buildListBooksQuery({
        selection: state.selection,
        searchQuery: state.searchQuery,
        sortBy: state.sortBy,
        sortDir: state.sortDir,
      }),
    [state.selection, state.searchQuery, state.sortBy, state.sortDir],
  );

  useEffect(() => {
    if (state.connectionState !== "connected" || booksQuery === null) {
      return;
    }

    const requestId = ++booksRequestSeq.current;
    const delayMs = state.searchQuery.trim().length > 0 ? 120 : 0;

    const timer = setTimeout(() => {
      dispatch({ type: "BOOKS_LOADING" });
      client
        .listBooks(booksQuery)
        .then((books) => {
          if (booksRequestSeq.current !== requestId) return;
          dispatch({ type: "BOOKS_LOADED", books });
        })
        .catch((error: unknown) => {
          if (booksRequestSeq.current !== requestId) return;
          if (error instanceof DaemonConnectionError) {
            dispatch({ type: "CONNECTION_FAILED", message: error.message });
            return;
          }
          dispatch({
            type: "BOOKS_LOAD_FAILED",
            message: formatErrorMessage(error),
          });
        });
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [client, state.connectionState, booksQuery, state.searchQuery, refreshToken]);

  const handleSelectSidebar = useCallback((selection: SidebarSelection) => {
    dispatch({ type: "SELECT_SIDEBAR", selection });
  }, []);

  const handleSelectBook = useCallback((bookId: number) => {
    dispatch({ type: "SELECT_BOOK", bookId });
  }, []);

  const handleImportPath = useCallback(
    async (filePath: string) => {
      try {
        const result = await client.importBookByPath(filePath);
        await refreshFacets();
        setRefreshToken((n) => n + 1);
        dispatch({ type: "SELECT_BOOK", bookId: result.book.id });
        return {
          ok: true,
          message: result.deduplicated
            ? `Already in Library: "${result.book.title}"`
            : `Imported "${result.book.title}"`,
        };
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        return {
          ok: false,
          message: formatErrorMessage(error),
        };
      }
    },
    [client, refreshFacets],
  );

  const getCoverUrl = useCallback(
    (bookId: number) => client.getCoverUrl(bookId),
    [client],
  );

  const sortMenuItems = useMemo<SelectOption[]>(
    () => BOOK_SORT_OPTIONS.map((opt) => ({ id: opt.id, label: opt.label })),
    [],
  );

  const toolbarItems = useMemo<ToolbarItemConfig[]>(
    () => [
      {
        id: "import",
        kind: "button",
        label: "Import Book",
        tooltip: "Import an ebook into your Library",
        symbolName: "plus",
        disabled: state.connectionState !== "connected",
      },
      {
        id: "refresh",
        kind: "button",
        label: "Refresh",
        tooltip: "Refresh Library and facets",
        symbolName: "arrow.clockwise",
      },
      { id: "spacer", kind: "flexibleSpace" },
      {
        id: "sort",
        kind: "menu",
        label: "Sort By",
        tooltip: "Choose sort field",
        symbolName: "arrow.up.arrow.down",
        menuItems: sortMenuItems,
        selectedMenuItemId: state.sortBy,
        disabled: state.selection.kind === "highlights",
      },
      {
        id: "sort-dir",
        kind: "button",
        label: state.sortDir === "asc" ? "Ascending" : "Descending",
        tooltip:
          state.sortDir === "asc"
            ? "Sort ascending (click to reverse)"
            : "Sort descending (click to reverse)",
        symbolName: state.sortDir === "asc" ? "arrow.up" : "arrow.down",
        disabled: state.selection.kind === "highlights",
      },
      {
        id: "view-mode",
        kind: "segmented",
        label: "View",
        segments: [
          {
            id: "grid",
            symbolName: "square.grid.2x2",
            tooltip: "Cover Grid",
          },
          {
            id: "list",
            symbolName: "list.bullet",
            tooltip: "List View",
          },
        ],
        selectedSegmentIndex: state.viewMode === "grid" ? 0 : 1,
        disabled: state.selection.kind === "highlights",
      },
      {
        id: "search",
        kind: "search",
        placeholder: "Search library",
        searchValue: state.searchQuery,
      },
    ],
    [
      state.connectionState,
      state.selection.kind,
      state.sortBy,
      state.sortDir,
      state.viewMode,
      state.searchQuery,
      sortMenuItems,
    ],
  );

  const sectionHeading = getSelectionHeading(state.selection, state.facets);
  const selectedBook = useMemo(
    () =>
      state.selectedBookId !== null
        ? state.books.find((book) => book.id === state.selectedBookId) ?? null
        : null,
    [state.books, state.selectedBookId],
  );

  const windowSubtitle =
    state.connectionState === "disconnected"
      ? "Daemon disconnected"
      : state.selection.kind === "highlights"
        ? `${state.facets?.highlightsCount ?? 0} highlights`
        : `${state.books.length} ${state.books.length === 1 ? "book" : "books"}`;

  return (
    <View
      style={{ background: theme.windowBg }}
      layout={{ flex: 1, flexDirection: "column" }}
    >
      {isDesktopSupported() ? (
        <WindowToolbar
          title="Folio"
          subtitle={windowSubtitle}
          items={toolbarItems}
          onItemPress={(itemId) => {
            if (itemId === "import") {
              setShowImportBar((open) => !open);
            } else if (itemId === "refresh") {
              void checkHealthAndFacets();
              setRefreshToken((n) => n + 1);
            } else if (itemId === "sort-dir") {
              dispatch({ type: "TOGGLE_SORT_DIR" });
            }
          }}
          onMenuSelect={(itemId, menuItemId) => {
            if (itemId === "sort" && isBookSortField(menuItemId)) {
              dispatch({ type: "SET_SORT_BY", sortBy: menuItemId });
            }
          }}
          onSegmentSelect={(itemId, _index, segmentId) => {
            if (itemId === "view-mode" && (segmentId === "grid" || segmentId === "list")) {
              dispatch({ type: "SET_VIEW_MODE", viewMode: segmentId });
            }
          }}
          onSearchChange={(itemId, text) => {
            if (itemId === "search") {
              dispatch({ type: "SET_SEARCH_QUERY", searchQuery: text });
            }
          }}
        />
      ) : null}

      <ConnectionBanner
        connectionState={state.connectionState}
        errorMessage={state.connectionError}
        onRetry={() => {
          void checkHealthAndFacets();
        }}
        theme={theme}
      />

      <View layout={{ flex: 1, flexDirection: "row" }}>
        <LibrarySidebar
          facets={state.facets}
          selection={state.selection}
          onSelect={handleSelectSidebar}
          theme={theme}
        />

        <View
          style={{ background: theme.divider }}
          layout={{ width: 1, flexShrink: 0 }}
        />

        <View layout={{ flex: 1, flexDirection: "column" }}>
          <View
            style={{
              background: theme.surfaceBg,
              borderColor: theme.divider,
            }}
            layout={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 18,
              paddingVertical: 10,
              gap: 12,
            }}
          >
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text
                fontSize={16}
                fontWeight="semibold"
                color={theme.textPrimary}
                numberOfLines={1}
              >
                {sectionHeading}
              </Text>
              {state.loadingBooks && isDesktopSupported() ? (
                <ProgressIndicator
                  variant="spinner"
                  indeterminate
                  size="small"
                  accessibilityLabel="Loading books"
                />
              ) : null}
            </View>

            <View layout={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              {selectedBook !== null ? (
                <View
                  style={{ background: theme.accentMuted, cornerRadius: 6 }}
                  layout={{ paddingHorizontal: 8, paddingVertical: 3 }}
                >
                  <Text
                    fontSize={11}
                    fontWeight="medium"
                    color={theme.accent}
                    numberOfLines={1}
                  >
                    {`Selected: ${selectedBook.title}`}
                  </Text>
                </View>
              ) : null}
              <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
                {windowSubtitle}
              </Text>
            </View>
          </View>

          <View
            style={{ background: theme.divider }}
            layout={{ height: 1, flexShrink: 0 }}
          />

          {showImportBar ? (
            <ImportBookBar
              onImportPath={handleImportPath}
              onClose={() => setShowImportBar(false)}
              theme={theme}
            />
          ) : null}

          {state.selection.kind === "highlights" ? (
            <HighlightsPlaceholder
              highlightsCount={state.facets?.highlightsCount ?? 0}
              theme={theme}
            />
          ) : state.booksError !== null ? (
            <View
              layout={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                padding: 32,
                gap: 10,
              }}
            >
              <Text fontSize={15} fontWeight="semibold" color={theme.dangerText}>
                Could not load Books
              </Text>
              <Text fontSize={13} color={theme.textSecondary} textAlign="center">
                {state.booksError}
              </Text>
              {isDesktopSupported() ? (
                <Button
                  title="Retry"
                  onPress={() => setRefreshToken((n) => n + 1)}
                />
              ) : null}
            </View>
          ) : state.books.length === 0 && !state.loadingBooks ? (
            <View
              layout={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                padding: 32,
                gap: 10,
              }}
            >
              <Text fontSize={16} fontWeight="semibold" color={theme.textPrimary}>
                {state.searchQuery.trim().length > 0
                  ? "No matching Books"
                  : "Your Library is empty"}
              </Text>
              <Text fontSize={13} color={theme.textSecondary} textAlign="center">
                {state.searchQuery.trim().length > 0
                  ? `No Books matched "${state.searchQuery.trim()}".`
                  : "Import an EPUB or ebook file to get started."}
              </Text>
              {isDesktopSupported() && state.connectionState === "connected" ? (
                <Button
                  title="Import Book"
                  symbolName="plus"
                  variant="default"
                  onPress={() => setShowImportBar(true)}
                />
              ) : null}
            </View>
          ) : state.viewMode === "grid" ? (
            <LibraryGrid
              books={state.books}
              selectedBookId={state.selectedBookId}
              getCoverUrl={getCoverUrl}
              onSelectBook={handleSelectBook}
              theme={theme}
            />
          ) : (
            <LibraryList
              books={state.books}
              selectedBookId={state.selectedBookId}
              getCoverUrl={getCoverUrl}
              onSelectBook={handleSelectBook}
              theme={theme}
            />
          )}
        </View>
      </View>
    </View>
  );
}
