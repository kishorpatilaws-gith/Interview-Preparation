// The snip overlay: one transparent window per display. Drag to select a region, click for the whole display.
import "./snip.css";
import type { Bounds } from "../../../shared/types";

const display = Number(new URLSearchParams(location.search).get("display"));
const box = document.getElementById("box")!;
let start: { x: number; y: number } | null = null;

const between = (a: { x: number; y: number }, b: { x: number; y: number }): Bounds => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

function draw(rect: Bounds): void {
  Object.assign(box.style, {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
}

addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  start = { x: e.clientX, y: e.clientY };
  document.body.classList.add("selecting");
  draw(between(start, start));
});

addEventListener("mousemove", (e) => {
  if (start) draw(between(start, { x: e.clientX, y: e.clientY }));
});

addEventListener("mouseup", (e) => {
  if (!start) return;
  const rect = between(start, { x: e.clientX, y: e.clientY });
  start = null;
  // A click, or a drag too small to mean anything, takes the whole display.
  window.api.finishSnip({ display, rect: rect.width < 8 || rect.height < 8 ? null : rect });
});

addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.api.cancelSnip();
  else if (e.key === "Enter") window.api.finishSnip({ display, rect: null });
});

addEventListener("contextmenu", (e) => {
  e.preventDefault();
  window.api.cancelSnip();
});
