const API_ROOT = "https://adsense.googleapis.com/v2";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
// For a whole tool call, which can take several requests. Below the MCP SDK client's default of
// 60 seconds, so the caller sees this error and not its own timeout.
const CALL_TIMEOUT_MS = 45_000;

export type FetchLike = typeof fetch;

export interface AdSenseConfig {
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  account?: string;
}

interface PageParams {
  pageSize?: number;
  pageToken?: string;
}

interface AccountPageParams extends PageParams {
  account?: string;
}

export function configFromEnv(env = process.env): AdSenseConfig {
  return {
    accessToken: env.ADSENSE_ACCESS_TOKEN,
    clientId: env.ADSENSE_CLIENT_ID,
    clientSecret: env.ADSENSE_CLIENT_SECRET,
    refreshToken: env.ADSENSE_REFRESH_TOKEN,
    account: env.ADSENSE_ACCOUNT,
  };
}

// The AdSense Management API v2 represents startDate/endDate as a nested Date
// message ({ year, month, day }), not a primitive. Its GET reports:generate
// endpoint uses Google's standard HTTP/JSON transcoding for nested fields:
// dotted query parameter names (startDate.year, startDate.month, startDate.day).
// Passing a flat "startDate=YYYY-MM-DD" query parameter fails with
// "'startDate' is a message type. Parameters can only be bound to primitive types."
const DATE_FIELD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseDateField(key: string, value: string): { year: number; month: number; day: number } {
  if (!DATE_FIELD_PATTERN.test(value)) {
    throw new Error(`${key} must be a YYYY-MM-DD date, got "${value}".`);
  }
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

// Recursively appends a value to the query string, expanding plain objects into
// dotted nested-field parameter names and arrays into repeated parameters — the
// serialization Google's REST APIs expect for message-typed report fields.
function appendParam(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) appendParam(params, key, item);
    return;
  }
  if (typeof value === "object") {
    for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
      appendParam(params, `${key}.${subKey}`, subValue);
    }
    return;
  }
  params.append(key, String(value));
}

function withQuery(path: string, input: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) appendParam(params, key, value);
  const query = params.toString();
  return `${path}${query ? `?${query}` : ""}`;
}

function withReportQuery(path: string, input: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if ((key === "startDate" || key === "endDate") && typeof value === "string") {
      appendParam(params, key, parseDateField(key, value));
      continue;
    }
    appendParam(params, key, value);
  }
  const query = params.toString();
  return `${path}${query ? `?${query}` : ""}`;
}

interface Reply {
  ok: boolean;
  status: number;
  body: string;
}

