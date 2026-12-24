import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type {
  Book,
  Highlight,
  ImportClippingsResult,
  ListHighlightsQueryEncoded,
} from "@folio/schema";
import {
  Button,
  DesktopDialog,
  PopUpButton,
  ProgressIndicator,
  SearchField,
  isDesktopSupported,
  type SelectOption,
} from "nitro-ui-desktop";
import {
  ScrollView,
  ScrollViewContent,
  Text,
  TextInput,
  View,
  type TextInputRef,
  type ViewRef,
} from "nitro-ui-renderer";
import {
  buildListHighlightsQuery,
  createInitialHighlightsState,
  extractHighlightBookOptions,
  formatHighlightDate,
  formatImportClippingsSummary,
  highlightsReducer,
  type HighlightBookOption,
} from "../state/kindle-highlights-state";
import { getClippingTypeBadge, type FolioTheme } from "./theme";

export interface HighlightsViewProps {
  readonly connected: boolean;
  readonly books: readonly Book[];
  readonly refreshToken: number;
  readonly isPrimaryDefaultButton: boolean;
  readonly onListHighlights: (
    query: Partial<ListHighlightsQueryEncoded>,
  ) => Promise<readonly Highlight[]>;
  readonly onImportFromDevice: () => Promise<ImportClippingsResult>;
  readonly onImportFromText: (rawText: string) => Promise<ImportClippingsResult>;
  readonly onDeleteHighlight: (highlightId: number) => Promise<void>;
  readonly onOpenBook: (bookId: number) => void;
  readonly theme: FolioTheme;
}

const ALL_BOOKS_OPTION_ID = "all";

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildMetadataLine(highlight: Highlight): string {
  const parts: string[] = [];
  if (highlight.location !== null && highlight.location.trim().length > 0) {
    parts.push(`Location ${highlight.location.trim()}`);
  }
  if (highlight.page !== null && highlight.page.trim().length > 0) {
    parts.push(`Page ${highlight.page.trim()}`);
  }
  const formattedDate = formatHighlightDate(highlight.addedAt);
  if (formattedDate !== null) {
    parts.push(`Added ${formattedDate}`);
  }
  return parts.join(" · ");
}

