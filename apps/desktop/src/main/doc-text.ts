import fs from "node:fs";
import path from "node:path";

/** File types the background accepts. */
export const DOC_EXTENSIONS = ["pdf", "docx", "txt", "md"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Far more than a resume or job description: probably the wrong file. */
export const MAX_DOC_CHARS = 50_000;

/** The text of a resume, job description or notes file. Throws a message to show when it can't be read. */
export async function readDocText(file: string): Promise<string> {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!DOC_EXTENSIONS.includes(ext)) throw new Error("Use a PDF, Word (.docx), text or Markdown file.");
  if (fs.statSync(file).size > MAX_FILE_BYTES) throw new Error("That file is over 10 MB, far larger than a resume.");
  const data = fs.readFileSync(file);
  let text: string;
  try {
    if (ext === "pdf") {
      // Loaded on first use: the PDF reader is large, and most starts never need it.
      const { extractText } = await import("unpdf");
      text = (await extractText(new Uint8Array(data), { mergePages: true })).text;
    } else if (ext === "docx") {
      const { default: mammoth } = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: data })).value;
    } else {
      text = data.toString("utf8");
    }
  } catch {
    throw new Error(`Couldn't read that ${ext.toUpperCase()} file. Is it damaged or password-protected?`);
  }
  return checkDocText(text, ext === "pdf" ? "That PDF has no text to read; it may be a scanned image." : undefined);
}

/** Tidied text, or a message to show when there's none or far too much. */
export function checkDocText(raw: string, emptyMessage = "There's no text in it."): string {
  const text = tidy(raw);
  if (!text) throw new Error(emptyMessage);
  if (text.length > MAX_DOC_CHARS) {
    throw new Error(
      `That's ${text.length.toLocaleString("en")} characters, more than a resume or job description. ` +
        "Paste the part that matters instead.",
    );
  }
  return text;
}

/** Evens out the spacing PDFs and Word files leave in their text. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
