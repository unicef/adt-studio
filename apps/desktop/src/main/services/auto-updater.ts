import { app, BrowserWindow } from "electron";
import {
  autoUpdater,
  BaseUpdater,
  CancellationToken,
  type ProgressInfo,
  type UpdateInfo,
} from "electron-updater";
import {
  betaReleaseDownloadUrl,
  fetchBetaReleaseCatalog,
  fetchGitHubReleaseByVersion,
  isBetaReleaseVersion,
  isOfferedRelease,
  type AvailableRelease,
  type BetaRelease,
} from "./release-catalog";
import {
  preferredReleaseNotes,
  type RawReleaseNotes,
} from "./update-release-notes";
import { recordPendingInstall } from "./update-state";

export type { AvailableRelease } from "./release-catalog";

export type UpdateStatus =
  | { phase: "idle" }
  | { phase: "checking" }
  | {
      phase: "available";
      version: string;
      releaseDate?: string;
      releaseNotes?: string;
      totalBytes?: number;
      offered?: boolean;
    }
  | { phase: "not-available" }
  | {
      phase: "downloading";
      version: string;
      offered?: boolean;
      percent: number;
      bytesPerSecond: number;
      transferred: number;
      total: number;
    }
  | {
      phase: "downloaded";
      deferred?: "on-quit" | "manual";
      version: string;
      releaseNotes?: string;
      offered?: boolean;
    }
  | { phase: "installing"; version: string; offered?: boolean }
  | { phase: "error"; message: string };

type StatusListener = (status: UpdateStatus) => void;

const listeners = new Set<StatusListener>();
const RELEASE_HYDRATION_TIMEOUT_MS = 5_000;
let lastStatus: UpdateStatus = { phase: "idle" };
let lastInfo: UpdateInfo | null = null;
let cancellationToken: CancellationToken | null = null;
let betaReleases: BetaRelease[] = [];
let activeRawReleaseNotes: RawReleaseNotes | null = null;
let deferStableAvailability = false;
let manualSelection = false;

function offered(version: string): boolean {
  return !manualSelection && isOfferedRelease(version, app.getVersion());
}

function releaseNotesForInfo(info: UpdateInfo): string | undefined {
  return preferredReleaseNotes(info, activeRawReleaseNotes);
}

function emit(status: UpdateStatus): void {
  lastStatus = status;
  for (const fn of listeners) fn(status);
}

function emitAvailableFromLastInfo(): void {
  if (!lastInfo) {
    emit({ phase: "not-available" });
    return;
  }
  emit({
    phase: "available",
    version: lastInfo.version,
    releaseDate: lastInfo.releaseDate,
    releaseNotes: releaseNotesForInfo(lastInfo),
    totalBytes: lastInfo.files?.[0]?.size,
    offered: offered(lastInfo.version),
  });
}

export function onUpdateStatus(fn: StatusListener): () => void {
  listeners.add(fn);
  fn(lastStatus);
  return () => listeners.delete(fn);
}

export function getLastUpdateStatus(): UpdateStatus {
  return lastStatus;
}

export function broadcastToAllWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

let configured = false;

