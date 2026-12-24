import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type TransportPreference = "auto" | "ssh" | "usb";
export type ReaderMode = "stock" | "koreader";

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

export function resolveCalibreBinary(
  bin: "ebook-convert" | "ebook-meta",
  configuredDir?: string,
): string | null {
  const candidates: string[] = [];
  if (configuredDir) candidates.push(path.join(expandHome(configuredDir), bin));
  candidates.push(
    path.join("/opt/homebrew/bin", bin),
    path.join("/usr/local/bin", bin),
    path.join("/Applications/calibre.app/Contents/MacOS", bin),
    path.join("/Applications/Calibre.app/Contents/MacOS", bin),
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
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

  return {
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, "folio.db"),
    booksDir: overrides.booksDir ?? path.join(dataDir, "books"),
    coversDir: overrides.coversDir ?? path.join(dataDir, "covers"),
    daemonHost: overrides.daemonHost ?? process.env.FOLIO_HOST ?? "127.0.0.1",
    daemonPort:
      overrides.daemonPort ??
      (Number.parseInt(process.env.FOLIO_PORT ?? "4747", 10) || 4747),
    kindleName: overrides.kindleName ?? (process.env.KINDLE_NAME || undefined),
    kindleHost: overrides.kindleHost ?? (process.env.KINDLE_HOST || undefined),
    kindleMac: overrides.kindleMac ?? (process.env.KINDLE_MAC || undefined),
    sshPort:
      overrides.sshPort ??
      (Number.parseInt(process.env.KINDLE_SSH_PORT ?? "2222", 10) || 2222),
    sshUser: overrides.sshUser ?? process.env.KINDLE_SSH_USER ?? "root",
    sshKeyPath:
      sshKeyExpanded && fs.existsSync(sshKeyExpanded)
        ? sshKeyExpanded
        : undefined,
    sshPassword:
      overrides.sshPassword ?? (process.env.KINDLE_SSH_PASSWORD || undefined),
    remoteRoot:
      overrides.remoteRoot ?? process.env.KINDLE_REMOTE_ROOT ?? "/mnt/us",
    usbMount: expandHome(
      overrides.usbMount ?? process.env.KINDLE_USB_MOUNT ?? "/Volumes/Kindle",
    ),
    transport,
    readerMode,
    calibreBinDir:
      overrides.calibreBinDir ??
      (process.env.CALIBRE_BIN_DIR
        ? expandHome(process.env.CALIBRE_BIN_DIR)
        : undefined),
  };
}
