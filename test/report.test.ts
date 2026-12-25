import assert from "node:assert/strict";
import test from "node:test";
import { limitReport, MAX_MESSAGE_BYTES, MAX_ROW_LIMIT, toMessageText } from "../src/report.js";

const rows = (count: number, value = "x") => Array.from({ length: count }, () => ({ cells: [{ value }] }));

test("leaves a complete report as it is", () => {
  const report = { totalMatchedRows: "3", rows: rows(3) };
  assert.equal(limitReport(report, 3), report);
  const empty = { totalMatchedRows: "0" };
  assert.equal(limitReport(empty, 1000), empty);
});

test("counts the rows itself when Google gives no total", () => {
  assert.match(String(limitReport({ rows: rows(5) }, 2).truncated), /^Only 2 of 5 matching rows/);
});

test("fills the message without passing its limit", () => {
  // Quotes and backslashes grow when the text is escaped again for the wire.
  const text = toMessageText(limitReport({ totalMatchedRows: "9000", rows: rows(9000, '"\\é'.repeat(300)) }, 100_000));
  const bytes = Buffer.byteLength(JSON.stringify(text));
  assert.ok(bytes <= MAX_MESSAGE_BYTES && bytes > MAX_MESSAGE_BYTES * 0.99, `${bytes} bytes`);
});

test("does not suggest a higher limit than the highest one", () => {
  const report = { totalMatchedRows: "250000", rows: [{ cells: [] }] };
  assert.match(String(limitReport(report, MAX_ROW_LIMIT - 1).truncated), /Pass a higher limit/);
  assert.doesNotMatch(String(limitReport(report, MAX_ROW_LIMIT).truncated), /Pass a higher limit/);
});
