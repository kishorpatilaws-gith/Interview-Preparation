import { Menu, nativeImage, Tray, type NativeImage } from "electron";

export interface TrayActions {
  togglePanel(): void;
  isHiddenFromShare(): boolean;
  setHiddenFromShare(hidden: boolean): void;
  quit(): void;
}

let tray: Tray | null = null;
let actions: TrayActions | null = null;

export function createTray(trayActions: TrayActions): void {
  actions = trayActions;
  tray = new Tray(drawIcon());
  tray.setToolTip("InterviewAssistance");
  tray.on("click", () => actions?.togglePanel());
  refreshTray();
}

/** Rebuilds the menu so its checkbox matches the current setting. */
export function refreshTray(): void {
  if (!tray || !actions) return;
  const { togglePanel, isHiddenFromShare, setHiddenFromShare, quit } = actions;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show / hide panel", click: togglePanel },
      {
        label: "Hide panel from screen share",
        type: "checkbox",
        checked: isHiddenFromShare(),
        click: (item) => setHiddenFromShare(item.checked),
      },
      { type: "separator" },
      { label: "Quit", click: quit },
    ]),
  );
}

/** A blue ring with a dot, drawn at 32 px so there's no icon asset to ship yet. */
function drawIcon(): NativeImage {
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      if (!((d <= 15 && d >= 11) || d <= 6)) continue;
      const o = (y * size + x) * 4;
      // BGRA for #5aa9ff
      pixels[o] = 0xff;
      pixels[o + 1] = 0xa9;
      pixels[o + 2] = 0x5a;
      pixels[o + 3] = 0xff;
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
}
