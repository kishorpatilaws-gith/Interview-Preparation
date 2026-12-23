import { useEffect, useState } from "react";
import type { BackgroundDoc, BackgroundKind, BackgroundState, Profile } from "../../../shared/types";

const chars = (n: number) => `${n.toLocaleString("en")} characters`;

const GROUPS: [BackgroundKind, string, string][] = [
  ["me", "About you", "Your resume and notes. Answers claim only what these say you've done."],
  ["role", "About the role", "Job descriptions and company notes. Answers link your experience to these."],
  [
    "story",
    "Your stories",
    "Real examples from your work, for “Tell me about a time…” questions. Answers tell the one that fits instead of leaving [blanks] to fill in.",
  ],
];

const STORY_PLACEHOLDER = [
  "Notes are fine; the answer is shaped for you. Facts, names and numbers make it convincing. For example:",
  "",
  "Situation: the nightly billing job kept timing out after our data doubled.",
  "Task: I had to fix it before month-end close, two weeks away.",
  "Action: profiled it, found N+1 queries, batched them and added an index.",
  "Result: the run went from 4 hours to 25 minutes; no misses since.",
].join("\n");

/** "Resume, Acme job description, 3 stories", or null when nothing is switched on. */
export function backgroundSummary(state: BackgroundState | null): string | null {
  const enabled = state?.docs.filter((doc) => doc.enabled) ?? [];
  const stories = enabled.filter((doc) => doc.kind === "story").length;
  const names = enabled.filter((doc) => doc.kind !== "story").map((doc) => doc.name);
  if (stories) names.push(stories === 1 ? "1 story" : `${stories} stories`);
  return names.length ? names.join(", ") : null;
}

/** Picks an interview profile: its documents are switched on and its models set. */
function ProfilePicker({ state, onApply }: { state: BackgroundState; onApply(id: string | null): void }) {
  return (
    <select
      className="profile"
      aria-label="Interview profile"
      data-setting="profile"
      value={state.activeProfile ?? ""}
      onChange={(e) => onApply(e.target.value || null)}
    >
      <option value="">No profile</option>
      {state.profiles.map((profile) => (
        <option key={profile.id} value={profile.id}>
          {profile.name}
          {profile.id === state.activeProfile && state.profileChanged ? " (changed)" : ""}
        </option>
      ))}
    </select>
  );
}

/** One line above the transcript before a session, so the user sees what this call will use. */
export function BackgroundBar({
  state,
  onOpen,
  onApplyProfile,
  onPrep,
  onPractice,
}: {
  state: BackgroundState | null;
  onOpen(): void;
  onApplyProfile(id: string | null): void;
  onPrep(): void;
  onPractice(): void;
}) {
  if (!state) return null;
  const summary = backgroundSummary(state);
  return (
    <div className="bgbar">
      {state.profiles.length > 0 && <ProfilePicker state={state} onApply={onApplyProfile} />}
      <span className="bg-summary">
        {summary ? `Background: ${summary}` : "No background yet: answers won't know your experience."}
      </span>
      <button className="link" data-action="background" onClick={onOpen}>
        {summary ? "Edit" : "Add your resume"}
      </button>
      <button
        className="link practice-link"
        data-action="prep"
        title="Likely questions with answers from your background, and questions to ask"
        onClick={onPrep}
      >
        Prep
      </button>
      <button className="link" data-action="practice" title="A mock interview with feedback" onClick={onPractice}>
        Practice
      </button>
    </div>
  );
}

interface Props {
  state: BackgroundState;
  /** Each resolves to an error message, or null. */
  onAddFiles(): Promise<string | null>;
  onSave(id: string | null, name: string, kind: BackgroundKind, text: string): Promise<string | null>;
  onToggle(id: string, enabled: boolean): void;
  onRemove(id: string): void;
  onSaveProfile(id: string | null, name: string): Promise<string | null>;
  onApplyProfile(id: string | null): void;
  onRemoveProfile(id: string): void;
  onClose(): void;
  /** Opens straight on a new story, e.g. one the prep sheet asked for; closing its editor closes the sheet. */
  startStory?: { name: string; question: string } | null;
}

interface Draft {
  id: string | null;
  name: string;
  kind: BackgroundKind;
  text: string;
  /** The question a new story is for. */
  forQuestion?: string;
}