function parseJson(body: string): any {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

// Google's JSON errors are short and useful, so they stay whole. Anything else, such as a
// proxy's HTML page, is cut down to the start of its text.
function summarizeBody(body: string): string {
  if (parseJson(body) !== undefined) return body;
  const text = body
    .slice(0, 20_000)
    .replace(/<(style|script)\b.*?(?:<\/\1>|$)/gis, " ")
    .replace(/<[^<>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "(no readable text in the response)";
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

export class AdSenseClient {
  private token?: string;
  private tokenExpiresAt = 0;
  constructor(
    private readonly config: AdSenseConfig,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly timeoutMs = CALL_TIMEOUT_MS,
  ) {
    this.token = config.accessToken;
    if (this.token) this.tokenExpiresAt = Infinity; // caller-supplied token: no refresh_token to renew it with
  }

  async listAccounts(input: PageParams = {}) {
    return this.request(withQuery("/accounts", input));
  }

  async getAccount(account: string) {
    return this.request(`/${account}`);
  }

  async listPayments(account?: string) {
    return this.requestForAccount(account, (resolvedAccount) => `/${resolvedAccount}/payments`);
  }

  async listChildAccounts(input: AccountPageParams = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}:listChildAccounts`, params));
  }

  async getAdBlockingRecoveryTag(account?: string) {
    return this.requestForAccount(account, (resolvedAccount) => `/${resolvedAccount}/adBlockingRecoveryTag`);
  }

  async listAlerts(input: { account?: string; languageCode?: string } = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}/alerts`, params));
  }

  async listPolicyIssues(input: AccountPageParams = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}/policyIssues`, params));
  }

  async getPolicyIssue(name: string) {
    return this.request(`/${name}`);
  }

  async listSites(input: AccountPageParams = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}/sites`, params));
  }

  async getSite(name: string) {
    return this.request(`/${name}`);
  }

  async listAdClients(input: AccountPageParams = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}/adclients`, params));
  }

  async getAdClient(name: string) {
    return this.request(`/${name}`);
  }

  async getAdClientAdCode(name: string) {
    return this.request(`/${name}/adcode`);
  }

  async listAdUnits(input: PageParams & { adClient: string }) {
    const { adClient, ...params } = input;
    return this.request(withQuery(`/${adClient}/adunits`, params));
  }

  async getAdUnit(name: string) {
    return this.request(`/${name}`);
  }

  async getAdUnitAdCode(name: string) {
    return this.request(`/${name}/adcode`);
  }

  async listLinkedCustomChannels(input: PageParams & { adUnit: string }) {
    const { adUnit, ...params } = input;
    return this.request(withQuery(`/${adUnit}:listLinkedCustomChannels`, params));
  }

  async listUrlChannels(input: PageParams & { adClient: string }) {
    const { adClient, ...params } = input;
    return this.request(withQuery(`/${adClient}/urlchannels`, params));
  }

  async getUrlChannel(name: string) {
    return this.request(`/${name}`);
  }

  async listCustomChannels(input: PageParams & { adClient: string }) {
    const { adClient, ...params } = input;
    return this.request(withQuery(`/${adClient}/customchannels`, params));
  }

  async getCustomChannel(name: string) {
    return this.request(`/${name}`);
  }

  async listLinkedAdUnits(input: PageParams & { customChannel: string }) {
    const { customChannel, ...params } = input;
    return this.request(withQuery(`/${customChannel}:listLinkedAdUnits`, params));
  }

  async listSavedReports(input: AccountPageParams = {}) {
    const { account, ...params } = input;
    return this.requestForAccount(account, (resolvedAccount) => withQuery(`/${resolvedAccount}/reports/saved`, params));
  }

  async getSavedReport(name: string) {
    return this.request(`/${name}/saved`);
  }

  async generateSavedReport(input: Record<string, unknown>) {
    const { name, ...params } = input;
    return this.request(withReportQuery(`/${String(name)}/saved:generate`, params));
  }

  async generateReport(input: Record<string, unknown>) {
    const { account, ...params } = input;
    return this.requestForAccount(account as string | undefined, (resolvedAccount) => withReportQuery(`/${resolvedAccount}/reports:generate`, params));
  }

  private async requestForAccount(account: string | undefined, path: (account: string) => string) {
    const deadline = this.startDeadline();
    return this.request(path(account ?? (await this.defaultAccount(deadline))), deadline);
  }

  private startDeadline(): AbortSignal {
    return AbortSignal.timeout(this.timeoutMs);
  }

  private async defaultAccount(deadline: AbortSignal): Promise<string> {
    if (this.config.account) return this.configuredAccount(this.config.account);
    const result = (await this.request("/accounts", deadline)) as { accounts?: Array<{ name?: string }> };
    const account = result.accounts?.[0]?.name;
    if (!account) throw new Error("No AdSense accounts are available. Set ADSENSE_ACCOUNT or authorize an account with the AdSense API.");
    return account;
  }

  private configuredAccount(account: string): string {
    if (/^accounts\/[^/]+$/.test(account)) return account;
    // AdSense shows the bare publisher ID, so accept it as it is copied from there.
    if (/^pub-\d+$/.test(account)) return `accounts/${account}`;
    // The value is not repeated: a token pasted into the wrong setting would end up in the conversation.
    throw new Error("ADSENSE_ACCOUNT must look like accounts/pub-1234567890123456.");
  }

  private async request(path: string, deadline = this.startDeadline()) {
    const url = `${API_ROOT}${path}`;
    let reply = await this.send(url, { headers: { Authorization: `Bearer ${await this.getToken(deadline)}` } }, deadline);
    if (reply.status === 401 && this.canRefresh()) {
      // access token expired mid-lifetime (or was revoked) — refresh once and retry
      this.token = undefined;
      reply = await this.send(url, { headers: { Authorization: `Bearer ${await this.getToken(deadline)}` } }, deadline);
    }
    if (!reply.ok) throw new Error(`AdSense API request failed (${reply.status}): ${this.describeBody(reply)}`);
    const result = parseJson(reply.body);
    if (result === undefined) throw new Error(`AdSense API returned a response that is not JSON (${reply.status}): ${this.describeBody(reply)}`);
    return result;
  }

  // Reads the whole body here so that the timeout and the network errors cover it too.
  private async send(url: string, init: RequestInit, deadline: AbortSignal): Promise<Reply> {
    const host = new URL(url).host;
    try {
      const response = await this.fetchImpl(url, { ...init, signal: deadline });
      return { ok: response.ok, status: response.status, body: await response.text() };
    } catch (error) {
      const { name, cause } = error as Error & { cause?: Error & { code?: string; errors?: Error[] } };
      if (name === "TimeoutError") throw new Error(`${host} did not answer within ${this.timeoutMs / 1000} seconds. Try again. If this was a report, ask for fewer rows or a shorter period.`);
      // Without a cause nothing was sent. Node's own message is left out because it quotes the rejected header, token included.
      if (!cause) throw new Error(`Could not send the request to ${host}. Check that the access token has no line breaks or other invalid characters.`);
      const reason = [cause.code, cause.message || cause.errors?.[0]?.message].filter(Boolean).join(": ");
      throw new Error(`Could not reach ${host} (${this.redact(reason)}). Check the network connection, DNS and proxy settings.`);
    }
  }

  private describeBody(reply: Reply): string {
    return summarizeBody(this.redact(reply.body));
  }

  // Errors end up in the conversation, so text from outside must not carry a credential back into it.
  private redact(text: string): string {
    const { accessToken, clientSecret, refreshToken } = this.config;
    for (const value of [accessToken, clientSecret, refreshToken, this.token]) {
      const secret = value?.trim();
      if (!secret) continue;
      text = text.replaceAll(encodeURIComponent(secret), "[redacted]");
      // Google's refresh tokens contain slashes, which JSON, HTML and URLs can each write in another way.
      for (const slash of ["/", "\\/", "%2F", "%2f", "&#47;", "&#x2F;", "&#x2f;"]) text = text.replaceAll(secret.replaceAll("/", slash), "[redacted]");
    }
    return text.replace(/\/\/[^/\s@]+@/g, "//[redacted]@");
  }

  private canRefresh(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret && this.config.refreshToken);
  }

  private async getToken(deadline: AbortSignal): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt) return this.token;
    const { clientId, clientSecret, refreshToken } = this.config;
    if (!clientId || !clientSecret || !refreshToken) {
      if (this.token) return this.token; // expired caller-supplied token and nothing to refresh it with — let the API 401
      throw new Error("Configure ADSENSE_ACCESS_TOKEN or ADSENSE_CLIENT_ID, ADSENSE_CLIENT_SECRET, and ADSENSE_REFRESH_TOKEN.");
    }
    const reply = await this.send(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    }, deadline);
    const result = parseJson(reply.body) as { access_token?: string; expires_in?: number; error?: string } | undefined;
    if (!reply.ok) {
      const advice = result?.error === "invalid_grant"
        ? " The refresh token has expired, was revoked, or belongs to another OAuth client. Get a new one as described in the README (https://github.com/SirMacke/adsense-mcp#readme) and update ADSENSE_REFRESH_TOKEN. While an External consent screen is in Testing, refresh tokens expire after seven days."
        : "";
      throw new Error(`OAuth token refresh failed (${reply.status}): ${this.describeBody(reply)}${advice}`);
    }
    if (!result?.access_token) throw new Error("OAuth token response did not contain access_token.");
    this.token = result.access_token;
    // refresh 60s early so a near-expiry token never gets used for a real request
    this.tokenExpiresAt = Date.now() + Math.max((result.expires_in ?? 3600) - 60, 0) * 1000;
    return this.token;
  }
}
