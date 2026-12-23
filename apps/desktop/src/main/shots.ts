import fs from "node:fs";
import path from "node:path";
import { app, desktopCapturer, nativeImage, screen } from "electron";
import type { SnipChoice } from "../shared/types";
import type { ImagePart } from "@interview-assistance/llm";

/** Longest edge sent to a model. Bigger costs more and isn't read better. */
const MAX_EDGE = 1600;
const THUMB_WIDTH = 120;

export interface Shot {
  id: number;
  jpeg: Buffer;
}

let nextId = 1;

/** Captures the chosen part of a display at full resolution. Our own windows are excluded from capture. */
export async function captureShot({ display: displayId, rect }: SnipChoice): Promise<Shot> {
  const display = screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay();
  const { bounds, scaleFactor } = display;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) },
  });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!source) throw new Error("Couldn't capture the screen.");

  let image = source.thumbnail;
  // Windows hands back an empty image while the screensaver or lock screen is up.
  if (image.isEmpty()) throw new Error("Couldn't capture the screen. Is it locked or showing the screensaver?");
  if (rect) {
    const size = image.getSize();
    const kx = size.width / bounds.width;
    const ky = size.height / bounds.height;
    const x = Math.max(0, Math.round(rect.x * kx));
    const y = Math.max(0, Math.round(rect.y * ky));
    image = image.crop({
      x,
      y,
      width: Math.min(size.width - x, Math.round(rect.width * kx)),
      height: Math.min(size.height - y, Math.round(rect.height * ky)),
    });
  }
  const { width, height } = image.getSize();
  if (Math.max(width, height) > MAX_EDGE) {
    image = image.resize(width >= height ? { width: MAX_EDGE, quality: "best" } : { height: MAX_EDGE, quality: "best" });
  }
  return { id: nextId++, jpeg: image.toJPEG(88) };
}

export function toImagePart(shot: Shot): ImagePart {
  return { type: "image", mediaType: "image/jpeg", data: shot.jpeg.toString("base64") };
}

export function thumbnail(shot: Shot): string {
  return nativeImage.createFromBuffer(shot.jpeg).resize({ width: THUMB_WIDTH, quality: "good" }).toDataURL();
}

/** Where a session's snips are kept. */
export const shotsDir = (sessionId: number) => path.join(app.getPath("userData"), "shots", String(sessionId));

/** Keeps the screenshots of an answer next to the session log, for the FQA PDF. */
export function saveShots(sessionId: number, shots: Shot[]): string[] {
  const dir = shotsDir(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  return shots.map((shot) => {
    const file = path.join(dir, `${shot.id}.jpg`);
    fs.writeFileSync(file, shot.jpeg);
    return file;
  });
}
