import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const version = "0.8.1-beta.2";
const updater = Object.assign(new EventEmitter(), {
  setFeedURL: vi.fn(),
  checkForUpdates: async () => {
    updater.emit("update-available", { version });
  },
  autoInstallOnAppQuit: false,
  install: vi.fn(),
});
const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  getVersion: () => "0.8.1-beta.1",
});

vi.mock("electron", () => ({ app }));
vi.mock("electron-updater", () => ({
  autoUpdater: updater,
  BaseUpdater: EventEmitter,
}));
vi.mock("./update-state", () => ({ recordPendingInstall: vi.fn() }));
vi.mock("./release-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./release-catalog")>()),
  fetchBetaReleaseCatalog: async () => [{ version, tagName: "v" + version }],
}));

describe("beta updater", () => {
  beforeEach(() => {
    vi.resetModules();
    app.removeAllListeners();
    updater.removeAllListeners();
    updater.install.mockClear();
  });

  it("distinguishes manual selection from an automatic offer of the same beta", async () => {
    const service = await import("./auto-updater");
    expect(await service.selectVersion(version)).toMatchObject({ phase: "available", offered: false });
    updater.emit("download-progress", { percent: 10 });
    expect(service.getLastUpdateStatus()).toMatchObject({ phase: "downloading", offered: false });
    expect(service.cancelUpdate()).toMatchObject({ phase: "available", offered: false });
    updater.emit("update-downloaded", { version });
    expect(service.getLastUpdateStatus()).toMatchObject({ phase: "downloaded", offered: false });
    expect(await service.checkForUpdates()).toMatchObject({ phase: "available", offered: true });
  });

  it("replays deferral to new subscribers and clears it for a fresh selection", async () => {
    const service = await import("./auto-updater");
    await service.checkForUpdates();
    updater.emit("update-downloaded", { version });
    service.deferInstallUntilQuit();
    const listener = vi.fn();
    service.onUpdateStatus(listener);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ version, deferred: "on-quit" }));
    await service.selectVersion(version);
    updater.emit("update-downloaded", { version });
    expect(service.getLastUpdateStatus()).not.toHaveProperty("deferred");
    app.emit("quit", {}, 0);
    expect(updater.install).not.toHaveBeenCalled();
  });

  it("keeps an unsupported updater manual", async () => {
    vi.doMock("electron-updater", () => ({ autoUpdater: updater, BaseUpdater: class {} }));
    try {
      const service = await import("./auto-updater");
      await service.selectVersion(version);
      updater.emit("update-downloaded", { version });
      service.deferInstallUntilQuit();
      expect(service.getLastUpdateStatus()).toMatchObject({ deferred: "manual" });
      expect(updater.autoInstallOnAppQuit).toBe(false);
    } finally {
      vi.doUnmock("electron-updater");
    }
  });
});
