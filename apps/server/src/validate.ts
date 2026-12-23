import type { Effort, JsonRequest, Turn } from "@interview-assistance/llm";
import { HttpError } from "./errors";

const EFFORTS = new Set(["low", "medium", "high"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const bad = (message: string) => new HttpError(400, "bad_request", message);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** For sign-up, the password must also be a reasonable length. */
export function credentials(body: unknown, forSignup: boolean): { email: string; password: string } {
  if (!isObject(body)) throw bad("Expected an email and a password.");
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL.test(email) || email.length > 254) throw bad("That doesn't look like an email address.");
  if (forSignup && (password.length < 8 || password.length > 200)) throw bad("Use a password of at least 8 characters.");
  if (!password) throw bad("Enter your password.");
  return { email, password };
}

export function answerBody(body: unknown): { model: string; effort: Effort; system: string; turns: Turn[] } {
  if (!isObject(body)) throw bad("Expected a JSON object.");
  const { model, effort, system, turns } = body;
  if (typeof model !== "string") throw bad("Missing model.");
  if (typeof effort !== "string" || !EFFORTS.has(effort)) throw bad("effort must be low, medium or high.");
  if (typeof system !== "string") throw bad("Missing system prompt.");
  if (!Array.isArray(turns) || !turns.length || !turns.every(isTurn)) throw bad("turns isn't a valid conversation.");
  return { model, effort: effort as Effort, system, turns };
}

export function jsonBody(body: unknown): JsonRequest {
  if (!isObject(body)) throw bad("Expected a JSON object.");
  const { model, effort, system, prompt, schema, schemaName } = body;
  if (typeof model !== "string") throw bad("Missing model.");
  if (typeof effort !== "string" || !EFFORTS.has(effort)) throw bad("effort must be low, medium or high.");
  if (typeof system !== "string" || typeof prompt !== "string") throw bad("Missing system prompt or prompt.");
  if (!isObject(schema) || typeof schemaName !== "string") throw bad("Missing schema or schemaName.");
  return { model, effort: effort as Effort, system, prompt, schema, schemaName };
}

function isTurn(turn: unknown): turn is Turn {
  if (!isObject(turn)) return false;
  if (turn.role === "assistant") return typeof turn.text === "string";
  return (
    turn.role === "user" &&
    Array.isArray(turn.parts) &&
    turn.parts.every(
      (part) =>
        typeof part === "string" ||
        (isObject(part) && part.type === "image" && part.mediaType === "image/jpeg" && typeof part.data === "string"),
    )
  );
}
