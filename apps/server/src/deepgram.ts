import { HttpError } from "./errors";

/** How long a granted token can be used to open a socket. The socket itself then stays open. */
const TOKEN_TTL_SECONDS = 60;

export type SttGranter = () => Promise<{ token: string; expiresIn: number }>;

/**
 * Mints short-lived Deepgram tokens, so the app transcribes directly with Deepgram without ever holding the key.
 * The key needs Deepgram's Member role (or higher) to do this.
 */
export function deepgramGranter(key: string | null): SttGranter {
  return async () => {
    if (!key) throw new HttpError(503, "stt_unavailable", "Transcription isn't set up on the server.");
    const response = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: TOKEN_TTL_SECONDS }),
    });
    if (response.status === 401 || response.status === 403) {
      console.error("Deepgram refused to grant a token: DEEPGRAM_API_KEY needs the Member role.");
      throw new HttpError(503, "stt_unavailable", "Transcription isn't available: the server's Deepgram key can't issue tokens.");
    }
    if (!response.ok) throw new HttpError(502, "stt_error", "Deepgram didn't issue a token. Try again.", true);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    return { token: body.access_token, expiresIn: body.expires_in };
  };
}
