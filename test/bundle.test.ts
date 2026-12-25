import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { configFromEnv } from "../src/adsense.js";

const manifest = JSON.parse(readFileSync(new URL("../mcpb/manifest.json", import.meta.url), "utf8"));
const { mcp_config: mcpConfig, type } = manifest.server;

test("the bundle starts with the user's Node.js on every platform it claims", () => {
  assert.equal(type, "node");
  assert.deepEqual(manifest.compatibility.platforms, ["win32", "darwin", "linux"]);
  assert.equal(mcpConfig.command, "node");
  // Windows keeps the full path until plain "node" has been tried in Claude Desktop there.
  assert.deepEqual(mcpConfig.platform_overrides, { win32: { command: "C:\\Program Files\\nodejs\\node.exe" } });
});

test("optional bundle settings default to blank, so hosts do not pass their placeholders on", () => {
  for (const [key, option] of Object.entries<{ required: boolean; default?: string }>(manifest.user_config)) {
    assert.equal(option.required, false, key);
    assert.equal(option.default, "", key);
  }
});

test("treats blank and unreplaced bundle settings as unset", () => {
  const unset = { accessToken: undefined, clientId: undefined, clientSecret: undefined, refreshToken: undefined, account: undefined };
  const blank = Object.fromEntries(Object.keys(mcpConfig.env).map((name) => [name, " "]));
  assert.deepEqual(configFromEnv(mcpConfig.env), unset);
  assert.deepEqual(configFromEnv(blank), unset);
  assert.deepEqual(configFromEnv({}), unset);
});

test("keeps settings that have a value", () => {
  assert.deepEqual(configFromEnv({ ADSENSE_ACCESS_TOKEN: "token", ADSENSE_ACCOUNT: "accounts/pub-1" }), {
    accessToken: "token",
    clientId: undefined,
    clientSecret: undefined,
    refreshToken: undefined,
    account: "accounts/pub-1",
  });
});
