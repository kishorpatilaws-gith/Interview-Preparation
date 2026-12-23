import { DEMO } from "../env";
import type { ActiveSession } from "../session";
import { saveShots, toImagePart, type Shot } from "../shots";
import type { AskRecord, SessionStore } from "../store";
import {
  findModel,
  type AskFinished,
  type AskKind,
  type MainEvents,
  type ModelChoice,
  type ModelInfo,
} from "../../shared/types";
import { logError } from "../log";
import { streamDemoAnswer } from "./demo";
import { buildUserTurn, systemPrompt } from "./prompt";
import { modelReady, providerFor } from "./providers";
import {
  QUICK_FALLBACKS,
  type AnswerRequest,
  type AnswerResult,
  type LlmProvider,
  type Turn,
} from "@interview-assistance/llm";

type Send = <E extends keyof MainEvents>(event: E, payload: MainEvents[E]) => void;

/** How long a model that hit a limit or was down is passed over, so the next questions don't wait on it failing. */
const LIMIT_COOLDOWN_MS = 60_000;

/** Streams one answer at a time into the panel; a new ask cancels the one still streaming. */
export class Answerer {
  private running: { id: number; controller: AbortController; done: Promise<void> } | null = null;
  private nextId = 1;
  /** Models that hit a limit or were down lately, and until when to pass them over. */
  private readonly limitedUntil = new Map<string, number>();

  constructor(
    private readonly store: SessionStore,
    private readonly send: Send,
  ) {}

  /**
   * Resolves when this answer has finished, been cancelled or failed. `typed` is the question for "typed" and "line"
   * asks. `label`, if given, is what the answer card and the session log show instead of it; `auto` marks an answer
   * auto-answer asked for.
   */
  async ask(
    session: ActiveSession,
    kind: AskKind,
    typed: string | null,
    choice: ModelChoice,
    shots: Shot[] = [],
    { label, auto = false }: { label?: string; auto?: boolean } = {},
  ): Promise<void> {
    this.cancel();
    const id = this.nextId++;
    const controller = new AbortController();
    const running = { id, controller, done: Promise.resolve() };
    this.running = running;
    running.done = this.run(id, session, kind, typed, label, auto, choice, shots, controller.signal).finally(() => {
      if (this.running === running) this.running = null;
    });
    await running.done;
  }

  cancel(): void {
    this.running?.controller.abort();
  }

  /** An answer is coming in. */
  get busy(): boolean {
    return this.running !== null;
  }

  /** How many answers have been started. */
  get started(): number {
    return this.nextId - 1;
  }

  async idle(): Promise<void> {
    while (this.running) await this.running.done;
  }

  private isLimited(model: string): boolean {
    return (this.limitedUntil.get(model) ?? 0) > Date.now();
  }

  /**
   * The first candidate not yet tried that can read `images` screenshots and has a key. Models that hit a limit
   * lately are tried last, and only with `includeLimited`.
   */
  private async nextModel(
    candidates: ModelInfo[],
    tried: Set<string>,
    images: number,
    includeLimited: boolean,
  ): Promise<ModelInfo | null> {
    const open = candidates.filter((model) => !tried.has(model.id) && model.maxImages >= images);
    const fresh = open.filter((model) => !this.isLimited(model.id));
    const order = includeLimited ? [...fresh, ...open.filter((model) => this.isLimited(model.id))] : fresh;
    for (const model of order) if (await modelReady(model)) return model;
    return null;
  }

