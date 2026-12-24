import { Text, View } from "nitro-ui-renderer";
import type { FolioTheme } from "./theme";

export interface HighlightsPlaceholderProps {
  readonly highlightsCount: number;
  readonly theme: FolioTheme;
}

export function HighlightsPlaceholder({
  highlightsCount,
  theme,
}: HighlightsPlaceholderProps) {
  return (
    <View
      layout={{
        flex: 1,
        justifyContent: "center",
        alignItems: "center",
        padding: 32,
        gap: 8,
      }}
    >
      <Text fontSize={18} fontWeight="semibold" color={theme.textPrimary}>
        Highlights
      </Text>
      <Text fontSize={13} color={theme.textSecondary} textAlign="center">
        {highlightsCount > 0
          ? `${highlightsCount} imported Kindle highlights in your Library.`
          : "No Kindle highlights imported yet."}
      </Text>
      <Text fontSize={12} color={theme.textTertiary} textAlign="center">
        Full Highlights search and Kindle Clippings management will appear here in Ticket 11.
      </Text>
    </View>
  );
}
