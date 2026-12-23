import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FONT_SCALE, stepFontScale, THEMES } from "../appearance";
import {
  findModel,
  INSTRUCTIONS_LIMIT,
  type Effort,
  type Theme,
  type ModelChoice,
  type ModelInfo,
  type PanelState,
  type AccountState,
  type BackgroundState,
  type Settings,
  type UpdateStatus,
} from "../../../shared/types";
import { AccountSection } from "./Account";
import { AnswerStyleSelect, styleAbout } from "./AnswerStyle";
import { backgroundSummary } from "./Background";
import { MicSelect } from "./MicSelect";
import { ModelOptions } from "./ModelOptions";
import { ShortcutEditor, type ShortcutEditorProps } from "./ShortcutEditor";
import { UpdatesSection } from "./Updates";

const LANGUAGES: [string, string][] = [
  ["en", "English"],
  ["en-IN", "English (India)"],
  ["hi", "Hindi"],
  ["multi", "Multilingual"],
];

export type SettingsTab = "answers" | "audio" | "panel" | "shortcuts" | "general";

const TABS: [SettingsTab, string][] = [
  ["answers", "Answers"],
  ["audio", "Audio"],
  ["panel", "Panel"],
  ["shortcuts", "Shortcuts"],
  ["general", "General"],
];

interface Props {
  /** The tab shown; kept by the panel, so Settings reopens where it was left. */
  tab: SettingsTab;
  onTab(tab: SettingsTab): void;
  settings: Settings;
  /** Ids of the models that have a key; null until known. */
  models: string[] | null;
  panel: PanelState;
  account: AccountState | null;
  onSignIn(email: string, password: string, create: boolean): Promise<string | null>;
  onSignOut(): void;
  background: BackgroundState | null;
  onOpenBackground(): void;
  update: UpdateStatus | null;
  inSession: boolean;
  onCheckUpdates(): void;
  onInstallUpdate(): void;
  onChange(patch: Partial<Settings>): void;
  onChooseFqaDir(): void;
  onOpenFqaDir(): void;
  onOpenHistory(): void;
  shortcuts: Pick<ShortcutEditorProps, "onRecord" | "onSet" | "onReset">;
  onRunSetup(): void;
  onQuit(): void;
  onClose(): void;
}

