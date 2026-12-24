import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Book,
  EpubManifest,
  ReadingProgress,
  UpdateReadingProgressInput,
} from "@folio/schema";
import {
  FolioEpubView,
  FolioPdfView,
  type EpubScrollEvent,
  type PdfProgressEvent,
} from "app-folioreader";
import {
  Button,
  ProgressIndicator,
  SegmentedControl,
  isDesktopSupported,
} from "nitro-ui-desktop";
import {
  ScrollView,
  ScrollViewContent,
  Text,
  TextInput,
  View,
  type TextInputRef,
} from "nitro-ui-renderer";
import type { FolioClient } from "../client/folio-client";
import {
  DEFAULT_PDF_SCALE,
  FONT_SIZE_STEP,
  MAX_FONT_SIZE,
  MAX_PDF_SCALE,
  MIN_FONT_SIZE,
  MIN_PDF_SCALE,
  PDF_SCALE_STEP,
  READER_THEMES,
  clampFontSize,
  clampPdfScale,
  clampScrollRatio,
  computeEpubPercent,
  computePdfPercent,
  createDefaultReaderPreferences,
  findSpineIndexForHref,
  formatProgressPercent,
  isReaderTheme,
  parseEpubLocator,
  parsePdfLocator,
  serializeEpubLocator,
  serializePdfLocator,
  shouldPromptFinish,
  type ReaderFormat,
  type ReaderPreferences,
  type ReaderTheme,
} from "../state/reader-state";
import type { FolioTheme } from "./theme";

export interface ReaderViewProps {
  readonly book: Book;
  readonly format: ReaderFormat;
  readonly client: FolioClient;
  readonly theme: FolioTheme;
  readonly onClose: () => void;
  readonly onProgressSaved: (progress: ReadingProgress) => void;
  readonly onMarkAsFinished: (bookId: number) => Promise<void>;
}

const PROGRESS_DEBOUNCE_MS = 1000;