function configure(): void {
  if (configured) return;
  const isBeta = isBetaReleaseVersion(app.getVersion());

  configured = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = isBeta;
  autoUpdater.channel = isBeta ? "beta" : "latest";
  autoUpdater.allowDowngrade = isBeta;
  autoUpdater.logger = console;

  autoUpdater.on("checking-for-update", () => {
    emit({ phase: "checking" });
  });

  autoUpdater.on("update-available", (info: UpdateInfo) => {
    // A beta build must stay on the beta track. If a stable release ever shows
    // up on the channel feed, ignore it — installing it would silently turn a
    // beta install into a stable one. Stable installs already ignore betas via
    // `allowPrerelease = false`, so this guard only matters for beta builds.
    if (isBeta && !isBetaReleaseVersion(info.version)) {
      lastInfo = null;
      activeRawReleaseNotes = null;
      emit({ phase: "not-available" });
      return;
    }
    lastInfo = info;
    if (!isBeta && deferStableAvailability) return;
    const totalBytes = info.files?.[0]?.size;
    emit({
      phase: "available",
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: releaseNotesForInfo(info),
      totalBytes,
      offered: offered(info.version),
    });
  });

  autoUpdater.on("update-not-available", () => {
    lastInfo = null;
    activeRawReleaseNotes = null;
    emit({ phase: "not-available" });
  });

  autoUpdater.on("download-progress", (progress: ProgressInfo) => {
    emit({
      phase: "downloading",
      version: lastInfo?.version ?? "",
      offered: lastInfo ? offered(lastInfo.version) : false,
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
    lastInfo = info;
    const releaseNotes = releaseNotesForInfo(info);
    recordPendingInstall(info.version, releaseNotes);
    emit({
      phase: "downloaded",
      version: info.version,
      offered: offered(info.version),
      releaseNotes,
    });
  });

  autoUpdater.on("error", (err: Error) => {
    if (cancellationToken?.cancelled) return;
    emit({ phase: "error", message: err?.message ?? String(err) });
  });
}

/**
 * Check for updates without blocking startup. Does not download — the renderer
 * decides whether to download via {@link downloadUpdate}.
 *
 * Skipped silently when running unpacked / in dev (no installer to update).
 */
export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    emit({ phase: "not-available" });
    return lastStatus;
  }

  configure();

  try {
    if (isBetaReleaseVersion(app.getVersion())) {
      betaReleases = await fetchBetaReleaseCatalog(app.getVersion());
      const newestUpgrade = betaReleases.find((release) =>
        isOfferedRelease(release.version, app.getVersion()),
      );
      if (!newestUpgrade) {
        lastInfo = null;
        emit({ phase: "not-available" });
        return lastStatus;
      }
      return await checkBetaRelease(newestUpgrade);
    }

    activeRawReleaseNotes = null;
    deferStableAvailability = true;
    try {
      await autoUpdater.checkForUpdates();
      if (lastInfo) {
        try {
          const release = await fetchGitHubReleaseByVersion(
            lastInfo.version,
            fetch,
            AbortSignal.timeout(RELEASE_HYDRATION_TIMEOUT_MS),
          );
          if (release) {
            activeRawReleaseNotes = {
              version: lastInfo.version,
              releaseNotes: release.rawReleaseNotes,
            };
          }
        } catch (err) {
          console.warn(
            "Failed to load the complete GitHub release notes; using updater feed notes",
            err,
          );
        }
      }
    } finally {
      deferStableAvailability = false;
    }
    if (lastInfo) emitAvailableFromLastInfo();
    return lastStatus;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", message });
    return lastStatus;
  }
}

const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

let periodicCheckTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Poll for updates on a fixed interval so a new release surfaces mid-session,
 * not only at launch. Skips while a check/download/install is already in flight
 * (a re-check would clobber that state). Idempotent; no-op when unpacked / dev.
 */
export function startPeriodicUpdateChecks(
  intervalMs: number = PERIODIC_CHECK_INTERVAL_MS,
): void {
  if (periodicCheckTimer || !app.isPackaged) return;

  periodicCheckTimer = setInterval(() => {
    const phase = lastStatus.phase;
    if (
      phase === "checking" ||
      phase === "downloading" ||
      phase === "downloaded" ||
      phase === "installing"
    ) {
      return;
    }
    checkForUpdates().catch(() => {});
  }, intervalMs);

  // The interval must not keep the app alive on its own.
  periodicCheckTimer.unref?.();
}

export function stopPeriodicUpdateChecks(): void {
  if (!periodicCheckTimer) return;
  clearInterval(periodicCheckTimer);
  periodicCheckTimer = null;
}

export async function listAvailableVersions(
  force = false,
): Promise<AvailableRelease[]> {
  if (!isBetaReleaseVersion(app.getVersion())) return [];

  betaReleases = await fetchBetaReleaseCatalog(app.getVersion(), { force });
  return betaReleases.map(
    ({
      tagName: _tagName,
      updaterChannel: _updaterChannel,
      rawReleaseNotes: _rawReleaseNotes,
      ...release
    }) => release,
  );
}

