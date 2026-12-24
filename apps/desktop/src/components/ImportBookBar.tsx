import { useRef, useState } from "react";
import {
  Button,
  DesktopDialog,
  ProgressIndicator,
  isDesktopSupported,
} from "nitro-ui-desktop";
import {
  Text,
  TextInput,
  View,
  type TextInputRef,
  type ViewRef,
} from "nitro-ui-renderer";
import type { FolioTheme } from "./theme";

export interface ImportBookBarProps {
  readonly onImportPath: (filePath: string) => Promise<{
    readonly ok: boolean;
    readonly message: string;
  }>;
  readonly onOpenCalibreImport?: () => void;
  readonly onClose: () => void;
  readonly theme: FolioTheme;
}

const EBOOK_EXTENSIONS = ["epub", "azw3", "mobi", "pdf", "cbz", "txt"];

export function ImportBookBar({
  onImportPath,
  onOpenCalibreImport,
  onClose,
  theme,
}: ImportBookBarProps) {
  const containerRef = useRef<ViewRef | null>(null);
  const inputRef = useRef<TextInputRef | null>(null);
  const [pathText, setPathText] = useState("");
  const [importing, setImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    readonly isError: boolean;
    readonly text: string;
  } | null>(null);

  const runImport = async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (trimmed.length === 0) {
      setStatusMessage({
        isError: true,
        text: "Enter or choose a local ebook path to import.",
      });
      return;
    }

    setImporting(true);
    setStatusMessage(null);
    const result = await onImportPath(trimmed);
    setImporting(false);
    setStatusMessage({
      isError: !result.ok,
      text: result.message,
    });
    if (result.ok) {
      setPathText("");
      inputRef.current?.setText("");
    }
  };

  const handleChooseFile = async () => {
    if (!isDesktopSupported()) return;
    const result = await DesktopDialog.showOpenDialog({
      title: "Import Book",
      message: "Choose an EPUB or ebook file to copy into your Folio Library.",
      allowsMultipleSelection: false,
      canChooseFiles: true,
      canChooseDirectories: false,
      filters: [{ name: "Ebooks", extensions: EBOOK_EXTENSIONS }],
      parentView: containerRef.current ?? undefined,
    });
    if (result.canceled || result.paths.length === 0) {
      return;
    }
    const chosen = result.paths[0];
    if (chosen === undefined) return;
    setPathText(chosen);
    inputRef.current?.setText(chosen);
    await runImport(chosen);
  };

  return (
    <View
      ref={containerRef}
      style={{
        background: theme.surfaceBg,
        borderColor: theme.divider,
      }}
      layout={{
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 8,
        borderWidth: 1,
      }}
    >
      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary}>
          Import Book
        </Text>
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
          <TextInput
            ref={inputRef}
            placeholder="/path/to/book.epub"
            defaultValue={pathText}
            onTextChanged={(change) => setPathText(change.text)}
            layout={{ flex: 1 }}
          />
        </View>

        {isDesktopSupported() ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Button
              title="Choose File…"
              symbolName="folder"
              size="small"
              disabled={importing}
              onPress={() => {
                void handleChooseFile();
              }}
            />
            {onOpenCalibreImport !== undefined ? (
              <Button
                title="Import Calibre Library…"
                symbolName="books.vertical"
                size="small"
                disabled={importing}
                onPress={onOpenCalibreImport}
              />
            ) : null}
            <Button
              title="Import"
              variant="default"
              size="small"
              disabled={importing || pathText.trim().length === 0}
              onPress={() => {
                void runImport(pathText);
              }}
            />
            <Button
              symbolName="xmark"
              variant="borderless"
              size="small"
              accessibilityLabel="Close import bar"
              onPress={onClose}
            />
          </View>
        ) : null}
      </View>

      {importing && isDesktopSupported() ? (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ProgressIndicator
            variant="spinner"
            indeterminate
            size="small"
            accessibilityLabel="Importing book"
          />
          <Text fontSize={12} color={theme.textSecondary}>
            Importing into Library…
          </Text>
        </View>
      ) : null}

      {statusMessage !== null ? (
        <Text
          fontSize={12}
          color={statusMessage.isError ? theme.dangerText : theme.successText}
          numberOfLines={2}
        >
          {statusMessage.text}
        </Text>
      ) : null}
    </View>
  );
}