export function BackgroundSheet(props: Props) {
  const { state, onAddFiles, onSave, onToggle, onRemove, onSaveProfile, onApplyProfile, onRemoveProfile, onClose, startStory } = props;
  const [draft, setDraft] = useState<Draft | null>(
    startStory ? { id: null, name: startStory.name, kind: "story", text: "", forQuestion: startStory.question } : null,
  );
  /** Opened on a story from elsewhere: finishing its editor goes back there. */
  const [returnAfterEdit, setReturnAfterEdit] = useState(Boolean(startStory));
  const closeEditor = () => {
    if (!returnAfterEdit) return open(null);
    setReturnAfterEdit(false);
    onClose();
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<string | null>, onDone?: () => void) => {
    setBusy(true);
    const failed = await action();
    setBusy(false);
    setError(failed);
    if (!failed) onDone?.();
  };

  /** Opens the editor on `next`, or goes back to the list. */
  const open = (next: Draft | null) => {
    setError(null);
    setDraft(next);
  };

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <section className="settings background" aria-label="Background" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{draft ? editorTitle(draft) : "Background"}</h2>
          <button className="icon small" aria-label="Close background" onClick={onClose}>
            ×
          </button>
        </header>

        {draft ? (
          <Editor
            draft={draft}
            busy={busy}
            error={error}
            onChange={setDraft}
            onSave={() => void run(() => onSave(draft.id, draft.name, draft.kind, draft.text), closeEditor)}
            onCancel={closeEditor}
          />
        ) : (
          <>
            <small className="intro">
              Answers and the recap use these, so they match your experience and the role. They go to the answer model
              with every question. Changes apply from the next session.
            </small>
            <Profiles
              state={state}
              onSave={onSaveProfile}
              onApply={onApplyProfile}
              onRemove={onRemoveProfile}
            />
            {GROUPS.map(([kind, title, note]) => (
              <Group
                key={kind}
                kind={kind}
                title={title}
                note={note}
                docs={state.docs.filter((doc) => doc.kind === kind)}
                onToggle={onToggle}
                onEdit={(doc) => open({ id: doc.id, name: doc.name, kind: doc.kind, text: doc.text })}
                onRemove={onRemove}
              />
            ))}
            <div className="row">
              <button data-action="background-add-file" disabled={busy} onClick={() => void run(onAddFiles)}>
                Add file…
              </button>
              <button onClick={() => open({ id: null, name: "", kind: "role", text: "" })}>Paste text…</button>
              <button data-action="story-add" onClick={() => open({ id: null, name: "", kind: "story", text: "" })}>
                Add story…
              </button>
            </div>
            <small>PDF, Word (.docx), text or Markdown. A file with “story” or “stories” in its name goes under Your stories.</small>
            {error && <small className="error multiline">{error}</small>}
            <Budget state={state} />
          </>
        )}
      </section>
    </div>
  );
}

interface ProfilesProps {
  state: BackgroundState;
  onSave(id: string | null, name: string): Promise<string | null>;
  onApply(id: string | null): void;
  onRemove(id: string): void;
}

/**
 * Interview profiles: one per interview, remembering which documents are on and the models. Saving stores what's
 * switched on now; "Save as new" keeps the active profile as it was.
 */
function Profiles({ state, onSave, onApply, onRemove }: ProfilesProps) {
  const active: Profile | undefined = state.profiles.find((p) => p.id === state.activeProfile);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // A "Delete?" question is about the profile it was asked for.
  useEffect(() => setConfirmRemove(false), [state.activeProfile]);

  const save = async (id: string | null) => {
    if (!name?.trim()) return;
    const failed = await onSave(id, name);
    setError(failed);
    if (!failed) setName(null);
  };

  return (
    <div className="field profiles">
      <span>Interview profile</span>
      {state.profiles.length > 0 && (
        <ProfilePicker state={state} onApply={onApply} />
      )}
      {name === null ? (
        <div className="row">
          <button data-action="profile-save" onClick={() => setName(active?.name ?? "")}>
            {active ? "Save…" : "Save as profile…"}
          </button>
          {active &&
            (confirmRemove ? (
              <>
                <button className="danger" data-action="profile-remove-confirm" onClick={() => onRemove(active.id)}>
                  Delete “{active.name}”
                </button>
                <button onClick={() => setConfirmRemove(false)}>Keep</button>
              </>
            ) : (
              <button onClick={() => setConfirmRemove(true)}>Delete</button>
            ))}
        </div>
      ) : (
        <div className="row profile-name">
          <input
            type="text"
            data-setting="profile-name"
            maxLength={80}
            placeholder="e.g. Acme – Backend Engineer"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save(active?.id ?? null);
              else if (e.key === "Escape") setName(null);
            }}
          />
          <button className="primary" data-action="profile-save-confirm" disabled={!name.trim()} onClick={() => void save(active?.id ?? null)}>
            Save
          </button>
          {active && (
            <button data-action="profile-save-new" disabled={!name.trim()} onClick={() => void save(null)}>
              Save as new
            </button>
          )}
          <button onClick={() => setName(null)}>Cancel</button>
        </div>
      )}
      {active && state.profileChanged && name === null && (
        <small className="changed">The documents switched on differ from “{active.name}”. Save to keep them.</small>
      )}
      <small>
        A profile switches on its documents and stories, and picks its answer and screen models, its answer style and
        your instructions. Choose it before you start, and the session and its PDF are named after it.
      </small>
      {error && <small className="error">{error}</small>}
    </div>
  );
}

