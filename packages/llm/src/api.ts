// The HTTP API between the desktop app and the server. No SDK imports, so the panel can use these types too.

export interface DailyAllowance {
  answers: number;
  recaps: number;
  sttMinutes: number;
}

export interface AccountInfo {
  email: string;
  plan: string;
  planLabel: string;
  /** Today's allowance on the plan. */
  limits: DailyAllowance;
  /** Used so far today (UTC). */
  usage: DailyAllowance;
  /** Model ids the plan includes and the server has a key for. */
  models: string[];
}

/** POST /v1/auth/signup and /v1/auth/login. */
export interface SignedIn {
  token: string;
  account: AccountInfo;
}

/** POST /v1/stt/token: a short-lived Deepgram token, only needed while the socket opens. */
export interface SttGrant {
  token: string;
  expiresIn: number;
  model: string;
}

/**
 * Every error response, and the `error` event of an answer stream. `retryable`: the model's provider is rate-limited
 * or down, so the app may try a fallback model; quota and plan errors are not retryable.
 */
export interface ApiError {
  code: string;
  message: string;
  retryable: boolean;
}

/** POST /v1/answer streams these as server-sent events: `text` many times, then one `done` or `error`. */
export interface AnswerEvents {
  text: { text: string };
  done: import("./types").AnswerResult;
  error: ApiError;
}
