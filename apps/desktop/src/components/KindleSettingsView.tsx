import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DeviceProfile,
  ImportClippingsResult,
  ReaderMode,
  SyncStatus,
  TransportPreference,
  UpdateDeviceProfileInput,
} from "@folio/schema";
import {
  Button,
  ProgressIndicator,
  SegmentedControl,
  isDesktopSupported,
} from "nitro-ui-desktop";
import { ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";
import {
  buildUpdateDeviceProfileDiff,
  createDeviceProfileDraft,
  formatImportClippingsSummary,
  type DeviceProfileDraft,
} from "../state/kindle-highlights-state";
import type { FolioTheme } from "./theme";

export interface KindleSettingsViewProps {
  readonly connected: boolean;
  readonly refreshToken: number;
  readonly isPrimaryDefaultButton: boolean;
  readonly onLoadProfile: () => Promise<DeviceProfile>;
  readonly onSaveProfile: (
    input: UpdateDeviceProfileInput,
  ) => Promise<DeviceProfile>;
  readonly onTestStatus: () => Promise<SyncStatus>;
  readonly onImportClippingsFromKindle: () => Promise<ImportClippingsResult>;
  readonly theme: FolioTheme;
}

const TRANSPORT_SEGMENTS: ReadonlyArray<{
  readonly id: TransportPreference;
  readonly label: string;
}> = [
  { id: "auto", label: "Auto" },
  { id: "usb", label: "USB" },
  { id: "ssh", label: "SSH" },
];

const READER_MODE_SEGMENTS: ReadonlyArray<{
  readonly id: ReaderMode;
  readonly label: string;
}> = [
  { id: "stock", label: "Stock Kindle" },
  { id: "koreader", label: "KOReader" },
];

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function KindleSettingsView({
  connected,
  refreshToken,
  isPrimaryDefaultButton,
  onLoadProfile,
  onSaveProfile,
  onTestStatus,
  onImportClippingsFromKindle,
  theme,
}: KindleSettingsViewProps) {
  const loadSeqRef = useRef(0);
  const statusSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const importSeqRef = useRef(0);

  const [profile, setProfile] = useState<DeviceProfile | null>(null);
  const [draft, setDraft] = useState<DeviceProfileDraft | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    readonly isError: boolean;
    readonly text: string;
  } | null>(null);

  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [testingStatus, setTestingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [importingClippings, setImportingClippings] = useState(false);
  const [clippingsFeedback, setClippingsFeedback] = useState<{
    readonly isError: boolean;
    readonly text: string;
  } | null>(null);

  const runTestStatus = useCallback(async () => {
    const reqId = ++statusSeqRef.current;
    setTestingStatus(true);
    setStatusError(null);
    try {
      const nextStatus = await onTestStatus();
      if (statusSeqRef.current !== reqId) return;
      setStatus(nextStatus);
      setTestingStatus(false);
    } catch (error) {
      if (statusSeqRef.current !== reqId) return;
      setStatusError(formatError(error));
      setTestingStatus(false);
    }
  }, [onTestStatus]);

  useEffect(() => {
    if (!connected) return;
    const reqId = ++loadSeqRef.current;
    setLoadingProfile(true);
    setProfileFeedback(null);

    onLoadProfile()
      .then((loaded) => {
        if (loadSeqRef.current !== reqId) return;
        setProfile(loaded);
        setDraft(createDeviceProfileDraft(loaded));
        setDraftRevision((r) => r + 1);
        setLoadingProfile(false);
      })
      .catch((error: unknown) => {
        if (loadSeqRef.current !== reqId) return;
        setProfileFeedback({ isError: true, text: formatError(error) });
        setLoadingProfile(false);
      });

    void runTestStatus();
  }, [connected, onLoadProfile, runTestStatus, refreshToken]);

  const diff = useMemo(() => {
    if (profile === null || draft === null) {
      return { input: {}, hasChanges: false, error: null };
    }
    return buildUpdateDeviceProfileDiff(profile, draft);
  }, [profile, draft]);

  const handleSave = async () => {
    if (profile === null || draft === null) return;
    if (diff.error !== null) {
      setProfileFeedback({ isError: true, text: diff.error });
      return;
    }
    if (!diff.hasChanges) return;

    const reqId = ++saveSeqRef.current;
    setSavingProfile(true);
    setProfileFeedback(null);
    try {
      const updated = await onSaveProfile(diff.input);
      if (saveSeqRef.current !== reqId) return;
      setProfile(updated);
      setDraft(createDeviceProfileDraft(updated));
      setDraftRevision((r) => r + 1);
      setSavingProfile(false);
      setProfileFeedback({ isError: false, text: "Device Profile saved." });
      void runTestStatus();
    } catch (error) {
      if (saveSeqRef.current !== reqId) return;
      setSavingProfile(false);
      setProfileFeedback({ isError: true, text: formatError(error) });
    }
  };

  const handleReset = () => {
    if (profile === null) return;
    setDraft(createDeviceProfileDraft(profile));
    setDraftRevision((r) => r + 1);
    setProfileFeedback(null);
  };

  const handleImportClippings = async () => {
    const reqId = ++importSeqRef.current;
    setImportingClippings(true);
    setClippingsFeedback(null);
    try {
      const result = await onImportClippingsFromKindle();
      if (importSeqRef.current !== reqId) return;
      setImportingClippings(false);
      setClippingsFeedback({
        isError: false,
        text: formatImportClippingsSummary(result),
      });
    } catch (error) {
      if (importSeqRef.current !== reqId) return;
      setImportingClippings(false);
      setClippingsFeedback({
        isError: true,
        text: formatError(error),
      });
    }
  };

  const transportIndex =
    draft !== null
      ? TRANSPORT_SEGMENTS.findIndex((s) => s.id === draft.transport)
      : 0;
  const readerModeIndex =
    draft !== null
      ? READER_MODE_SEGMENTS.findIndex((s) => s.id === draft.readerMode)
      : 0;
  const keyPrefix = `profile:${draftRevision}`;

  return (
    <ScrollView style={{ background: theme.windowBg }} layout={{ flex: 1 }}>
      <ScrollViewContent layout={{ padding: 20, gap: 18 }}>
        {/* Connection Status & Clippings Import Card */}
        <View
          style={{
            background: theme.surfaceBg,
            borderColor: theme.border,
            cornerRadius: 10,
          }}
          layout={{ padding: 16, gap: 12, borderWidth: 1 }}
        >
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
                Device Status
              </Text>
              {status !== null ? (
                <View
                  style={{
                    background: status.connected ? theme.successBg : theme.tagBg,
                    cornerRadius: 5,
                  }}
                  layout={{ paddingHorizontal: 8, paddingVertical: 2 }}
                >
                  <Text
                    fontSize={11}
                    fontWeight="semibold"
                    color={status.connected ? theme.successText : theme.tagText}
                  >
                    {status.connected
                      ? `Connected (${status.activeTransport?.toUpperCase() ?? "OK"})`
                      : "Not Connected"}
                  </Text>
                </View>
              ) : null}
            </View>

            {isDesktopSupported() ? (
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {testingStatus ? (
                  <ProgressIndicator
                    variant="spinner"
                    indeterminate
                    size="small"
                    accessibilityLabel="Testing Kindle connection"
                  />
                ) : null}
                <Button
                  title="Test Connection"
                  symbolName="antenna.radiowaves.left.and.right"
                  size="small"
                  disabled={!connected || testingStatus}
                  onPress={() => {
                    void runTestStatus();
                  }}
                />
              </View>
            ) : null}
          </View>

          {statusError !== null ? (
            <Text fontSize={12} color={theme.dangerText}>
              {statusError}
            </Text>
          ) : status !== null ? (
            <View layout={{ gap: 8 }}>
              <View
                layout={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 14,
                }}
              >
                <StatusPill
                  label="USB"
                  active={status.usbAvailable}
                  activeText="Available"
                  inactiveText="Unavailable"
                  theme={theme}
                />
                <StatusPill
                  label="SSH"
                  active={status.sshAvailable}
                  activeText="Available"
                  inactiveText="Unavailable"
                  theme={theme}
                />
                <StatusPill
                  label="Calibre"
                  active={status.calibreAvailable}
                  activeText="Installed"
                  inactiveText="Not Found"
                  theme={theme}
                />
                <Text fontSize={12} color={theme.textSecondary}>
                  {`Synced Books: ${status.syncedCount}`}
                </Text>
              </View>

              {status.message !== undefined && status.message.length > 0 ? (
                <Text fontSize={12} color={theme.textSecondary}>
                  {status.message}
                </Text>
              ) : null}

              {!status.calibreAvailable ? (
                <Text fontSize={11} color={theme.textTertiary}>
                  Tip: Install Calibre (`brew install --cask calibre`) to enable automatic EPUB-to-AZW3 conversion when sending to a stock Kindle.
                </Text>
              ) : null}
            </View>
          ) : (
            <Text fontSize={12} color={theme.textSecondary}>
              Click Test Connection to check USB, SSH, and Calibre availability.
            </Text>
          )}

          <View style={{ background: theme.divider }} layout={{ height: 1 }} />

          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <View layout={{ gap: 2, flex: 1 }}>
              <Text fontSize={13} fontWeight="medium" color={theme.textPrimary}>
                Kindle Clippings
              </Text>
              <Text fontSize={11} color={theme.textSecondary}>
                Pull My Clippings.txt from your connected Kindle, deduplicate, and link to Library Books.
              </Text>
            </View>

            {isDesktopSupported() ? (
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {importingClippings ? (
                  <ProgressIndicator
                    variant="spinner"
                    indeterminate
                    size="small"
                    accessibilityLabel="Importing My Clippings.txt"
                  />
                ) : null}
                <Button
                  title={
                    importingClippings
                      ? "Importing…"
                      : "Import My Clippings.txt from Kindle"
                  }
                  symbolName="arrow.down.doc"
                  size="small"
                  disabled={!connected || importingClippings}
                  onPress={() => {
                    void handleImportClippings();
                  }}
                />
              </View>
            ) : null}
          </View>

          {clippingsFeedback !== null ? (
            <Text
              fontSize={12}
              color={
                clippingsFeedback.isError ? theme.dangerText : theme.successText
              }
            >
              {clippingsFeedback.text}
            </Text>
          ) : null}
        </View>

        {/* Device Profile Form Card */}
        <View
          style={{
            background: theme.surfaceBg,
            borderColor: theme.border,
            cornerRadius: 10,
          }}
          layout={{ padding: 16, gap: 14, borderWidth: 1 }}
        >
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Device Profile
            </Text>
            {loadingProfile && isDesktopSupported() ? (
              <ProgressIndicator
                variant="spinner"
                indeterminate
                size="small"
                accessibilityLabel="Loading Device Profile"
              />
            ) : null}
          </View>

          {draft !== null ? (
            <View layout={{ gap: 12 }}>
              <FieldGroup label="DEVICE NAME" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${keyPrefix}:name`}
                    defaultValue={draft.name}
                    placeholder="My Kindle"
                    onTextChanged={(change) =>
                      setDraft((prev) =>
                        prev !== null ? { ...prev, name: change.text } : prev,
                      )
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>

              <View layout={{ flexDirection: "row", gap: 16, flexWrap: "wrap" }}>
                <View layout={{ gap: 5 }}>
                  <Text
                    fontSize={11}
                    fontWeight="semibold"
                    color={theme.textSecondary}
                  >
                    TRANSPORT
                  </Text>
                  {isDesktopSupported() ? (
                    <SegmentedControl
                      segments={TRANSPORT_SEGMENTS.map((s) => ({
                        id: s.id,
                        label: s.label,
                      }))}
                      selectedIndex={transportIndex >= 0 ? transportIndex : 0}
                      size="small"
                      accessibilityLabel="Transport preference"
                      onSelect={(_index, id) => {
                        if (id === "auto" || id === "usb" || id === "ssh") {
                          setDraft((prev) =>
                            prev !== null ? { ...prev, transport: id } : prev,
                          );
                        }
                      }}
                    />
                  ) : null}
                </View>

                <View layout={{ gap: 5 }}>
                  <Text
                    fontSize={11}
                    fontWeight="semibold"
                    color={theme.textSecondary}
                  >
                    READER MODE
                  </Text>
                  {isDesktopSupported() ? (
                    <SegmentedControl
                      segments={READER_MODE_SEGMENTS.map((s) => ({
                        id: s.id,
                        label: s.label,
                      }))}
                      selectedIndex={readerModeIndex >= 0 ? readerModeIndex : 0}
                      size="small"
                      accessibilityLabel="Reader mode"
                      onSelect={(_index, id) => {
                        if (id === "stock" || id === "koreader") {
                          setDraft((prev) =>
                            prev !== null ? { ...prev, readerMode: id } : prev,
                          );
                        }
                      }}
                    />
                  ) : null}
                </View>
              </View>

              <FieldGroup label="USB MOUNT PATH" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${keyPrefix}:usbMount`}
                    defaultValue={draft.usbMount}
                    placeholder="/Volumes/Kindle"
                    onTextChanged={(change) =>
                      setDraft((prev) =>
                        prev !== null
                          ? { ...prev, usbMount: change.text }
                          : prev,
                      )
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>

              <View layout={{ flexDirection: "row", gap: 10 }}>
                <View layout={{ flex: 3 }}>
                  <FieldGroup label="SSH HOST" theme={theme}>
                    <StyledInputBox theme={theme}>
                      <TextInput
                        key={`${keyPrefix}:sshHost`}
                        defaultValue={draft.sshHost}
                        placeholder="kindle.local or LAN IP"
                        onTextChanged={(change) =>
                          setDraft((prev) =>
                            prev !== null
                              ? { ...prev, sshHost: change.text }
                              : prev,
                          )
                        }
                        layout={{ flex: 1 }}
                      />
                    </StyledInputBox>
                  </FieldGroup>
                </View>

                <View layout={{ flex: 1 }}>
                  <FieldGroup label="SSH PORT" theme={theme}>
                    <StyledInputBox theme={theme}>
                      <TextInput
                        key={`${keyPrefix}:sshPort`}
                        defaultValue={draft.sshPortText}
                        placeholder="22"
                        onTextChanged={(change) =>
                          setDraft((prev) =>
                            prev !== null
                              ? { ...prev, sshPortText: change.text }
                              : prev,
                          )
                        }
                        layout={{ flex: 1 }}
                      />
                    </StyledInputBox>
                  </FieldGroup>
                </View>
              </View>

              <View layout={{ flexDirection: "row", gap: 10 }}>
                <View layout={{ flex: 1 }}>
                  <FieldGroup label="SSH USER" theme={theme}>
                    <StyledInputBox theme={theme}>
                      <TextInput
                        key={`${keyPrefix}:sshUser`}
                        defaultValue={draft.sshUser}
                        placeholder="root"
                        onTextChanged={(change) =>
                          setDraft((prev) =>
                            prev !== null
                              ? { ...prev, sshUser: change.text }
                              : prev,
                          )
                        }
                        layout={{ flex: 1 }}
                      />
                    </StyledInputBox>
                  </FieldGroup>
                </View>

                <View layout={{ flex: 2 }}>
                  <FieldGroup label="SSH KEY PATH (OPTIONAL)" theme={theme}>
                    <StyledInputBox theme={theme}>
                      <TextInput
                        key={`${keyPrefix}:sshKeyPath`}
                        defaultValue={draft.sshKeyPath}
                        placeholder="~/.ssh/id_ed25519"
                        onTextChanged={(change) =>
                          setDraft((prev) =>
                            prev !== null
                              ? { ...prev, sshKeyPath: change.text }
                              : prev,
                          )
                        }
                        layout={{ flex: 1 }}
                      />
                    </StyledInputBox>
                  </FieldGroup>
                </View>
              </View>

              <FieldGroup label="REMOTE DOCUMENTS ROOT" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${keyPrefix}:remoteRoot`}
                    defaultValue={draft.remoteRoot}
                    placeholder="/mnt/us/documents"
                    onTextChanged={(change) =>
                      setDraft((prev) =>
                        prev !== null
                          ? { ...prev, remoteRoot: change.text }
                          : prev,
                      )
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>

              {diff.error !== null ? (
                <Text fontSize={12} color={theme.dangerText}>
                  {diff.error}
                </Text>
              ) : profileFeedback !== null ? (
                <Text
                  fontSize={12}
                  color={
                    profileFeedback.isError
                      ? theme.dangerText
                      : theme.successText
                  }
                >
                  {profileFeedback.text}
                </Text>
              ) : null}

              {isDesktopSupported() ? (
                <View
                  layout={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: 8,
                    marginTop: 4,
                  }}
                >
                  {savingProfile ? (
                    <ProgressIndicator
                      variant="spinner"
                      indeterminate
                      size="small"
                      accessibilityLabel="Saving Device Profile"
                    />
                  ) : null}
                  {diff.hasChanges ? (
                    <Button
                      title="Reset"
                      size="small"
                      disabled={savingProfile}
                      onPress={handleReset}
                    />
                  ) : null}
                  <Button
                    title="Save Profile"
                    variant={isPrimaryDefaultButton ? "default" : "push"}
                    size="small"
                    disabled={
                      !connected ||
                      !diff.hasChanges ||
                      diff.error !== null ||
                      savingProfile
                    }
                    onPress={() => {
                      void handleSave();
                    }}
                  />
                </View>
              ) : null}
            </View>
          ) : !loadingProfile ? (
            <Text fontSize={12} color={theme.textSecondary}>
              Connect to the Folio daemon to view and edit your Device Profile.
            </Text>
          ) : null}
        </View>
      </ScrollViewContent>
    </ScrollView>
  );
}

function StatusPill({
  label,
  active,
  activeText,
  inactiveText,
  theme,
}: {
  readonly label: string;
  readonly active: boolean;
  readonly activeText: string;
  readonly inactiveText: string;
  readonly theme: FolioTheme;
}) {
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
        {`${label}:`}
      </Text>
      <View
        style={{
          background: active ? theme.successBg : theme.tagBg,
          cornerRadius: 4,
        }}
        layout={{ paddingHorizontal: 6, paddingVertical: 1 }}
      >
        <Text
          fontSize={11}
          fontWeight="medium"
          color={active ? theme.successText : theme.tagText}
        >
          {active ? activeText : inactiveText}
        </Text>
      </View>
    </View>
  );
}

function FieldGroup({
  label,
  theme,
  children,
}: {
  readonly label: string;
  readonly theme: FolioTheme;
  readonly children: React.ReactNode;
}) {
  return (
    <View layout={{ gap: 5 }}>
      <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
        {label}
      </Text>
      {children}
    </View>
  );
}

function StyledInputBox({
  theme,
  children,
}: {
  readonly theme: FolioTheme;
  readonly children: React.ReactNode;
}) {
  return (
    <View
      style={{
        background: theme.windowBg,
        borderColor: theme.border,
        cornerRadius: 6,
      }}
      layout={{
        height: 28,
        paddingHorizontal: 8,
        justifyContent: "center",
        borderWidth: 1,
      }}
    >
      {children}
    </View>
  );
}
