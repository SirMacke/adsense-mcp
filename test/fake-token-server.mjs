// Loaded into scripts/authorize.mjs with --import. Answers the token exchange with made-up data and
// never opens a browser, so no test reaches Google.
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

childProcess.spawn = () => ({ unref() {} });
syncBuiltinESMExports();

globalThis.fetch = async (input, init) => {
  const form = new URLSearchParams(init.body);
  if (String(input) !== "https://oauth2.googleapis.com/token" || form.get("code") !== "made-up-code") {
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  }
  return Response.json({ access_token: "made-up-access", refresh_token: "made-up-refresh" });
};
