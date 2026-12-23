import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BrowserWindow, desktopCapturer, screen } from "electron";
import type { CaptureProbe, CaptureTestResult, CaptureVerdict } from "../shared/types";

const PROBE_SIZE = { width: 360, height: 200 };
// Time for DWM to apply a display-affinity change before we capture.
const SETTLE_MS = 600;
// WDA_EXCLUDEFROMCAPTURE needs Windows 10 2004 (build 19041); older builds show a black box instead.
const MIN_EXCLUDE_BUILD = 19041;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A magenta, always-on-top probe window with capture protection on, top-right of the primary display. */
export async function createProbeOverlay(url: string): Promise<BrowserWindow> {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    ...PROBE_SIZE,
    x: area.x + area.width - PROBE_SIZE.width - 40,
    y: area.y + 40,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    backgroundColor: "#ff00ff",
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setContentProtection(true);
  await win.loadURL(url);
  win.showInactive();
  return win;
}

export function windowsBuild(): number | null {
  if (process.platform !== "win32") return null;
  const build = Number(os.release().split(".")[2]);
  return Number.isFinite(build) ? build : null;
}

/** Captures the screen with protection off (the control) and on, and checks whether the probe's magenta shows up. */
export async function runCaptureExclusionTest(win: BrowserWindow, resultsDir: string): Promise<CaptureTestResult> {
  const build = windowsBuild();
  const opacity = win.getOpacity();
  win.setOpacity(1);
  try {
    win.setContentProtection(false);
    await sleep(SETTLE_MS);
    const control = await probe(win, "unprotected", resultsDir);

    win.setContentProtection(true);
    await sleep(SETTLE_MS);
    const prot = await probe(win, "protected", resultsDir);

    return {
      windowsBuild: build,
      excludeFromCaptureSupported: build !== null && build >= MIN_EXCLUDE_BUILD,
      electronReportsProtected: win.isContentProtected(),
      control,
      protected: prot,
      verdict: classify(control, prot),
    };
  } finally {
    win.setContentProtection(true);
    win.setOpacity(opacity);
  }
}

function classify(control: CaptureProbe, prot: CaptureProbe): CaptureVerdict {
  if (control.magentaFraction < 0.6) return "inconclusive"; // the probe wasn't captured even unprotected
  if (prot.magentaFraction >= 0.6) return "visible";
  if (prot.blackFraction >= 0.6) return "black-box";
  return "hidden";
}

async function probe(win: BrowserWindow, label: string, resultsDir: string): Promise<CaptureProbe> {
  const bounds = win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.round(display.bounds.width * display.scaleFactor),
      height: Math.round(display.bounds.height * display.scaleFactor),
    },
  });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!source) throw new Error("desktopCapturer returned no screens");

  const image = source.thumbnail;
  const size = image.getSize();
  const pixels = image.toBitmap(); // 4 bytes per pixel, BGRA on Windows
  const kx = size.width / display.bounds.width;
  const ky = size.height / display.bounds.height;
  const left = bounds.x - display.bounds.x;
  const top = bounds.y - display.bounds.y;

  let magenta = 0;
  let black = 0;
  let samples = 0;
  for (let i = 1; i < 10; i++) {
    for (let j = 1; j < 10; j++) {
      const x = Math.round((left + (bounds.width * i) / 10) * kx);
      const y = Math.round((top + (bounds.height * j) / 10) * ky);
      if (x < 0 || y < 0 || x >= size.width || y >= size.height) continue;
      const o = (y * size.width + x) * 4;
      const [c0, c1, c2] = [pixels[o], pixels[o + 1], pixels[o + 2]];
      samples++;
      // Magenta reads the same in BGRA and RGBA.
      if (c0 > 200 && c1 < 80 && c2 > 200) magenta++;
      else if (c0 < 24 && c1 < 24 && c2 < 24) black++;
    }
  }

  const margin = 40;
  const cropX = Math.max(0, Math.round((left - margin) * kx));
  const cropY = Math.max(0, Math.round((top - margin) * ky));
  const crop = image.crop({
    x: cropX,
    y: cropY,
    width: Math.min(size.width - cropX, Math.round((bounds.width + 2 * margin) * kx)),
    height: Math.min(size.height - cropY, Math.round((bounds.height + 2 * margin) * ky)),
  });
  fs.mkdirSync(resultsDir, { recursive: true });
  const screenshot = path.join(resultsDir, `capture-${label}.png`);
  fs.writeFileSync(screenshot, crop.toPNG());

  return {
    label,
    samples,
    magentaFraction: samples ? magenta / samples : 0,
    blackFraction: samples ? black / samples : 0,
    screenshot,
  };
}
