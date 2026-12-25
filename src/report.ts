export const DEFAULT_ROW_LIMIT = 1000;
export const MAX_ROW_LIMIT = 100_000; // Google's own maximum for one report

// The MCP SDK's stdio client closes the connection when a message passes 10 MiB. Staying at
// 8 MiB leaves room for the JSON-RPC envelope and for other messages in the client's buffer.
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

interface ReportResult {
  rows?: unknown[];
  totalMatchedRows?: string;
  [key: string]: unknown;
}

// Size on the wire: a result is JSON text inside a JSON message, so its quotes are escaped once more.
function wireBytes(text: string): number {
  return Buffer.byteLength(JSON.stringify(text));
}

export function toMessageText(data: unknown): string {
  const text = JSON.stringify(data);
  const bytes = wireBytes(text);
  if (bytes > MAX_MESSAGE_BYTES) {
    throw new Error(`The result is too large to send (${(bytes / 1024 / 1024).toFixed(1)} MiB, the limit is ${MAX_MESSAGE_BYTES / 1024 / 1024} MiB). Ask for less at a time, for example with a smaller pageSize.`);
  }
  return text;
}

/** Cuts a report to the requested rows, then to what fits in one message, and says so in the result. */
export function limitReport(report: ReportResult, limit: number): ReportResult {
  const allRows = report.rows ?? [];
  const matchedRows = Math.max(Number(report.totalMatchedRows ?? 0), allRows.length);
  const rows = allRows.slice(0, limit);

  // The notice goes first, so that it is read before the rows.
  const withRows = (included: unknown[], reason: string): ReportResult => ({
    truncated: `Only ${included.length} of ${matchedRows} matching rows are included. ${reason}`,
    ...report,
    rows: included,
  });

  const byLimit = matchedRows > rows.length
    ? withRows(rows, limit < MAX_ROW_LIMIT
      ? "Pass a higher limit, or narrow the report, to see the rest."
      : "This is the highest limit. Use a shorter period, fewer dimensions or a filter to see the rest.")
    : report;
  if (wireBytes(JSON.stringify(byLimit)) <= MAX_MESSAGE_BYTES) return byLimit;

  const tooLarge = "More rows do not fit in one message, so a higher limit will not help. Use a shorter period, fewer dimensions or a filter to see the rest.";
  let bytes = wireBytes(JSON.stringify(withRows([], tooLarge))) + 10; // room for the digits of the row count
  let fitting = 0;
  for (const row of rows) {
    bytes += wireBytes(JSON.stringify(row)) + 1; // the comma
    if (bytes > MAX_MESSAGE_BYTES) break;
    fitting += 1;
  }
  return withRows(rows.slice(0, fitting), tooLarge);
}
