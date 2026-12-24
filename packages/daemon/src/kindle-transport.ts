import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { Client, type ConnectConfig, type SFTPWrapper } from "ssh2";
import {
  KindleTransportError,
  type ActiveTransport,
  type DeviceProfile,
  type SyncStatus,
  type TransportPreference,
} from "@folio/schema";
import { expandHome } from "./config";

export interface KindleTransportConfig {
  readonly sshPassword?: string;
  readonly sshReadyTimeoutMs?: number;
}

export interface UploadResult {
  readonly remotePath: string;
  readonly transport: ActiveTransport;
}

export interface KindleTransportShape {
  readonly probe: (profile: DeviceProfile) => Effect.Effect<SyncStatus>;
  readonly uploadFile: (
    profile: DeviceProfile,
    localPath: string,
    remoteFileName: string,
  ) => Effect.Effect<UploadResult, KindleTransportError>;
  readonly deleteFile: (
    profile: DeviceProfile,
    remotePath: string,
  ) => Effect.Effect<void, KindleTransportError>;
  readonly readClippings: (
    profile: DeviceProfile,
  ) => Effect.Effect<string, KindleTransportError>;
}

export class KindleTransport extends Context.Tag(
  "@folio/daemon/KindleTransport",
)<KindleTransport, KindleTransportShape>() {}

const DEFAULT_SSH_TIMEOUT_MS = 4000;

function toTransportError(
  transport: TransportPreference,
  cause: unknown,
  prefix?: string,
): KindleTransportError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new KindleTransportError({
    message: prefix !== undefined ? `${prefix}: ${detail}` : detail,
    transport,
  });
}

function normalizeRemoteRoot(remoteRoot: string): string {
  const trimmed = remoteRoot.trim();
  if (trimmed.length === 0) return "/mnt/us";
  const withoutTrailing = trimmed.replace(/\/+$/, "");
  return withoutTrailing.length > 0 ? withoutTrailing : "/";
}

export function sanitizeRemoteFileName(fileName: string): string {
  const base = path.basename(fileName.trim());
  if (base.length === 0 || base === "." || base === "..") {
    return "book.azw3";
  }
  return base;
}

