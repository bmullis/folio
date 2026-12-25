import { describe, expect, test } from "bun:test";
import {
  createDaemonSupervisorBridge,
  createHealthCheckCoordinator,
  createUnavailableDaemonSupervisorBridge,
  formatConnectionBannerContent,
  formatDisplayLogPath,
  shouldPollDaemonSupervisor,
  type DaemonSupervisorStatus,
  type NativeFolioDaemonModule,
} from "../src/native/daemon-supervisor";

describe("createDaemonSupervisorBridge", () => {
  test("falls back cleanly when unsupported or native module is absent", async () => {
    const bridge = createDaemonSupervisorBridge({
      supported: false,
      nativeModule: null,
    });

    expect(bridge.isAvailable()).toBe(false);
    expect(bridge.getLogPath()).toBeNull();
    expect(await bridge.getDaemonStatus()).toBeNull();
    expect(await bridge.restartDaemon()).toBeNull();
  });

  test("unavailable bridge falls back safely without Swift runtime", async () => {
    const bridge = createUnavailableDaemonSupervisorBridge();

    expect(bridge.isAvailable()).toBe(false);
    expect(bridge.getLogPath()).toBeNull();
    expect(await bridge.getDaemonStatus()).toBeNull();
    expect(await bridge.restartDaemon()).toBeNull();
  });

  test("delegates to injected native module when supported", async () => {
    const status: DaemonSupervisorStatus = {
      state: "running",
      managed: true,
      logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
      restartCount: 0,
    };
    const restartedStatus: DaemonSupervisorStatus = {
      state: "starting",
      managed: true,
      logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
      restartCount: 0,
    };

    const nativeModule: NativeFolioDaemonModule = {
      getDaemonStatus: async () => status,
      restartDaemon: async () => restartedStatus,
      getLogPath: () => status.logPath,
    };

    const bridge = createDaemonSupervisorBridge({
      supported: true,
      nativeModule,
    });

    expect(bridge.isAvailable()).toBe(true);
    expect(bridge.getLogPath()).toBe(status.logPath);
    expect(await bridge.getDaemonStatus()).toEqual(status);
    expect(await bridge.restartDaemon()).toEqual(restartedStatus);
  });

  test("catches native errors gracefully on getDaemonStatus and surfaces failed status on restartDaemon", async () => {
    const nativeModule: NativeFolioDaemonModule = {
      getDaemonStatus: async () => {
        throw new Error("bridge offline");
      },
      restartDaemon: async () => {
        throw new Error("spawn EACCES");
      },
      getLogPath: () => "/Users/alice/Library/Logs/Folio/daemon.log",
    };

    const bridge = createDaemonSupervisorBridge({
      supported: true,
      nativeModule,
    });

    expect(await bridge.getDaemonStatus()).toBeNull();
    expect(await bridge.restartDaemon()).toEqual({
      state: "failed",
      managed: false,
      logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
      lastError: "spawn EACCES",
      restartCount: 0,
    });
  });
});

describe("formatDisplayLogPath", () => {
  test("shortens macOS /Users/<name>/ prefix to ~/ for banner readability", () => {
    expect(
      formatDisplayLogPath("/Users/alice/Library/Logs/Folio/daemon.log"),
    ).toBe("~/Library/Logs/Folio/daemon.log");
    expect(formatDisplayLogPath("~/Library/Logs/Folio/daemon.log")).toBe(
      "~/Library/Logs/Folio/daemon.log",
    );
    expect(formatDisplayLogPath("/var/log/folio/daemon.log")).toBe(
      "/var/log/folio/daemon.log",
    );
  });
});