export function SettingsPanel(props: Props) {
  const { settings, models, panel, account, onSignIn, onSignOut, onChange, onChooseFqaDir, onOpenFqaDir } = props;
  const { onOpenHistory, onQuit, onClose, tab, onTab } = props;
  const { background, onOpenBackground, update, inSession, onCheckUpdates, onInstallUpdate, onRunSetup } = props;
  const { answerModel, screenModel, recapModel, hotkeys } = settings;
  return (
    <div className="settings-backdrop" onClick={onClose}>
      <section className="settings tabbed" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Settings</h2>
          <button className="icon small" aria-label="Close settings" onClick={onClose}>
            ×
          </button>
        </header>

        <TabBar tab={tab} onTab={onTab} />

        <TabPage id="answers" tab={tab}>
          <div className="field background-field">
            <span>Background (resume, job description, notes, stories)</span>
            <div className="row">
              <small>{backgroundSummary(background) ?? "None yet: answers won't know your experience."}</small>
              <button data-action="background-settings" onClick={onOpenBackground}>
                Edit…
              </button>
            </div>
          </div>

          <ModelField
            label="Answer model"
            note={
              account?.signedIn
                ? "Lists models in your plan that the server has a key for. OpenAI and Claude need Pro."
                : "Lists models whose key is in apps/desktop/.env. Groq is free with rate limits; OpenAI and Claude are paid."
            }
            choice={answerModel}
            ready={models}
            onChange={(choice) => onChange({ answerModel: choice })}
          />
          <label>
            <span>Answer style</span>
            <AnswerStyleSelect value={settings.answerStyle} onChange={(answerStyle) => onChange({ answerStyle })} />
            <small>{styleAbout(settings.answerStyle)} Applies from the next session.</small>
          </label>
          <InstructionsField value={settings.instructions} onChange={(instructions) => onChange({ instructions })} />
          <ModelField
            label="Screen model (snips)"
            note="Only models that can read images. Picking one of these in the title bar sets this too."
            choice={screenModel}
            ready={models}
            include={(model) => model.maxImages > 0}
            onChange={(choice) => onChange({ screenModel: choice })}
          />
          <ModelField
            label="Recap model (end of session)"
            note="Lists every question asked, by category, for the PDF."
            choice={recapModel}
            ready={models}
            include={(model) => model.structured}
            onChange={(choice) => onChange({ recapModel: choice })}
          />

          <label className="check">
            <input
              type="checkbox"
              data-setting="auto-answer"
              checked={settings.autoAnswer}
              onChange={(e) => onChange({ autoAnswer: e.target.checked })}
            />
            <span>Answer questions automatically</span>
          </label>
          <small className="under-check">
            When Them finishes a question, it's answered without Ctrl+Enter, as with Auto in the title bar. It waits while
            an answer is still coming in, and skips greetings and "can you hear me?". Each one counts toward your plan's
            daily answers (Free: 100).
          </small>
        </TabPage>

        <TabPage id="audio" tab={tab}>
          <label>
            <span>Microphone</span>
            <MicSelect value={settings.micDevice} onChange={(micDevice) => onChange({ micDevice })} />
            <small>Applies at once, during a session too.</small>
          </label>
          <label>
            <span>Transcription language</span>
            <select value={settings.sttLanguage} onChange={(e) => onChange({ sttLanguage: e.target.value })}>
              {LANGUAGES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
            <small>Applies from the next session.</small>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.filterEcho}
              onChange={(e) => onChange({ filterEcho: e.target.checked })}
            />
            <span>Filter speaker echo from the mic</span>
          </label>
          <small className="under-check">
            On speakers, the mic also hears the other side. This drops "You" lines that repeat what Them just said. Turn it
            off with headphones. Applies from the next session.
          </small>
          <label className="check">
            <input
              type="checkbox"
              data-setting="separate-voices"
              checked={settings.separateVoices}
              onChange={(e) => onChange({ separateVoices: e.target.checked })}
            />
            <span>Separate interviewers' voices</span>
          </label>
          <small className="under-check">
            For panel interviews: the first voice from the computer's sound stays "Them", the others show as "Them 2",
            "Them 3", in the transcript and History, and the answer model sees them too. Deepgram can mix voices up on
            short phrases or after a reconnect. Applies from the next session.
          </small>
        </TabPage>

        <TabPage id="panel" tab={tab}>
          <label className="check">
            <input
              type="checkbox"
              checked={panel.hiddenFromShare}
              onChange={(e) => onChange({ hideFromScreenShare: e.target.checked })}
            />
            <span>Hide panel from screen share</span>
          </label>
          <label>
            <span>Opacity · {Math.round(panel.opacity * 100)}%</span>
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={Math.round(panel.opacity * 100)}
              onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })}
            />
          </label>
          <div className="field">
            <span>Text size · {Math.round(settings.fontScale * 100)}%</span>
            <div className="row">
              <button
                aria-label="Smaller text"
                data-action="text-smaller"
                disabled={settings.fontScale <= FONT_SCALE.min}
                onClick={() => onChange({ fontScale: stepFontScale(settings.fontScale, -1) })}
              >
                A−
              </button>
              <button
                aria-label="Larger text"
                data-action="text-larger"
                disabled={settings.fontScale >= FONT_SCALE.max}
                onClick={() => onChange({ fontScale: stepFontScale(settings.fontScale, 1) })}
              >
                A+
              </button>
              <button data-action="text-reset" disabled={settings.fontScale === 1} onClick={() => onChange({ fontScale: 1 })}>
                Reset
              </button>
            </div>
            <small>Ctrl + mouse wheel over the panel does the same.</small>
          </div>
          <label>
            <span>Theme</span>
            <select
              data-setting="theme"
              value={settings.theme}
              onChange={(e) => onChange({ theme: e.target.value as Theme })}
            >
              {THEMES.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </TabPage>

        <TabPage id="shortcuts" tab={tab}>
          <ShortcutEditor hotkeys={hotkeys} holdKey={settings.holdToSpeakKey} {...props.shortcuts} />
        </TabPage>

        <TabPage id="general" tab={tab}>
          <AccountSection state={account} onSignIn={onSignIn} onSignOut={onSignOut} />

          <div className="field">
            <span>Q&amp;A PDFs (FQA folder)</span>
            <code>{settings.fqaDir}</code>
            <div className="row">
              <button onClick={onChooseFqaDir}>Change…</button>
              <button onClick={onOpenFqaDir}>Open</button>
            </div>
          </div>

          <div className="field">
            <span>Past sessions</span>
            <div className="row">
              <small>Transcripts, answers and recaps of past calls: search them, export to Markdown, or delete.</small>
              <button data-action="history" onClick={onOpenHistory}>
                History…
              </button>
            </div>
          </div>

          <div className="field">
            <span>Setup</span>
            <div className="row">
              <small>Sign-in, sound check, background and shortcuts, as on the first start.</small>
              <button data-action="run-setup" onClick={onRunSetup}>
                Run again
              </button>
            </div>
          </div>

          <UpdatesSection status={update} inSession={inSession} onCheck={onCheckUpdates} onInstall={onInstallUpdate} />

          <button className="danger" onClick={onQuit}>
            Quit InterviewAssistance
          </button>
        </TabPage>
      </section>
    </div>
  );
}