  private async run(
    id: number,
    session: ActiveSession,
    kind: AskKind,
    typed: string | null,
    label: string | undefined,
    auto: boolean,
    choice: ModelChoice,
    shots: Shot[],
    signal: AbortSignal,
  ): Promise<void> {
    const question =
      label ?? (kind === "typed" || kind === "line" ? typed : kind === "latest" ? session.guessLatestQuestion() : null);
    if (kind === "latest") session.linesAtLastAsk = session.lines.length;

    const { conversation } = session;
    const included = session.lines.slice(conversation.sentLines);
    const userTurn = buildUserTurn(included, kind, typed, shots.map(toImagePart), session.background);
    // Lines still being spoken are sent again, complete, with the next ask.
    const firstOpen = included.findIndex((line) => !line.done);
    const sentThrough = conversation.sentLines + (firstOpen === -1 ? included.length : firstOpen);

    const record: AskRecord = {
      kind,
      question,
      answer: "",
      status: "error",
      error: null,
      model: choice.model,
      effort: choice.effort,
      atMs: session.elapsedMs(),
      firstTextMs: null,
      totalMs: null,
      inputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      outputTokens: null,
      screenshots: [],
    };
    try {
      record.screenshots = shots.length ? saveShots(session.id, shots) : [];
    } catch (err) {
      logError("save screenshots", err);
    }
    const finished: AskFinished = { id, status: "error" };
    const onText = (text: string) => {
      record.answer += text;
      this.send("ask:delta", { id, text });
    };
    this.send("ask:started", {
      id,
      kind,
      auto,
      question,
      model: choice.model,
      effort: choice.effort,
      screenshots: shots.length,
    });

    const requested = findModel(choice.model);
    /** The provider of the model being tried, for describing its errors. */
    let provider: LlmProvider | undefined = requested && providerFor(requested.provider);
    try {
      if (!requested || !provider) throw new Error(`Unknown model "${choice.model}". Pick another in the title bar.`);
      if (shots.length && !requested.maxImages) {
        throw new Error(`${requested.label} can't read screenshots. Pick a screen model in Settings → Answers.`);
      }
      const unavailable = provider.unavailable();
      if (unavailable && !DEMO) throw new Error(unavailable);

      if (unavailable) {
        const timing = await streamDemoAnswer(kind, question, signal, onText);
        record.model = finished.servedBy = "demo";
        record.firstTextMs = finished.firstTextMs = timing.firstTextMs;
        record.totalMs = finished.totalMs = timing.totalMs;
        record.status = finished.status = "done";
      } else {
        const tried: { provider?: LlmProvider } = {};
        let streamed: { result: AnswerResult; model: ModelInfo };
        try {
          streamed = await this.stream(
            requested,
            {
              effort: choice.effort,
              system: systemPrompt(session.background, session.answerStyle, session.instructions, session.voices),
              turns: [...conversation.turns, userTurn],
              signal,
              onText,
            },
            shots.length,
            tried,
            () => Boolean(record.answer),
          );
        } finally {
          // The model tried last describes the error, if there is one.
          provider = tried.provider ?? provider;
        }
        const { result, model: info } = streamed;
        record.model = info.id;
        record.firstTextMs = result.firstTextMs;
        finished.firstTextMs = result.firstTextMs ?? undefined;
        record.totalMs = finished.totalMs = result.totalMs;
        record.inputTokens = result.usage.inputTokens;
        record.cacheReadTokens = result.usage.cacheReadTokens;
        record.cacheWriteTokens = result.usage.cacheWriteTokens;
        record.outputTokens = result.usage.outputTokens;
        // The catalogue id, not the provider's name for it (OpenAI may name a dated snapshot), so the card labels it.
        finished.servedBy = info.id;
        if (result.outcome === "refused") {
          record.status = finished.status = "refused";
          record.error = finished.message = "The model declined to answer this one.";
        } else {
          const native = result.native === undefined ? undefined : { provider: info.provider, content: result.native };
          conversation.commit(userTurn, { role: "assistant", text: record.answer, native }, sentThrough);
          record.status = finished.status = "done";
        }
      }
    } catch (err) {
      if (signal.aborted) {
        record.status = finished.status = "cancelled";
      } else {
        record.status = finished.status = "error";
        record.error = finished.message =
          provider?.describeError(err) ?? (err instanceof Error ? err.message : String(err));
      }
    }

    try {
      this.store.addAsk(session.id, record);
    } catch (err) {
      logError("save answer", err);
    }
    this.send("ask:finished", finished);
  }

  /**
   * Streams an answer from `requested`, or, when it hits a limit or is down before its first word (`started` still
   * false), from the next model that can answer. `tried.provider` is the provider of the model tried last, for
   * describing an error.
   */
  private async stream(
    requested: ModelInfo,
    request: Omit<AnswerRequest, "model">,
    images: number,
    tried: { provider?: LlmProvider },
    started: () => boolean,
  ): Promise<{ result: AnswerResult; model: ModelInfo }> {
    const candidates = candidatesFor(requested);
    const triedIds = new Set<string>();
    let model: ModelInfo = requested;
    // A model that hit a limit a moment ago hands straight over, so the question doesn't wait on it failing again.
    if (this.isLimited(requested.id)) model = (await this.nextModel(candidates, triedIds, images, false)) ?? requested;
    let current = (tried.provider = providerFor(model.provider));
    for (;;) {
      triedIds.add(model.id);
      try {
        return { result: await current.answer({ ...request, model: model.id }), model };
      } catch (err) {
        // A limit or outage before the first word: answer with another model rather than fail.
        if (started() || request.signal.aborted || !current.isRetryable(err)) throw err;
        this.limitedUntil.set(model.id, Date.now() + LIMIT_COOLDOWN_MS);
        const next = await this.nextModel(candidates, triedIds, images, true);
        if (!next) throw err;
        logError(`${model.label} failed, answering with ${next.label}`, err);
        model = next;
        current = tried.provider = providerFor(next.provider);
      }
    }
  }

  /**
   * One answer outside a session's answer list, for practice mode: the same models and fallbacks, but nothing is
   * shown in the answers or saved to the session log. Throws a message to show when no model can answer.
   */
  async complete({
    choice,
    system,
    turns,
    signal,
    onText,
  }: {
    choice: ModelChoice;
    system: string;
    turns: Turn[];
    signal: AbortSignal;
    onText(text: string): void;
  }): Promise<{ text: string; servedBy: string }> {
    const requested = findModel(choice.model);
    if (!requested) throw new Error(`Unknown model "${choice.model}". Pick another in the title bar.`);
    const tried: { provider?: LlmProvider } = { provider: providerFor(requested.provider) };
    const unavailable = tried.provider!.unavailable();
    if (unavailable) throw new Error(unavailable);
    let text = "";
    try {
      const { result, model } = await this.stream(
        requested,
        {
          effort: choice.effort,
          system,
          turns,
          signal,
          onText: (piece) => {
            text += piece;
            onText(piece);
          },
        },
        0,
        tried,
        () => Boolean(text),
      );
      if (result.outcome === "refused") throw new Error("The model declined to answer this one.");
      return { text, servedBy: model.id };
    } catch (err) {
      if (signal.aborted) throw err;
      throw new Error(tried.provider?.describeError(err) ?? (err instanceof Error ? err.message : String(err)));
    }
  }
}

/**
 * Who answers when `model` can't, in order: the model itself, its own fallbacks (a step down at the same provider),
 * then the fast, cheap models at any provider.
 */
function candidatesFor(model: ModelInfo): ModelInfo[] {
  const list = [model];
  for (let next = findModel(model.fallback ?? ""); next && !list.includes(next); next = findModel(next.fallback ?? "")) {
    list.push(next);
  }
  for (const quick of QUICK_FALLBACKS.map(findModel)) {
    if (quick && !list.includes(quick)) list.push(quick);
  }
  return list;
}
