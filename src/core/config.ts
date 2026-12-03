import { z } from "zod";
import type { KnownContact } from "./ports.js";

const contactEntrySchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});

const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_USER_ID: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: z.string().default("gemini-4-hydrogen"),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/oauth2callback"),
  GOOGLE_TOKENS_PATH: z.string().default("./data/google-tokens.json"),
  GOOGLE_SECONDARY_CALENDAR_IDS: z.string().default(""),
  TIMEZONE: z.string().default("America/Sao_Paulo"),
  MORNING_SUMMARY_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("07:30"),
  EVENING_PREVIEW_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("20:00"),
  MISSED_ROUTINE_WINDOW_HOURS: z.coerce.number().min(0).max(12).default(3),
  SQLITE_PATH: z.string().default("./data/personal-assistant.db"),
  KNOWN_CONTACTS_JSON: z.string().default("{}"),
});

export interface AppConfig {
  telegramBotToken: string;
  telegramUserId: string;
  geminiApiKey: string;
  geminiModel: string;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  googleTokensPath: string;
  secondaryCalendarIds: string[];
  timezone: string;
  morningSummaryTime: string;
  eveningPreviewTime: string;
  missedRoutineWindowHours: number;
  sqlitePath: string;
  knownContacts: KnownContact[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);

  const rawContacts = JSON.parse(parsed.KNOWN_CONTACTS_JSON) as Record<
    string,
    unknown
  >;
  const knownContacts: KnownContact[] = Object.entries(rawContacts).map(
    ([alias, entry]) => {
      const valid = contactEntrySchema.parse(entry);
      return { alias, name: valid.name, email: valid.email };
    },
  );

  const secondaryCalendarIds = parsed.GOOGLE_SECONDARY_CALENDAR_IDS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    telegramBotToken: parsed.TELEGRAM_BOT_TOKEN,
    telegramUserId: parsed.TELEGRAM_USER_ID,
    geminiApiKey: parsed.GEMINI_API_KEY,
    geminiModel: parsed.GEMINI_MODEL,
    googleClientId: parsed.GOOGLE_CLIENT_ID,
    googleClientSecret: parsed.GOOGLE_CLIENT_SECRET,
    googleRedirectUri: parsed.GOOGLE_REDIRECT_URI,
    googleTokensPath: parsed.GOOGLE_TOKENS_PATH,
    secondaryCalendarIds,
    timezone: parsed.TIMEZONE,
    morningSummaryTime: parsed.MORNING_SUMMARY_TIME,
    eveningPreviewTime: parsed.EVENING_PREVIEW_TIME,
    missedRoutineWindowHours: parsed.MISSED_ROUTINE_WINDOW_HOURS,
    sqlitePath: parsed.SQLITE_PATH,
    knownContacts,
  };
}