/** The tabs; Left and Right move between them, as in any tab list. */
function TabBar({ tab, onTab }: { tab: SettingsTab; onTab(tab: SettingsTab): void }) {
  const move = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const [next] = TABS[(TABS.findIndex(([id]) => id === tab) + step + TABS.length) % TABS.length];
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div className="settings-tabs" role="tablist" aria-label="Settings sections" onKeyDown={move}>
      {TABS.map(([id, label]) => (
        <button
          key={id}
          id={`tab-${id}`}
          role="tab"
          aria-selected={tab === id}
          aria-controls={`panel-${id}`}
          tabIndex={tab === id ? 0 : -1}
          data-settings-tab={id}
          onClick={() => onTab(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** One tab's settings. All stay on the page, so what's typed and each tab's scroll position survive a switch. */
function TabPage({ id, tab, children }: { id: SettingsTab; tab: SettingsTab; children: ReactNode }) {
  return (
    <div className="tab-page" id={`panel-${id}`} role="tabpanel" aria-labelledby={`tab-${id}`} hidden={tab !== id}>
      {children}
    </div>
  );
}

const INSTRUCTIONS_PLACEHOLDER = [
  "e.g. I'm a cloud engineer moving into platform roles.",
  "Prefer AWS examples where they fit.",
  "Keep a calm, modest tone; no buzzwords.",
].join("\n");

/**
 * The user's own instructions for answers. Saved when the box loses focus, or when Settings closes with it focused,
 * rather than on every key.
 */
function InstructionsField({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [draft, setDraft] = useState(value);
  const latest = useRef({ draft, value, onChange });
  latest.current = { draft, value, onChange };
  // Picking a profile changes them from outside.
  useEffect(() => setDraft(value), [value]);
  useEffect(
    () => () => {
      const { draft: unsaved, value: saved, onChange: save } = latest.current;
      if (unsaved !== saved) save(unsaved);
    },
    [],
  );
  return (
    <label>
      <span>
        Your instructions · {draft.length.toLocaleString("en")} of {INSTRUCTIONS_LIMIT.toLocaleString("en")}
      </span>
      <textarea
        rows={4}
        data-setting="instructions"
        maxLength={INSTRUCTIONS_LIMIT}
        placeholder={INSTRUCTIONS_PLACEHOLDER}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== value) onChange(draft);
        }}
      />
      <small>
        Sent with every answer: tone, what to stress, what to avoid. They can change an answer's shape, but never make
        up experience. Saved with a profile. Applies from the next session.
      </small>
    </label>
  );
}

interface ModelFieldProps {
  label: string;
  note: string;
  choice: ModelChoice;
  ready: string[] | null;
  include?: (model: ModelInfo) => boolean;
  onChange(choice: ModelChoice): void;
}

/** A model picker with its effort setting, which only some models take. */
function ModelField({ label, note, choice, ready, include, onChange }: ModelFieldProps) {
  const takesEffort = findModel(choice.model)?.effort ?? false;
  return (
    <>
      <label>
        <span>{label}</span>
        <select value={choice.model} onChange={(e) => onChange({ ...choice, model: e.target.value })}>
          <ModelOptions ready={ready} selected={choice.model} include={include} />
        </select>
        <small>{note}</small>
      </label>
      <label>
        <span>Effort</span>
        <select
          value={choice.effort}
          disabled={!takesEffort}
          onChange={(e) => onChange({ ...choice, effort: e.target.value as Effort })}
        >
          <option value="low">Low: fastest</option>
          <option value="medium">Medium</option>
          <option value="high">High: most thorough, slowest</option>
        </select>
        {!takesEffort && <small>This model answers without a reasoning step, so effort doesn't apply.</small>}
      </label>
    </>
  );
}
