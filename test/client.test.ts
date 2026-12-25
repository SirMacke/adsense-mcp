import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The built server, driven over stdio by the SDK's own client with its default message limit.
async function withClient(rows: number, run: (client: Client) => Promise<void>) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", new URL("./fake-google.mjs", import.meta.url).href, "dist/index.js"],
    env: { ADSENSE_ACCESS_TOKEN: "made-up", ADSENSE_ACCOUNT: "accounts/pub-1", FAKE_ROWS: String(rows) },
  }));
  try {
    await run(client);
  } finally {
    await client.close();
  }
}

async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ text: string }> };
  return { isError: result.isError === true, text: result.content[0].text };
}

const saved = "accounts/pub-1/reports/1";

test("lists every tool with a strict input schema that the SDK client accepts", async () => {
  await withClient(0, async (client) => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 26);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    }
    for (const name of ["adsense_generate_report", "adsense_generate_saved_report"]) {
      const { inputSchema } = tools.find((tool) => tool.name === name)!;
      const limit = inputSchema.properties!.limit as { default: number; description: string };
      assert.equal(limit.default, 1000);
      assert.match(limit.description, /default 1000/);
      assert.ok(!inputSchema.required?.includes("limit"), "limit stays optional");
    }
  });
});

test("names unknown parameters instead of dropping them", async () => {
  await withClient(3, async (client) => {
    const report = await call(client, "adsense_generate_report", { metrics: ["CLICKS"], dimension: ["DATE"], date_range: "TODAY", max_rows: 5 });
    assert.equal(report.isError, true);
    for (const key of ["dimension", "date_range", "max_rows"]) assert.ok(report.text.includes(`"${key}"`), report.text);

    const list = await call(client, "adsense_list_accounts", { page_size: 5 });
    assert.equal(list.isError, true);
    assert.match(list.text, /"page_size"/);
  });
});

test("returns 1,000 rows by default, says so, and returns more on request", async () => {
  await withClient(45_000, async (client) => {
    for (const [name, args] of [["adsense_generate_report", { metrics: ["CLICKS"] }], ["adsense_generate_saved_report", { name: saved }]] as const) {
      const byDefault = await call(client, name, args);
      const report = JSON.parse(byDefault.text);
      assert.equal(report.rows.length, 1000, name);
      assert.equal(report.totalMatchedRows, "45000");
      assert.match(byDefault.text, /^\{"truncated":"Only 1000 of 45000 matching rows are included\. Pass a higher limit/);
      assert.ok(byDefault.text.length < 100_000, `${byDefault.text.length} characters`);

      const more = JSON.parse((await call(client, name, { ...args, limit: 45_000 })).text);
      assert.equal(more.rows.length, 45_000, name);
      assert.equal(more.truncated, undefined);
    }
  });
});

test("cuts a report that would pass the client's message limit, and stays connected", async () => {
  await withClient(100_000, async (client) => {
    for (const [name, args] of [["adsense_generate_report", { metrics: ["CLICKS"] }], ["adsense_generate_saved_report", { name: saved }]] as const) {
      const { isError, text } = await call(client, name, { ...args, limit: 100_000 });
      assert.equal(isError, false);
      const report = JSON.parse(text);
      assert.ok(report.rows.length > 50_000 && report.rows.length < 100_000, `${report.rows.length} rows`);
      assert.ok(report.truncated.startsWith(`Only ${report.rows.length} of 100000 matching rows are included. More rows do not fit`), report.truncated);
    }
    const list = await call(client, "adsense_list_ad_units", { adClient: "accounts/pub-1/adclients/ca-pub-1" });
    assert.equal(list.isError, true);
    assert.match(list.text, /too large to send \(\d+\.\d MiB, the limit is 8 MiB\).*pageSize/);
    assert.equal((await client.listTools()).tools.length, 26);
  });
});
