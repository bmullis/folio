import {
  Button,
  ProgressIndicator,
  isDesktopSupported,
} from "nitro-ui-desktop";
import { Text, View } from "nitro-ui-renderer";
import {
  formatConnectionBannerContent,
  type DaemonSupervisorStatus,
} from "../native/daemon-supervisor";
import type { DaemonConnectionState } from "../state/library-state";
import type { FolioTheme } from "./theme";

export interface ConnectionBannerProps {
  readonly connectionState: DaemonConnectionState;
  readonly errorMessage: string | null;
  readonly supervisorStatus: DaemonSupervisorStatus | null;
  readonly bridgeAvailable: boolean;
  readonly isRestarting: boolean;
  readonly onRetry: () => void;
  readonly onRestartDaemon: () => void;
  readonly theme: FolioTheme;
}

export function ConnectionBanner({
  connectionState,
  errorMessage,
  supervisorStatus,
  bridgeAvailable,
  isRestarting,
  onRetry,
  onRestartDaemon,
  theme,
}: ConnectionBannerProps) {
  const vm = formatConnectionBannerContent({
    connectionState,
    errorMessage,
    supervisorStatus,
    bridgeAvailable,
    isRestarting,
  });

  if (!vm.visible) {
    return null;
  }

  const isInfo = vm.tone === "info";

  return (
    <View
      style={{
        background: isInfo ? theme.accentMuted : theme.dangerBg,
        borderColor: isInfo ? theme.border : theme.dangerBorder,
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
        {vm.showSpinner && isDesktopSupported() ? (
          <ProgressIndicator
            variant="spinner"
            indeterminate
            size="small"
            accessibilityLabel={vm.headline}
          />
        ) : null}
        <View layout={{ flex: 1, gap: 2 }}>
          <Text
            fontSize={13}
            fontWeight="semibold"
            color={isInfo ? theme.textPrimary : theme.dangerText}
            numberOfLines={1}
          >
            {vm.headline}
          </Text>
          {vm.detail !== null ? (
            <Text
              fontSize={12}
              color={theme.textSecondary}
              numberOfLines={1}
            >
              {vm.detail}
            </Text>
          ) : null}
        </View>
      </View>

      {isDesktopSupported() ? (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {vm.showRestartButton ? (
            <Button
              title="Restart Daemon"
              symbolName="arrow.triangle.2.circlepath"
              size="small"
              disabled={vm.restartDisabled}
              onPress={onRestartDaemon}
            />
          ) : null}
          {vm.showRetryButton ? (
            <Button
              title="Retry"
              symbolName="arrow.clockwise"
              size="small"
              disabled={vm.retryDisabled}
              onPress={onRetry}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
