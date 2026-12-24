import { useMemo } from "react";
import type { LibraryFacets } from "@folio/schema";
import {
  SourceList,
  isDesktopSupported,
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
  readonly onSelect: (selection: SidebarSelection) => void;
  readonly theme: FolioTheme;
}

export function LibrarySidebar({
  facets,
  selection,
  onSelect,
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
    </View>
  );
}
