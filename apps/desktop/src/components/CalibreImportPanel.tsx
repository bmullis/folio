import { useRef } from "react";
import {
  Button,
  DesktopDialog,
  ProgressIndicator,
  isDesktopSupported,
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
  canPreviewCalibre,
  canRunCalibreImport,
  formatCalibreImportResultSummary,
  formatCalibrePreviewSummary,
  getCalibreImportButtonLabel,
  type CalibreImportAction,
  type CalibreImportState,
} from "../state/calibre-import-state";
import type { FolioTheme } from "./theme";

export interface CalibreImportPanelProps {
  readonly state: CalibreImportState;
  readonly dispatch: (action: CalibreImportAction) => void;
  readonly onPreview: (calibreDir: string) => Promise<void>;
  readonly onImport: (calibreDir: string) => Promise<void>;
  readonly theme: FolioTheme;
}

function MetricTile({
  label,
  value,
  accentColor,
  theme,
}: {
  readonly label: string;
  readonly value: number;
  readonly accentColor?: string;
  readonly theme: FolioTheme;
}) {
  return (
    <View
      style={{
        background: theme.windowBg,
        borderColor: theme.border,
        cornerRadius: 8,
      }}
      layout={{
        flex: 1,
        minWidth: 110,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderWidth: 1,
        gap: 2,
      }}
    >
      <Text
        fontSize={18}
        fontWeight="semibold"
        color={accentColor ?? theme.textPrimary}
      >
        {String(value)}
      </Text>
      <Text fontSize={11} color={theme.textSecondary} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function CalibreImportPanel({
  state,
  dispatch,
  onPreview,
  onImport,
  theme,
}: CalibreImportPanelProps) {
  const containerRef = useRef<ViewRef | null>(null);
  const inputRef = useRef<TextInputRef | null>(null);

  if (!state.open) {
    return null;
  }

  const canPreview = canPreviewCalibre(state);
  const canImport = canRunCalibreImport(state);
  const importButtonLabel = getCalibreImportButtonLabel(state);

  const previewButtonIsDefault =
    state.result === null && state.preview === null;
  const importButtonIsDefault =
    state.result === null && state.preview !== null;

  const handleChooseFolder = async () => {
    if (!isDesktopSupported()) return;
    try {
      const dialogResult = await DesktopDialog.showOpenDialog({
        title: "Choose Calibre Library Folder",
        message:
          "Select the folder containing your Calibre metadata.db file. Folio scans it read-only.",
        allowsMultipleSelection: false,
        canChooseFiles: false,
        canChooseDirectories: true,
        parentView: containerRef.current ?? undefined,
      });
      if (dialogResult.canceled || dialogResult.paths.length === 0) {
        return;
      }
      const chosen = dialogResult.paths[0];
      if (chosen === undefined) return;
      inputRef.current?.setText(chosen);
      dispatch({ type: "SET_CALIBRE_DIR", calibreDir: chosen });
      await onPreview(chosen);
    } catch (error) {
      dispatch({
        type: "SET_ERROR",
        message:
          error instanceof Error
            ? error.message
            : "Could not open folder picker.",
      });
    }
  };

  const handlePreview = () => {
    if (!canPreview) return;
    void onPreview(state.calibreDir.trim());
  };

  const handleImport = () => {
    if (!canImport) return;
    void onImport(state.calibreDir.trim());
  };

  return (
    <View
      ref={containerRef}
      style={{ background: "#00000077" }}
      layout={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: "center",
        alignItems: "center",
        padding: 28,
      }}
    >
      <View
        style={{
          background: theme.windowBg,
          borderColor: theme.border,
          cornerRadius: 12,
        }}
        layout={{
          width: 640,
          maxWidth: "100%",
          height: 520,
          maxHeight: "100%",
          borderWidth: 1,
          overflow: "hidden",
          flexDirection: "column",
        }}
      >
        {/* Header */}
        <View
          style={{ background: theme.surfaceBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <View layout={{ flex: 1, gap: 2 }}>
            <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
              Import Calibre Library
            </Text>
            <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
              Scan an existing Calibre metadata.db read-only and copy Books into
              your Folio Library.
            </Text>
          </View>
          {isDesktopSupported() ? (
            <Button
              symbolName="xmark"
              variant="borderless"
              size="small"
              disabled={state.importing}
              accessibilityLabel="Close Calibre import panel"
              onPress={() => dispatch({ type: "CLOSE" })}
            />
          ) : null}
        </View>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Folder Picker Row */}
        <View
          style={{ background: theme.sidebarBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 8,
          }}
        >
          <View
            style={{
              background: theme.windowBg,
              borderColor: theme.border,
              cornerRadius: 6,
            }}
            layout={{
              flex: 1,
              height: 28,
              paddingHorizontal: 8,
              justifyContent: "center",
              borderWidth: 1,
            }}
          >
            {state.importing ? (
              <Text fontSize={13} color={theme.textSecondary} numberOfLines={1}>
                {state.calibreDir}
              </Text>
            ) : (
              <TextInput
                ref={inputRef}
                placeholder="/path/to/Calibre Library"
                defaultValue={state.calibreDir}
                onTextChanged={(change) => {
                  if (state.importing) return;
                  dispatch({
                    type: "SET_CALIBRE_DIR",
                    calibreDir: change.text,
                  });
                }}
                layout={{ flex: 1 }}
              />
            )}
          </View>

          {isDesktopSupported() ? (
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                title="Choose Folder…"
                symbolName="folder"
                size="small"
                disabled={state.previewing || state.importing}
                onPress={() => {
                  void handleChooseFolder();
                }}
              />
              <Button
                title={state.previewing ? "Scanning…" : "Preview Library"}
                symbolName="magnifyingglass"
                variant={previewButtonIsDefault ? "default" : "push"}
                size="small"
                disabled={!canPreview}
                onPress={handlePreview}
              />
            </View>
          ) : null}
        </View>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Body */}
        <ScrollView layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ padding: 16, gap: 14 }}>
            {state.previewing ? (
              <View
                layout={{
                  paddingVertical: 48,
                  justifyContent: "center",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                {isDesktopSupported() ? (
                  <ProgressIndicator
                    variant="spinner"
                    indeterminate
                    accessibilityLabel="Scanning Calibre library"
                  />
                ) : null}
                <Text fontSize={13} color={theme.textSecondary}>
                  Scanning Calibre metadata.db (read-only)…
                </Text>
              </View>
            ) : null}

            {!state.previewing &&
            state.preview === null &&
            state.result === null ? (
              <View
                style={{
                  background: theme.surfaceBg,
                  borderColor: theme.border,
                  cornerRadius: 8,
                }}
                layout={{
                  padding: 18,
                  borderWidth: 1,
                  gap: 6,
                }}
              >
                <Text
                  fontSize={13}
                  fontWeight="semibold"
                  color={theme.textPrimary}
                >
                  Choose a Calibre library folder to preview
                </Text>
                <Text fontSize={12} color={theme.textSecondary}>
                  Folio opens metadata.db in read-only mode to inspect your
                  Books, Book Formats, Covers, tags, and series before copying
                  anything into your Library.
                </Text>
              </View>
            ) : null}

            {state.preview !== null ? (
              <View
                style={{
                  background: theme.surfaceBg,
                  borderColor: theme.border,
                  cornerRadius: 8,
                }}
                layout={{
                  padding: 14,
                  borderWidth: 1,
                  gap: 12,
                }}
              >
                <View layout={{ gap: 2 }}>
                  <Text
                    fontSize={13}
                    fontWeight="semibold"
                    color={theme.textPrimary}
                  >
                    Calibre Import Preview
                  </Text>
                  <Text fontSize={12} color={theme.textSecondary}>
                    {formatCalibrePreviewSummary(state.preview)}
                  </Text>
                </View>

                <View layout={{ flexDirection: "row", gap: 8 }}>
                  <MetricTile
                    label="Total Books"
                    value={state.preview.totalBooks}
                    theme={theme}
                  />
                  <MetricTile
                    label="New Books"
                    value={state.preview.newBooks}
                    accentColor={theme.accent}
                    theme={theme}
                  />
                  <MetricTile
                    label="Total Formats"
                    value={state.preview.totalFormats}
                    theme={theme}
                  />
                </View>

                <View layout={{ flexDirection: "row", gap: 8 }}>
                  <MetricTile
                    label="Duplicate Formats"
                    value={state.preview.duplicateFormats}
                    theme={theme}
                  />
                  <MetricTile
                    label="Tags"
                    value={state.preview.tagsCount}
                    theme={theme}
                  />
                  <MetricTile
                    label="Series"
                    value={state.preview.seriesCount}
                    theme={theme}
                  />
                </View>

                {state.preview.sampleTitles.length > 0 ? (
                  <View layout={{ gap: 6 }}>
                    <Text
                      fontSize={11}
                      fontWeight="semibold"
                      color={theme.textSecondary}
                    >
                      SAMPLE TITLES
                    </Text>
                    <View
                      style={{
                        background: theme.windowBg,
                        borderColor: theme.border,
                        cornerRadius: 6,
                      }}
                      layout={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderWidth: 1,
                        gap: 4,
                      }}
                    >
                      {state.preview.sampleTitles.map((title, index) => (
                        <Text
                          key={`${title}:${index}`}
                          fontSize={12}
                          color={theme.textPrimary}
                          numberOfLines={1}
                        >
                          {`• ${title}`}
                        </Text>
                      ))}
                    </View>
                  </View>
                ) : null}

                <Text fontSize={11} color={theme.textTertiary}>
                  Your original Calibre folder and metadata.db are never
                  modified.
                </Text>
              </View>
            ) : null}

            {state.importing ? (
              <View
                style={{
                  background: theme.surfaceBg,
                  borderColor: theme.border,
                  cornerRadius: 8,
                }}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 12,
                  borderWidth: 1,
                  gap: 10,
                }}
              >
                {isDesktopSupported() ? (
                  <ProgressIndicator
                    variant="spinner"
                    indeterminate
                    size="small"
                    accessibilityLabel="Importing Calibre library"
                  />
                ) : null}
                <Text fontSize={12} color={theme.textSecondary}>
                  Copying Book Formats and Covers into your Folio Library…
                </Text>
              </View>
            ) : null}

            {state.result !== null ? (
              <View
                style={{
                  background:
                    state.result.failed > 0
                      ? theme.surfaceBg
                      : theme.successBg,
                  borderColor:
                    state.result.failed > 0
                      ? theme.dangerBorder
                      : theme.border,
                  cornerRadius: 8,
                }}
                layout={{
                  padding: 14,
                  borderWidth: 1,
                  gap: 10,
                }}
              >
                <View layout={{ gap: 2 }}>
                  <Text
                    fontSize={13}
                    fontWeight="semibold"
                    color={
                      state.result.failed > 0
                        ? theme.textPrimary
                        : theme.successText
                    }
                  >
                    Import Complete
                  </Text>
                  <Text fontSize={12} color={theme.textSecondary}>
                    {formatCalibreImportResultSummary(state.result)}
                  </Text>
                </View>

                <View layout={{ flexDirection: "row", gap: 8 }}>
                  <MetricTile
                    label="Imported"
                    value={state.result.imported}
                    accentColor={theme.successText}
                    theme={theme}
                  />
                  <MetricTile
                    label="Skipped Duplicates"
                    value={state.result.skippedDuplicates}
                    theme={theme}
                  />
                  <MetricTile
                    label="Failed"
                    value={state.result.failed}
                    accentColor={
                      state.result.failed > 0 ? theme.dangerText : undefined
                    }
                    theme={theme}
                  />
                </View>

                {state.result.errors.length > 0 ? (
                  <View layout={{ gap: 6 }}>
                    <Text
                      fontSize={11}
                      fontWeight="semibold"
                      color={theme.dangerText}
                    >
                      ERRORS
                    </Text>
                    <View
                      style={{
                        background: theme.dangerBg,
                        borderColor: theme.dangerBorder,
                        cornerRadius: 6,
                      }}
                      layout={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderWidth: 1,
                        gap: 4,
                      }}
                    >
                      {state.result.errors.map((item, index) => (
                        <Text
                          key={`${item.title}:${index}`}
                          fontSize={12}
                          color={theme.dangerText}
                          numberOfLines={2}
                        >
                          {`${item.title}: ${item.message}`}
                        </Text>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollViewContent>
        </ScrollView>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Footer */}
        <View
          style={{ background: theme.surfaceBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 10,
          }}
        >
          <View layout={{ flex: 1 }}>
            {state.error !== null ? (
              <Text fontSize={12} color={theme.dangerText} numberOfLines={2}>
                {state.error}
              </Text>
            ) : null}
          </View>

          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {isDesktopSupported() ? (
              state.result !== null ? (
                <Button
                  title="Done"
                  variant="default"
                  onPress={() => dispatch({ type: "CLOSE" })}
                />
              ) : (
                <>
                  <Button
                    title="Cancel"
                    disabled={state.importing}
                    onPress={() => dispatch({ type: "CLOSE" })}
                  />
                  <Button
                    title={importButtonLabel}
                    variant={importButtonIsDefault ? "default" : "push"}
                    disabled={!canImport}
                    onPress={handleImport}
                  />
                </>
              )
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}
