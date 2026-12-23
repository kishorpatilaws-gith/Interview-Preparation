# InterviewAssistance server

Phase 3: the backend for the desktop app.

- **Accounts:** people sign in, so the app holds no API keys.
- **Model access:** the server holds the Groq, OpenAI, Claude and Deepgram keys and calls the models for the app.
- **Plans and limits:** what each account may use is checked and metered here.

## Run it locally

```powershell
copy apps\server\.env.example apps\server\.env    # then add the keys
npm run dev -w apps/server                         # http://localhost:8787, restarts on changes
```

Then start the desktop app (`npm run dev`) and sign in under **Settings → General**. The desktop app talks to `http://localhost:8787` unless `IA_SERVER_URL` says otherwise.

| `.env` | What it's for |
|---|---|
| `GROQ_API_KEY` | Groq models (free plan and up) |
| `OPENAI_API_KEY` | OpenAI models (Pro plan) |
| `ANTHROPIC_API_KEY` | Claude models (Pro plan) |
| `DEEPGRAM_API_KEY` | Live transcription. **Needs the Member role** (Deepgram console → API Keys), because the server mints short-lived tokens with it. A "Default" key can transcribe but gets 403 here |
| `SIGNUP` | `open` (anyone can create an account) or `closed` (only `npm run admin -- add`) |
| `PORT`, `DATABASE_PATH` | Defaults: `8787`, `data/server.db` |
| `UPDATES_DIR` | The desktop app's update files, served at `/updates/`. Default `data/updates` |

## What it does

| Endpoint | |
|---|---|
| `GET /` | A page saying the server is running, for whoever opens it in a browser |
| `GET /health` | `{ "ok": true }`, for monitoring |
| `POST /v1/auth/signup`, `/v1/auth/login` | Email and password; returns a session token (30 days, extended on use) |
| `POST /v1/auth/logout` | Ends the session |
| `GET /v1/me` | Account, plan, today's usage and limits, and the models the plan includes that the server has a key for (the app falls back only to these) |
| `POST /v1/answer` | Streams an answer as server-sent events (`text`, then `done` or `error`) |
| `POST /v1/json` | One structured reply: the end-of-session recap |
| `POST /v1/stt/token` | A Deepgram token valid for 60 s, to open one transcription socket |
| `POST /v1/stt/usage` | The app reports seconds transcribed (at most 5 minutes per report) |
| `GET /updates/<file>` | The desktop app's updates from `UPDATES_DIR`, in byte ranges. `latest.yml` is never cached; installers are cached for good, as their names include the version. The desktop app's `npm run publish-update` puts them there |

**Errors** are `{ error: { code, message, retryable } }`, with messages written to show in the app.

- **Retryable** means the model's provider is busy or down, so the app tries its fallback model.
- **Not retryable:** quota, plan and rate-limit errors.

### Plans

Defined in `src/plans.ts`. Daily allowances reset at midnight UTC.

| | Models | Answers | Recaps | Transcription |
|---|---|---|---|---|
| Free | Groq | 100 | 5 | 120 min |
| Pro | Groq, OpenAI and Claude | 1,000 | 50 | 600 min |

There's no payment yet; set plans by hand:

```powershell
npm run admin -w apps/server -- users
npm run admin -w apps/server -- plan kim@example.com pro
npm run admin -w apps/server -- add lee@example.com "a long password" pro    # when SIGNUP=closed
npm run admin -w apps/server -- remove lee@example.com
```

### Security and privacy

- **Passwords:** hashed with scrypt.
- **Sign-in:**
  - Attempts per email are rate-limited.
  - A wrong password and an unknown email get the same reply, in the same time.
- **Session tokens:** random, and only their SHA-256 is stored, so a copy of the database can't sign anyone in.
- **Requests:** each user is limited to bursts of 30, then one every 2 seconds.
- **Logging:** one line per request (method, path, status, time, user number). Transcripts, questions, answers, screenshots and emails are never logged or stored. Only usage counts are kept.
- **Transcription audio** goes from the app straight to Deepgram, using a token the server minted. It never passes through the server.

## Tests and builds

```powershell
npm test -w apps/server          # API tests against an in-memory database with fake models
npm run build -w apps/server     # type-check, then bundle to dist/server.js (needs only Node 24)
npm start -w apps/server
```

### Deploy

```powershell
docker build -f apps/server/Dockerfile -t interview-assistance-server .
docker run -p 8787:8787 -v ia-data:/data --env-file apps/server/.env interview-assistance-server
```

The database and the update files (`/data/updates`) live in the `/data` volume. Put HTTPS in front of it, e.g. a host's proxy, Caddy or Cloudflare.

## Known gaps

- **The Dockerfile hasn't been built yet.** Docker Desktop wasn't running. The bundle it builds is tested.
- **No email verification or password reset.** Both need an email sender.
- **No payments.** Plans are set with the admin command.
- **Transcription minutes are reported by the app,** so a modified app could under-report. Deepgram's usage API could check this later.
- **Rate limits are per server process.** Several instances would need a shared store, such as Redis.
- **The Groq key is shared:** all users draw on its daily request limits.
- **SQLite** suits one server instance. `src/db.ts` is the seam for moving to Postgres.
