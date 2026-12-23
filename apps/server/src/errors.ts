import type { ApiError } from "@interview-assistance/llm";

/** An error with an HTTP status and a message fit to show in the app. */
export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 502 | 503,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }

  toJSON(): { error: ApiError } {
    return { error: { code: this.code, message: this.message, retryable: this.retryable } };
  }
}