export async function selectVersion(version: string): Promise<UpdateStatus> {
  if (!app.isPackaged || !isBetaReleaseVersion(app.getVersion())) {
    emit({ phase: "not-available" });
    return lastStatus;
  }

  configure();
  // A different version was picked, so an earlier "Install on quit" no longer
  // applies: whatever this downloads must not install on quit without asking.
  autoUpdater.autoInstallOnAppQuit = false;

  try {
    if (!betaReleases.some((release) => release.version === version)) {
      betaReleases = await fetchBetaReleaseCatalog(app.getVersion());
    }
    const target = betaReleases.find((release) => release.version === version);
    if (!target) {
      throw new Error("The selected beta version is no longer available");
    }
    return await checkBetaRelease(target, true);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", message });
    return lastStatus;
  }
}

async function checkBetaRelease(
  target: BetaRelease,
  manual = false,
): Promise<UpdateStatus> {
  manualSelection = manual;
  lastInfo = null;
  activeRawReleaseNotes = {
    version: target.version,
    releaseNotes: target.rawReleaseNotes ?? target.releaseNotes,
  };
  autoUpdater.allowPrerelease = true;
  autoUpdater.allowDowngrade = true;
  autoUpdater.channel = target.updaterChannel;
  // Host-pinning is load-bearing: betaReleaseDownloadUrl builds the feed from a
  // hardcoded github.com/unicef/adt-studio host and only varies the URL-encoded
  // tag. Never let a catalog-supplied field flow into the host, or a malicious
  // catalog entry could redirect the update feed off the official repo.
  autoUpdater.setFeedURL({
    provider: "generic",
    url: betaReleaseDownloadUrl(target),
  });
  await autoUpdater.checkForUpdates();
  return lastStatus;
}

/**
 * Begin downloading the update. Progress is reported via {@link onUpdateStatus}.
 * No-op if no update is currently available.
 */
export async function downloadUpdate(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    return lastStatus;
  }

  configure();

  if (lastStatus.phase !== "available") {
    return lastStatus;
  }

  cancellationToken = new CancellationToken();

  try {
    await autoUpdater.downloadUpdate(cancellationToken);
    return lastStatus;
  } catch (err) {
    if (cancellationToken?.cancelled) {
      emitAvailableFromLastInfo();
      return lastStatus;
    }
    const message = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", message });
    return lastStatus;
  } finally {
    cancellationToken = null;
  }
}

export function cancelUpdate(): UpdateStatus {
  if (lastStatus.phase !== "downloading") return lastStatus;

  cancellationToken?.cancel();
  emitAvailableFromLastInfo();
  return lastStatus;
}

/**
 * Quit and install the downloaded update. Caller must ensure the update was
 * actually downloaded (status `downloaded`) before invoking.
 */
export function quitAndInstall(): void {
  if (lastStatus.phase !== "downloaded") return;
  const version = lastStatus.version;
  emit({ phase: "installing", version, offered: lastStatus.offered });
  autoUpdater.quitAndInstall(true, true);
}

/**
 * Defer install: keep the downloaded update on disk and let electron-updater
 * apply it the next time the user quits the app normally.
 */
export function deferInstallUntilQuit(): void {
  if (lastStatus.phase !== "downloaded") return;
  const onQuit = autoUpdater instanceof BaseUpdater;
  autoUpdater.autoInstallOnAppQuit = onQuit;
  if (onQuit) armInstallOnQuit();
  emit({ ...lastStatus, deferred: onQuit ? "on-quit" : "manual" });
}

let installOnQuitArmed = false;

/**
 * electron-updater only adds its own install-on-quit handler when a download
 * finishes with `autoInstallOnAppQuit` already on. We keep it off while
 * downloading so nothing installs unasked, so the handler is never added and
 * quitting would not install. Add our own. It reads the flag at quit time, so
 * picking another version (which turns the flag off) still cancels it.
 *
 * Windows and Linux only: on macOS Squirrel has to fetch the update before
 * quit, which electron-updater gives no public way to start.
 */
function armInstallOnQuit(): void {
  if (installOnQuitArmed || !(autoUpdater instanceof BaseUpdater)) return;
  const updater = autoUpdater;
  installOnQuitArmed = true;
  app.once("quit", (_event, exitCode) => {
    if (!updater.autoInstallOnAppQuit || exitCode !== 0) return;
    // install() ignores a second call, so this is safe if electron-updater's
    // own handler was added too.
    updater.install(true, false);
  });
}
