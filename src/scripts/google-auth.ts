import "dotenv/config";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import { GOOGLE_SCOPES } from "../core/google-auth.js";

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const redirectUri =
  process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000/oauth2callback";
const tokensPath =
  process.env.GOOGLE_TOKENS_PATH ?? "./data/google-tokens.json";

if (!clientId || !clientSecret) {
  console.error(
    "Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no arquivo .env antes de rodar auth:google.",
  );
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(
  clientId,
  clientSecret,
  redirectUri,
);

const authUrl = oauth2Client.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: GOOGLE_SCOPES,
});

const parsedRedirect = new URL(redirectUri);
const port = Number(parsedRedirect.port || 3000);

const server = http.createServer(async (req, res) => {
  if (!req.url?.startsWith(parsedRedirect.pathname)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const reqUrl = new URL(req.url, redirectUri);
  const code = reqUrl.searchParams.get("code");
  if (!code) {
    res.writeHead(400);
    res.end("Missing code parameter");
    return;
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);
    fs.mkdirSync(path.dirname(tokensPath), { recursive: true });
    fs.writeFileSync(tokensPath, JSON.stringify(tokens, null, 2), {
      mode: 0o600,
    });
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Autenticação concluída! Você já pode fechar esta aba.");
    console.log(`Tokens salvos com sucesso em ${tokensPath}.`);
    server.close();
  } catch (error) {
    res.writeHead(500);
    res.end("Erro ao trocar código por token.");
    console.error("Erro OAuth2:", error);
    server.close();
  }
});

server.listen(port, () => {
  console.log("\nAbra esta URL no navegador para autorizar o Google Calendar e Google Tasks:\n");
  console.log(authUrl);
  console.log(`\nAguardando callback em ${redirectUri}...\n`);
});
