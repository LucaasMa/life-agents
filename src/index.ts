import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import { loadConfig } from "./core/config.js";
import { createGeminiLlmProvider } from "./core/gemini.js";
import { createGoogleOAuthClient } from "./core/google-auth.js";
import { createSqliteStore } from "./core/sqlite.js";
import { createTelegramAdapter } from "./core/telegram.js";
import {
  createGoogleCalendarAdapter,
  createGoogleTasksAdapter,
  type GoogleCalendarClientLike,
  type GoogleTasksClientLike,
} from "./assistants/personal/google-adapters.js";
import { createPersonalAssistant } from "./assistants/personal/personal-assistant.js";

async function main() {
  const config = loadConfig();

  if (config.sqlitePath !== ":memory:") {
    fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  }

  const store = createSqliteStore(config.sqlitePath);
  for (const contact of config.knownContacts) {
    store.upsertKnownContact(contact);
  }

  const auth = createGoogleOAuthClient({
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    redirectUri: config.googleRedirectUri,
    tokensPath: config.googleTokensPath,
  });

  const calendarClient = google.calendar({ version: "v3", auth });
  const tasksClient = google.tasks({ version: "v1", auth });

  const calendar = createGoogleCalendarAdapter(
    calendarClient as unknown as GoogleCalendarClientLike,
    {
      timezone: config.timezone,
      secondaryCalendarIds: config.secondaryCalendarIds,
    },
  );
  const tasks = createGoogleTasksAdapter(
    tasksClient as unknown as GoogleTasksClientLike,
  );
  const llm = createGeminiLlmProvider({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
  });
  const telegram = createTelegramAdapter(config.telegramBotToken);

  const assistant = createPersonalAssistant({
    authorizedUserId: config.telegramUserId,
    timezone: config.timezone,
    morningSummaryTime: config.morningSummaryTime,
    eveningPreviewTime: config.eveningPreviewTime,
    missedRoutineWindowHours: config.missedRoutineWindowHours,
    store,
    channel: telegram.channel,
    calendar,
    tasks,
    llm,
    clock: { now: () => new Date() },
  });

  telegram.bindHandlers({
    onMessage: (msg) => assistant.handleIncomingMessage(msg),
    onConfirmation: (cb) => assistant.handleConfirmationCallback(cb),
  });

  const runTickSafely = () => {
    void assistant.runScheduledTick().catch((err) => {
      console.error("[scheduler] tick error:", err);
    });
  };

  // Run immediately on startup to catch up any missed routine within the window
  runTickSafely();
  const interval = setInterval(runTickSafely, 60_000);

  const shutdown = () => {
    clearInterval(interval);
    telegram.stop();
    store.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  console.log("Assistente Pessoal iniciado (Telegram + Google Calendar/Tasks + Gemini).");
  await telegram.start();
}

main().catch((err) => {
  console.error("Falha fatal ao iniciar Assistente Pessoal:", err);
  process.exit(1);
});