const THEME_LABELS: Readonly<Record<ReaderTheme, string>> = {
  system: "System",
  light: "Light",
  sepia: "Sepia",
  dark: "Dark",
};

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function ReaderView({
  book,
  format,
  client,
  theme,
  onClose,
  onProgressSaved,
  onMarkAsFinished,
}: ReaderViewProps) {
  const [prefs, setPrefs] = useState<ReaderPreferences>(
    createDefaultReaderPreferences,
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // EPUB state
  const [manifest, setManifest] = useState<EpubManifest | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [initialScrollRatio, setInitialScrollRatio] = useState(0);

  // PDF state
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [pageJumpText, setPageJumpText] = useState("1");
  const pageJumpInputRef = useRef<TextInputRef | null>(null);

  // Shared progress & finish prompt state
  const [percent, setPercent] = useState(book.readingProgress?.percent ?? 0);
  const [finishBannerDismissed, setFinishBannerDismissed] = useState(false);
  const [markingFinished, setMarkingFinished] = useState(false);

  // Debounced persistence refs
  const pendingProgressRef = useRef<UpdateReadingProgressInput | null>(null);
  const lastSavedKeyRef = useRef<string>("");
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bookIdRef = useRef(book.id);
  bookIdRef.current = book.id;

  const flushProgress = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const payload = pendingProgressRef.current;
    if (payload === null) return;
    pendingProgressRef.current = null;

    const saveKey = `${payload.format}:${payload.locator}:${payload.percent}`;
    if (saveKey === lastSavedKeyRef.current) return;
    lastSavedKeyRef.current = saveKey;

    try {
      const saved = await client.updateReadingProgress(bookIdRef.current, payload);
      onProgressSaved(saved);
    } catch {
      // Allow retry on next progress update if network call failed
      lastSavedKeyRef.current = "";
    }
  }, [client, onProgressSaved]);

  const scheduleProgressSave = useCallback(
    (payload: UpdateReadingProgressInput) => {
      pendingProgressRef.current = payload;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void flushProgress();
      }, PROGRESS_DEBOUNCE_MS);
    },
    [flushProgress],
  );

  // Flush pending progress when unmounting
  useEffect(() => {
    return () => {
      void flushProgress();
    };
  }, [flushProgress]);

  // Load initial progress (and EPUB manifest when format === "epub")
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setFinishBannerDismissed(false);

    const load = async () => {
      try {
        const [savedProgress, loadedManifest] = await Promise.all([
          client.getReadingProgress(book.id).catch(() => null),
          format === "epub"
            ? client.getEpubManifest(book.id)
            : Promise.resolve(null),
        ]);

        if (cancelled) return;

        if (format === "epub") {
          if (loadedManifest === null || loadedManifest.spine.length === 0) {
            setLoadError("This EPUB has no readable chapters.");
            setLoading(false);
            return;
          }
          setManifest(loadedManifest);

          let restoredIndex = 0;
          let restoredScroll = 0;
          if (
            savedProgress !== null &&
            savedProgress.format.toLowerCase() === "epub"
          ) {
            const parsed = parseEpubLocator(savedProgress.locator);
            if (parsed !== null) {
              const foundIndex = findSpineIndexForHref(
                loadedManifest.spine,
                parsed.href,
              );
              if (foundIndex >= 0) {
                restoredIndex = foundIndex;
                restoredScroll = parsed.scrollRatio;
              }
            }
            setPercent(savedProgress.percent);
          } else {
            const initialPercent = computeEpubPercent(
              0,
              0,
              loadedManifest.spine.length,
            );
            setPercent(initialPercent);
            const firstChapter = loadedManifest.spine[0];
            if (firstChapter !== undefined) {
              scheduleProgressSave({
                format: "epub",
                locator: serializeEpubLocator(firstChapter.href, 0),
                percent: initialPercent,
              });
            }
          }

          setChapterIndex(restoredIndex);
          setInitialScrollRatio(restoredScroll);
          setLoading(false);
          return;
        }

        // PDF initialization
        let restoredPage = 1;
        if (
          savedProgress !== null &&
          savedProgress.format.toLowerCase() === "pdf"
        ) {
          const parsedPage = parsePdfLocator(savedProgress.locator);
          if (parsedPage !== null) {
            restoredPage = parsedPage;
          }
          setPercent(savedProgress.percent);
        } else {
          setPercent(0);
        }
        setPdfPage(restoredPage);
        setPageJumpText(String(restoredPage));
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        setLoadError(formatError(error));
        setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [book.id, format, client, scheduleProgressSave]);

  const currentSpineItem = useMemo(() => {
    if (manifest === null) return null;
    return manifest.spine[chapterIndex] ?? null;
  }, [manifest, chapterIndex]);

  const epubChapterUrl = useMemo(() => {
    if (currentSpineItem === null) return "";
    return client.getEpubResourceUrl(book.id, currentSpineItem.href);
  }, [book.id, client, currentSpineItem]);

  const pdfFileUrl = useMemo(
    () => client.getFormatFileUrl(book.id, "pdf"),
    [book.id, client],
  );

  const tocEntries = useMemo(() => {
    if (manifest === null) return [];
    if (manifest.toc.length > 0) return manifest.toc;
    return manifest.spine.map((item, idx) => ({
      label: `Chapter ${idx + 1}`,
      href: item.href,
    }));
  }, [manifest]);

  const handleNavigateChapter = useCallback(
    (nextIndex: number) => {
      if (manifest === null) return;
      if (nextIndex < 0 || nextIndex >= manifest.spine.length) return;
      void flushProgress();
      setChapterIndex(nextIndex);
      setInitialScrollRatio(0);

      const targetItem = manifest.spine[nextIndex];
      if (targetItem !== undefined) {
        const nextPercent = computeEpubPercent(
          nextIndex,
          0,
          manifest.spine.length,
        );
        setPercent(nextPercent);
        scheduleProgressSave({
          format: "epub",
          locator: serializeEpubLocator(targetItem.href, 0),
          percent: nextPercent,
        });
      }
    },
    [manifest, flushProgress, scheduleProgressSave],
  );

  const handleSelectTocHref = useCallback(
    (href: string) => {
      if (manifest === null) return;
      const idx = findSpineIndexForHref(manifest.spine, href);
      if (idx >= 0) {
        handleNavigateChapter(idx);
      }
    },
    [manifest, handleNavigateChapter],
  );

  const handleEpubScrollProgress = useCallback(
    (event: EpubScrollEvent) => {
      if (manifest === null || currentSpineItem === null) return;
      const ratio = clampScrollRatio(event.scrollRatio);
      const nextPercent = computeEpubPercent(
        chapterIndex,
        ratio,
        manifest.spine.length,
      );
      setPercent(nextPercent);
      scheduleProgressSave({
        format: "epub",
        locator: serializeEpubLocator(currentSpineItem.href, ratio),
        percent: nextPercent,
      });
    },
    [manifest, currentSpineItem, chapterIndex, scheduleProgressSave],
  );

  const handlePdfProgressChange = useCallback(
    (event: PdfProgressEvent) => {
      const nextPage = Math.max(1, Math.round(event.page));
      const nextPageCount = Math.max(0, Math.round(event.pageCount));
      const nextPercent =
        nextPageCount > 0
          ? computePdfPercent(nextPage, nextPageCount)
          : event.percent;

      setPdfPage(nextPage);
      if (nextPageCount > 0) {
        setPdfPageCount(nextPageCount);
      }
      setPageJumpText(String(nextPage));
      pageJumpInputRef.current?.setText(String(nextPage));
      setPercent(nextPercent);

      scheduleProgressSave({
        format: "pdf",
        locator: serializePdfLocator(nextPage),
        percent: nextPercent,
      });
    },
    [scheduleProgressSave],
  );

  const handleJumpToPdfPage = useCallback(
    (targetPage: number) => {
      const maxPage = pdfPageCount > 0 ? pdfPageCount : Math.max(1, targetPage);
      const clamped = Math.min(maxPage, Math.max(1, Math.floor(targetPage)));
      setPdfPage(clamped);
      setPageJumpText(String(clamped));
      pageJumpInputRef.current?.setText(String(clamped));
      if (pdfPageCount > 0) {
        const nextPercent = computePdfPercent(clamped, pdfPageCount);
        setPercent(nextPercent);
        scheduleProgressSave({
          format: "pdf",
          locator: serializePdfLocator(clamped),
          percent: nextPercent,
        });
      }
    },
    [pdfPageCount, scheduleProgressSave],
  );

  const handleCloseReader = useCallback(() => {
    void flushProgress().finally(() => {
      onClose();
    });
  }, [flushProgress, onClose]);

  const handleMarkAsFinished = useCallback(async () => {
    setMarkingFinished(true);
    try {
      await flushProgress();
      await onMarkAsFinished(book.id);
      setFinishBannerDismissed(true);
    } finally {
      setMarkingFinished(false);
    }
  }, [book.id, flushProgress, onMarkAsFinished]);

  const showFinishPrompt =
    !loading &&
    loadError === null &&
    !finishBannerDismissed &&
    shouldPromptFinish(percent, book.readingStatus);

  const selectedThemeIndex = READER_THEMES.indexOf(prefs.theme);

  return (
    <View
      style={{ background: theme.windowBg }}
      layout={{ flex: 1, flexDirection: "column" }}
    >
      {/* Reader Top Bar */}
      <View
        style={{ background: theme.surfaceBg }}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 14,
          paddingVertical: 10,
          gap: 12,
          flexShrink: 0,
        }}
      >
        {/* Left: Back + Title + Progress Pill */}
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            flex: 1,
          }}
        >
          {isDesktopSupported() ? (
            <Button
              title="Back to Library"
              symbolName="chevron.left"
              size="small"
              onPress={handleCloseReader}
            />
          ) : null}

          <Text
            fontSize={14}
            fontWeight="semibold"
            color={theme.textPrimary}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {book.title}
          </Text>

          <View
            style={{ background: theme.tagBg, cornerRadius: 5 }}
            layout={{ paddingHorizontal: 6, paddingVertical: 2, flexShrink: 0 }}
          >
            <Text fontSize={10} fontWeight="semibold" color={theme.tagText}>
              {format.toUpperCase()}
            </Text>
          </View>

          <View
            style={{ background: theme.accentMuted, cornerRadius: 5 }}
            layout={{ paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0 }}
          >
            <Text fontSize={11} fontWeight="semibold" color={theme.accent}>
              {formatProgressPercent(percent)}
            </Text>
          </View>
        </View>

        {/* Right: Format-Specific Controls */}
        {isDesktopSupported() && format === "epub" ? (
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <Button
              title="TOC"
              symbolName="list.bullet"
              role="toggle"
              pressed={prefs.tocOpen}
              size="small"
              onPressedChange={(pressed) =>
                setPrefs((prev) => ({ ...prev, tocOpen: pressed }))
              }
            />

            <Button
              symbolName="chevron.backward"
              size="small"
              tooltip="Previous chapter"
              accessibilityLabel="Previous chapter"
              disabled={manifest === null || chapterIndex <= 0}
              onPress={() => handleNavigateChapter(chapterIndex - 1)}
            />
            <Text fontSize={11} color={theme.textSecondary}>
              {manifest !== null && manifest.spine.length > 0
                ? `${chapterIndex + 1} / ${manifest.spine.length}`
                : "—"}
            </Text>
            <Button
              symbolName="chevron.forward"
              size="small"
              tooltip="Next chapter"
              accessibilityLabel="Next chapter"
              disabled={
                manifest === null || chapterIndex >= manifest.spine.length - 1
              }
              onPress={() => handleNavigateChapter(chapterIndex + 1)}
            />

            <SegmentedControl
              segments={READER_THEMES.map((t) => ({
                id: t,
                label: THEME_LABELS[t],
              }))}
              selectedIndex={selectedThemeIndex >= 0 ? selectedThemeIndex : 0}
              size="small"
              accessibilityLabel="Reading theme"
              onSelect={(_index, id) => {
                if (isReaderTheme(id)) {
                  setPrefs((prev) => ({ ...prev, theme: id }));
                }
              }}
            />

            <Button
              title="A-"
              size="small"
              tooltip="Decrease font size"
              disabled={prefs.fontSize <= MIN_FONT_SIZE}
              onPress={() =>
                setPrefs((prev) => ({
                  ...prev,
                  fontSize: clampFontSize(prev.fontSize - FONT_SIZE_STEP),
                }))
              }
            />
            <Text fontSize={11} color={theme.textSecondary}>
              {`${prefs.fontSize}pt`}
            </Text>
            <Button
              title="A+"
              size="small"
              tooltip="Increase font size"
              disabled={prefs.fontSize >= MAX_FONT_SIZE}
              onPress={() =>
                setPrefs((prev) => ({
                  ...prev,
                  fontSize: clampFontSize(prev.fontSize + FONT_SIZE_STEP),
                }))
              }
            />
          </View>
        ) : null}

        {isDesktopSupported() && format === "pdf" ? (
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <Button
              symbolName="chevron.backward"
              size="small"
              tooltip="Previous page"
              accessibilityLabel="Previous page"
              disabled={pdfPage <= 1}
              onPress={() => handleJumpToPdfPage(pdfPage - 1)}
            />
            <Text fontSize={12} color={theme.textSecondary}>
              {pdfPageCount > 0
                ? `Page ${pdfPage} of ${pdfPageCount}`
                : `Page ${pdfPage}`}
            </Text>
            <Button
              symbolName="chevron.forward"
              size="small"
              tooltip="Next page"
              accessibilityLabel="Next page"
              disabled={pdfPageCount > 0 && pdfPage >= pdfPageCount}
              onPress={() => handleJumpToPdfPage(pdfPage + 1)}
            />

            <View
              style={{
                background: theme.windowBg,
                borderColor: theme.border,
                cornerRadius: 5,
              }}
              layout={{
                width: 52,
                height: 24,
                paddingHorizontal: 6,
                justifyContent: "center",
                borderWidth: 1,
              }}
            >
              <TextInput
                ref={pageJumpInputRef}
                defaultValue={pageJumpText}
                placeholder="#"
                onTextChanged={(change) => setPageJumpText(change.text)}
                layout={{ flex: 1 }}
              />
            </View>
            <Button
              title="Go"
              size="small"
              onPress={() => {
                const parsed = Number.parseInt(pageJumpText.trim(), 10);
                if (Number.isSafeInteger(parsed) && parsed >= 1) {
                  handleJumpToPdfPage(parsed);
                }
              }}
            />

            <Button
              title="-"
              size="small"
              tooltip="Zoom out"
              disabled={prefs.pdfScale <= MIN_PDF_SCALE}
              onPress={() =>
                setPrefs((prev) => ({
                  ...prev,
                  pdfScale: clampPdfScale(prev.pdfScale - PDF_SCALE_STEP),
                }))
              }
            />
            <Text fontSize={11} color={theme.textSecondary}>
              {`${Math.round(prefs.pdfScale * 100)}%`}
            </Text>
            <Button
              title="+"
              size="small"
              tooltip="Zoom in"
              disabled={prefs.pdfScale >= MAX_PDF_SCALE}
              onPress={() =>
                setPrefs((prev) => ({
                  ...prev,
                  pdfScale: clampPdfScale(prev.pdfScale + PDF_SCALE_STEP),
                }))
              }
            />
            <Button
              title="Reset"
              size="small"
              disabled={prefs.pdfScale === DEFAULT_PDF_SCALE}
              onPress={() =>
                setPrefs((prev) => ({ ...prev, pdfScale: DEFAULT_PDF_SCALE }))
              }
            />
          </View>
        ) : null}
      </View>

      <View
        style={{ background: theme.divider }}
        layout={{ height: 1, flexShrink: 0 }}
      />

      {/* Non-intrusive Mark as Finished Banner */}
      {showFinishPrompt ? (
        <>
          <View
            style={{ background: theme.successBg }}
            layout={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 16,
              paddingVertical: 8,
              gap: 12,
              flexShrink: 0,
            }}
          >
            <Text fontSize={12} fontWeight="medium" color={theme.successText}>
              {`You've reached the end of "${book.title}". Mark it as Finished?`}
            </Text>
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {isDesktopSupported() ? (
                <>
                  <Button
                    title={markingFinished ? "Saving…" : "Mark as Finished"}
                    symbolName="checkmark.circle"
                    variant="default"
                    size="small"
                    disabled={markingFinished}
                    onPress={() => {
                      void handleMarkAsFinished();
                    }}
                  />
                  <Button
                    title="Dismiss"
                    variant="borderless"
                    size="small"
                    disabled={markingFinished}
                    onPress={() => setFinishBannerDismissed(true)}
                  />
                </>
              ) : null}
            </View>
          </View>
          <View
            style={{ background: theme.divider }}
            layout={{ height: 1, flexShrink: 0 }}
          />
        </>
      ) : null}

      {/* Main Reader Content Area */}
      {loading ? (
        <View
          layout={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            gap: 10,
          }}
        >
          {isDesktopSupported() ? (
            <ProgressIndicator
              variant="spinner"
              indeterminate
              size="regular"
              accessibilityLabel="Loading book"
            />
          ) : null}
          <Text fontSize={13} color={theme.textSecondary}>
            {`Opening ${format.toUpperCase()}…`}
          </Text>
        </View>
      ) : loadError !== null ? (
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
            Could not open Book
          </Text>
          <Text fontSize={13} color={theme.textSecondary} textAlign="center">
            {loadError}
          </Text>
          {isDesktopSupported() ? (
            <Button title="Back to Library" onPress={handleCloseReader} />
          ) : null}
        </View>
      ) : (
        <View layout={{ flex: 1, flexDirection: "row" }}>
          {/* EPUB TOC Drawer */}
          {format === "epub" && prefs.tocOpen ? (
            <>
              <View
                style={{ background: theme.sidebarBg }}
                layout={{ width: 260, flexShrink: 0, flexDirection: "column" }}
              >
                <View
                  style={{ background: theme.surfaceBg }}
                  layout={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                  }}
                >
                  <Text
                    fontSize={11}
                    fontWeight="semibold"
                    color={theme.textSecondary}
                  >
                    TABLE OF CONTENTS
                  </Text>
                  {isDesktopSupported() ? (
                    <Button
                      symbolName="xmark"
                      variant="borderless"
                      size="mini"
                      accessibilityLabel="Close table of contents"
                      onPress={() =>
                        setPrefs((prev) => ({ ...prev, tocOpen: false }))
                      }
                    />
                  ) : null}
                </View>
                <View
                  style={{ background: theme.divider }}
                  layout={{ height: 1, flexShrink: 0 }}
                />
                <ScrollView layout={{ flex: 1 }}>
                  <ScrollViewContent layout={{ padding: 8, gap: 4 }}>
                    {tocEntries.map((item, idx) => {
                      const itemSpineIndex =
                        manifest !== null
                          ? findSpineIndexForHref(manifest.spine, item.href)
                          : -1;
                      const isActive =
                        itemSpineIndex >= 0 && itemSpineIndex === chapterIndex;
                      return (
                        <View
                          key={`${item.href}:${idx}`}
                          style={{
                            background: isActive
                              ? theme.selectedBg
                              : "transparent",
                            cornerRadius: 5,
                          }}
                          layout={{ paddingHorizontal: 6, paddingVertical: 4 }}
                        >
                          {isDesktopSupported() ? (
                            <Button
                              title={item.label}
                              variant="borderless"
                              size="small"
                              tintColor={
                                isActive ? theme.accent : theme.textPrimary
                              }
                              onPress={() => handleSelectTocHref(item.href)}
                            />
                          ) : (
                            <Text fontSize={12} color={theme.textPrimary}>
                              {item.label}
                            </Text>
                          )}
                        </View>
                      );
                    })}
                  </ScrollViewContent>
                </ScrollView>
              </View>
              <View
                style={{ background: theme.divider }}
                layout={{ width: 1, flexShrink: 0 }}
              />
            </>
          ) : null}

          {/* Native Reader Surface */}
          {isDesktopSupported() ? (
            format === "epub" ? (
              <FolioEpubView
                url={epubChapterUrl}
                theme={prefs.theme}
                fontSize={prefs.fontSize}
                initialScrollRatio={initialScrollRatio}
                onScrollProgress={handleEpubScrollProgress}
                layout={{ flex: 1 }}
              />
            ) : (
              <FolioPdfView
                url={pdfFileUrl}
                page={pdfPage}
                scaleFactor={prefs.pdfScale}
                onProgressChange={handlePdfProgressChange}
                layout={{ flex: 1 }}
              />
            )
          ) : (
            <View
              layout={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                padding: 24,
              }}
            >
              <Text fontSize={13} color={theme.textSecondary}>
                Native macOS reader is available in the desktop app.
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
