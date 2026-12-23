import { useEffect, useState } from "react";
import { AccountSection } from "./Account";
import { backgroundSummary } from "./Background";
import { ShortcutList } from "./Shortcuts";
import { SoundCheck } from "./SoundCheck";
import { shortcut } from "../format";
import type { AccountState, BackgroundState, MicDevice, Settings } from "../../../shared/types";

const STEPS = ["Welcome", "Account", "Sound check", "Background", "Shortcuts"];

interface Props {
  settings: Settings;
  background: BackgroundState | null;
  onMic(mic: MicDevice | null): void;
  /** Resolves to an error message, or null. */
  onAddBackgroundFiles(): Promise<string | null>;
  onOpenBackground(): void;
  /** Finished or skipped; either way it isn't shown again unless asked for in Settings. */
  onFinish(): void;
}

/** First start: what the app does, sign-in, a sound check, the user's background, and the shortcuts. */
export function Setup({ settings, background, onMic, onAddBackgroundFiles, onOpenBackground, onFinish }: Props) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;

  return (
    <div className="setup" role="dialog" aria-label="Setup">
      <header>
        <small>
          Step {step + 1} of {STEPS.length}
        </small>
        <h2>{STEPS[step]}</h2>
      </header>
      <div className="setup-body">
        {step === 0 && <Welcome fqaDir={settings.fqaDir} answerKey={shortcut(settings.hotkeys.answer)} />}
        {step === 1 && <AccountStep />}
        {step === 2 && <SoundStep mic={settings.micDevice} onMic={onMic} />}
        {step === 3 && (
          <BackgroundStep state={background} onAddFiles={onAddBackgroundFiles} onOpen={onOpenBackground} />
        )}
        {step === 4 && <ShortcutsStep settings={settings} />}
      </div>
      <footer>
        {step > 0 && <button onClick={() => setStep(step - 1)}>Back</button>}
        {!last && (
          <button className="link" data-action="setup-skip" onClick={onFinish}>
            Skip setup
          </button>
        )}
        {last ? (
          <button className="primary" data-action="setup-finish" onClick={onFinish}>
            Finish
          </button>
        ) : (
          <button className="primary" data-action="setup-next" onClick={() => setStep(step + 1)}>
            Next
          </button>
        )}
      </footer>
    </div>
  );
}

function Welcome({ fqaDir, answerKey }: { fqaDir: string; answerKey: string }) {
  return (
    <>
      <p>InterviewAssistance listens to your calls and helps you answer as questions come up.</p>
      <ul>
        <li>
          <strong>Live transcript:</strong> you from your microphone, the other side from your computer's sound.
        </li>
        <li>
          <strong>Answers when you ask:</strong> {answerKey} answers the latest question; you can also snip your
          screen, type, or ask by voice.
        </li>
        <li>
          <strong>A PDF after every call</strong> with each question and an answer, in <code>{fqaDir}</code>.
        </li>
        <li>
          <strong>Hidden from screen shares:</strong> people you share your screen with don't see the panel. A camera
          pointed at your screen still would.
        </li>
      </ul>
      <p className="muted">Setup takes about two minutes. You can run it again from Settings → General.</p>
    </>
  );
}

function AccountStep() {
  const [state, setState] = useState<AccountState | null>(null);
  useEffect(() => {
    void window.api.getAccount().then(setState);
  }, []);
  const signIn = async (email: string, password: string, create: boolean): Promise<string | null> => {
    const result = await window.api.signIn(email, password, create);
    if (!result.ok) return result.message;
    setState(await window.api.getAccount());
    return null;
  };
  return (
    <>
      <div className="settings embedded">
        <AccountSection
          state={state}
          onSignIn={signIn}
          onSignOut={() => void window.api.signOut().then(() => window.api.getAccount().then(setState))}
        />
      </div>
      <p className="muted">You can skip this and sign in later under Settings → General.</p>
    </>
  );
}

function SoundStep({ mic, onMic }: { mic: MicDevice | null; onMic(mic: MicDevice | null): void }) {
  return (
    <>
      <p>Check that the app hears you and the other side. Use the headset or speakers you'll use for calls.</p>
      <SoundCheck mic={mic} onMic={onMic} />
      <p className="muted">
        The computer's sound comes from Windows' default speakers; change them in Windows' sound settings. Headphones work
        best: on speakers, the other side's voice also reaches your microphone, and the echo filter in Settings removes
        most of it.
      </p>
    </>
  );
}

interface BackgroundStepProps {
  state: BackgroundState | null;
  onAddFiles(): Promise<string | null>;
  onOpen(): void;
}

function BackgroundStep({ state, onAddFiles, onOpen }: BackgroundStepProps) {
  const [error, setError] = useState<string | null>(null);
  const summary = backgroundSummary(state);
  return (
    <>
      <p>
        Add your resume so answers use your real experience. Before each interview, add that job's description too.
      </p>
      <p className="bg-now">{summary ? `Using: ${summary}` : "Nothing added yet."}</p>
      <div className="row">
        <button data-action="setup-add-resume" onClick={() => void onAddFiles().then(setError)}>
          Add file…
        </button>
        <button onClick={onOpen}>Paste text or see all…</button>
      </div>
      <small className="muted">PDF, Word (.docx), text or Markdown. It stays on this PC and goes to the answer model with your questions.</small>
      {error && <small className="error multiline">{error}</small>}
    </>
  );
}

function ShortcutsStep({ settings }: { settings: Settings }) {
  return (
    <>
      <p>
        When the call starts, click <strong>Start</strong>. When it ends, click <strong>Stop</strong> to get the recap
        PDF. During the call:
      </p>
      <ShortcutList hotkeys={settings.hotkeys} holdKey={settings.holdToSpeakKey} />
      <p className="muted">
        The shortcuts only work while a session runs, apart from show / hide, so the rest of the time{" "}
        {shortcut(settings.hotkeys.answer)} still sends messages in Teams and Slack. Change any of them in Settings →
        Shortcuts.
      </p>
    </>
  );
}
