import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { DeviceProfile, ReaderMode, TransportPreference } from "@folio/schema";

export type { ReaderMode, TransportPreference };

export const DEFAULT_DEVICE_PROFILE: DeviceProfile = {
  name: "Kindle",
  transport: "auto",
  readerMode: "stock",
  usbMount: "/Volumes/Kindle",
  sshHost: null,
  sshPort: 2222,
  sshUser: "root",
  sshKeyPath: null,
  remoteRoot: "/mnt/us",
};

export interface FolioConfig {
  dataDir: string;
  dbPath: string;
  booksDir: string;
  coversDir: string;
  daemonHost: string;
  daemonPort: number;
  kindleName?: string;
  kindleHost?: string;
  kindleMac?: string;
  sshPort: number;
  sshUser: string;
  sshKeyPath?: string;
  sshPassword?: string;
  remoteRoot: string;
  usbMount: string;
  transport: TransportPreference;
  readerMode: ReaderMode;
  calibreBinDir?: string;
}

export function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function getCalibreSearchPaths(
  bin: "ebook-convert" | "ebook-meta",
  configuredDir?: string,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  if (configuredDir) candidates.push(path.join(expandHome(configuredDir), bin));
  candidates.push(
    path.join("/opt/homebrew/bin", bin),
    path.join("/usr/local/bin", bin),
    path.join("/Applications/calibre.app/Contents/MacOS", bin),
    path.join("/Applications/Calibre.app/Contents/MacOS", bin),
  );
  return candidates;
}

export function resolveCalibreBinary(
  bin: "ebook-convert" | "ebook-meta",
  configuredDir?: string,
): string | null {
  for (const c of getCalibreSearchPaths(bin, configuredDir)) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export function defaultDeviceProfileFromConfig(
  config: FolioConfig,
): DeviceProfile {
  return {
    name: config.kindleName?.trim() || DEFAULT_DEVICE_PROFILE.name,
    transport: config.transport,
    readerMode: config.readerMode,
    usbMount: config.usbMount,
    sshHost: config.kindleHost?.trim() || null,
    sshPort: config.sshPort,
    sshUser: config.sshUser.trim() || DEFAULT_DEVICE_PROFILE.sshUser,
    sshKeyPath: config.sshKeyPath?.trim() || null,
    remoteRoot: config.remoteRoot.trim() || DEFAULT_DEVICE_PROFILE.remoteRoot,
  };
}

export function loadConfig(overrides: Partial<FolioConfig> = {}): FolioConfig {
  const dataDir = expandHome(
    overrides.dataDir ?? process.env.FOLIO_DATA_DIR ?? "~/Folio Library",
  );
  const sshKeyRaw =
    overrides.sshKeyPath ??
    process.env.KINDLE_SSH_KEY_PATH ??
    "~/.ssh/id_ed25519";
  const sshKeyExpanded = sshKeyRaw ? expandHome(sshKeyRaw) : undefined;

  const transportRaw = (
    overrides.transport ??
    process.env.KINDLE_TRANSPORT ??
    "auto"
  ).toLowerCase();
  const transport: TransportPreference =
    transportRaw === "ssh" || transportRaw === "usb" ? transportRaw : "auto";

  const readerRaw = (
    overrides.readerMode ??
    process.env.KINDLE_READER_MODE ??
    "stock"
  ).toLowerCase();
  const readerMode: ReaderMode = readerRaw === "koreader" ? "koreader" : "stock";

  const kindleName =
    overrides.kindleName ?? (process.env.KINDLE_NAME || undefined);
  const kindleHost =
    overrides.kindleHost ?? (process.env.KINDLE_HOST || undefined);
  const kindleMac =
    overrides.kindleMac ?? (process.env.KINDLE_MAC || undefined);
  const sshKeyPath =
    sshKeyExpanded && fs.existsSync(sshKeyExpanded)
      ? sshKeyExpanded
      : undefined;
  const sshPassword =
    overrides.sshPassword ?? (process.env.KINDLE_SSH_PASSWORD || undefined);
  const calibreBinDir =
    overrides.calibreBinDir ??
    (process.env.CALIBRE_BIN_DIR
      ? expandHome(process.env.CALIBRE_BIN_DIR)
      : undefined);

  return {
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, "folio.db"),
    booksDir: overrides.booksDir ?? path.join(dataDir, "books"),
    coversDir: overrides.coversDir ?? path.join(dataDir, "covers"),
    daemonHost: overrides.daemonHost ?? process.env.FOLIO_HOST ?? "127.0.0.1",
    daemonPort:
      overrides.daemonPort ??
      (Number.parseInt(process.env.FOLIO_PORT ?? "4747", 10) || 4747),
    ...(kindleName !== undefined ? { kindleName } : {}),
    ...(kindleHost !== undefined ? { kindleHost } : {}),
    ...(kindleMac !== undefined ? { kindleMac } : {}),
    sshPort:
      overrides.sshPort ??
      (Number.parseInt(process.env.KINDLE_SSH_PORT ?? "2222", 10) || 2222),
    sshUser: overrides.sshUser ?? process.env.KINDLE_SSH_USER ?? "root",
    ...(sshKeyPath !== undefined ? { sshKeyPath } : {}),
    ...(sshPassword !== undefined ? { sshPassword } : {}),
    remoteRoot:
      overrides.remoteRoot ?? process.env.KINDLE_REMOTE_ROOT ?? "/mnt/us",
    usbMount: expandHome(
      overrides.usbMount ?? process.env.KINDLE_USB_MOUNT ?? "/Volumes/Kindle",
    ),
    transport,
    readerMode,
    ...(calibreBinDir !== undefined ? { calibreBinDir } : {}),
  };
}
