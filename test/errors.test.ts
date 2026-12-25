import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { AdSenseClient, type FetchLike } from "../src/adsense.js";

const oauth = { clientId: "id", clientSecret: "made-up-secret", refreshToken: "1//made-up-refresh" };

// Runs a call that must fail and returns its message.
async function failure(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the call to fail.");
}

const reply = (body: string, status = 200): FetchLike => async () => new Response(body, { status });

test("accepts a configured account id without the accounts/ prefix", async () => {
  let requested = "";
  const client = new AdSenseClient({ accessToken: "token", account: "pub-1" }, async (url) => {
    requested = String(url);
    return new Response("{}");
  });
  await client.listPayments();
  assert.equal(requested, "https://adsense.googleapis.com/v2/accounts/pub-1/payments");
});

test("rejects a configured account that is not an account id, before any request", async () => {
  for (const account of ["ca-pub-1", "accounts/pub-1/sites/x", "Example Ltd"]) {
    const client = new AdSenseClient({ accessToken: "token", account }, async () => assert.fail("no request expected"));
    assert.match(await failure(client.listPayments()), /^ADSENSE_ACCOUNT must look like accounts\/pub-1234567890123456\.$/);
  }
});

test("names the host and the cause when a request cannot reach Google", async () => {
  // A port that was just closed gives Node's own "fetch failed" error with its real cause.
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  const client = new AdSenseClient({ accessToken: "token" }, (_url, init) => fetch(`http://127.0.0.1:${port}/`, init));
  const message = await failure(client.listAccounts());
  assert.match(message, /Could not reach adsense\.googleapis\.com/);
  assert.match(message, /ECONNREFUSED/);
});

test("says how to replace an expired or revoked refresh token", async () => {
  const client = new AdSenseClient(oauth, reply('{"error":"invalid_grant","error_description":"Token has been expired or revoked."}', 400));
  const message = await failure(client.listAccounts());
  assert.match(message, /OAuth token refresh failed \(400\).*invalid_grant/);
  assert.match(message, /npm run authorize/);
  assert.match(message, /ADSENSE_REFRESH_TOKEN/);
  assert.match(message, /seven days/);
});

test("does not suggest a new refresh token for other OAuth errors", async () => {
  const client = new AdSenseClient(oauth, reply('{"error":"invalid_client"}', 401));
  assert.doesNotMatch(await failure(client.listAccounts()), /npm run authorize/);
});

test("shortens an HTML error page to its text", async () => {
  const page = `<!DOCTYPE html><html><head><title>Bad Gateway</title><style>p{color:red}</style></head><body><p>Try again later.</p>${"x".repeat(5000)}</body></html>`;
  const message = await failure(new AdSenseClient({ accessToken: "token" }, reply(page, 502)).listAccounts());
  assert.match(message, /AdSense API request failed \(502\): Bad Gateway Try again later\./);
  assert.doesNotMatch(message, /[<>]|color/);
  assert.ok(message.length < 300, `${message.length} characters`);
});

test("keeps Google's JSON error in full", async () => {
  const body = JSON.stringify({ error: { code: 400, message: "m".repeat(1000), status: "INVALID_ARGUMENT" } });
  const message = await failure(new AdSenseClient({ accessToken: "token" }, reply(body, 400)).listAccounts());
  assert.equal(message, `AdSense API request failed (400): ${body}`);
});

test("reports a successful response that is not JSON", async () => {
  const message = await failure(new AdSenseClient({ accessToken: "token" }, reply("<html>Sign in to the network</html>")).listAccounts());
  assert.match(message, /AdSense API returned a response that is not JSON \(200\): Sign in to the network/);
});

test("times out when Google does not answer, or stops halfway through an answer", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/half") response.writeHead(200, { "content-type": "application/json" }).write('{"accounts":');
  });
  server.setTimeout(5000); // without a client timeout this test fails instead of hanging
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const path of ["/silent", "/half"]) {
      const client = new AdSenseClient({ accessToken: "token" }, (_url, init) => fetch(base + path, init), 200);
      assert.match(await failure(client.listAccounts()), /adsense\.googleapis\.com did not answer within 0\.2 seconds/);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("never puts a credential in an error", async () => {
  const accessToken = "ya29.made-up-access";
  const secrets = [accessToken, oauth.clientSecret, oauth.refreshToken, encodeURIComponent(oauth.refreshToken)];
  const echo = `<p>${"y".repeat(190)}${secrets.join(" ")}</p>`;
  const cause = Object.assign(new Error(`proxy http://user:hunter2@proxy.example refused ${secrets.join(" ")}`), { code: "EPROXY" });
  const failing: FetchLike = async () => { throw new TypeError("fetch failed", { cause }); };
  // The refresh succeeds and the API then echoes the token it was sent.
  const refreshed: FetchLike = async (url) => String(url).includes("oauth2") ? new Response(JSON.stringify({ access_token: accessToken })) : new Response(accessToken, { status: 500 });
  const messages = await Promise.all([
    failure(new AdSenseClient({ ...oauth, accessToken }, reply(echo, 502)).listAccounts()),
    failure(new AdSenseClient({ ...oauth, accessToken }, reply(JSON.stringify({ error: secrets }), 400)).listAccounts()),
    failure(new AdSenseClient(oauth, reply(echo, 502)).listAccounts()),
    failure(new AdSenseClient({ ...oauth, accessToken }, failing).listAccounts()),
    failure(new AdSenseClient(oauth, refreshed).listAccounts()),
    // A broken token response, and a token that Node refuses to send as a header.
    failure(new AdSenseClient(oauth, reply(`{"access_token":"${accessToken}`)).listAccounts()),
    failure(new AdSenseClient({ accessToken: `${accessToken}\nsecond-line` }).listAccounts()),
  ]);
  for (const message of messages) {
    for (const secret of ["made-up", "hunter2", "second-line"]) assert.ok(!message.includes(secret), message);
  }
  assert.match(messages[6], /access token/);
});
