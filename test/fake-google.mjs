// Loaded into the server process with --import. Answers every request with made-up data, so no
// test reaches Google. FAKE_ROWS is the number of rows that a report matches.
const total = Number(process.env.FAKE_ROWS);

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/adunits")) {
    return Response.json({ adUnits: Array.from({ length: 10_000 }, (_, i) => ({ name: `accounts/pub-1/adclients/ca-pub-1/adunits/${i}`, displayName: "é".repeat(500) })) });
  }
  const unknown = [...url.searchParams.keys()].filter((key) => !["metrics", "dateRange", "limit"].includes(key));
  // Like Google, saved reports take no limit.
  if (url.pathname.includes("saved:generate") && url.searchParams.has("limit")) unknown.push("limit");
  if (unknown.length) return Response.json({ error: { code: 400, message: `Unknown name ${unknown}` } }, { status: 400 });
  const count = Math.min(total, Number(url.searchParams.get("limit") ?? 100_000));
  return Response.json({
    totalMatchedRows: String(total),
    headers: [{ name: "PAGE_URL", type: "DIMENSION" }, { name: "CLICKS", type: "METRIC_TALLY" }],
    rows: Array.from({ length: count }, (_, i) => ({ cells: [{ value: `example.com/räksmörgås/"${i}"` }, { value: "1" }] })),
    totals: { cells: [{}, { value: String(total) }] },
  });
};
