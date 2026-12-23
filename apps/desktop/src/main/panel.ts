import { BrowserWindow, screen, shell } from "electron";
import { getSettings, updateSettings } from "./settings";
import type { Bounds, MainEvents, PanelState, Theme } from "../shared/types";

const DEFAULT_SIZE = { width: 440, height: 700 };
/** Each theme's page background (styles.css --bg), shown while the window resizes or loads. */
const THEME_BACKGROUNDS: Record<Theme, string> = { dark: "#111318", light: "#f6f7f9", contrast: "#000000" };
const MIN_OPACITY = 0.2;

let win: BrowserWindow | null = null;
let clickThrough = false;
let allowClose = false;

/** The always-on-top panel. Closing it hides it to the tray; it is only destroyed when the app quits. */
export async function createPanel(preload: string, load: (win: BrowserWindow) => Promise<void>): Promise<BrowserWindow> {
  const settings = getSettings();
  const panel = new BrowserWindow({
    ...initialBounds(settings.panelBounds),
    minWidth: 340,
    minHeight: 320,
    frame: false,
    alwaysOnTop: true,
    // A taskbar button would show up in screen shares.
    skipTaskbar: true,
    show: false,
    backgroundColor: THEME_BACKGROUNDS[settings.theme],
    title: "InterviewAssistance",
    webPreferences: { preload, sandbox: true, contextIsolation: true, autoplayPolicy: "no-user-gesture-required" },
  });
  win = panel;
  panel.setAlwaysOnTop(true, "screen-saver");
  panel.setContentProtection(settings.hideFromScreenShare);
  panel.setOpacity(settings.opacity);

  let saveTimer: NodeJS.Timeout | undefined;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => updateSettings({ panelBounds: panel.getBounds() }), 500);
  };
  panel.on("move", saveBounds);
  panel.on("resize", saveBounds);
  panel.on("close", (event) => {
    if (allowClose) return;
    event.preventDefault();
    panel.hide();
  });

  // Links in answers open in the browser; the panel never navigates away.
  panel.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  panel.webContents.on("will-navigate", (event, url) => {
    if (url !== panel.webContents.getURL()) event.preventDefault();
  });

  panel.once("ready-to-show", () => panel.show());
  await load(panel);
  return panel;
}

export function setPanelTheme(theme: Theme): void {
  win?.setBackgroundColor(THEME_BACKGROUNDS[theme]);
}

export function allowPanelClose(): void {
  allowClose = true;
}

export function sendToPanel<E extends keyof MainEvents>(event: E, payload: MainEvents[E]): void {
  if (win && !win.isDestroyed()) win.webContents.send(event, payload);
}

export function panelState(): PanelState {
  return {
    opacity: win?.getOpacity() ?? getSettings().opacity,
    clickThrough,
    hiddenFromShare: win?.isContentProtected() ?? getSettings().hideFromScreenShare,
  };
}

export function togglePanel(): void {
  if (!win) return;
  if (win.isVisible()) {
    win.hide();
  } else {
    win.showInactive();
  }
}

export function showPanel(): void {
  win?.show();
}

export function hidePanel(): void {
  win?.hide();
}

export function setOpacity(opacity: number): void {
  const value = Math.round(Math.min(1, Math.max(MIN_OPACITY, opacity)) * 100) / 100;
  win?.setOpacity(value);
  updateSettings({ opacity: value });
  sendToPanel("panel:state", panelState());
}

export function nudgeOpacity(delta: number): void {
  setOpacity((win?.getOpacity() ?? 1) + delta);
}

/** How far one press of a move shortcut takes the panel. Held down, the key repeats. */
const MOVE_STEP = 40;

/**
 * Moves the panel one step (`dx`, `dy` of -1, 0 or 1), stopping at the edges of the work area of the display it's
 * on: dragging takes it to another display. Only the direction moved is held in, so a panel that hangs off the
 * bottom stays put when moved sideways. Never moves it back the way it was asked to go. Returns the new bounds.
 */
export function movePanel(dx: number, dy: number): Bounds | null {
  if (!win) return null;
  const bounds = win.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const step = (from: number, delta: number, min: number, max: number) => {
    if (delta === 0) return from;
    const to = Math.min(Math.max(from + delta * MOVE_STEP, min), Math.max(min, max));
    // Already past the edge it's moving towards: leave it rather than pull it back.
    return delta > 0 ? Math.max(from, to) : Math.min(from, to);
  };
  const next = {
    ...bounds,
    x: step(bounds.x, dx, area.x, area.x + area.width - bounds.width),
    y: step(bounds.y, dy, area.y, area.y + area.height - bounds.height),
  };
  win.setBounds(next);
  return next;
}

/** Lets mouse input pass through to the app behind the panel. Only the hotkey turns it back off. */
export function toggleClickThrough(): void {
  clickThrough = !clickThrough;
  win?.setIgnoreMouseEvents(clickThrough, { forward: true });
  sendToPanel("panel:state", panelState());
}

export function setHiddenFromShare(hidden: boolean): void {
  win?.setContentProtection(hidden);
  sendToPanel("panel:state", panelState());
}

/** Saved bounds if they are still on a connected display, otherwise the top right of the primary display. */
function initialBounds(saved: Bounds | undefined): Bounds {
  if (saved) {
    const area = screen.getDisplayMatching(saved).workArea;
    const visible =
      saved.x < area.x + area.width - 40 &&
      saved.x + saved.width > area.x + 40 &&
      saved.y >= area.y - 10 &&
      saved.y < area.y + area.height - 40;
    if (visible) return saved;
  }
  const area = screen.getPrimaryDisplay().workArea;
  return {
    ...DEFAULT_SIZE,
    x: area.x + area.width - DEFAULT_SIZE.width - 24,
    y: area.y + 24,
    height: Math.min(DEFAULT_SIZE.height, area.height - 48),
  };
}
