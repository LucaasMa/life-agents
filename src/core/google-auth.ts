import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/tasks",
];

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokensPath: string;
}

export function createGoogleOAuthClient(config: GoogleOAuthConfig) {
  const oauth2Client = new google.auth.OAuth2(
    config.clientId,
    config.clientSecret,
    config.redirectUri,
  );

  if (fs.existsSync(config.tokensPath)) {
    const raw = fs.readFileSync(config.tokensPath, "utf-8");
    const savedTokens = JSON.parse(raw) as Record<string, unknown>;
    oauth2Client.setCredentials(savedTokens);
  }

  oauth2Client.on("tokens", (newTokens) => {
    const existing = fs.existsSync(config.tokensPath)
      ? (JSON.parse(fs.readFileSync(config.tokensPath, "utf-8")) as Record<
          string,
          unknown
        >)
      : {};
    const merged = { ...existing, ...newTokens };
    fs.mkdirSync(path.dirname(config.tokensPath), { recursive: true });
    fs.writeFileSync(config.tokensPath, JSON.stringify(merged, null, 2), {
      mode: 0o600,
    });
  });

  return oauth2Client;
}