export function HighlightsView({
  connected,
  books,
  refreshToken,
  isPrimaryDefaultButton,
  onListHighlights,
  onImportFromDevice,
  onImportFromText,
  onDeleteHighlight,
  onOpenBook,
  theme,
}: HighlightsViewProps) {
  const containerRef = useRef<ViewRef | null>(null);
  const rawTextInputRef = useRef<TextInputRef | null>(null);
  const loadSeqRef = useRef(0);
  const importSeqRef = useRef(0);

  const [state, dispatch] = useReducer(
    highlightsReducer,
    undefined,
    createInitialHighlightsState,
  );
  const [seenHighlightBooks, setSeenHighlightBooks] = useState<
    readonly HighlightBookOption[]
  >([]);
  const [showTextImport, setShowTextImport] = useState(false);
  const [rawClippingsText, setRawClippingsText] = useState("");
  const [localRefresh, setLocalRefresh] = useState(0);

  const query = useMemo(
    () =>
      buildListHighlightsQuery({
        search: state.search,
        bookIdFilter: state.bookIdFilter,
      }),
    [state.search, state.bookIdFilter],
  );

  useEffect(() => {
    if (!connected) return;

    const reqId = ++loadSeqRef.current;
    const delayMs = state.search.trim().length > 0 ? 120 : 0;

    const timer = setTimeout(() => {
      dispatch({ type: "LOAD_STARTED" });
      onListHighlights(query)
        .then((highlights) => {
          if (loadSeqRef.current !== reqId) return;
          dispatch({ type: "LOAD_SUCCEEDED", highlights });
          setSeenHighlightBooks((prev) => {
            const merged = new Map<number, string>();
            for (const opt of prev) {
              merged.set(opt.id, opt.title);
            }
            for (const opt of extractHighlightBookOptions(highlights)) {
              merged.set(opt.id, opt.title);
            }
            return Array.from(merged.entries()).map(([id, title]) => ({
              id,
              title,
            }));
          });
        })
        .catch((error: unknown) => {
          if (loadSeqRef.current !== reqId) return;
          dispatch({ type: "LOAD_FAILED", message: formatError(error) });
        });
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [connected, query, state.search, onListHighlights, refreshToken, localRefresh]);

  const knownBookOptions = useMemo<readonly HighlightBookOption[]>(() => {
    const merged = new Map<number, string>();
    for (const opt of seenHighlightBooks) {
      merged.set(opt.id, opt.title);
    }
    for (const opt of extractHighlightBookOptions(state.highlights, books)) {
      merged.set(opt.id, opt.title);
    }
    for (const book of books) {
      if (merged.has(book.id)) {
        merged.set(book.id, book.title);
      }
    }
    return Array.from(merged.entries())
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [seenHighlightBooks, state.highlights, books]);

  const bookSelectOptions = useMemo<SelectOption[]>(() => {
    const opts: SelectOption[] = [{ id: ALL_BOOKS_OPTION_ID, label: "All Books" }];
    for (const opt of knownBookOptions) {
      opts.push({ id: `book:${opt.id}`, label: opt.title });
    }
    return opts;
  }, [knownBookOptions]);

  const selectedBookOptionId =
    state.bookIdFilter !== null ? `book:${state.bookIdFilter}` : ALL_BOOKS_OPTION_ID;

  const handleImportDevice = useCallback(async () => {
    const reqId = ++importSeqRef.current;
    dispatch({ type: "IMPORT_STARTED" });
    try {
      const result = await onImportFromDevice();
      if (importSeqRef.current !== reqId) return;
      dispatch({ type: "IMPORT_SUCCEEDED", result });
      setLocalRefresh((n) => n + 1);
    } catch (error) {
      if (importSeqRef.current !== reqId) return;
      dispatch({ type: "IMPORT_FAILED", message: formatError(error) });
    }
  }, [onImportFromDevice]);

  const handleImportText = useCallback(async () => {
    const trimmed = rawClippingsText.trim();
    if (trimmed.length === 0) return;
    const reqId = ++importSeqRef.current;
    dispatch({ type: "IMPORT_STARTED" });
    try {
      const result = await onImportFromText(rawClippingsText);
      if (importSeqRef.current !== reqId) return;
      dispatch({ type: "IMPORT_SUCCEEDED", result });
      setRawClippingsText("");
      rawTextInputRef.current?.setText("");
      setShowTextImport(false);
      setLocalRefresh((n) => n + 1);
    } catch (error) {
      if (importSeqRef.current !== reqId) return;
      dispatch({ type: "IMPORT_FAILED", message: formatError(error) });
    }
  }, [onImportFromText, rawClippingsText]);

  const handleDelete = useCallback(
    async (highlight: Highlight) => {
      if (isDesktopSupported()) {
        const choice = await DesktopDialog.showMessageBox({
          title: "Delete Highlight?",
          message: `Remove this ${highlight.clippingType} from "${highlight.bookTitle}"?`,
          style: "warning",
          buttons: ["Delete", "Cancel"],
          parentView: containerRef.current ?? undefined,
        });
        if (choice.buttonIndex !== 0) {
          return;
        }
      }

      dispatch({ type: "DELETE_STARTED", highlightId: highlight.id });
      try {
        await onDeleteHighlight(highlight.id);
        dispatch({ type: "DELETE_SUCCEEDED", highlightId: highlight.id });
      } catch (error) {
        dispatch({
          type: "DELETE_FAILED",
          highlightId: highlight.id,
          message: formatError(error),
        });
      }
    },
    [onDeleteHighlight],
  );

  const importDeviceIsDefault = isPrimaryDefaultButton && !showTextImport;
  const importTextIsDefault = isPrimaryDefaultButton && showTextImport;

  return (
    <View
      ref={containerRef}
      style={{ background: theme.windowBg }}
      layout={{ flex: 1, flexDirection: "column" }}
    >
      {/* Filter & Actions Bar */}
      <View
        style={{ background: theme.surfaceBg }}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 18,
          paddingVertical: 10,
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          {isDesktopSupported() ? (
            <SearchField
              value={state.search}
              placeholder="Search highlights…"
              size="small"
              disabled={!connected}
              accessibilityLabel="Search highlights"
              onValueChange={(value) =>
                dispatch({ type: "SET_SEARCH", search: value })
              }
              onCancel={() => dispatch({ type: "SET_SEARCH", search: "" })}
              layout={{ width: 220 }}
            />
          ) : null}

          {isDesktopSupported() && bookSelectOptions.length > 1 ? (
            <PopUpButton
              options={bookSelectOptions}
              selectedId={selectedBookOptionId}
              size="small"
              disabled={!connected}
              accessibilityLabel="Filter highlights by Book"
              onSelect={(id) => {
                if (id === ALL_BOOKS_OPTION_ID) {
                  dispatch({ type: "SET_BOOK_FILTER", bookId: null });
                  return;
                }
                if (id.startsWith("book:")) {
                  const parsed = Number.parseInt(id.slice(5), 10);
                  if (Number.isSafeInteger(parsed)) {
                    dispatch({ type: "SET_BOOK_FILTER", bookId: parsed });
                  }
                }
              }}
            />
          ) : null}

          {state.loading && isDesktopSupported() ? (
            <ProgressIndicator
              variant="spinner"
              indeterminate
              size="small"
              accessibilityLabel="Loading highlights"
            />
          ) : null}
        </View>

        {isDesktopSupported() ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {state.importing ? (
              <ProgressIndicator
                variant="spinner"
                indeterminate
                size="small"
                accessibilityLabel="Importing clippings"
              />
            ) : null}
            <Button
              title={showTextImport ? "Hide Text Import" : "Import Clippings Text"}
              symbolName="doc.text"
              size="small"
              disabled={!connected || state.importing}
              onPress={() => setShowTextImport((open) => !open)}
            />
            <Button
              title={state.importing ? "Importing…" : "Import from Kindle"}
              symbolName="arrow.down.doc"
              variant={importDeviceIsDefault ? "default" : "push"}
              size="small"
              disabled={!connected || state.importing}
              onPress={() => {
                void handleImportDevice();
              }}
            />
          </View>
        ) : null}
      </View>

      <View
        style={{ background: theme.divider }}
        layout={{ height: 1, flexShrink: 0 }}
      />

      {/* Collapsible Clippings Text Import Panel */}
      {showTextImport ? (
        <View
          style={{
            background: theme.surfaceBg,
            borderColor: theme.divider,
          }}
          layout={{
            paddingHorizontal: 18,
            paddingVertical: 12,
            gap: 8,
            borderWidth: 1,
          }}
        >
          <Text fontSize={12} fontWeight="semibold" color={theme.textPrimary}>
            Paste My Clippings.txt contents
          </Text>
          <View
            style={{
              background: theme.windowBg,
              borderColor: theme.border,
              cornerRadius: 6,
            }}
            layout={{
              height: 110,
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderWidth: 1,
            }}
          >
            <TextInput
              ref={rawTextInputRef}
              multiline
              defaultValue={rawClippingsText}
              placeholder="Paste entries from Kindle My Clippings.txt…"
              onTextChanged={(change) => setRawClippingsText(change.text)}
              layout={{ flex: 1 }}
            />
          </View>
          {isDesktopSupported() ? (
            <View
              layout={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
              }}
            >
              <Button
                title="Cancel"
                size="small"
                disabled={state.importing}
                onPress={() => setShowTextImport(false)}
              />
              <Button
                title="Import Clippings"
                variant={importTextIsDefault ? "default" : "push"}
                size="small"
                disabled={
                  !connected ||
                  state.importing ||
                  rawClippingsText.trim().length === 0
                }
                onPress={() => {
                  void handleImportText();
                }}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Import Success / Error Banners */}
      {state.importResult !== null ? (
        <View
          style={{ background: theme.successBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 18,
            paddingVertical: 8,
            gap: 8,
          }}
        >
          <Text fontSize={12} fontWeight="medium" color={theme.successText}>
            {formatImportClippingsSummary(state.importResult)}
          </Text>
          {isDesktopSupported() ? (
            <Button
              symbolName="xmark"
              variant="borderless"
              size="mini"
              tintColor={theme.successText}
              accessibilityLabel="Dismiss import summary"
              onPress={() => dispatch({ type: "CLEAR_IMPORT_RESULT" })}
            />
          ) : null}
        </View>
      ) : null}

      {state.error !== null ? (
        <View
          style={{ background: theme.dangerBg, borderColor: theme.dangerBorder }}
          layout={{
            paddingHorizontal: 18,
            paddingVertical: 8,
            borderWidth: 1,
          }}
        >
          <Text fontSize={12} color={theme.dangerText}>
            {state.error}
          </Text>
        </View>
      ) : null}

      {/* Highlights List */}
      {state.highlights.length === 0 && !state.loading ? (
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
            {state.search.trim().length > 0 || state.bookIdFilter !== null
              ? "No matching Highlights"
              : "No Highlights imported yet"}
          </Text>
          <Text fontSize={13} color={theme.textSecondary} textAlign="center">
            {state.search.trim().length > 0 || state.bookIdFilter !== null
              ? "Try clearing your search query or Book filter."
              : "Connect your Kindle and click Import from Kindle, or paste My Clippings.txt text."}
          </Text>
        </View>
      ) : (
        <ScrollView layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ padding: 18, gap: 12 }}>
            {state.highlights.map((highlight) => {
              const badge = getClippingTypeBadge(
                highlight.clippingType,
                theme.isDark,
              );
              const metaLine = buildMetadataLine(highlight);
              const isDeleting = state.deletingIds.includes(highlight.id);

              return (
                <View
                  key={highlight.id}
                  style={{
                    background: theme.surfaceBg,
                    borderColor: theme.border,
                    cornerRadius: 10,
                  }}
                  layout={{
                    padding: 14,
                    gap: 8,
                    borderWidth: 1,
                  }}
                >
                  <View
                    layout={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <View
                      layout={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        flex: 1,
                        flexWrap: "wrap",
                      }}
                    >
                      <View
                        style={{ background: badge.bg, cornerRadius: 5 }}
                        layout={{ paddingHorizontal: 7, paddingVertical: 2 }}
                      >
                        <Text fontSize={10} fontWeight="semibold" color={badge.fg}>
                          {badge.label}
                        </Text>
                      </View>

                      <Text
                        fontSize={13}
                        fontWeight="semibold"
                        color={theme.textPrimary}
                        numberOfLines={1}
                      >
                        {highlight.bookTitle}
                      </Text>

                      {highlight.author !== null &&
                      highlight.author.trim().length > 0 ? (
                        <Text
                          fontSize={12}
                          color={theme.textSecondary}
                          numberOfLines={1}
                        >
                          {`by ${highlight.author}`}
                        </Text>
                      ) : null}
                    </View>

                    {isDesktopSupported() ? (
                      <View
                        layout={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        {highlight.bookId !== null ? (
                          <Button
                            title="Open Book"
                            symbolName="book"
                            variant="inline"
                            size="small"
                            onPress={() => {
                              if (highlight.bookId !== null) {
                                onOpenBook(highlight.bookId);
                              }
                            }}
                          />
                        ) : null}
                        <Button
                          symbolName="trash"
                          variant="borderless"
                          size="small"
                          disabled={isDeleting}
                          tintColor={theme.dangerText}
                          accessibilityLabel="Delete highlight"
                          tooltip="Delete highlight"
                          onPress={() => {
                            void handleDelete(highlight);
                          }}
                        />
                      </View>
                    ) : null}
                  </View>

                  <Text fontSize={13} color={theme.textPrimary}>
                    {highlight.content}
                  </Text>

                  {metaLine.length > 0 ? (
                    <Text fontSize={11} color={theme.textTertiary}>
                      {metaLine}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </ScrollViewContent>
        </ScrollView>
      )}
    </View>
  );
}