describe("formatConnectionBannerContent", () => {
  test("is hidden when daemon connection is healthy", () => {
    const vm = formatConnectionBannerContent({
      connectionState: "connected",
      errorMessage: null,
      supervisorStatus: {
        state: "running",
        managed: true,
        logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
        restartCount: 0,
      },
      bridgeAvailable: true,
      isRestarting: false,
    });

    expect(vm.visible).toBe(false);
  });

  test("shows Starting Folio daemon... with spinner when supervisor is starting", () => {
    const vm = formatConnectionBannerContent({
      connectionState: "connecting",
      errorMessage: null,
      supervisorStatus: {
        state: "starting",
        managed: true,
        logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
        restartCount: 0,
      },
      bridgeAvailable: true,
      isRestarting: false,
    });

    expect(vm).toEqual({
      visible: true,
      tone: "info",
      showSpinner: true,
      headline: "Starting Folio daemon...",
      detail: null,
      showRestartButton: true,
      restartDisabled: true,
      showRetryButton: true,
      retryDisabled: true,
    });
  });

  test("shows Restarting Folio daemon... with attempt count and error detail", () => {
    const vm = formatConnectionBannerContent({
      connectionState: "disconnected",
      errorMessage: "Connection refused",
      supervisorStatus: {
        state: "restarting",
        managed: true,
        logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
        lastError: "Daemon exited unexpectedly (exit code 1); retrying in 2s...",
        restartCount: 2,
      },
      bridgeAvailable: true,
      isRestarting: false,
    });

    expect(vm.visible).toBe(true);
    expect(vm.tone).toBe("info");
    expect(vm.showSpinner).toBe(true);
    expect(vm.headline).toBe("Restarting Folio daemon (attempt 2)...");
    expect(vm.detail).toBe(
      "Daemon exited unexpectedly (exit code 1); retrying in 2s...",
    );
    expect(vm.showRestartButton).toBe(true);
    expect(vm.restartDisabled).toBe(true);
  });

  test("shows failure headline with log path and enabled Restart Daemon button when failed", () => {
    const vm = formatConnectionBannerContent({
      connectionState: "disconnected",
      errorMessage: "fetch failed",
      supervisorStatus: {
        state: "failed",
        managed: false,
        logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
        lastError: "Could not locate `bun` executable.",
        restartCount: 3,
      },
      bridgeAvailable: true,
      isRestarting: false,
    });

    expect(vm.visible).toBe(true);
    expect(vm.tone).toBe("danger");
    expect(vm.showSpinner).toBe(false);
    expect(vm.headline).toBe(
      "Folio daemon failed to start — check ~/Library/Logs/Folio/daemon.log",
    );
    expect(vm.detail).toBe("Could not locate `bun` executable.");
    expect(vm.showRestartButton).toBe(true);
    expect(vm.restartDisabled).toBe(false);
    expect(vm.showRetryButton).toBe(true);
    expect(vm.retryDisabled).toBe(false);
  });

  test("shows manual `bun run daemon` hint when native bridge is unavailable", () => {
    const vm = formatConnectionBannerContent({
      connectionState: "disconnected",
      errorMessage: "Cannot reach daemon at http://127.0.0.1:4747",
      supervisorStatus: null,
      bridgeAvailable: false,
      isRestarting: false,
    });

    expect(vm.visible).toBe(true);
    expect(vm.tone).toBe("danger");
    expect(vm.showSpinner).toBe(false);
    expect(vm.headline).toBe(
      "Folio daemon is not running — run `bun run daemon`",
    );
    expect(vm.detail).toBe("Cannot reach daemon at http://127.0.0.1:4747");
    expect(vm.showRestartButton).toBe(false);
    expect(vm.showRetryButton).toBe(true);
  });

  test("distinguishes unreachable external daemon vs managed daemon", () => {
    const externalVm = formatConnectionBannerContent({
      connectionState: "disconnected",
      errorMessage: "Timed out",
      supervisorStatus: {
        state: "external",
        managed: false,
        logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
        restartCount: 0,
      },
      bridgeAvailable: true,
      isRestarting: false,
    });

    expect(externalVm.headline).toBe("External Folio daemon is unreachable");
    expect(externalVm.showRestartButton).toBe(true);
    expect(externalVm.restartDisabled).toBe(false);
  });
});

describe("shouldPollDaemonSupervisor", () => {
  test("polls only when bridge is available and not connected", () => {
    expect(shouldPollDaemonSupervisor("connecting", null, true)).toBe(true);
    expect(shouldPollDaemonSupervisor("disconnected", null, true)).toBe(true);
    expect(shouldPollDaemonSupervisor("connected", null, true)).toBe(false);
    expect(shouldPollDaemonSupervisor("disconnected", null, false)).toBe(false);
  });

  test("connected state keeps ConnectionBanner hidden and supervisor polling off even with supervisor statuses", () => {
    const runningStatus: DaemonSupervisorStatus = {
      state: "running",
      managed: true,
      logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
      restartCount: 0,
    };
    const externalStatus: DaemonSupervisorStatus = {
      state: "external",
      managed: false,
      logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
      restartCount: 0,
    };

    for (const status of [null, runningStatus, externalStatus]) {
      expect(shouldPollDaemonSupervisor("connected", status, true)).toBe(false);
      expect(
        formatConnectionBannerContent({
          connectionState: "connected",
          errorMessage: null,
          supervisorStatus: status,
          bridgeAvailable: true,
          isRestarting: false,
        }).visible,
      ).toBe(false);
    }
  });
});

describe("createHealthCheckCoordinator", () => {
  test("coalesces overlapping health checks into a single in-flight run", async () => {
    const coordinator = createHealthCheckCoordinator();
    let invocations = 0;
    let releaseFirst: (() => void) | null = null;
    const dispatchedFlags: boolean[] = [];

    const first = coordinator.run(async ({ dispatchChecking }) => {
      invocations += 1;
      dispatchedFlags.push(dispatchChecking);
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    });

    expect(coordinator.isInFlight()).toBe(true);

    const second = coordinator.run(
      async ({ dispatchChecking }) => {
        invocations += 1;
        dispatchedFlags.push(dispatchChecking);
      },
      { silent: true },
    );

    expect(second).toBe(first);
    expect(invocations).toBe(1);

    releaseFirst?.();
    await Promise.all([first, second]);

    expect(coordinator.isInFlight()).toBe(false);
    expect(dispatchedFlags).toEqual([true]);

    // Subsequent run after completion executes normally
    await coordinator.run(
      async ({ dispatchChecking }) => {
        invocations += 1;
        dispatchedFlags.push(dispatchChecking);
      },
      { silent: true },
    );
    expect(invocations).toBe(2);
    expect(dispatchedFlags).toEqual([true, false]);
  });

  test("passes dispatchChecking=false when silent is true and clears in-flight state on rejection", async () => {
    const coordinator = createHealthCheckCoordinator();
    let seenDispatchChecking: boolean | null = null;

    await expect(
      coordinator.run(
        async ({ dispatchChecking }) => {
          seenDispatchChecking = dispatchChecking;
          throw new Error("network down");
        },
        { silent: true },
      ),
    ).rejects.toThrow("network down");

    expect(seenDispatchChecking).toBe(false);
    expect(coordinator.isInFlight()).toBe(false);
  });
});