interface GroupProps {
  kind: BackgroundKind;
  title: string;
  note: string;
  docs: BackgroundDoc[];
  onToggle(id: string, enabled: boolean): void;
  onEdit(doc: BackgroundDoc): void;
  onRemove(id: string): void;
}

function Group({ kind, title, note, docs, onToggle, onEdit, onRemove }: GroupProps) {
  return (
    <div className="field doc-group" data-group={kind}>
      <span>{title}</span>
      {docs.length ? (
        <ul className="docs">
          {docs.map((doc) => (
            <li key={doc.id}>
              <label className="check" title={doc.source ?? undefined}>
                <input type="checkbox" checked={doc.enabled} onChange={(e) => onToggle(doc.id, e.target.checked)} />
                <span className="doc-name">{doc.name}</span>
              </label>
              <span className="muted">{doc.text.length.toLocaleString("en")}</span>
              <button onClick={() => onEdit(doc)}>Edit</button>
              <button className="icon small" aria-label={`Remove ${doc.name}`} onClick={() => onRemove(doc.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <small>{docs.length ? note : `Nothing yet. ${note}`}</small>
    </div>
  );
}

interface EditorProps {
  draft: Draft;
  busy: boolean;
  error: string | null;
  onChange(draft: Draft): void;
  onSave(): void;
  onCancel(): void;
}

function editorTitle(draft: Draft): string {
  if (draft.kind === "story") return draft.id ? "Edit story" : "New story";
  return draft.id ? "Edit document" : "Paste text";
}

function Editor({ draft, busy, error, onChange, onSave, onCancel }: EditorProps) {
  const story = draft.kind === "story";
  return (
    <>
      <label>
        <span>{story ? "What it shows" : "Name"}</span>
        <input
          type="text"
          data-setting="doc-name"
          maxLength={80}
          placeholder={story ? "e.g. Disagreed with a teammate on a design" : "e.g. Acme job description"}
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
        {story && <small>Name it for the questions it answers: a conflict, a failure, an outage, a tight deadline.</small>}
      </label>
      {draft.forQuestion && (
        <small className="for-question" data-for-question>
          For: “{draft.forQuestion}”
        </small>
      )}
      <label>
        <span>It describes</span>
        <select
          data-setting="doc-kind"
          value={draft.kind}
          onChange={(e) => onChange({ ...draft, kind: e.target.value as BackgroundKind })}
        >
          <option value="me">You: your resume or notes about yourself</option>
          <option value="role">The role: a job description or company notes</option>
          <option value="story">A story: something you did, for “Tell me about a time…”</option>
        </select>
      </label>
      <label>
        <span>{story ? "The story" : "Text"} · {chars(draft.text.length)}</span>
        <textarea
          rows={14}
          data-setting="doc-text"
          placeholder={story ? STORY_PLACEHOLDER : "Paste a job description, notes about the company, or your resume."}
          value={draft.text}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
        />
      </label>
      {error && <small className="error multiline">{error}</small>}
      <div className="row">
        <button className="primary" data-action="doc-save" disabled={busy || !draft.text.trim()} onClick={onSave}>
          Save
        </button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}

function Budget({ state }: { state: BackgroundState }) {
  const { used, limit, storyUsed, storyLimit } = state;
  return (
    <>
      <Allowance used={used} limit={limit} what="documents" switchOff="a document" />
      <Allowance used={storyUsed} limit={storyLimit} what="stories" switchOff="a story" />
    </>
  );
}

function Allowance({ used, limit, what, switchOff }: { used: number; limit: number; what: string; switchOff: string }) {
  if (!used) return null;
  if (used <= limit) {
    return (
      <small className="budget" data-budget={what}>
        Sending {chars(used)} of {what}, of the {limit.toLocaleString("en")} allowed.
      </small>
    );
  }
  return (
    <small className="budget error" data-budget={what}>
      {chars(used)} of {what} switched on, over the {limit.toLocaleString("en")} allowed: the last{" "}
      {(used - limit).toLocaleString("en")} won't be sent. Switch {switchOff} off or shorten it.
    </small>
  );
}
