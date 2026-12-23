import fs from "node:fs";
import { serve } from "@hono/node-server";
import { PROVIDERS } from "@interview-assistance/llm";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { Db } from "./db";
import { deepgramGranter } from "./deepgram";

const config = loadConfig();
fs.mkdirSync(config.updatesDir, { recursive: true });
const app = createApp({
  db: new Db(config.databasePath),
  config,
  // Keys come from the environment (.env): GROQ_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY.
  providers: PROVIDERS,
  grantSttToken: deepgramGranter(config.deepgramKey),
});

serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
  console.log(`InterviewAssistance server listening on http://localhost:${port} (sign-up ${config.signup})`);
});
