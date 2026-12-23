import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import type { AccountInfo, ApiError, SignedIn } from "@interview-assistance/llm";

/** The InterviewAssistance server: set when the app is built, or a local one (npm run dev in apps/server). */
export const SERVER_URL = (process.env.IA_SERVER_URL || __SERVER_URL__).replace(/\/$/, "");

const accountFile = () => path.join(app.getPath("userData"), "account.json");

/** A failure the server explained, or not reaching it at all ("offline"). */
export class ServerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The model's provider is busy or down, so a fallback model may work. */
    readonly retryable: boolean,
    readonly status = 0,
  ) {
    super(message);
  }

  static async from(response: Response): Promise<ServerError> {
    const body = (await response.json().catch(() => null)) as { error?: ApiError } | null;
    const error = body?.error;
    return new ServerError(
      error?.code ?? `http_${response.status}`,
      error?.message ?? `The server answered ${response.status}.`,
      error?.retryable ?? response.status >= 500,
      response.status,
    );
  }
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: string;
  signal?: AbortSignal;
  /** Sign-up and sign-in go without the session token. */
  signedIn?: boolean;
}

/**
 * The signed-in account. Its session token is kept encrypted with Windows' DPAPI (Electron's safeStorage), so other
 * users of the PC, and copies of the file, can't use it.
 */
class Account {
  private token: string | null = null;
  email: string | null = null;
  /** The model ids this account can use, from the last account info; null until fetched. */
  private models: string[] | null = null;
  /** Called when the session ends from the server's side (expired or revoked). */
  onSignedOut: (() => void) | null = null;

  get signedIn(): boolean {
    return this.token !== null;
  }

  load(): void {
    try {
      const saved = JSON.parse(fs.readFileSync(accountFile(), "utf8")) as { email: string; token: string };
      if (!safeStorage.isEncryptionAvailable()) return;
      this.token = safeStorage.decryptString(Buffer.from(saved.token, "base64"));
      this.email = saved.email;
    } catch {
      // Not signed in, or the file can't be read on this machine.
    }
  }

  async signIn(email: string, password: string, create: boolean): Promise<AccountInfo> {
    const response = await this.request(create ? "/v1/auth/signup" : "/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
      signedIn: false,
    });
    const { token, account } = (await response.json()) as SignedIn;
    this.token = token;
    this.email = account.email;
    this.models = account.models;
    this.save();
    return account;
  }

  async signOut(): Promise<void> {
    if (this.token) await this.request("/v1/auth/logout", { method: "POST" }).catch(() => {});
    this.forget(false);
  }

  async info(): Promise<AccountInfo | null> {
    if (!this.token) return null;
    const info = (await (await this.request("/v1/me")).json()) as AccountInfo;
    this.models = info.models;
    return info;
  }

  /** The models in this account's plan that the server has a key for; null if the server can't be asked. */
  async usableModels(): Promise<string[] | null> {
    if (!this.models && this.token) await this.info().catch(() => null);
    return this.models;
  }

  /** A request to the server. Throws ServerError; a 401 means the session is over, so it also signs out. */
  async request(endpoint: string, { method = "GET", body, signal, signedIn = true }: RequestOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (signedIn && this.token) headers.Authorization = `Bearer ${this.token}`;
    let response: Response;
    try {
      response = await fetch(`${SERVER_URL}${endpoint}`, { method, body, signal, headers });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new ServerError("offline", `Couldn't reach the InterviewAssistance server (${SERVER_URL}).`, true);
    }
    if (response.ok) return response;
    const error = await ServerError.from(response);
    if (response.status === 401 && signedIn) this.forget(true);
    throw error;
  }

  private save(): void {
    // Without OS encryption the token isn't written anywhere: signed in only until the app closes.
    if (!this.token || !safeStorage.isEncryptionAvailable()) return;
    fs.mkdirSync(path.dirname(accountFile()), { recursive: true });
    const token = safeStorage.encryptString(this.token).toString("base64");
    fs.writeFileSync(accountFile(), JSON.stringify({ email: this.email, token }));
  }

  private forget(byServer: boolean): void {
    this.token = null;
    this.email = null;
    this.models = null;
    fs.rmSync(accountFile(), { force: true });
    if (byServer) this.onSignedOut?.();
  }
}

export const account = new Account();
