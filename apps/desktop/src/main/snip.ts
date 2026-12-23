import { BrowserWindow, ipcMain, screen } from "electron";
import type { SnipChoice } from "../shared/types";

/** Gives up on a forgotten overlay. */
const TIMEOUT_MS = 60_000;

let pending: { resolve: (choice: SnipChoice | null) => void } | null = null;

ipcMain.on("snip:finish", (_event, choice: SnipChoice) => pending?.resolve(choice));
ipcMain.on("snip:cancel", () => pending?.resolve(null));

/**
 * Shows a dimmed selection overlay on every display and resolves to what the user picked: a dragged region, a whole
 * display (a click), or null (Esc, or another snip already running). The overlays are hidden from capture too.
 */
export async function chooseRegion(
  preload: string,
  load: (win: BrowserWindow, page: string) => Promise<void>,
): Promise<SnipChoice | null> {
  if (pending) return null;
  const choice = new Promise<SnipChoice | null>((resolve) => {
    pending = { resolve };
  });
  const timer = setTimeout(() => pending?.resolve(null), TIMEOUT_MS);

  const displays = screen.getAllDisplays();
  const overlays = displays.map((display) => {
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setContentProtection(true);
    return win;
  });

  try {
    await Promise.all(overlays.map((win, i) => load(win, `snip.html?display=${displays[i].id}`)));
    const under = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    overlays.forEach((win, i) => {
      win.setBounds(displays[i].bounds); // Windows can shift a window that spans the taskbar
      if (displays[i].id === under.id) win.show();
      else win.showInactive();
    });
    overlays[displays.findIndex((d) => d.id === under.id)]?.focus();
    return await choice;
  } finally {
    clearTimeout(timer);
    pending = null;
    for (const win of overlays) win.destroy();
  }
}

/** The overlay windows while a snip is running, for the development harness. */
export function snipOverlays(): BrowserWindow[] {
  return pending ? BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes("snip.html")) : [];
}
