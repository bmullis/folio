import {
  Button,
  ProgressIndicator,
  isDesktopSupported,
} from "nitro-ui-desktop";
import { Text, View } from "nitro-ui-renderer";
import type { DaemonConnectionState } from "../state/library-state";
import type { FolioTheme } from "./theme";

export interface ConnectionBannerProps {
  readonly connectionState: DaemonConnectionState;
  readonly errorMessage: string | null;
  readonly onRetry: () => void;
  readonly theme: FolioTheme;
}

export function ConnectionBanner({
  connectionState,
  errorMessage,
  onRetry,
  theme,
}: ConnectionBannerProps) {
  if (connectionState === "connected") {
    return null;
  }

  const isChecking = connectionState === "connecting";

  return (
    <View
      style={{
        background: isChecking ? theme.accentMuted : theme.dangerBg,
        borderColor: isChecking ? theme.border : theme.dangerBorder,
      }}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 16,
        paddingVertical: 10,
        gap: 12,
        borderWidth: 1,
      }}
    >
      <View
        layout={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        {isChecking && isDesktopSupported() ? (
          <ProgressIndicator
            variant="spinner"
            indeterminate
            size="small"
            accessibilityLabel="Connecting to Folio daemon"
          />
        ) : null}
        <View layout={{ flex: 1, gap: 2 }}>
          <Text
            fontSize={13}
            fontWeight="semibold"
            color={isChecking ? theme.textPrimary : theme.dangerText}
            numberOfLines={1}
          >
            {isChecking
              ? "Connecting to Folio daemon..."
              : "Folio daemon is not running — run `bun run daemon`"}
          </Text>
          {!isChecking && errorMessage !== null ? (
            <Text
              fontSize={12}
              color={theme.textSecondary}
              numberOfLines={1}
            >
              {errorMessage}
            </Text>
          ) : null}
        </View>
      </View>

      {isDesktopSupported() ? (
        <Button
          title="Retry"
          symbolName="arrow.clockwise"
          size="small"
          disabled={isChecking}
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}
