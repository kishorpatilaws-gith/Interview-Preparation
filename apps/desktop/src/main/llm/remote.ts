import type { AnswerEvents, AnswerRequest, AnswerResult, JsonRequest, LlmProvider } from "@interview-assistance/llm";
import { account, ServerError } from "../account";

/** Every model, through the server: it holds the keys, applies the plan, and streams answers back as events. */
export class RemoteProvider implements LlmProvider {
  unavailable(): string | null {
    return account.signedIn ? null : "Sign in under Settings → General.";
  }

  async answer({ model, effort, system, turns, signal, onText }: AnswerRequest): Promise<AnswerResult> {
    const started = performance.now();
    let firstTextMs: number | null = null;
    const response = await account.request("/v1/answer", {
      method: "POST",
      body: JSON.stringify({ model, effort, system, turns }),
      signal,
    });
    if (!response.body) throw new ServerError("empty", "The server sent no answer.", true);
    for await (const { event, data } of serverSentEvents(response.body)) {
      if (event === "text") {
        firstTextMs ??= Math.round(performance.now() - started);
        onText((data as AnswerEvents["text"]).text);
      } else if (event === "done") {
        // Timed here, so it includes the trip to the server.
        return { ...(data as AnswerEvents["done"]), firstTextMs, totalMs: Math.round(performance.now() - started) };
      } else if (event === "error") {
        const error = data as AnswerEvents["error"];
        throw new ServerError(error.code, error.message, error.retryable);
      }
    }
    throw new ServerError("cut_off", "The answer stopped before it finished.", true);
  }

  async json(request: JsonRequest): Promise<unknown> {
    const response = await account.request("/v1/json", { method: "POST", body: JSON.stringify(request) });
    return ((await response.json()) as { result: unknown }).result;
  }

  isRetryable(err: unknown): boolean {
    return err instanceof ServerError && err.retryable;
  }

  describeError(err: unknown): string | null {
    return err instanceof ServerError ? err.message : null;
  }
}

/** The events of a text/event-stream body, with their data parsed as JSON. */
async function* serverSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: unknown }> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice("event:".length).trim();
        else if (line.startsWith("data:")) data.push(line.slice("data:".length).replace(/^ /, ""));
      }
      if (data.length) yield { event, data: JSON.parse(data.join("\n")) };
    }
  }
}
