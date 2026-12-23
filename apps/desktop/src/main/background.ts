import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { checkDocText } from "./doc-text";
import { logError } from "./log";
import {
  isAnswerStyle,
  isBackgroundKind,
  type BackgroundDoc,
  type BackgroundKind,
  type BackgroundState,
  type Profile,
} from "../shared/types";

/**
 * Most characters of background a session sends: about 3,000 tokens, which fits a resume and a job description.
 * It goes with every question (from the provider's prompt cache after the first), so it's kept well inside Groq's
 * free tier of 8,000 tokens a minute.
 */
export const BACKGROUND_LIMIT = 12_000;
/**
 * Most characters of stories, on top of BACKGROUND_LIMIT: about 1,500 tokens, room for eight to ten short stories.
 * Every question carries them, and on Groq's free tier they count toward its 8,000 tokens a minute even when served
 * from the prompt cache (a test run's 429 counted the whole prompt), so the allowance stays small.
 */
export const STORY_LIMIT = 6_000;
const MAX_NAME = 80;

/**
 * Where each kind goes in the prompt (see systemPrompt), and how many characters of it are sent. Resume, notes and
 * job descriptions share one allowance, the user's own first, so they're kept. Stories come last, so a session
 * without them starts its prompt just as before there were stories.
 */
const SECTIONS: { kinds: BackgroundKind[]; limit: number }[] = [
  { kinds: ["me", "role"], limit: BACKGROUND_LIMIT },
  { kinds: ["story"], limit: STORY_LIMIT },
];
const TAGS: Record<BackgroundKind, { section: string; item: string }> = {
  me: { section: "about_user", item: "document" },
  role: { section: "about_role", item: "document" },
  story: { section: "my_stories", item: "story" },
};

/** The settings a profile remembers, besides its documents. */
type ProfilePicks = Pick<Profile, "answerModel" | "screenModel" | "answerStyle" | "instructions">;

const backgroundFile = () => path.join(app.getPath("userData"), "background.json");

/**
 * A file's likely kind from its name: job descriptions and company notes describe the role, stories are stories, and
 * anything else describes the user.
 */
export function guessKind(fileName: string): BackgroundKind {
  const words = fileName.replace(/[_-]/g, " ");
  if (/\b(stor(y|ies)|star)\b/i.test(words)) return "story";
  return /\b(job|jd|description|role|position|posting|vacancy|company)\b/i.test(words) ? "role" : "me";
}

/**
 * The user's resume, job descriptions and notes, kept in background.json under the app's user-data folder, with the
 * interview profiles that pick among them.
 */
export class Background {
  private docs: BackgroundDoc[] = [];
  private profiles: Profile[] = [];
  private activeProfile: string | null = null;

  load(): void {
    try {
      const saved = JSON.parse(fs.readFileSync(backgroundFile(), "utf8")) as {
        docs?: BackgroundDoc[];
        profiles?: Profile[];
        activeProfile?: string | null;
      };
      this.docs = (Array.isArray(saved.docs) ? saved.docs : []).map((doc) => ({
        ...doc,
        kind: isBackgroundKind(doc.kind) ? doc.kind : "me",
      }));
      // Profiles saved before there were answer styles answered as "standard" does.
      this.profiles = (Array.isArray(saved.profiles) ? saved.profiles : []).map((profile) => ({
        ...profile,
        answerStyle: isAnswerStyle(profile.answerStyle) ? profile.answerStyle : "standard",
      }));
      this.activeProfile = this.profiles.some((p) => p.id === saved.activeProfile) ? saved.activeProfile! : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") logError("read background", err);
      this.docs = [];
      this.profiles = [];
      this.activeProfile = null;
    }
  }

  state(): BackgroundState {
    const enabled = this.docs.filter((doc) => doc.enabled);
    const characters = (stories: boolean) =>
      enabled.filter((doc) => (doc.kind === "story") === stories).reduce((sum, doc) => sum + doc.text.length, 0);
    const active = this.profiles.find((p) => p.id === this.activeProfile);
    const profileChanged = active
      ? active.docIds.length !== enabled.length || enabled.some((doc) => !active.docIds.includes(doc.id))
      : false;
    return {
      docs: this.docs,
      limit: BACKGROUND_LIMIT,
      used: characters(false),
      storyLimit: STORY_LIMIT,
      storyUsed: characters(true),
      profiles: this.profiles,
      activeProfile: this.activeProfile,
      profileChanged,
    };
  }

