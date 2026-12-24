import {
  Button,
  PopUpButton,
  ProgressIndicator,
  isDesktopSupported,
  type SelectOption,
} from "nitro-ui-desktop";
import { Text, TextInput, View } from "nitro-ui-renderer";
import {
  COLLECTION_SYMBOL_OPTIONS,
  type CollectionDialogState,
} from "../state/inspector-state";
import type { FolioTheme } from "./theme";

export interface CollectionManagerBarProps {
  readonly dialog: CollectionDialogState;
  readonly onChangeName: (name: string) => void;
  readonly onChangeSymbol: (symbolName: string) => void;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  readonly theme: FolioTheme;
}

const SYMBOL_SELECT_OPTIONS: SelectOption[] = COLLECTION_SYMBOL_OPTIONS.map(
  (opt) => ({
    id: opt.id,
    label: opt.label,
    symbolName: opt.symbolName,
  }),
);

export function CollectionManagerBar({
  dialog,
  onChangeName,
  onChangeSymbol,
  onSubmit,
  onClose,
  theme,
}: CollectionManagerBarProps) {
  if (dialog.mode === "closed") {
    return null;
  }

  if (dialog.mode === "delete") {
    return (
      <View
        style={{
          background: theme.dangerBg,
          borderColor: theme.dangerBorder,
        }}
        layout={{
          paddingHorizontal: 16,
          paddingVertical: 10,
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
          <View layout={{ flex: 1, gap: 2 }}>
            <Text fontSize={13} fontWeight="semibold" color={theme.dangerText}>
              {`Delete Collection "${dialog.collectionName}"?`}
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              Books in this Collection stay in your Library.
            </Text>
          </View>

          {isDesktopSupported() ? (
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                title="Cancel"
                size="small"
                disabled={dialog.submitting}
                onPress={onClose}
              />
              <Button
                title={dialog.submitting ? "Deleting…" : "Delete Collection"}
                variant="destructive"
                size="small"
                disabled={dialog.submitting}
                onPress={onSubmit}
              />
            </View>
          ) : null}
        </View>

        {dialog.error !== null ? (
          <Text fontSize={12} color={theme.dangerText} numberOfLines={2}>
            {dialog.error}
          </Text>
        ) : null}
      </View>
    );
  }

  const isCreate = dialog.mode === "create";
  const inputKey = isCreate
    ? "collection-create-name"
    : `collection-rename-${dialog.collectionId}`;

  return (
    <View
      style={{
        background: theme.surfaceBg,
        borderColor: theme.divider,
      }}
      layout={{
        paddingHorizontal: 16,
        paddingVertical: 10,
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
          {isCreate ? "New Collection" : "Rename Collection"}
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
            key={inputKey}
            placeholder="Collection name"
            defaultValue={dialog.name}
            onTextChanged={(change) => onChangeName(change.text)}
            layout={{ flex: 1 }}
          />
        </View>

        {isDesktopSupported() ? (
          <PopUpButton
            options={SYMBOL_SELECT_OPTIONS}
            selectedId={dialog.symbolName}
            size="small"
            accessibilityLabel="Collection icon"
            onSelect={(id) => onChangeSymbol(id)}
          />
        ) : null}

        {isDesktopSupported() ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {dialog.submitting ? (
              <ProgressIndicator
                variant="spinner"
                indeterminate
                size="small"
                accessibilityLabel="Saving collection"
              />
            ) : null}
            <Button
              title={isCreate ? "Create" : "Save"}
              variant="default"
              size="small"
              disabled={dialog.submitting || dialog.name.trim().length === 0}
              onPress={onSubmit}
            />
            <Button
              symbolName="xmark"
              variant="borderless"
              size="small"
              accessibilityLabel="Close collection bar"
              onPress={onClose}
            />
          </View>
        ) : null}
      </View>

      {dialog.error !== null ? (
        <Text fontSize={12} color={theme.dangerText} numberOfLines={2}>
          {dialog.error}
        </Text>
      ) : null}
    </View>
  );
}
