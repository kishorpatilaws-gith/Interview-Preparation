# InterviewAssistance

A private, real-time call assistant for Windows. It shows a live transcript of the call, answers questions as they come up, and writes a recap PDF afterwards. The panel is hidden from screen shares.

| Folder | What it is |
|---|---|
| [apps/desktop](apps/desktop/README.md) | The Electron app: panel, transcription, answers, snips, recap PDFs |
| [apps/server](apps/server/README.md) | The backend: accounts, model access with server-held keys, plans and usage limits |
| [packages/llm](packages/llm) | Model catalogue and providers (Groq, OpenAI, Claude), shared by both |
| [spikes](spikes/README.md) | Phase 0 feasibility tests |

## Quick start

```powershell
npm install
node node_modules/electron/install.js        # only if npm skipped Electron's download

copy apps\server\.env.example apps\server\.env    # add GROQ_API_KEY and a Member-role DEEPGRAM_API_KEY
npm run dev -w apps/server                        # http://localhost:8787

npm run dev                                       # the desktop app; sign in under Settings → General
```

Without the server, the desktop app runs in developer mode, using keys from `apps/desktop/.env`. `npm run dev:demo` plays a scripted call.

### Starting it for a call

Double-click **`InterviewAssistance.vbs`**. It starts the server (if `apps/server/.env` exists) and the app with **no windows at all**, so a screen share shows nothing but what you share. The panel itself is hidden from screen shares. Quitting the app (tray icon or Settings) stops the server too.

- **`run.bat`** does the same, but its own window shows for about half a second first.
- **No windows means no visible log:**
  - the log is in `logs\launcher.log` and the server's in `logs\server.log`;
  - only a problem that stops the app from running shows a message box;
  - server trouble shows in the panel instead, when signing in fails.
- **First run:** installing dependencies gets a window, as it takes minutes and is worth watching.

| | |
|---|---|
| `run.bat console` | The same, with the app's log in the window and the server's in a minimized one, for troubleshooting |
| `run.bat demo` | A scripted call, with the log in the window |
| `run.bat server` | Only the server, until you close its window. http://localhost:8787 then shows that it's running |

```powershell
npm run typecheck     # every workspace
npm test -w apps/server
npm run dist -w apps/desktop    # the Windows installer; see the desktop README for releases and updates
```
