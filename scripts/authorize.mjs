#!/usr/bin/env node
/**
 * One-time OAuth authorization for AdSense. This is intentionally separate
 * from the stdio MCP process: browsers must never be opened by an MCP server.
 *
 * Required environment variables:
 *   ADSENSE_OAUTH_CLIENT_FILE=/path/to/downloaded-desktop-client.json
 *   ADSENSE_TOKEN_FILE=/private/path/adsense-oauth.json
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const clientFile = process.env.ADSENSE_OAUTH_CLIENT_FILE;
const tokenFile = process.env.ADSENSE_TOKEN_FILE;
if (!clientFile || !tokenFile) throw new Error("Set ADSENSE_OAUTH_CLIENT_FILE and ADSENSE_TOKEN_FILE before running this command.");
const client = JSON.parse(readFileSync(clientFile, "utf8")).installed;
if (!client?.client_id || !client?.client_secret) throw new Error("Expected a downloaded OAuth Desktop client JSON with an installed client ID and secret.");

// The file mode only applies to a new file, so write one and rename it over the old one.
const target = existsSync(tokenFile) ? realpathSync(tokenFile) : resolve(tokenFile);
const temporaryFile = `${target}.${randomBytes(6).toString("hex")}.tmp`;
const writeTemporaryFile = (content) => writeFileSync(temporaryFile, content, { mode: 0o600, flag: "wx" });
// Find out now whether the token can be saved: after consent it would be lost.
try {
  if (existsSync(target) && !statSync(target).isFile()) throw new Error("it is not a file");
  writeTemporaryFile("");
  rmSync(temporaryFile);
} catch (error) {
  console.error(`Cannot write ADSENSE_TOKEN_FILE (${tokenFile}): ${error.message}\nUse a file path in an existing folder that you can write to, then run this command again.`);
  process.exit(1);
}

const state = randomBytes(32).toString("base64url");
const verifier = randomBytes(64).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const server = createServer(async (request, response) => {
  // null for a path such as "//", which any local program can send.
  const url = URL.parse(request.url ?? "/", redirectUri);
  if (url?.pathname !== "/oauth2callback" || url.searchParams.get("state") !== state) return response.writeHead(400).end("Invalid OAuth callback.");
  const code = url.searchParams.get("code");
  if (!code) {
    const reason = url.searchParams.get("error") ?? "no authorization code";
    console.error(`Google did not authorize access (${reason}). Nothing was saved. Run this command again to retry.`);
    response.writeHead(400).end(`Authorization failed: ${reason}`);
    stop();
    process.exitCode = 1;
    return;
  }
  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: verifier }),
    });
    if (!tokenResponse.ok) throw new Error(`Token exchange failed (${tokenResponse.status}): ${await tokenResponse.text()}`);
    const token = await tokenResponse.json();
    if (!token.refresh_token) throw new Error("Google did not return a refresh token. Revoke this app's access and retry, or ensure consent is requested with prompt=consent.");
    try {
      writeTemporaryFile(JSON.stringify({ client_id: client.client_id, client_secret: client.client_secret, refresh_token: token.refresh_token }, null, 2));
      renameSync(temporaryFile, target);
    } catch (error) {
      rmSync(temporaryFile, { force: true });
      throw error;
    }
    response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>AdSense authorization complete.</h1><p>You may close this tab and return to the terminal.</p>");
    console.log(`Authorization complete. Saved private credentials to ${tokenFile}`);
    stop();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    response.writeHead(500).end("Authorization failed; see the terminal.");
    stop();
    process.exitCode = 1;
  }
});

// Browsers keep spare connections open, which would keep the command running.
function stop() {
  server.close();
  setTimeout(() => server.closeAllConnections(), 1000).unref();
}

await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
const { port } = server.address();
const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
const authorizationUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authorizationUrl.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirectUri, response_type: "code", scope: "https://www.googleapis.com/auth/adsense.readonly", access_type: "offline", prompt: "consent select_account", state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
console.log(`Open this URL in a browser and sign in with the AdSense account:\n${authorizationUrl}`);
// Verbatim, because Node would escape the quotes in a way that cmd does not read.
if (process.platform === "win32") spawn("cmd", ["/c", `start "" "${authorizationUrl}"`], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true }).unref();
