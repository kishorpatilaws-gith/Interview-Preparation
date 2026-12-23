import { app } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateState, UpdateStatus } from "../shared/types";
import { logError } from "./log";

const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/**
 * Updates for the installed app, from the feed electron-builder writes into app-update.yml (`publish` in
 * electron-builder.config.mjs).
 * - Nothing downloads during a session, so an installer never competes with the call for bandwidth: an update found
 *   mid-call waits for the session to end.
 * - Nothing restarts on its own: a downloaded update installs when the app quits, or on Restart outside a session.
 */
export class Updater {
  private state: UpdateState = app.isPackaged ? { state: "idle" } : { state: "unsupported" };
  private checkedAt: string | null = null;

  constructor(
    /** A session is running. */
    private readonly busy: () => boolean,
    private readonly onChange: (status: UpdateStatus) => void,
  ) {}

  get status(): UpdateStatus {
    return { ...this.state, current: app.getVersion(), checkedAt: this.checkedAt };
  }

  start(): void {
    if (!app.isPackaged) return;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = null;
    autoUpdater.on("checking-for-update", () => this.set({ state: "checking" }));
    autoUpdater.on("update-not-available", () => {
      this.checkedAt = new Date().toISOString();
      this.set({ state: "current" });
    });
    autoUpdater.on("update-available", (info) => {
      this.checkedAt = new Date().toISOString();
      this.set({ state: "waiting", version: info.version });
      void this.download();
    });
    autoUpdater.on("download-progress", ({ percent }) => {
      const state = this.state;
      if (state.state === "downloading" && Math.floor(percent) !== state.percent) {
        this.set({ ...state, percent: Math.floor(percent) });
      }
    });
    autoUpdater.on("update-downloaded", (info) => this.set({ state: "ready", version: info.version }));
    // Failed checks and downloads arrive here (their promises reject too, and are ignored).
    autoUpdater.on("error", (err) => {
      logError("update", err);
      this.set({ state: "error", message: describe(err) });
    });
    setTimeout(() => void this.check(), FIRST_CHECK_MS);
    setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  /** Checks now, unless a check is running or an update has already been found. */
  async check(): Promise<UpdateStatus> {
    const { state } = this.state;
    if (state === "idle" || state === "current" || state === "error") {
      await autoUpdater.checkForUpdates().catch(() => {});
    }
    return this.status;
  }

  /** A session ended: download an update that was found during it. */
  sessionEnded(): void {
    void this.download();
  }

  /** Restarts into the downloaded update. Returns why not, if it can't. */
  install(): string | null {
    if (this.state.state !== "ready") return "No update is ready yet.";
    if (this.busy()) return "Restart after the session; restarting now would end it.";
    autoUpdater.quitAndInstall(true, true); // silent, then reopen
    return null;
  }

  /** For autorun: waits until the latest check, and any download it started, has finished. */
  async settled(ms: number): Promise<UpdateStatus> {
    const done = () => ["unsupported", "current", "ready", "error"].includes(this.state.state);
    for (const until = Date.now() + ms; !done() && Date.now() < until; ) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return this.status;
  }

  private async download(): Promise<void> {
    const state = this.state;
    if (state.state !== "waiting" || this.busy()) return;
    this.set({ state: "downloading", version: state.version, percent: 0 });
    await autoUpdater.downloadUpdate().catch(() => {});
  }

  private set(state: UpdateState): void {
    this.state = state;
    this.onChange(this.status);
  }
}

function describe(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/net::ERR_|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(text)) return "Couldn't reach the update server.";
  if (/latest\.yml/.test(text)) return "The update server has no release yet.";
  if (/not signed by the application owner/.test(text)) {
    return "The update wasn't signed by the app's publisher, so it wasn't installed.";
  }
  if (/checksum mismatch/.test(text)) return "The update arrived damaged. It will be downloaded again.";
  return "The update failed. The details are in the error log.";
}
