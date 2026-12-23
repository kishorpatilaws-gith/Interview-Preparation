# InterviewAssistance desktop app

A private, always-on-top panel that is hidden from screen shares. It shows a live transcript of the call ("You" from the microphone, "Them" from the computer's sound) and answers questions with an AI model: about the call, about what's on your screen, or what you type or say.

- **Phase 1:** panel, transcript, answers, session log, FQA PDF.
- **Phase 2:** screen snips, hold-to-speak, diagrams and maths.
- **Phase 3:** accounts. Signed in, every model call and transcription token goes through [the server](../server/README.md), and the app holds no keys.
- **Phase 4:** end-of-session recap, crash and outage recovery.
- **Phase 5.a:** Windows installer and automatic updates.
- **Phase 5.b:** first-run setup with a sound check.
- **Phase 6, background:** your resume, job descriptions and notes, which answers and the recap draw on.

## Run it

```powershell
npm install                              # from the repo root
node node_modules/electron/install.js    # only if npm skipped Electron's download (npm 11 install-script allow-list)
npm run dev -w apps/server               # the backend, in its own terminal (see its README for its .env)
npm run dev                              # from the repo root
```

Then open **Settings → General** and create an account or sign in. The panel shows your plan and today's usage there.

- **Server address:** the app uses `http://localhost:8787`. Set `IA_SERVER_URL` to use another server; for an installer, set it when building (below).
- **Plan and quota:** the models you can pick, and how many answers, recaps and transcription minutes you get each day, come from your plan. When a limit is reached, the panel says which one.
- **Signed out (developer mode):** the app calls the providers itself with keys from `apps/desktop/.env`:

```powershell
copy apps\desktop\.env.example apps\desktop\.env    # then add your keys
```

| Key in `apps/desktop/.env` (developer mode only) | Needed for | Without it |
|---|---|---|
| `GROQ_API_KEY` | Groq models, the default for answers and screens. Free at [console.groq.com](https://console.groq.com) | Answers show "No Groq API key" |
| `OPENAI_API_KEY` | OpenAI models, if you pick one (paid) | Only OpenAI answers fail |
| `ANTHROPIC_API_KEY` | Claude models, if you pick one (paid) | Only Claude answers fail |
| `DEEPGRAM_API_KEY` | Live transcript and hold-to-speak ($200 free credit) | Audio meters work, but there's no transcript |

`npm run dev:demo` plays a scripted call. Answers use real models when keys are set, and canned text otherwise.

## First start

The panel opens with a five-step setup. **Skip setup** leaves at any point, and **Settings → General → Run again** brings it back.

1. **Welcome:** what the app does, where the PDFs go, and what hiding from screen shares does and doesn't cover.
2. **Account:** sign in or create one.
3. **Sound check:** listens the way a call does, with the same capture and transcription.
   - **Microphone:** say something. It passes when your words are transcribed, or on lasting sound if there's no transcription. Steady room noise doesn't count.
   - **Computer sound:** **Play test sound** speaks a sentence with Windows' voice (or plays three tones if there's no voice), and it should come back transcribed. Any video with sound works too.
   - **If Windows blocks the microphone for desktop apps,** the step says so and opens the right Windows settings page.
   - **Microphone:** pick which one in the list above the checks. The computer's sound always comes from Windows' default speakers.
4. **Background:** add your resume (see below).
5. **Shortcuts:** what each one does, and when they're active.

## Using the panel

1. Click **Start**. The panel records your mic and the call audio, and the transcript appears.
2. When they ask something, press **Ctrl+Enter**: the model answers the latest question, using the whole call so far.
   - **To answer a particular question,** hover over that "Them" line in the transcript and click **Answer**. The answer card then shows that exact line.
   - **Under the last answer,** **Shorter**, **More detail**, **Example** and **Code** ask a follow-up about it in one click. Follow-ups leave stacked snips for the next question.
   - **Ctrl+Shift+Up / Ctrl+Shift+Down** scroll the answers while you stay in the call app.
   - **Auto** in the title bar (or **Settings → Answers**) answers Them's questions as they finish, without Ctrl+Enter. See [Auto-answer](#auto-answer).
3. To ask about something on screen (a coding problem, a diagram, an error), press **Ctrl+9**:
   - a dimmed overlay appears on every monitor;
   - drag to select an area, click for the whole screen, or press Esc to cancel;
   - the selection is answered right away.
4. To combine several areas, press **Ctrl+8** for each. They stack up as thumbnails above the ask box and go with the next question (Ctrl+Enter or typed).
5. **Hold Right Ctrl** and say a question: "Listening…" shows while you hold, and the question is asked when you let go. Your words go to the assistant, not into the call transcript.
6. Or type or paste a question and press **Enter**. Esc or **Stop** cancels an answer.
   - **Above the ask box,** two buttons help with the call itself. See [Help during the call](#help-during-the-call).
7. Click **Stop** when the call ends. The panel shows "Writing recap…" for a few seconds while the recap and PDF are written (see below).

| Shortcut | Does | When |
|---|---|---|
| Ctrl+Enter | Answer the latest question, with any stacked screenshots | During a session |
| Ctrl+9 | Snip an area and answer it | During a session |
| Ctrl+8 | Snip an area into the stack for the next question | During a session |
| Hold Right Ctrl | Ask by voice | During a session |
| Ctrl+Shift+Up / Ctrl+Shift+Down | Scroll the answers up / down | During a session |
| Ctrl+3 | Click-through on/off (mouse goes to the app behind) | During a session |
| Ctrl+Alt+Shift+Left / Right / Up / Down | Move the panel 40 px, with click-through on too; it stops at the screen's edge | During a session |
| Ctrl+= / Ctrl+- | Panel more solid / more see-through | During a session |
| Ctrl+Shift+Space | Show / hide the panel | Always |

Moving stays on the panel's display: drag it to another one. The move keys aren't Ctrl+Alt+arrows because Intel graphics drivers often hold those to rotate the screen (they do on the test PC).

Session shortcuts and the hold-to-speak keyboard hook are only active while a session runs. Ctrl+Enter is also "send" in Teams and Slack, Ctrl+Shift+Up / Down select by paragraph in Word and Google Docs, and the hook sees every key press.

**Changing them:** **Settings → Shortcuts**, click one and press the new keys (Esc cancels). It works during a session too.

- **A shortcut needs Ctrl or Alt,** or is a function key, so that it doesn't take over typing.
- **Refused:** keys another shortcut has, keys another app has registered, and copy, paste, cut, select all, undo, Alt+Tab and Alt+F4. If nothing happens when you press the keys, another app is taking them.
- **Hold to ask by voice:** Right Ctrl, Right Alt, Right Shift, F8 or F9. Unlike the shortcuts, this key still reaches the app in front.
- **Reset to defaults** puts back the keys in the table above.

### Help during the call

Two buttons above the ask box, during a session:

- **Catch me up:** up to three bullets on what Them has said in about the last three minutes, then **Waiting for:** the question they're waiting on you for, if any. For when your mind wandered or the audio dropped.
- **Questions to ask them:** three questions for "Do you have any questions for us?", specific to the role (from the job description) and what came up in the call, skipping what's already been answered.

Their cards say "For you". They count as answers toward your plan and Groq's limits, but stay out of the recap, the PDF and History's questions.

### Answer styles

**Answers**, under the background line before a session (or **Settings → Answers**), sets how spoken answers are shaped:

| Style | What an answer looks like |
|---|---|
| Adaptive | Shaped by each question: STAR for your experience, the approach, code and complexity for coding, a short answer with up to four bullets for concepts and design, one or two sentences for quick facts |
| Standard (default) | A one- or two-sentence answer, then up to four short bullets |
| Concise | Two or three sentences, no bullets |
| Detailed | The answer, then four to six bullets with the reasoning, trade-offs and an example |
| STAR | For questions about your experience: Situation, Task, Action, Result. Other questions are answered as in Standard |
| Talking points | Three to six short points to put into your own words |

- **No made-up stories, in any style.** Asked about an experience your background has no example of (a disagreement, an outage), you get a [fill-in outline]. Write the real ones under **Your stories** (see Background) and they're told instead.
- **Details can still be invented** around a real example, or a skill your resume only names: asked about Kubernetes, it may describe clusters and tools you never mentioned. A sentence in your notes about what you did with each skill gives it real facts. Glance before you say them.
- **Tested** on GPT-OSS 120B, with the latest changes to Standard checked on GPT-OSS 20B. Other models may follow the styles less closely.

- **Applies from the next session.** A session keeps the style it started with. Mid-call, the **Shorter** and **More detail** follow-ups still work.
- **It covers** Ctrl+Enter, **Answer** on a line, auto-answer, and questions you type or say (unless you ask for something else). Coding problems keep their complete code.
- **Not covered:** the recap and practice interviews keep their own format.

### Your instructions

**Settings → Answers → Your instructions** is a box for how you want answers, in your own words, up to 1,500 characters: your field, the examples to prefer, the tone, things to stress or avoid.

- **Sent with every answer,** just after the app's own rules. They can change an answer's shape (shorter, a set opening), but never make it right to invent experience. Facts about yourself written here count as things you've told it.
- **Saved** when you leave the box, and with an interview profile, so each interview can have its own.
- **Applies from the next session,** like the style. The recap and practice interviews don't use them.

### Models

Each job has its own model, set in **Settings → Answers**. The title bar sets the answer model, and the screen model too when the pick reads images. The pickers list only models with a key: in `apps/desktop/.env`, or when signed in, on the server and in your plan (demo mode lists all). A saved choice without a key stays listed, marked "(unavailable)", until you pick another:

| Job | Default | Other choices |
|---|---|---|
| Answers (Ctrl+Enter, typed, voice) | Groq GPT-OSS 120B (free) | GPT-OSS 20B (fastest), Qwen 3.8 27B, OpenAI GPT-6 Astra / GPT-6.1 Sol / GPT-6.1 Terra / GPT-6 Luna, Claude Opus / Sonnet / Haiku 5.5 |
| Screens (anything with snips) | Groq Qwen 3.8 27B (free; reads images, up to 3 per question) | OpenAI GPT-6 Astra / GPT-6.1 Sol / GPT-6.1 Terra / GPT-6 Luna, Claude Opus / Sonnet / Haiku 5.5 |

Effort applies to GPT-OSS, Qwen, OpenAI and Claude.

Settings has five tabs, and reopens on the one you used last (Left and Right move between them):

| Tab | What's on it |
|---|---|
| Answers | Background, the answer, screen and recap models, answer style, your instructions, auto-answer |
| Audio | Microphone, transcription language, echo filter, separate interviewers' voices |
| Panel | Screen-share hiding, opacity, text size, theme |
| Shortcuts | Every shortcut and the hold-to-speak key |
| General | Account, the FQA folder, past sessions, setup, version and updates, Quit |

Closing the panel hides it; the tray icon brings it back or quits.

### Microphone

**Settings → Audio** (or the setup's sound check) picks what "You" is heard from. It's **Windows default** unless you choose.

- **A change applies at once,** during a session too.
- **If the picked one isn't connected,** the default stands in and a notice says so. It takes over again when you plug it back in.
- **The other side** still comes from the computer's sound, through Windows' default speakers or headset.

### Auto-answer

Off by default. With **Auto** on, each line Them finishes that reads as a question is answered as if you'd clicked **Answer** on it, and its card says "Auto".

- **What counts as a question:** a line ending in "?", or one opening like a question ("How would you…", "Tell me about…", "Walk me through…"), after lead-ins like "So," or "Great.". Greetings and call checks ("How are you?", "Can you hear me?", "Does that make sense?") are skipped.
- **Timing:** it waits a second after Them stops, in case they're only pausing. If they carry on, it waits for that line to finish too.
- **One at a time:** while an answer is coming in, the next question waits for it. If several arrive meanwhile, only the newest is answered.
- **No repeats:** a line you already had answered (with **Answer**, or Ctrl+Enter after it) is skipped.
- **Stacked snips** stay for your own next question.
- **Cost:** each one counts toward your plan's daily answers (Free: 100), and toward Groq's free-tier limits in developer mode.

### Layout and reading

- **Transcript size:** drag the bar between the transcript and the answers to give either more room, or double-click it for the usual split. The arrow on the bar hides the transcript altogether, and **Show** brings it back. Both are remembered.
- **Text size:** **A−** / **A+** in **Settings → Panel**, or Ctrl + mouse wheel over the panel, from 80% to 160%.
- **Theme:** Dark, Light or High contrast, in **Settings → Panel**. Code blocks and diagrams stay dark in every theme.
- **Code:** each code block in an answer has its own **Copy** button, which shows when you point at the block.

**Separate interviewers' voices** (**Settings → Audio**, off by default) is for panel interviews. Deepgram tells the voices in the computer's sound apart: the first one heard stays "Them", the others show as "Them 2", "Them 3", in the transcript, the answers' context, the recap, History and the Markdown export.

- **Tested** with two Windows voices reading a panel interview: every line but one got the right voice. The miss was a one-word "Great." straight after the other voice, as short phrases give Deepgram little to go on.
- **After a reconnect** Deepgram starts counting voices again, so the labels can swap.
- **Applies from the next session.**

**On speakers rather than headphones**, the mic also hears the other side. The echo filter (on by default) drops "You" lines made mostly of words Them said in the last 8 seconds. With headphones you can turn it off.

### Background: your resume, the job, your notes

Before a call, the line above the transcript shows which background the session will use. **Edit** there, or **Settings → Answers → Edit**, opens the list.

- **Adding documents:**
  - **Add file…** reads PDF, Word (.docx), text and Markdown files.
  - **Paste text…** is for a job description from a web page, or notes.
  - Edit any document to tidy up its text or rename it.
- **About you or about the role:**
  - **About you** is your resume and notes about yourself. Answers claim only what these say you've done.
  - **About the role** is job descriptions and company notes. Answers link your experience to these, without presenting their duties as yours.
  - New files are sorted by name: "Resume" or "CV" goes under About you; "job description", "JD", "posting" or "company" goes under About the role; "story", "stories" or "STAR" goes under Your stories. Change it in the editor.
- **Your stories:** real examples from your work, for "Tell me about a time…" questions.
  - **Add story…** opens an editor. Name each one for what it shows ("Disagreed with a teammate on a design", "Handled a production incident"), and write what happened. Notes are fine, and Situation / Task / Action / Result lines help. Names and numbers make it convincing.
  - Asked about something you've done, the answer tells the story that fits, in the answer style's shape, keeping to its facts. A part the story doesn't cover gets a [placeholder]. With no story that fits, you get the [fill-in outline] as before.
  - Switch stories on and off like documents; a profile remembers which ones are on. Practice interviews and the recap use them too.
  - In the test run with GPT-OSS 120B, the two stories were told with their real facts, and a question with no story got only placeholders. An answer can still add a line of its own around a story (e.g. "which helped prevent future incidents"), so glance before you say it.
- **For each interview:** switch on your resume and that company's job description, and switch the rest off.
  - A session keeps the background it started with; changes apply from the next session.
  - The recap uses the same background, so its suggested answers draw on your experience too.
- **Interview profiles:** with the right documents switched on, **Save as profile…** at the top of the list names that setup, e.g. "Acme – Backend Engineer".
  - A profile remembers which documents and stories are switched on, the answer and screen models, the answer style and your instructions.
  - Pick it in the list, or in the bar above the transcript before you start: its documents are switched on, the rest off, and its models, style and instructions are set. A profile saved before there were instructions leaves them as they are.
  - A session started with a profile is named after it, and so is its PDF.
  - Switching documents on or off afterwards marks the profile "(changed)"; **Save…** keeps the change, or **Save as new** makes another profile.
- **Limits:** up to 12,000 characters of documents are sent (about 3,000 tokens), which fits a resume and a job description. Stories have their own 6,000 characters (about 1,500 tokens), room for eight to ten short ones. The list shows how much of each is switched on; over a limit, the end is cut and the list says so.
- **Cost:** the background goes with every question. After the first question it's served from the provider's cache, which makes it faster and, on paid providers, cheaper. On Groq's free tier it still counts toward the 8,000 tokens a minute: a test run with a resume, a job description and two stories hit that limit with five questions in 30 seconds, and the answer fallback moved to GPT-OSS 20B. At an interview's pace that's unlikely.

### The recap and the FQA PDF

When a session ends, the recap model (GPT-OSS 120B by default; set in Settings) reads the whole transcript and the assistant's answers and returns structured JSON. The PDF in the FQA folder then has:

- **a title and summary** of the call. The title also names the PDF, unless you renamed the session;
- **every question the interviewer asked**, not just the ones you asked the assistant about, grouped by category (Introduction, System design, Coding, Behavioral…);
- **How it went**, before the questions (see the debrief below);
- **for each question:**
  - what you actually said;
  - feedback on your reply, with a score out of 5, when you said something;
  - the assistant's answer if you asked for one, otherwise a suggested answer from the recap;
  - any snips;
- **diagrams drawn and maths rendered.**

If the recap can't be written (offline, rate-limited), the PDF falls back to the assistant's answers only, and the panel says so.

### The debrief: how the call went

After each call, the PDF, History (**How it went** tab) and the Markdown export show:

- **Counted from the transcript, with no model:**
  - **your share of the words** spoken;
  - **your pace** in words a minute (130 to 160 is easy to follow). It needs about 20 seconds of your speech, and sessions from before the debrief have no timing for it;
  - **filler words:** um, uh, erm, you know, I mean, basically, actually, literally, kind of, sort of. Plain "like" isn't counted, as it's too often a real word. The microphone's transcription keeps "um" and "uh" for this (Deepgram's filler words); they're taken out of hold-to-speak questions;
  - **long answers:** your turns over two minutes, and your longest.
- **From the recap** (the same single request as before):
  - **a score out of 5 and a line of feedback** for each reply you gave, and your average;
  - **what went well and what to work on**, up to three each;
  - **what you didn't mention from the job description:** skills and duties it names that you never said. The app keeps only terms that are in the job description and that you didn't say, because the model also listed resume skills.
- **Sessions from before the debrief** show the counts only.
- **In the test run,** a short three-question call got fair scores (3 and 4 out of 5) with specific feedback, and the missed keywords were all from the job description (Go, ledger, payouts, mentoring, 99.99% uptime).

### History

**Settings → General → History…** lists finished sessions, newest first, with their length and number of questions.

- **Search** matches titles, transcripts, questions, answers and recaps.
- **A session** shows the recap's summary and every question with what you said, the feedback on it and the answer, as in its PDF; **How it went** (the debrief); and the whole transcript.
- **Export Markdown** writes the same, with the transcript, as a `.md` file next to the PDFs.
- **Delete…** removes the session's transcript, answers and snips from the app, after you confirm. Its PDF stays in the FQA folder.

### Prep sheet

**Prep** in the bar above the transcript (before a session) writes a prep sheet from the background switched on now: your resume, the job description and your stories.

- **What it has:**
  - **The focus:** what the role cares about most, and which of your experience to get across.
  - **About ten likely questions,** in interview order, each with why they'd ask it and an answer drawn only from what you wrote. Click a question to show its answer.
  - **"Needs a story"** marks a behavioral question ("Tell me about a time…") that none of your stories answers. Its answer is only [prompts]. **Write story…** opens the story editor with the story named and the question shown; saving it brings you back.
  - **Gaps to prepare for:** what the job asks for that your background doesn't show, with an honest way to answer.
  - **Questions to ask them.**
- **Saved per profile.** Open **Prep** again and the last sheet for the profile picked (or for none) is there. After you change the background, e.g. add the story it asked for, it says so; **Write it again** for a new one.
- **A PDF** of each sheet goes in the FQA folder ("Interview prep", or "Prep: <profile>"). **Open PDF** opens it.
- **Cost:** one request to the recap model (GPT-OSS 120B by default) per sheet. It doesn't count toward a session.
- **Check the answers before you use them.** In testing, GPT-OSS 120B at first filled answers with practices, tools and numbers the resume never gave. Its rules were tightened until the made-up numbers, invented practices and stories stopped: answers about what you'd do now say "I'd…", and a missing story gets only [prompts]. It can still add a small detail around a real project, e.g. "I wrote the producers in Go". The sheet says so too.

### Practice interviews

**Practice** in the bar above the transcript (before a session) starts a mock interview. The answer model plays the interviewer, using your background documents, or general questions without any.

1. **Set it up:** 3, 5 or 8 questions; a focus (a mix like a real interview, behavioral, technical or system design); and whether questions are read aloud.
2. **Each question** is read aloud with Windows' voice, and then the microphone listens. Your answer appears as you speak, and you can type or edit it too. **Get feedback** (or Ctrl+Enter) sends it; **Skip** moves on.
3. **Feedback** comes back as it's written: a score out of 5, what worked, what to improve, and a stronger answer that claims only what your resume says. **Try this one again** lets you answer the same question again.
4. **At the end** (or **End and review** early), a short review and a PDF in the FQA folder, named "Practice: <profile>" when a profile is picked, with the average score, each question, your answer and its feedback.

- **The microphone ignores the question** while it's read, and for a moment after, so the speakers don't answer for you. Headphones still work best.
- **Without transcription** (no Deepgram key in developer mode, or demo mode), you type your answers.
- **Cost:** each question list, piece of feedback and review counts as an answer toward your plan: about twice the number of questions, plus two. Transcription minutes count while practice listens.
- **Practice needs no call**, so it uses only the microphone, not the computer's sound, and it can't start during a session.

### When things go wrong

- **The app crashes or is killed mid-call:** the session log is written as the call goes. The next start finishes that session (recap and PDF) and shows a notice with the PDF.
- **The panel's page crashes:** it reloads and carries on capturing into the same session.
- **A model is rate-limited or down before it has said anything:** another model answers instead, and the answer card shows which (e.g. "GPT-6.1 Sol → GPT-OSS 20B").
  - **First its own fallbacks,** a step down at the same provider: GPT-OSS 120B → 20B; GPT-6 Astra → GPT-6.1 Sol → GPT-6.1 Terra → GPT-6 Luna; Opus → Sonnet → Haiku.
  - **Then the fast, cheap models at any provider,** free first: GPT-OSS 20B, Qwen 3.8 27B, GPT-6 Luna, Claude Haiku 5.5 (`QUICK_FALLBACKS` in [packages/llm/src/models.ts](../../packages/llm/src/models.ts)).
  - **Only models that can answer:** they need a key (in `apps/desktop/.env`, or on the server and in your plan when signed in) and, for snips, must read images.
  - **A model the provider has withdrawn** (it answers 404) is passed over the same way, so a retired model never ends an answer.
  - **For the next minute** the limited model is passed over, so later questions go straight to the replacement instead of waiting on it failing again.
- **An audio source drops:**
  - **System audio** is re-opened automatically (up to 5 tries).
  - **The microphone** is re-opened when devices change: the picked one if it's connected, else Windows' default.
  - **After sleep,** both sources and their transcription sockets are re-opened.
  - **Deepgram sockets** that had worked keep retrying through network drops for the whole session.
- **Errors** are written to `%APPDATA%\InterviewAssistance\logs\errors.log`. It holds what failed and where, never transcripts or answers.

### Answers

Answers render Markdown with highlighted code, Mermaid diagrams and KaTeX maths. Two common model mistakes are repaired before rendering:

- **Maths delimiters:** maths written as `\[…\]` or `\(…\)` is converted.
- **Diagram labels:** a diagram that fails to parse is retried with its labels quoted.

Mermaid loads only when an answer contains a diagram.

## Installer and updates

```powershell
$env:IA_SERVER_URL = "https://your-server.example"    # the server installed apps sign in to
npm run dist -w apps/desktop                           # → apps/desktop/dist/InterviewAssistance-Setup-<version>.exe
npm run publish-update -w apps/desktop -- <folder>     # the server's UPDATES_DIR (default apps/server/data/updates)
```

- **The installer** is one click and per user, so it needs no admin rights:
  - it installs to `%LOCALAPPDATA%\Programs\interview-assistance` and adds Start menu and desktop shortcuts;
  - it appears in Apps & features;
  - uninstalling keeps your settings, sessions and PDFs.
- **To release a version:**
  1. Raise `version` in `apps/desktop/package.json`.
  2. Build the installer.
  3. Publish it. This copies the installer, its `.blockmap` and `latest.yml` to the folder the server serves at `/updates/`.
  4. Keep older versions' `.blockmap` files in that folder. An installed app compares its own version's blockmap with the new one, and downloads only the parts that changed.
- **In the app:**
  - **Checking:** 10 seconds after it starts, then every 4 hours. **Settings → General → Version** shows where things stand and has **Check now**.
  - **During a session:** a new version is noted but not downloaded until the session ends, so the call keeps the bandwidth.
  - **Installing:** a downloaded update installs when you quit. **Restart now** in Settings installs it at once, but not during a session.
- **Set at build time:**
  - `IA_SERVER_URL` (default `http://localhost:8787`) is built into the app.
  - `IA_UPDATE_URL` (default `<IA_SERVER_URL>/updates`) is where the app looks for updates. Any static host that supports byte ranges works.
  - Use HTTPS for both in a real release.

### Signing

An unsigned installer works, but Windows SmartScreen warns "Windows protected your PC" when people run it. To sign, set one of these before `npm run dist`:

| Signing with | Environment |
|---|---|
| Azure Trusted Signing, Microsoft's signing service (check it's offered where you are) | `WIN_SIGN_AZURE_ENDPOINT`, `WIN_SIGN_AZURE_ACCOUNT`, `WIN_SIGN_AZURE_PROFILE`, `WIN_SIGN_PUBLISHER`, and `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` |
| A certificate in a `.pfx` file | `CSC_LINK` (the file) and `CSC_KEY_PASSWORD` |

- **Hardware keys:** certificate authorities now keep new code-signing keys on a hardware token or in a cloud service, not in `.pfx` files. Such a certificate needs electron-builder's `win.signtoolOptions` set to its subject name or thumbprint instead.
- **Updates must match the publisher:** a signed build records its publisher, and the installed app then refuses any update not signed by that same publisher.

## Where things are stored

Everything stays on this machine, except:

- **the audio,** sent to Deepgram (straight from the app, also when signed in);
- **the conversation, including snips and your background documents,** sent to the chosen model's provider. When signed in, it goes through the server, which passes it on without storing or logging it.

| What | Where |
|---|---|
| Q&A PDFs, and Markdown exported from History | `Documents\InterviewAssistance\FQA` (can be changed in Settings) |
| Settings | `%APPDATA%\InterviewAssistance\settings.json` |
| Sign-in token | `%APPDATA%\InterviewAssistance\account.json`, encrypted for your Windows account |
| Background documents (as text) and interview profiles | `%APPDATA%\InterviewAssistance\background.json` |
| The last prep sheet for each profile | `%APPDATA%\InterviewAssistance\prep.json` (its PDFs are in the FQA folder) |
| Session log (transcripts, answers, and the background each session used) | `%APPDATA%\InterviewAssistance\sessions.db` (SQLite) |
| Snips that were sent with questions | `%APPDATA%\InterviewAssistance\shots\<session>\` |
| Error log | `%APPDATA%\InterviewAssistance\logs\errors.log` |
| The installed app | `%LOCALAPPDATA%\Programs\interview-assistance` |
| Downloaded updates | `%LOCALAPPDATA%\interview-assistance-updater` |

## How it works

- **Main process** (`src/main`): panel window, tray, hotkeys, settings, the SQLite session log (`node:sqlite`, so no native module), snips and the model calls.
  - **Snips:** `snip.ts` shows one transparent overlay per display, which is itself hidden from capture. `shots.ts` captures the chosen area at full resolution, scales it to at most 1600 px and encodes it as JPEG. The panel and overlays never appear in a snip.
  - **Providers:** every model sits behind one `LlmProvider` interface. The providers live in [packages/llm](../../packages/llm), shared with the server.
    - `openai-compatible.ts` speaks OpenAI's Chat Completions API. Groq and OpenAI are two endpoint configs. Screenshots go only with the newest question, within the model's image limit.
    - `anthropic.ts` handles Claude. Every screenshot stays in its history, because Claude's history must not change between requests; the prompt cache keeps resending them cheap.
    - `src/main/llm/remote.ts` is the signed-in provider: the same interface, sent to the server, with answers streamed back as server-sent events. `providers.ts` picks it whenever you're signed in.
  - **Account** (`account.ts`): signs in, keeps the token with Electron's `safeStorage`, and signs out when the server rejects it.
  - **Updates** (`updater.ts`): electron-updater, reading the feed electron-builder writes into the installed app. It downloads only after a session ends and installs on quit.
  - **Conversation:** each session is one provider-neutral conversation that only ever grows, so providers with prompt caching only charge full price for what's new.
  - **Background:**
    - `doc-text.ts` turns files into text: unpdf for PDFs, mammoth for Word. Both load only when first needed.
    - `background.ts` keeps the documents and composes a session's background: an `<about_user>` and an `<about_role>` section.
    - `prompt.ts` puts it after the fixed instructions, so each session's requests keep one cacheable start. It adds a one-line reminder to each question.
    - With the rule in the instructions alone, models still credited the user with the job's duties or with mentoring about half the time. With the reminder as well, none did in testing (16 answers, two made-up resumes).
- **Panel** (`src/renderer`, React): captures audio through an AudioWorklet, which converts it to 16 kHz PCM.
  - **Transcription:** each source streams to its own Deepgram socket, which reconnects and replays buffered audio after a drop. When signed in, each connection first gets a 60-second token from the server, and the panel reports minutes transcribed every minute.
  - **Hold-to-speak:** mic speech goes to the assistant instead of the transcript. On release, Deepgram's `Finalize` message delivers the last words without waiting for a pause.
  - **Snip overlay:** a second page, `snip.html`.
- **Preload** (`src/preload`): the typed bridge in `src/shared/types.ts`.

## Development

```powershell
npm run typecheck -w apps/desktop
npm run build -w apps/desktop
node apps/desktop/scripts/electron-vite.mjs preview --demo --autorun=<folder>
```

`--autorun` drives a whole session and saves screenshots and `summary.json` to the folder:

- the first-run setup, step by step, including the sound check (`setup` in `summary.json` says what each source heard);
- start;
- Ctrl+Enter, with a simulated rate limit to exercise the fallback;
- a typed question, and a fixed diagram-and-maths answer;
- **Answer** on a transcript line (`answerLine` in `summary.json` says whether the card shows that line), then the **Shorter** and **Code** follow-ups (`followUps`: whether Shorter came back shorter, and whether a code block's Copy button copied exactly its code);
- a made-up resume and job description as background, and a "why are you a good fit" question (`background` in `summary.json` says whether the answer used them and whether it claimed mentoring, which only the job mentions);
- click-through;
- a Ctrl+8 snip of a test problem, then Ctrl+Enter;
- hold-to-speak;
- the scroll shortcuts (`scroll`), dragging and hiding the transcript (`transcript`), and text size, Light and High contrast themes and Ctrl + mouse wheel (`appearance`);
- audio recovery (live runs only);
- a forced crash of the panel's page;
- stop, which writes the recap and PDF;
- a second session abandoned as if the app had died, then recovered;
- an interview profile saved, changed and picked again (`profiles`), with its answer style (`answerStyle`), then a third session with **Auto** on, named after the profile, whose two questions are answered unasked (`autoAnswer`);
- History: the list, two searches, a session's questions and transcript, a Markdown export, and deleting the recovered session (`history`);
- a three-question practice, typed: a strong introduction from the made-up resume and a weak answer, which should score lower, then the review and PDF (`practice`; `autoAnswer.practiceDuringSession` checks practice is refused during a session).

- the shortcut editor (`shortcuts`): new keys recorded mid-session, the refusals, the hold-to-speak key, a reset, and a new shortcut and hold key pressed through Windows;
- the Settings tabs (`settingsTabs`): each one, what survives a switch, the arrow keys, and the narrowest panel with the largest text.

It uses its own settings, session log and FQA folder inside that folder. With the environment variable `IA_AUTORUN_ONLY`, it runs one part alone, which needs no model or API keys:

- `shortcuts`, the shortcut editor;
- `settings`, the Settings tabs;
- `mic`, the microphone picker in a session and in the sound check. Run it without `--demo`, whose scripted call opens no microphone, and with the API keys blank, so the sound is only metered.
- `call`, the separate-voices setting and how results split into lines by voice, the move shortcuts pressed through Windows (only once the app holds them), and the helper buttons. With `IA_AUTORUN_MODELS=1` it clicks both buttons and ends the session (three model calls with the recap). Without `--demo`, two Windows voices read a panel interview through the speakers for Deepgram to tell apart.
- `prep`, the prep sheet and the debrief. With no model it checks the counting (fillers, pace, long answers, talk share), how recaps are read (old ones without a debrief, scores out of range, missed keywords), then writes a prep sheet, follows **Write story…** to the story editor and back, has a short call with fillers and reads its debrief in History. The provider's JSON request is stood in for, so this costs nothing. With `IA_AUTORUN_MODELS=1`, the prep sheet is written before and after the story, and the recap is real: three model calls.
- `answers`, stories, your instructions and the Adaptive style: a story added in the Background sheet, instructions typed in Settings, Adaptive picked, all saved with a profile and taken up by a session, and the prompts they make. With `IA_AUTORUN_MODELS=1` as well, it asks five questions as Them (two with a story, one without, a coding problem and a concept) and ends the session: six model calls with the recap. Each answer's text and checks go in `summary.json`.

Add `--account=<email>:<password>` to run it signed in, against a server at `IA_SERVER_URL` or `http://localhost:8787`. The account is created if it doesn't exist, and the run ends with a screenshot of Settings showing the usage it added.

Add `"--say=How would you design a rate limiter?"`, without `--demo`, to speak through the speakers with Windows text-to-speech. This tests real system audio, Deepgram, the echo filter and hold-to-speak.

The launcher script clears `ELECTRON_RUN_AS_NODE`, which shells hosted by VS Code set; with it, Electron runs as plain Node.

### Testing the installer

`IA_TEST_BUILD=1 npm run dist` builds an installer whose app also accepts the autorun. Normal installers ignore it. Never publish a test build.

1. **Install it** silently with `InterviewAssistance-Setup-<version>.exe /S`.
2. **Run the installed `.exe`** with the launcher flags set as environment variables instead: `IA_AUTORUN`, `IA_AUTORUN_ACCOUNT`, `IA_AUTORUN_SAY`, `IA_DEMO`.
3. **Updates:** a test build's run ends by waiting for the update check (`update` in `summary.json`), so quitting installs what it found.
4. **A second version without editing package.json:** `npm run dist -- -c.extraMetadata.version=0.1.1`.
5. **Uninstall:** `"%LOCALAPPDATA%\Programs\interview-assistance\Uninstall InterviewAssistance.exe" /currentuser /S`. Then delete `%LOCALAPPDATA%\interview-assistance-updater`, which the uninstaller leaves.

`node scripts/make-icon.mjs` redraws `build/icon.ico`, the installer's and the app's icon.

## Known gaps (planned)

- **Tested live:** Groq (GPT-OSS answers, Qwen reading snips, GPT-OSS recaps), Deepgram, the echo filter, hold-to-speak, and audio and crash recovery, both in developer mode and signed in. Signed in, transcription uses server-issued tokens, and minutes are metered. OpenAI and Claude models haven't been run with a real key.
- **Screen capture** returns nothing while Windows shows the screensaver or lock screen; the panel says so.
- **Qwen 3.8 27B is a Groq preview model**, so it may change or be withdrawn. Claude models are the paid alternative for screens.
- **Question text on the answer cards** for Ctrl+Enter and snips is still a guess ("Them's last line", "From the screen"). **Answer** on a transcript line shows the exact question, and the recap gets it right in the PDF.
- **An echo line withdrawn late** (when Them's transcript lagged) is removed from the transcript, session log and PDF. If an answer was asked for in between, the model will already have seen it.
- **Groq's free tier** has daily request limits per model. The answer fallback moves to the next model when one is hit; a recap that hits it falls back to an answers-only PDF.
- **In developer mode, the Deepgram key** reaches the panel. Signed in, the panel only ever gets 60-second tokens.
- **Auto-answer recognises questions in English only.** With Hindi or multilingual transcription, use Ctrl+Enter or **Answer**.
- **History doesn't show snips;** it says how many an answer had, and the PDF shows them.
- **Practice interviews and prep sheets aren't in History;** each leaves its PDF in the FQA folder.
- **The debrief's pace and fillers** have been checked with typed-in lines and a recorded clip, not yet in a real call. Deepgram's nova-3 writes down drawn-out "ummm" and "uhhh"; short, clipped ones may still be dropped.
- **Practice by voice** hasn't been run by the autorun, which types its answers (demo mode has no microphone). Reading questions aloud uses the same Windows voice as the sound check.
- **The sound check:**
  - **Devices:** there's no speaker picker: the computer's sound comes from Windows' default output. Switching between two microphones hasn't been tried, as the test PC has one.
  - **Blocked microphone:** the message for this hasn't been seen for real, as this PC allows microphone access.
- **Background documents:**
  - **Scanned PDFs** (images of text) can't be read, as there's no text recognition. Paste the text instead.
  - **Answers can still embellish now and then,** despite the rules. Glance before you say something about your own experience.
- **The installer isn't signed yet**, as there's no certificate. Signing has only been tried with a throwaway self-signed certificate.
- **Restart now** isn't covered by the installer test, because it would relaunch the test app. Installing on quit is covered.
- **Updates download from the app's own server** by default. A CDN or object storage can take over by building with a different `IA_UPDATE_URL`.
- **The installer is about 125 MB,** mostly Electron itself. Updates download only the parts that changed.