  /** The active profile's name, which a starting session takes as its title. */
  activeProfileName(): string | null {
    return this.profiles.find((p) => p.id === this.activeProfile)?.name ?? null;
  }

  /**
   * Saves the documents switched on now, and `picks`, as a new profile (no id) or over an existing one, which
   * becomes the active profile.
   */
  saveProfile(id: string | null, name: string, picks: ProfilePicks): BackgroundState {
    const docIds = this.docs.filter((doc) => doc.enabled).map((doc) => doc.id);
    const existing = id ? this.profiles.find((p) => p.id === id) : undefined;
    const profile: Profile = { id: existing?.id ?? crypto.randomUUID(), name: cleanName(name), docIds, ...picks };
    this.profiles = existing
      ? this.profiles.map((p) => (p.id === existing.id ? profile : p))
      : [...this.profiles, profile];
    this.activeProfile = profile.id;
    return this.save();
  }

  /**
   * Switches on exactly the profile's documents, and returns its picks for the settings; null keeps the documents as
   * they are, with no profile.
   */
  applyProfile(id: string | null): { state: BackgroundState; picks: ProfilePicks | null } {
    const profile = id ? this.profiles.find((p) => p.id === id) : undefined;
    if (!profile) {
      this.activeProfile = null;
      return { state: this.save(), picks: null };
    }
    this.docs = this.docs.map((doc) => ({ ...doc, enabled: profile.docIds.includes(doc.id) }));
    this.activeProfile = profile.id;
    const { answerModel, screenModel, answerStyle, instructions } = profile;
    return { state: this.save(), picks: { answerModel, screenModel, answerStyle, instructions } };
  }

  removeProfile(id: string): BackgroundState {
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.activeProfile === id) this.activeProfile = null;
    return this.save();
  }

  /** Adds a document, used from the next session on. Throws a message to show if it has no usable text. */
  add(name: string, kind: BackgroundKind, text: string, source: string | null): BackgroundState {
    const doc: BackgroundDoc = {
      id: crypto.randomUUID(),
      name: cleanName(name),
      kind,
      text: checkDocText(text),
      enabled: true,
      source,
    };
    this.docs = [...this.docs, doc];
    return this.save();
  }

  update(id: string, name: string, kind: BackgroundKind, text: string): BackgroundState {
    const checked = checkDocText(text);
    this.docs = this.docs.map((doc) => (doc.id === id ? { ...doc, name: cleanName(name), kind, text: checked } : doc));
    return this.save();
  }

  setEnabled(id: string, enabled: boolean): BackgroundState {
    this.docs = this.docs.map((doc) => (doc.id === id ? { ...doc, enabled } : doc));
    return this.save();
  }

  remove(id: string): BackgroundState {
    this.docs = this.docs.filter((doc) => doc.id !== id);
    this.profiles = this.profiles.map((p) => ({ ...p, docIds: p.docIds.filter((docId) => docId !== id) }));
    return this.save();
  }

  /**
   * What a starting session sends: the enabled documents, the user's own first, in an <about_user> and an
   * <about_role> section, then their stories in <my_stories>, each up to its limit. A session keeps this text even if
   * the documents change, so its requests keep the same cacheable start.
   */
  compose(): string {
    const sections: string[] = [];
    for (const { kinds, limit } of SECTIONS) {
      let left = limit;
      for (const kind of kinds) {
        const { section, item } = TAGS[kind];
        const parts: string[] = [];
        for (const doc of this.docs) {
          if (!doc.enabled || doc.kind !== kind || left <= 0) continue;
          const text = doc.text.length > left ? `${doc.text.slice(0, left)}\n[…the rest was left out]` : doc.text;
          parts.push(`<${item} name="${doc.name.replace(/["<>]/g, "")}">\n${text}\n</${item}>`);
          left -= doc.text.length;
        }
        if (parts.length) sections.push(`<${section}>\n${parts.join("\n\n")}\n</${section}>`);
      }
    }
    return sections.join("\n");
  }

  private save(): BackgroundState {
    fs.mkdirSync(path.dirname(backgroundFile()), { recursive: true });
    const saved = { docs: this.docs, profiles: this.profiles, activeProfile: this.activeProfile };
    fs.writeFileSync(backgroundFile(), JSON.stringify(saved, null, 2));
    return this.state();
  }
}

function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || "Untitled";
}
