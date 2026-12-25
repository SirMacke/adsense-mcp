import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

const windows = process.platform === "win32";

// Runs the script with a made-up client. The test plays the browser through visit().
function authorize(t: TestContext, tokenPath: string) {
  const folder = mkdtempSync(join(tmpdir(), "adsense-authorize-"));
  const clientFile = join(folder, "client.json");
  const tokenFile = join(folder, tokenPath);
  writeFileSync(clientFile, JSON.stringify({ installed: { client_id: "made-up-id", client_secret: "made-up-secret" } }));
  const start = () => {
    const child = spawn(process.execPath, ["--import", new URL("./fake-token-server.mjs", import.meta.url).href, "scripts/authorize.mjs"], {
      env: { ...process.env, ADSENSE_OAUTH_CLIENT_FILE: clientFile, ADSENSE_TOKEN_FILE: tokenFile },
    });
    t.after(() => child.kill());
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const exited = once(child, "close").then(([code]) => ({ code: code as number | null, output }));
    const consentUrl = async () => {
      while (!/https:\S+\n/.test(output)) {
        const ended = await Promise.race([exited, once(child.stdout, "data").then(() => undefined)]);
        if (ended) throw new Error(`Exited before printing the link: ${ended.output}`);
      }
      return new URL(output.match(/https:\S+/)![0]);
    };
    const visit = async (query: Record<string, string>) => {
      const consent = (await consentUrl()).searchParams;
      const callback = new URL(consent.get("redirect_uri")!);
      callback.search = new URLSearchParams({ state: consent.get("state")!, ...query }).toString();
      return fetch(callback);
    };
    return { exited, consentUrl, visit };
  };
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { folder, tokenFile, start };
}

test("replaces a token file that others can read with a private one", { timeout: 30_000 }, async (t) => {
  const { folder, tokenFile, start } = authorize(t, "token.json");
  writeFileSync(tokenFile, "old");
  chmodSync(tokenFile, 0o644);
  const run = start();
  const { port, hostname } = new URL((await run.consentUrl()).searchParams.get("redirect_uri")!);
  const malformed = connect(Number(port), hostname);
  malformed.write("GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.match(String((await once(malformed, "data"))[0]), /^HTTP\/1\.1 400 /);
  assert.equal((await run.visit({ state: "wrong", code: "made-up-code" })).status, 400);
  assert.equal(readFileSync(tokenFile, "utf8"), "old");
  assert.equal((await run.visit({ code: "made-up-code" })).status, 200);
  const { code, output } = await run.exited;
  assert.equal(code, 0, output);
  assert.deepEqual(JSON.parse(readFileSync(tokenFile, "utf8")), { client_id: "made-up-id", client_secret: "made-up-secret", refresh_token: "made-up-refresh" });
  if (!windows) assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(folder).sort(), ["client.json", "token.json"], "no temporary file is left");
  assert.doesNotMatch(output, /made-up-(secret|refresh|access)/);
});

test("stops before the consent link when the token file cannot be written", { timeout: 30_000 }, async (t) => {
  for (const path of [join("missing", "token.json"), "."]) {
    const { code, output } = await authorize(t, path).start().exited;
    assert.equal(code, 1, output);
    assert.match(output, /ADSENSE_TOKEN_FILE/);
    assert.doesNotMatch(output, /accounts\.google\.com/);
  }
});

test("ends with the reason when the user cancels at Google", { timeout: 30_000 }, async (t) => {
  const { tokenFile, start } = authorize(t, "token.json");
  const run = start();
  // Browsers open spare connections; one that stays idle must not keep the command alive.
  const { port, hostname } = new URL((await run.consentUrl()).searchParams.get("redirect_uri")!);
  const spare = connect(Number(port), hostname).on("error", () => {});
  t.after(() => spare.destroy());
  await once(spare, "connect");
  assert.equal((await run.visit({ error: "access_denied" })).status, 400);
  const { code, output } = await run.exited;
  assert.equal(code, 1, output);
  assert.match(output, /access_denied/);
  assert.equal(existsSync(tokenFile), false);
});

test("the npm package contains every command it offers", () => {
  const { bin } = JSON.parse(readFileSync("package.json", "utf8"));
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8", shell: windows }));
  const files = packed.files.map((file: { path: string }) => file.path);
  assert.deepEqual(Object.keys(bin), ["adsense-mcp", "adsense-mcp-authorize"]);
  for (const path of Object.values<string>(bin)) {
    assert.ok(files.includes(path), path);
    assert.match(readFileSync(path, "utf8"), /^#!\/usr\/bin\/env node\n/, path);
  }
});
