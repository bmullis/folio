import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type {
  ApplyMetadataInputEncoded,
  Book,
  BookSortField,
  CollectionFacet,
  ListHighlightsQueryEncoded,
  MetadataSearchQueryEncoded,
  ReadingProgress,
  UpdateBookInput,
  UpdateDeviceProfileInput,
} from "@folio/schema";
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
import { BookInspector } from "./components/BookInspector";
import { CalibreImportPanel } from "./components/CalibreImportPanel";
import { CollectionManagerBar } from "./components/CollectionManagerBar";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { EnrichmentPicker } from "./components/EnrichmentPicker";
import { HighlightsView } from "./components/HighlightsView";
import { ImportBookBar } from "./components/ImportBookBar";
import { KindleSettingsView } from "./components/KindleSettingsView";
import { LibraryGrid } from "./components/LibraryGrid";
import { LibraryList } from "./components/LibraryList";
import { LibrarySidebar } from "./components/LibrarySidebar";
import { ReaderView } from "./components/ReaderView";
import { getFolioTheme } from "./components/theme";
import {
  createHealthCheckCoordinator,
  shouldPollDaemonSupervisor,
  type DaemonSupervisorStatus,
  type HealthCheckOptions,
} from "./native/daemon-supervisor";
import { createNativeDaemonSupervisorBridge } from "./native/daemon-supervisor-native";
import {
  calibreImportReducer,
  createInitialCalibreImportState,
} from "./state/calibre-import-state";
import {
  createInitialEnrichmentState,
  enrichmentReducer,
  type CollectionDialogState,
} from "./state/inspector-state";
import { formatKindleSyncError } from "./state/kindle-highlights-state";
import {
  BOOK_SORT_OPTIONS,
  buildListBooksQuery,
  createInitialLibraryState,
  getSelectionHeading,
  libraryReducer,
  type SidebarSelection,
} from "./state/library-state";
import type { ReaderFormat } from "./state/reader-state";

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
  const daemonSupervisor = useMemo(
    () => createNativeDaemonSupervisorBridge(),
    [],
  );
  const bridgeAvailable = daemonSupervisor.isAvailable();

  const [state, dispatch] = useReducer(
    libraryReducer,
    undefined,
    createInitialLibraryState,
  );
  const [supervisorStatus, setSupervisorStatus] =
    useState<DaemonSupervisorStatus | null>(null);
  const [isRestartingDaemon, setIsRestartingDaemon] = useState(false);
  const [enrichmentState, dispatchEnrichment] = useReducer(
    enrichmentReducer,
    undefined,
    () => createInitialEnrichmentState(),
  );
  const [calibreImportState, dispatchCalibreImport] = useReducer(
    calibreImportReducer,
    undefined,
    createInitialCalibreImportState,
  );
  const [collectionDialog, setCollectionDialog] =
    useState<CollectionDialogState>({ mode: "closed" });
  const [showImportBar, setShowImportBar] = useState(false);
  const [activeReader, setActiveReader] = useState<{
    readonly book: Book;
    readonly format: ReaderFormat;
  } | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [coverRevisions, setCoverRevisions] = useState<
    Readonly<Record<number, number>>
  >({});
  const [healthCheckCoordinator] = useState(createHealthCheckCoordinator);
  const booksRequestSeq = useRef(0);
  const metadataSearchSeq = useRef(0);
  const calibrePreviewSeq = useRef(0);

  const dispatchEnrichmentSafe = useCallback(
    (action: Parameters<typeof dispatchEnrichment>[0]) => {
      if (action.type === "CLOSE" || action.type === "OPEN") {
        metadataSearchSeq.current += 1;
      }
      dispatchEnrichment(action);
    },
    [],
  );

  const dispatchCalibreImportSafe = useCallback(
    (action: Parameters<typeof dispatchCalibreImport>[0]) => {
      if (
        action.type === "OPEN" ||
        action.type === "CLOSE" ||
        action.type === "SET_CALIBRE_DIR"
      ) {
        calibrePreviewSeq.current += 1;
      }
      dispatchCalibreImport(action);
    },
    [],
  );

  const checkHealthAndFacets = useCallback(
    (options?: HealthCheckOptions): Promise<void> =>
      healthCheckCoordinator.run(async ({ dispatchChecking }) => {
        if (dispatchChecking) {
          dispatch({ type: "CONNECTION_CHECKING" });
        }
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
      }, options),
    [client, healthCheckCoordinator],
  );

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

  const shouldPollSupervisor = shouldPollDaemonSupervisor(
    state.connectionState,
    supervisorStatus,
    bridgeAvailable,
  );

  useEffect(() => {
    if (!shouldPollSupervisor) {
      return;
    }

    let cancelled = false;
    const poll = async (): Promise<void> => {
      const next = await daemonSupervisor.getDaemonStatus();
      if (cancelled || next === null) return;
      setSupervisorStatus(next);
      if (next.state === "running" || next.state === "external") {
        void checkHealthAndFacets({ silent: true });
      }
    };

    void poll();
    const interval = setInterval(() => {
      void poll();
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [shouldPollSupervisor, daemonSupervisor, checkHealthAndFacets]);

  const handleRestartDaemon = useCallback(async () => {
    if (!bridgeAvailable) {
      await checkHealthAndFacets();
      return;
    }
    setIsRestartingDaemon(true);
    try {
      const next = await daemonSupervisor.restartDaemon();
      if (next !== null) {
        setSupervisorStatus(next);
      }
      await checkHealthAndFacets();
    } finally {
      setIsRestartingDaemon(false);
    }
  }, [bridgeAvailable, daemonSupervisor, checkHealthAndFacets]);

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

  const handleCloseInspector = useCallback(() => {
    dispatch({ type: "SELECT_BOOK", bookId: null });
    dispatchEnrichmentSafe({ type: "CLOSE" });
  }, [dispatchEnrichmentSafe]);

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

  const handleSaveBook = useCallback(
    async (bookId: number, input: UpdateBookInput) => {
      try {
        const updated = await client.updateBook(bookId, input);
        dispatch({ type: "BOOK_UPDATED", book: updated });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
        return { ok: true };
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        return { ok: false, message: formatErrorMessage(error) };
      }
    },
    [client, refreshFacets],
  );

  const handleDeleteBook = useCallback(
    async (bookId: number) => {
      try {
        await client.deleteBook(bookId);
        dispatch({ type: "BOOK_DELETED", bookId });
        dispatchEnrichmentSafe({ type: "CLOSE" });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
        return { ok: true };
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        return { ok: false, message: formatErrorMessage(error) };
      }
    },
    [client, dispatchEnrichmentSafe, refreshFacets],
  );

  const handleSyncBookToKindle = useCallback(
    async (bookId: number) => {
      try {
        const updated = await client.syncBookToKindle(bookId);
        dispatch({ type: "BOOK_UPDATED", book: updated });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
        return { ok: true };
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        return { ok: false, error: formatKindleSyncError(error) };
      }
    },
    [client, refreshFacets],
  );

  const handleUnsyncBookFromKindle = useCallback(
    async (bookId: number) => {
      try {
        const updated = await client.unsyncBookFromKindle(bookId);
        dispatch({ type: "BOOK_UPDATED", book: updated });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
        return { ok: true };
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        return { ok: false, error: formatKindleSyncError(error) };
      }
    },
    [client, refreshFacets],
  );

  const handleListHighlights = useCallback(
    async (query: Partial<ListHighlightsQueryEncoded>) => {
      try {
        return await client.listHighlights(query);
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        throw error;
      }
    },
    [client],
  );

  const handleImportClippingsFromDevice = useCallback(async () => {
    try {
      const result = await client.importClippings({ source: "device" });
      await refreshFacets();
      return result;
    } catch (error) {
      if (error instanceof DaemonConnectionError) {
        dispatch({ type: "CONNECTION_FAILED", message: error.message });
      }
      throw error;
    }
  }, [client, refreshFacets]);

  const handleImportClippingsFromText = useCallback(
    async (rawText: string) => {
      try {
        const result = await client.importClippings({
          source: "text",
          rawText,
        });
        await refreshFacets();
        return result;
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        throw error;
      }
    },
    [client, refreshFacets],
  );

  const handleDeleteHighlight = useCallback(
    async (highlightId: number) => {
      try {
        await client.deleteHighlight(highlightId);
        await refreshFacets();
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        throw error;
      }
    },
    [client, refreshFacets],
  );

  const handleOpenBookFromHighlight = useCallback((bookId: number) => {
    dispatch({ type: "SET_SEARCH_QUERY", searchQuery: "" });
    dispatch({ type: "SELECT_SIDEBAR", selection: { kind: "all" } });
    dispatch({ type: "SELECT_BOOK", bookId });
  }, []);

  const handleLoadDeviceProfile = useCallback(async () => {
    try {
      return await client.getDeviceProfile();
    } catch (error) {
      if (error instanceof DaemonConnectionError) {
        dispatch({ type: "CONNECTION_FAILED", message: error.message });
      }
      throw error;
    }
  }, [client]);

  const handleSaveDeviceProfile = useCallback(
    async (input: UpdateDeviceProfileInput) => {
      try {
        return await client.updateDeviceProfile(input);
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        throw error;
      }
    },
    [client],
  );

  const handleTestDeviceStatus = useCallback(async () => {
    try {
      return await client.getDeviceStatus();
    } catch (error) {
      if (error instanceof DaemonConnectionError) {
        dispatch({ type: "CONNECTION_FAILED", message: error.message });
      }
      throw error;
    }
  }, [client]);

  const handleOpenKindleSettings = useCallback(() => {
    dispatch({ type: "SELECT_SIDEBAR", selection: { kind: "kindle" } });
  }, []);

  const handleOpenEnrichment = useCallback(
    (book: Book) => {
      setShowImportBar(false);
      setCollectionDialog({ mode: "closed" });
      dispatchCalibreImportSafe({ type: "CLOSE" });
      dispatchEnrichmentSafe({ type: "OPEN", book });
    },
    [dispatchCalibreImportSafe, dispatchEnrichmentSafe],
  );

  const handleOpenCalibreImport = useCallback(() => {
    setShowImportBar(false);
    setCollectionDialog({ mode: "closed" });
    dispatchEnrichmentSafe({ type: "CLOSE" });
    dispatchCalibreImportSafe({ type: "OPEN" });
  }, [dispatchCalibreImportSafe, dispatchEnrichmentSafe]);

  const handlePreviewCalibreImport = useCallback(
    async (calibreDir: string) => {
      const requestId = ++calibrePreviewSeq.current;
      dispatchCalibreImport({ type: "PREVIEW_STARTED" });
      try {
        const preview = await client.previewCalibreImport(calibreDir);
        if (calibrePreviewSeq.current !== requestId) return;
        dispatchCalibreImport({ type: "PREVIEW_SUCCEEDED", preview });
      } catch (error) {
        if (calibrePreviewSeq.current !== requestId) return;
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        dispatchCalibreImport({
          type: "PREVIEW_FAILED",
          message: formatErrorMessage(error),
        });
      }
    },
    [client],
  );

  const handleRunCalibreImport = useCallback(
    async (calibreDir: string) => {
      const requestId = ++calibrePreviewSeq.current;
      dispatchCalibreImport({ type: "IMPORT_STARTED" });
      try {
        const result = await client.importCalibreLibrary(calibreDir);
        if (calibrePreviewSeq.current === requestId) {
          dispatchCalibreImport({ type: "IMPORT_SUCCEEDED", result });
        }
        await refreshFacets();
        setRefreshToken((n) => n + 1);
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        if (calibrePreviewSeq.current === requestId) {
          dispatchCalibreImport({
            type: "IMPORT_FAILED",
            message: formatErrorMessage(error),
          });
        }
      }
    },
    [client, refreshFacets],
  );

  const handleOpenReader = useCallback(
    (book: Book, format: ReaderFormat) => {
      setShowImportBar(false);
      setCollectionDialog({ mode: "closed" });
      dispatchCalibreImportSafe({ type: "CLOSE" });
      dispatchEnrichmentSafe({ type: "CLOSE" });
      setActiveReader({ book, format });
    },
    [dispatchCalibreImportSafe, dispatchEnrichmentSafe],
  );

  const handleCloseReader = useCallback(() => {
    setActiveReader(null);
    void refreshFacets();
    setRefreshToken((n) => n + 1);
  }, [refreshFacets]);

  const handleReaderProgressSaved = useCallback(
    (progress: ReadingProgress) => {
      setActiveReader((prev) => {
        if (prev === null || prev.book.id !== progress.bookId) return prev;
        const nextStatus =
          prev.book.readingStatus === "unread"
            ? "reading"
            : prev.book.readingStatus;
        return {
          ...prev,
          book: {
            ...prev.book,
            readingStatus: nextStatus,
            readingProgress: progress,
          },
        };
      });
    },
    [],
  );

  const handleReaderMarkAsFinished = useCallback(
    async (bookId: number) => {
      const updated = await client.updateBook(bookId, {
        readingStatus: "finished",
      });
      dispatch({ type: "BOOK_UPDATED", book: updated });
      setActiveReader((prev) =>
        prev !== null && prev.book.id === bookId
          ? { ...prev, book: updated }
          : prev,
      );
      await refreshFacets();
      setRefreshToken((n) => n + 1);
    },
    [client, refreshFacets],
  );

  const handleSearchMetadata = useCallback(
    async (query: Partial<MetadataSearchQueryEncoded>) => {
      const requestId = ++metadataSearchSeq.current;
      dispatchEnrichmentSafe({ type: "SEARCH_STARTED" });
      try {
        const candidates = await client.searchMetadata(query);
        if (metadataSearchSeq.current !== requestId) return;
        dispatchEnrichmentSafe({ type: "SEARCH_SUCCEEDED", candidates });
      } catch (error) {
        if (metadataSearchSeq.current !== requestId) return;
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        dispatchEnrichmentSafe({
          type: "SEARCH_FAILED",
          message: formatErrorMessage(error),
        });
      }
    },
    [client, dispatchEnrichmentSafe],
  );

  const handleApplyMetadata = useCallback(
    async (bookId: number, input: ApplyMetadataInputEncoded) => {
      dispatchEnrichmentSafe({ type: "APPLY_STARTED" });
      try {
        const updated = await client.applyMetadata(bookId, input);
        dispatch({ type: "BOOK_UPDATED", book: updated });
        if (input.downloadCover) {
          setCoverRevisions((prev) => ({
            ...prev,
            [bookId]: (prev[bookId] ?? 0) + 1,
          }));
        }
        dispatchEnrichmentSafe({ type: "APPLY_SUCCEEDED" });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        dispatchEnrichmentSafe({
          type: "APPLY_FAILED",
          message: formatErrorMessage(error),
        });
      }
    },
    [client, dispatchEnrichmentSafe, refreshFacets],
  );

  const handleOpenCreateCollection = useCallback(() => {
    setShowImportBar(false);
    dispatchEnrichmentSafe({ type: "CLOSE" });
    dispatchCalibreImportSafe({ type: "CLOSE" });
    setCollectionDialog({
      mode: "create",
      name: "",
      symbolName: "folder",
      submitting: false,
      error: null,
    });
  }, [dispatchCalibreImportSafe, dispatchEnrichmentSafe]);

  const handleOpenRenameCollection = useCallback(
    (col: CollectionFacet) => {
      setShowImportBar(false);
      dispatchEnrichmentSafe({ type: "CLOSE" });
      dispatchCalibreImportSafe({ type: "CLOSE" });
      setCollectionDialog({
        mode: "rename",
        collectionId: col.id,
        name: col.name,
        symbolName: col.symbolName,
        submitting: false,
        error: null,
      });
    },
    [dispatchCalibreImportSafe, dispatchEnrichmentSafe],
  );

  const handleOpenDeleteCollection = useCallback(
    (col: CollectionFacet) => {
      setShowImportBar(false);
      dispatchEnrichmentSafe({ type: "CLOSE" });
      dispatchCalibreImportSafe({ type: "CLOSE" });
      setCollectionDialog({
        mode: "delete",
        collectionId: col.id,
        collectionName: col.name,
        submitting: false,
        error: null,
      });
    },
    [dispatchCalibreImportSafe, dispatchEnrichmentSafe],
  );

  const handleSubmitCollectionDialog = useCallback(async () => {
    if (collectionDialog.mode === "closed") return;

    if (collectionDialog.mode === "create") {
      const trimmed = collectionDialog.name.trim();
      if (trimmed.length === 0) return;
      setCollectionDialog((prev) =>
        prev.mode === "create"
          ? { ...prev, submitting: true, error: null }
          : prev,
      );
      try {
        const created = await client.createCollection({
          name: trimmed,
          symbolName: collectionDialog.symbolName,
        });
        setCollectionDialog({ mode: "closed" });
        await refreshFacets();
        dispatch({
          type: "SELECT_SIDEBAR",
          selection: { kind: "collection", collectionId: created.id },
        });
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        setCollectionDialog((prev) =>
          prev.mode === "create"
            ? { ...prev, submitting: false, error: formatErrorMessage(error) }
            : prev,
        );
      }
      return;
    }

    if (collectionDialog.mode === "rename") {
      const trimmed = collectionDialog.name.trim();
      if (trimmed.length === 0) return;
      setCollectionDialog((prev) =>
        prev.mode === "rename"
          ? { ...prev, submitting: true, error: null }
          : prev,
      );
      try {
        await client.updateCollection(collectionDialog.collectionId, {
          name: trimmed,
          symbolName: collectionDialog.symbolName,
        });
        setCollectionDialog({ mode: "closed" });
        await refreshFacets();
        setRefreshToken((n) => n + 1);
      } catch (error) {
        if (error instanceof DaemonConnectionError) {
          dispatch({ type: "CONNECTION_FAILED", message: error.message });
        }
        setCollectionDialog((prev) =>
          prev.mode === "rename"
            ? { ...prev, submitting: false, error: formatErrorMessage(error) }
            : prev,
        );
      }
      return;
    }

    // Delete mode
    setCollectionDialog((prev) =>
      prev.mode === "delete"
        ? { ...prev, submitting: true, error: null }
        : prev,
    );
    try {
      const deletedId = collectionDialog.collectionId;
      await client.deleteCollection(deletedId);
      setCollectionDialog({ mode: "closed" });
      if (
        state.selection.kind === "collection" &&
        state.selection.collectionId === deletedId
      ) {
        dispatch({ type: "SELECT_SIDEBAR", selection: { kind: "all" } });
      }
      await refreshFacets();
      setRefreshToken((n) => n + 1);
    } catch (error) {
      if (error instanceof DaemonConnectionError) {
        dispatch({ type: "CONNECTION_FAILED", message: error.message });
      }
      setCollectionDialog((prev) =>
        prev.mode === "delete"
          ? { ...prev, submitting: false, error: formatErrorMessage(error) }
          : prev,
      );
    }
  }, [client, collectionDialog, refreshFacets, state.selection]);

  const getCoverUrl = useCallback(
    (bookId: number) => {
      const rev = coverRevisions[bookId];
      return client.getCoverUrl(bookId, rev);
    },
    [client, coverRevisions],
  );

  const sortMenuItems = useMemo<SelectOption[]>(
    () => BOOK_SORT_OPTIONS.map((opt) => ({ id: opt.id, label: opt.label })),
    [],
  );

  const isNonBookView =
    state.selection.kind === "highlights" || state.selection.kind === "kindle";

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
        id: "kindle-settings",
        kind: "button",
        label: "Kindle",
        tooltip: "Kindle Sync & Device Profile Settings",
        symbolName: "gearshape",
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
        disabled: isNonBookView,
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
        disabled: isNonBookView,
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
        disabled: isNonBookView,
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
      isNonBookView,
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
  const selectedBookId = selectedBook?.id ?? null;

  useEffect(() => {
    dispatchEnrichmentSafe({ type: "CLOSE" });
  }, [selectedBookId, dispatchEnrichmentSafe]);

  const windowSubtitle =
    state.connectionState === "disconnected"
      ? "Daemon disconnected"
      : state.selection.kind === "highlights"
        ? `${state.facets?.highlightsCount ?? 0} highlights`
        : state.selection.kind === "kindle"
          ? `${state.facets?.syncedCount ?? 0} synced to Kindle`
          : `${state.books.length} ${state.books.length === 1 ? "book" : "books"}`;

  const collectionBarHasDefaultButton =
    collectionDialog.mode === "create" || collectionDialog.mode === "rename";
  const hasOverlayDefaultButton =
    enrichmentState.open ||
    collectionBarHasDefaultButton ||
    showImportBar ||
    calibreImportState.open;
  const inspectorIsPrimaryDefault = !hasOverlayDefaultButton;
  const emptyImportIsPrimaryDefault =
    !hasOverlayDefaultButton && selectedBook === null;
  const highlightsIsPrimaryDefault = !hasOverlayDefaultButton;
  const kindleSettingsIsPrimaryDefault = !hasOverlayDefaultButton;

  if (activeReader !== null) {
    return (
      <ReaderView
        book={activeReader.book}
        format={activeReader.format}
        client={client}
        theme={theme}
        onClose={handleCloseReader}
        onProgressSaved={handleReaderProgressSaved}
        onMarkAsFinished={handleReaderMarkAsFinished}
      />
    );
  }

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
              if (calibreImportState.importing) return;
              setCollectionDialog({ mode: "closed" });
              dispatchEnrichmentSafe({ type: "CLOSE" });
              dispatchCalibreImportSafe({ type: "CLOSE" });
              setShowImportBar((open) => !open);
            } else if (itemId === "kindle-settings") {
              dispatch({
                type: "SELECT_SIDEBAR",
                selection: { kind: "kindle" },
              });
            } else if (itemId === "refresh") {
              if (state.connectionState === "connected") {
                void refreshFacets();
                setRefreshToken((n) => n + 1);
              } else {
                void checkHealthAndFacets();
                setRefreshToken((n) => n + 1);
              }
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
            if (
              itemId === "view-mode" &&
              (segmentId === "grid" || segmentId === "list")
            ) {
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
        supervisorStatus={supervisorStatus}
        bridgeAvailable={bridgeAvailable}
        isRestarting={isRestartingDaemon}
        onRetry={() => {
          void checkHealthAndFacets();
        }}
        onRestartDaemon={() => {
          void handleRestartDaemon();
        }}
        theme={theme}
      />

      <View layout={{ flex: 1, flexDirection: "row" }}>
        <LibrarySidebar
          facets={state.facets}
          selection={state.selection}
          connected={state.connectionState === "connected"}
          onSelect={handleSelectSidebar}
          onCreateCollection={handleOpenCreateCollection}
          onRenameCollection={handleOpenRenameCollection}
          onDeleteCollection={handleOpenDeleteCollection}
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
              onOpenCalibreImport={handleOpenCalibreImport}
              onClose={() => setShowImportBar(false)}
              theme={theme}
            />
          ) : null}

          <CollectionManagerBar
            dialog={collectionDialog}
            onChangeName={(name) =>
              setCollectionDialog((prev) =>
                prev.mode === "create" || prev.mode === "rename"
                  ? { ...prev, name }
                  : prev,
              )
            }
            onChangeSymbol={(symbolName) =>
              setCollectionDialog((prev) =>
                prev.mode === "create" || prev.mode === "rename"
                  ? { ...prev, symbolName }
                  : prev,
              )
            }
            onSubmit={() => {
              void handleSubmitCollectionDialog();
            }}
            onClose={() => setCollectionDialog({ mode: "closed" })}
            theme={theme}
          />

          {state.selection.kind === "highlights" ? (
            <HighlightsView
              connected={state.connectionState === "connected"}
              books={state.books}
              refreshToken={refreshToken}
              isPrimaryDefaultButton={highlightsIsPrimaryDefault}
              onListHighlights={handleListHighlights}
              onImportFromDevice={handleImportClippingsFromDevice}
              onImportFromText={handleImportClippingsFromText}
              onDeleteHighlight={handleDeleteHighlight}
              onOpenBook={handleOpenBookFromHighlight}
              theme={theme}
            />
          ) : state.selection.kind === "kindle" ? (
            <KindleSettingsView
              connected={state.connectionState === "connected"}
              refreshToken={refreshToken}
              isPrimaryDefaultButton={kindleSettingsIsPrimaryDefault}
              onLoadProfile={handleLoadDeviceProfile}
              onSaveProfile={handleSaveDeviceProfile}
              onTestStatus={handleTestDeviceStatus}
              onImportClippingsFromKindle={handleImportClippingsFromDevice}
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
                <View
                  layout={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Button
                    title="Import Book"
                    symbolName="plus"
                    variant={emptyImportIsPrimaryDefault ? "default" : "push"}
                    onPress={() => {
                      setCollectionDialog({ mode: "closed" });
                      dispatchCalibreImportSafe({ type: "CLOSE" });
                      setShowImportBar(true);
                    }}
                  />
                  <Button
                    title="Import Calibre Library…"
                    symbolName="books.vertical"
                    variant="push"
                    onPress={handleOpenCalibreImport}
                  />
                </View>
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

        {selectedBook !== null && !isNonBookView ? (
          <>
            <View
              style={{ background: theme.divider }}
              layout={{ width: 1, flexShrink: 0 }}
            />
            <BookInspector
              book={selectedBook}
              coverUrl={getCoverUrl(selectedBook.id)}
              collections={state.facets?.collections ?? []}
              isPrimaryDefaultButton={inspectorIsPrimaryDefault}
              onSave={handleSaveBook}
              onDelete={handleDeleteBook}
              onSyncToKindle={handleSyncBookToKindle}
              onUnsyncFromKindle={handleUnsyncBookFromKindle}
              onOpenKindleSettings={handleOpenKindleSettings}
              onOpenEnrichment={handleOpenEnrichment}
              onReadBook={handleOpenReader}
              onCreateCollection={handleOpenCreateCollection}
              onClose={handleCloseInspector}
              theme={theme}
            />
          </>
        ) : null}
      </View>

      {selectedBook !== null ? (
        <EnrichmentPicker
          book={selectedBook}
          state={enrichmentState}
          dispatch={dispatchEnrichmentSafe}
          onSearch={handleSearchMetadata}
          onApply={handleApplyMetadata}
          theme={theme}
        />
      ) : null}

      <CalibreImportPanel
        state={calibreImportState}
        dispatch={dispatchCalibreImportSafe}
        onPreview={handlePreviewCalibreImport}
        onImport={handleRunCalibreImport}
        theme={theme}
      />
    </View>
  );
}
