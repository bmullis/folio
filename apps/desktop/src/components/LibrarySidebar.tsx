import { useMemo } from "react";
import type { CollectionFacet, LibraryFacets } from "@folio/schema";
import {
  Button,
  SourceList,
  isDesktopSupported,
  type FlatMenuItem,
  type SourceListItem,
} from "nitro-ui-desktop";
import { Text, View } from "nitro-ui-renderer";
import {
  buildSidebarItems,
  parseSidebarSelectionId,
  sidebarSelectionToId,
  type SidebarSelection,
} from "../state/library-state";
import type { FolioTheme } from "./theme";

export interface LibrarySidebarProps {
  readonly facets: LibraryFacets | null;
  readonly selection: SidebarSelection;
  readonly connected: boolean;
  readonly onSelect: (selection: SidebarSelection) => void;
  readonly onCreateCollection: () => void;
  readonly onRenameCollection: (collection: CollectionFacet) => void;
  readonly onDeleteCollection: (collection: CollectionFacet) => void;
  readonly theme: FolioTheme;
}

const SIDEBAR_CONTEXT_MENU_ITEMS: FlatMenuItem[] = [
  { id: "rename-collection", type: "normal", label: "Rename Collection…" },
  { id: "sep-1", type: "separator" },
  { id: "delete-collection", type: "normal", label: "Delete Collection…" },
];

export function LibrarySidebar({
  facets,
  selection,
  connected,
  onSelect,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  theme,
}: LibrarySidebarProps) {
  const items = useMemo<SourceListItem[]>(
    () =>
      buildSidebarItems(facets).map((item) => ({
        id: item.id,
        parentId: item.parentId,
        label: item.label,
        symbolName: item.symbolName,
        badge: item.badge,
        isSection: item.isSection,
      })),
    [facets],
  );

  const selectedId = sidebarSelectionToId(selection);
  const selectedCollection = useMemo(() => {
    if (selection.kind !== "collection") return null;
    return (
      facets?.collections.find((c) => c.id === selection.collectionId) ?? null
    );
  }, [facets, selection]);

  const handleSelect = (id: string) => {
    const parsed = parseSidebarSelectionId(id);
    if (parsed !== null) {
      onSelect(parsed);
    }
  };

  return (
    <View
      style={{ background: theme.sidebarBg }}
      layout={{
        width: 232,
        flexShrink: 0,
        flexDirection: "column",
      }}
    >
      {isDesktopSupported() ? (
        <SourceList
          items={items}
          selectedId={selectedId}
          onSelect={handleSelect}
          contextMenuItems={SIDEBAR_CONTEXT_MENU_ITEMS}
          onContextMenuAction={({ itemId, menuItemId }) => {
            const parsed = parseSidebarSelectionId(itemId);
            if (parsed === null || parsed.kind !== "collection") return;
            const target = facets?.collections.find(
              (c) => c.id === parsed.collectionId,
            );
            if (target === undefined) return;
            if (menuItemId === "rename-collection") {
              onRenameCollection(target);
            } else if (menuItemId === "delete-collection") {
              onDeleteCollection(target);
            }
          }}
          accessibilityLabel="Library navigation"
          layout={{ flex: 1 }}
        />
      ) : (
        <View layout={{ flex: 1, padding: 12, gap: 6 }}>
          <Text fontSize={13} fontWeight="semibold" color={theme.textSecondary}>
            Library
          </Text>
        </View>
      )}

      <View
        style={{ background: theme.divider }}
        layout={{ height: 1, flexShrink: 0 }}
      />

      {isDesktopSupported() ? (
        <View
          style={{ background: theme.sidebarBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 10,
            paddingVertical: 6,
            gap: 4,
          }}
        >
          <Button
            title="New Collection"
            symbolName="folder.badge.plus"
            variant="borderless"
            size="small"
            disabled={!connected}
            tintColor={theme.textSecondary}
            tooltip="Create a new Collection"
            onPress={onCreateCollection}
          />

          {selectedCollection !== null ? (
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              <Button
                symbolName="pencil"
                variant="borderless"
                size="small"
                disabled={!connected}
                tintColor={theme.textSecondary}
                accessibilityLabel={`Rename ${selectedCollection.name}`}
                tooltip={`Rename "${selectedCollection.name}"`}
                onPress={() => onRenameCollection(selectedCollection)}
              />
              <Button
                symbolName="trash"
                variant="borderless"
                size="small"
                disabled={!connected}
                tintColor={theme.dangerText}
                accessibilityLabel={`Delete ${selectedCollection.name}`}
                tooltip={`Delete "${selectedCollection.name}"`}
                onPress={() => onDeleteCollection(selectedCollection)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