function isInsideDirectory(dirPath: string, candidatePath: string): boolean {
  const resolvedDir = path.resolve(dirPath);
  const resolvedCandidate = path.resolve(resolvedDir, candidatePath);
  const rel = path.relative(resolvedDir, resolvedCandidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function isUsbMounted(usbMount: string): Promise<boolean> {
  const trimmed = usbMount.trim();
  if (trimmed.length === 0) {
    return false;
  }
  try {
    const stat = await fs.stat(expandHome(trimmed));
    return stat.isDirectory();
  } catch {
    return false;
  }
}

function hasSshConfigured(profile: DeviceProfile): boolean {
  return profile.sshHost !== null && profile.sshHost.trim().length > 0;
}

export function resolveUsbTargetPath(
  profile: DeviceProfile,
  remotePath: string,
): string | null {
  const trimmedMount = profile.usbMount.trim();
  if (trimmedMount.length === 0) {
    return null;
  }
  const expandedMount = path.resolve(expandHome(trimmedMount));
  const normalizedRoot = path.posix.resolve(
    "/",
    normalizeRemoteRoot(profile.remoteRoot),
  );
  const trimmedRemote = remotePath.trim();

  if (trimmedRemote.length === 0) {
    return null;
  }

  let candidate: string;
  if (trimmedRemote.startsWith(`${normalizedRoot}/`)) {
    const relativePart = trimmedRemote.slice(normalizedRoot.length + 1);
    candidate = path.resolve(expandedMount, relativePart);
  } else if (!path.isAbsolute(trimmedRemote)) {
    candidate = path.resolve(expandedMount, trimmedRemote);
  } else {
    candidate = path.resolve(trimmedRemote);
  }

  return isInsideDirectory(expandedMount, candidate) ? candidate : null;
}

export function resolveSshTargetPath(
  profile: DeviceProfile,
  remotePath: string,
): string | null {
  const normalizedRoot = path.posix.resolve(
    "/",
    normalizeRemoteRoot(profile.remoteRoot),
  );
  const trimmedRemote = remotePath.trim();
  if (trimmedRemote.length === 0) {
    return null;
  }

  const trimmedMount = profile.usbMount.trim();
  let candidate: string;

  if (trimmedMount.length > 0) {
    const expandedMount = path.resolve(expandHome(trimmedMount));
    if (trimmedRemote.startsWith(`${expandedMount}${path.sep}`)) {
      const relFromMount = trimmedRemote
        .slice(expandedMount.length + 1)
        .split(path.sep)
        .join("/");
      candidate = path.posix.resolve(normalizedRoot, relFromMount);
    } else if (trimmedRemote.startsWith("/")) {
      candidate = path.posix.resolve(trimmedRemote);
    } else {
      candidate = path.posix.resolve(normalizedRoot, trimmedRemote);
    }
  } else if (trimmedRemote.startsWith("/")) {
    candidate = path.posix.resolve(trimmedRemote);
  } else {
    candidate = path.posix.resolve(normalizedRoot, trimmedRemote);
  }

  const rel = path.posix.relative(normalizedRoot, candidate);
  if (rel === "" || rel.startsWith("..") || path.posix.isAbsolute(rel)) {
    return null;
  }

  return candidate;
}

async function buildSshConnectConfig(
  profile: DeviceProfile,
  config: KindleTransportConfig,
): Promise<ConnectConfig> {
  const host = profile.sshHost?.trim();
  if (!host) {
    throw new Error("SSH host is not configured in DeviceProfile");
  }

  const connectConfig: ConnectConfig = {
    host,
    port: profile.sshPort,
    username: profile.sshUser,
    readyTimeout: config.sshReadyTimeoutMs ?? DEFAULT_SSH_TIMEOUT_MS,
  };

  if (profile.sshKeyPath !== null && profile.sshKeyPath.trim().length > 0) {
    const keyPath = expandHome(profile.sshKeyPath.trim());
    try {
      connectConfig.privateKey = await fs.readFile(keyPath);
    } catch (cause) {
      throw new Error(
        `Failed to read SSH key at ${keyPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  if (config.sshPassword !== undefined && config.sshPassword.length > 0) {
    connectConfig.password = config.sshPassword;
  }

  return connectConfig;
}

async function withSshClient<A>(
  profile: DeviceProfile,
  config: KindleTransportConfig,
  fn: (client: Client) => Promise<A>,
): Promise<A> {
  const connectConfig = await buildSshConnectConfig(profile, config);

  return await new Promise<A>((resolve, reject) => {
    const client = new Client();
    let settled = false;

    const finishResolve = (value: A): void => {
      if (settled) return;
      settled = true;
      client.end();
      resolve(value);
    };

    const finishReject = (err: unknown): void => {
      if (settled) return;
      settled = true;
      client.end();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    client.on("ready", () => {
      fn(client).then(finishResolve, finishReject);
    });

    client.on("error", (err) => {
      finishReject(err);
    });

    client.on("close", () => {
      finishReject(new Error("SSH connection closed unexpectedly"));
    });

    client.connect(connectConfig);
  });
}

async function withSftp<A>(
  profile: DeviceProfile,
  config: KindleTransportConfig,
  fn: (sftp: SFTPWrapper) => Promise<A>,
): Promise<A> {
  return await withSshClient(profile, config, (client) => {
    return new Promise<A>((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) {
          reject(err);
          return;
        }
        fn(sftp).then(resolve, reject);
      });
    });
  });
}

async function ensureSftpDir(
  sftp: SFTPWrapper,
  remoteDir: string,
): Promise<void> {
  const normalized = path.posix.normalize(remoteDir);
  const segments = normalized.split("/").filter((s) => s.length > 0);
  let current = normalized.startsWith("/") ? "" : ".";

  for (const segment of segments) {
    current = `${current}/${segment}`;
    const exists = await new Promise<boolean>((resolve) => {
      sftp.stat(current, (err) => {
        resolve(!err);
      });
    });
    if (!exists) {
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(current, (err) => {
          if (err) {
            // Re-check in case of concurrent creation
            sftp.stat(current, (statErr) => {
              if (!statErr) {
                resolve();
              } else {
                reject(err);
              }
            });
            return;
          }
          resolve();
        });
      });
    }
  }
}

function isSftpNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === 2
  );
}

function makeKindleTransport(
  config: KindleTransportConfig = {},
): KindleTransportShape {
  const checkSshReachable = async (profile: DeviceProfile): Promise<boolean> => {
    if (!hasSshConfigured(profile)) {
      return false;
    }
    try {
      await withSshClient(profile, config, async () => undefined);
      return true;
    } catch {
      return false;
    }
  };

  const probe = (profile: DeviceProfile): Effect.Effect<SyncStatus> =>
    Effect.promise(async () => {
      const usbAvailable = await isUsbMounted(profile.usbMount);
      const sshAvailable = await checkSshReachable(profile);

      let activeTransport: ActiveTransport | null = null;
      if (profile.transport === "usb") {
        activeTransport = usbAvailable ? "usb" : null;
      } else if (profile.transport === "ssh") {
        activeTransport = sshAvailable ? "ssh" : null;
      } else {
        activeTransport = usbAvailable ? "usb" : sshAvailable ? "ssh" : null;
      }

      const connected = activeTransport !== null;
      let message: string;
      if (activeTransport === "usb") {
        message = `Connected via USB (${profile.usbMount})`;
      } else if (activeTransport === "ssh") {
        message = `Connected via SSH (${profile.sshUser}@${profile.sshHost ?? ""}:${profile.sshPort})`;
      } else if (profile.transport === "usb") {
        message = `USB mount not found at ${profile.usbMount || "(unconfigured)"}`;
      } else if (profile.transport === "ssh") {
        message = hasSshConfigured(profile)
          ? `SSH unreachable at ${profile.sshHost ?? ""}:${profile.sshPort}`
          : "SSH host is not configured";
      } else {
        message = hasSshConfigured(profile)
          ? `Kindle not reachable via USB (${profile.usbMount}) or SSH (${profile.sshHost ?? ""}:${profile.sshPort})`
          : `Kindle not mounted at ${profile.usbMount || "(unconfigured)"} and no SSH host is configured`;
      }

      return {
        connected,
        activeTransport,
        usbAvailable,
        sshAvailable,
        deviceName: profile.name,
        syncedCount: 0,
        calibreAvailable: false,
        message,
      };
    });

  const selectTransport = (
    profile: DeviceProfile,
  ): Effect.Effect<ActiveTransport, KindleTransportError> =>
    Effect.gen(function* () {
      if (profile.transport === "usb") {
        const mounted = yield* Effect.promise(() =>
          isUsbMounted(profile.usbMount),
        );
        if (!mounted) {
          return yield* Effect.fail(
            new KindleTransportError({
              message: `Kindle USB mount is not available at ${profile.usbMount || "(unconfigured)"}`,
              transport: "usb",
            }),
          );
        }
        return "usb";
      }

      if (profile.transport === "ssh") {
        if (!hasSshConfigured(profile)) {
          return yield* Effect.fail(
            new KindleTransportError({
              message: "Kindle SSH host is not configured in DeviceProfile",
              transport: "ssh",
            }),
          );
        }
        return "ssh";
      }

      const mounted = yield* Effect.promise(() =>
        isUsbMounted(profile.usbMount),
      );
      if (mounted) {
        return "usb";
      }
      if (hasSshConfigured(profile)) {
        return "ssh";
      }

      return yield* Effect.fail(
        new KindleTransportError({
          message: `Kindle is not mounted at ${profile.usbMount || "(unconfigured)"} and no SSH host is configured`,
          transport: "auto",
        }),
      );
    });

  const uploadFile = (
    profile: DeviceProfile,
    localPath: string,
    remoteFileName: string,
  ): Effect.Effect<UploadResult, KindleTransportError> =>
    Effect.gen(function* () {
      const transport = yield* selectTransport(profile);
      const safeName = sanitizeRemoteFileName(remoteFileName);

      if (transport === "usb") {
        const expandedMount = expandHome(profile.usbMount.trim());
        const destDir = path.join(expandedMount, "documents", "Folio");
        const destPath = path.join(destDir, safeName);

        yield* Effect.tryPromise({
          try: async () => {
            await fs.mkdir(destDir, { recursive: true });
            await fs.copyFile(localPath, destPath);
          },
          catch: (cause) =>
            toTransportError("usb", cause, "USB upload failed"),
        });

        return { remotePath: destPath, transport: "usb" };
      }

      const remoteDir = path.posix.join(
        normalizeRemoteRoot(profile.remoteRoot),
        "documents",
        "Folio",
      );
      const remotePath = path.posix.join(remoteDir, safeName);

      yield* Effect.tryPromise({
        try: () =>
          withSftp(profile, config, async (sftp) => {
            await ensureSftpDir(sftp, remoteDir);
            await new Promise<void>((resolve, reject) => {
              sftp.fastPut(localPath, remotePath, (err) => {
                if (err) reject(err);
                else resolve();
              });
            });
          }),
        catch: (cause) => toTransportError("ssh", cause, "SSH upload failed"),
      });

      return { remotePath, transport: "ssh" };
    });

  const deleteFile = (
    profile: DeviceProfile,
    remotePath: string,
  ): Effect.Effect<void, KindleTransportError> =>
    Effect.gen(function* () {
      const transport = yield* selectTransport(profile);

      if (transport === "usb") {
        const targetPath = resolveUsbTargetPath(profile, remotePath);
        if (targetPath === null) {
          return yield* Effect.fail(
            new KindleTransportError({
              message: `Refusing to delete path outside USB mount: ${remotePath}`,
              transport: "usb",
            }),
          );
        }

        yield* Effect.tryPromise({
          try: () => fs.rm(targetPath, { force: true }),
          catch: (cause) =>
            toTransportError("usb", cause, "USB file deletion failed"),
        });
        return;
      }

      const targetPath = resolveSshTargetPath(profile, remotePath);
      if (targetPath === null) {
        return yield* Effect.fail(
          new KindleTransportError({
            message: `Refusing to delete path outside SSH remoteRoot: ${remotePath}`,
            transport: "ssh",
          }),
        );
      }

      yield* Effect.tryPromise({
        try: () =>
          withSftp(profile, config, async (sftp) => {
            await new Promise<void>((resolve, reject) => {
              sftp.unlink(targetPath, (err) => {
                if (!err || isSftpNotFound(err)) {
                  resolve();
                  return;
                }
                reject(err);
              });
            });
          }),
        catch: (cause) =>
          toTransportError("ssh", cause, "SSH file deletion failed"),
      });
    });

  const readClippings = (
    profile: DeviceProfile,
  ): Effect.Effect<string, KindleTransportError> =>
    Effect.gen(function* () {
      const transport = yield* selectTransport(profile);

      if (transport === "usb") {
        const clippingsPath = path.join(
          expandHome(profile.usbMount.trim()),
          "documents",
          "My Clippings.txt",
        );
        return yield* Effect.tryPromise({
          try: () => fs.readFile(clippingsPath, "utf8"),
          catch: (cause) =>
            toTransportError("usb", cause, "Failed to read My Clippings.txt over USB"),
        });
      }

      const clippingsPath = path.posix.join(
        normalizeRemoteRoot(profile.remoteRoot),
        "documents",
        "My Clippings.txt",
      );
      return yield* Effect.tryPromise({
        try: () =>
          withSftp(profile, config, async (sftp) => {
            return await new Promise<string>((resolve, reject) => {
              sftp.readFile(clippingsPath, "utf8", (err, data) => {
                if (err) {
                  reject(err);
                  return;
                }
                resolve(typeof data === "string" ? data : data.toString("utf8"));
              });
            });
          }),
        catch: (cause) =>
          toTransportError("ssh", cause, "Failed to read My Clippings.txt over SSH"),
      });
    });

  return {
    probe,
    uploadFile,
    deleteFile,
    readClippings,
  };
}

export function makeKindleTransportLayer(
  config: KindleTransportConfig = {},
): Layer.Layer<KindleTransport> {
  return Layer.succeed(KindleTransport, makeKindleTransport(config));
}

export const KindleTransportLive: Layer.Layer<KindleTransport> =
  makeKindleTransportLayer();
