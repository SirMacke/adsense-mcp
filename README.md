# AdSense MCP

An MCP server providing read-only access to the [AdSense Management API v2](https://developers.google.com/adsense/management/reference/rest/v2/): accounts, payments, alerts, policy issues, sites, inventory, ad code, and saved or ad-hoc reports.

The server uses the read-only `https://www.googleapis.com/auth/adsense.readonly` OAuth scope. It does not write to an AdSense account.

## Install

Requires Node.js 22 or newer.

Run it from an MCP client with `npx -y @sirmacke/adsense-mcp`. Configure either `ADSENSE_ACCESS_TOKEN`, or all three of `ADSENSE_CLIENT_ID`, `ADSENSE_CLIENT_SECRET`, and `ADSENSE_REFRESH_TOKEN`.

## Security

OAuth access tokens, refresh tokens, and client secrets are credentials. Keep them out of this repository, issue trackers, shell history, and MCP configuration that is shared with others. If one is exposed, revoke it in Google Cloud immediately; see [SECURITY.md](SECURITY.md).

## Setup

1. In a Google Cloud project, enable **AdSense Management API**.
2. Choose who may use the project's OAuth app, on its [Audience page](https://console.developers.google.com/auth/audience):
   - **Personal**, when the Google Account that sets up the project is also the one that reads AdSense. Google offers this only for a project whose OAuth app is not configured yet.
   - **External** otherwise. Select **Publish app** afterwards: while the app is in Testing, refresh tokens expire after seven days. Google may show an "unverified app" screen when you authorize.

   See [Google's help on the audience setting](https://support.google.com/cloud/answer/15549945).
3. Create an OAuth client of the type Desktop app, and download its JSON file.
4. Obtain a refresh token granted the `https://www.googleapis.com/auth/adsense.readonly` scope, for example with the command below. Keep it secret.
5. Set either `ADSENSE_ACCESS_TOKEN` or the OAuth client ID, secret, and refresh token as environment variables in your MCP client's configuration. `.env.example` lists all the names. The server does not read a `.env` file.
6. Only when running from a source checkout, install and build:

```sh
npm install
npm run build
```

### One-time OAuth authorization (without gcloud)

Set the path of the downloaded OAuth **Desktop** client JSON and the path where the token file should be saved, in an existing private folder. Then run the command.

macOS or Linux:

```sh
export ADSENSE_OAUTH_CLIENT_FILE="$HOME/secure/adsense-client.json"
export ADSENSE_TOKEN_FILE="$HOME/secure/adsense-oauth.json"
npx -y -p "@sirmacke/adsense-mcp" adsense-mcp-authorize
```

Windows PowerShell:

```powershell
$env:ADSENSE_OAUTH_CLIENT_FILE = "C:\secure\adsense-client.json"
$env:ADSENSE_TOKEN_FILE = "C:\secure\adsense-oauth.json"
npx -y -p "@sirmacke/adsense-mcp" adsense-mcp-authorize
```

In a source checkout, `npm run authorize` does the same.

The command prints a link to the Google consent screen, and on Windows also opens it. Open the link on the same computer, because Google sends the answer to a localhost callback. The client ID, client secret, and refresh token are saved only in the token file. On macOS and Linux only your user can read that file; on Windows its privacy depends on the folder. Copy those values to the `ADSENSE_CLIENT_ID`, `ADSENSE_CLIENT_SECRET`, and `ADSENSE_REFRESH_TOKEN` fields of the MCP configuration.

## Claude Desktop

Add this to the MCP configuration, with the values from the token file:

```json
{
  "mcpServers": {
    "adsense": {
      "command": "npx",
      "args": ["-y", "@sirmacke/adsense-mcp"],
      "env": {
        "ADSENSE_CLIENT_ID": "...",
        "ADSENSE_CLIENT_SECRET": "...",
        "ADSENSE_REFRESH_TOKEN": "..."
      }
    }
  }
}
```

From a source checkout, use `"command": "node"` and `"args": ["/absolute/path/to/adsense-mcp/dist/index.js"]`. You can also build an extension there with `npm run package`, and install `build/adsense-mcp.mcpb` from Settings → Extensions → Advanced settings → Install extension. It securely prompts for the OAuth values.

## Codex

Add the equivalent server definition to your Codex MCP configuration, using the same command, arguments, and environment variables. The server uses the standard MCP stdio transport and works in both clients.

## Tools

### Accounts and account status

- `adsense_list_accounts`
- `adsense_get_account`
- `adsense_list_child_accounts`
- `adsense_list_payments`
- `adsense_list_alerts`
- `adsense_get_ad_blocking_recovery_tag`
- `adsense_list_policy_issues`
- `adsense_get_policy_issue`
- `adsense_list_sites`
- `adsense_get_site`

### Inventory

- `adsense_list_ad_clients`
- `adsense_get_ad_client`
- `adsense_get_ad_client_ad_code`
- `adsense_list_ad_units`
- `adsense_get_ad_unit`
- `adsense_get_ad_unit_ad_code`
- `adsense_list_linked_custom_channels`
- `adsense_list_url_channels`
- `adsense_get_url_channel`
- `adsense_list_custom_channels`
- `adsense_get_custom_channel`
- `adsense_list_linked_ad_units`

### Reports

- `adsense_list_saved_reports`
- `adsense_get_saved_report`
- `adsense_generate_saved_report`
- `adsense_generate_report`

Account-level tools discover the configured or first accessible account when `account` is omitted. Paginated list tools accept `pageSize` and `pageToken`; pass a returned `nextPageToken` to continue. Resource-specific tools accept the canonical names returned by their corresponding list tools.

`adsense_list_payments` returns paid and unpaid earnings, including the formatted amount and, for paid earnings, the credited date. The AdSense API does not expose bank or payment-method details.

Example report request: `metrics: ["ESTIMATED_EARNINGS", "PAGE_VIEWS", "CLICKS"]`, `dimensions: ["DATE", "COUNTRY_NAME"]`, `dateRange: "LAST_7_DAYS"`, `orderBy: ["-ESTIMATED_EARNINGS"]`.

The server returns structured JSON. The API's duplicate CSV report methods are intentionally omitted because agents can transform the structured response when CSV is needed.

## Verify

```sh
npm test
npm run build
```

Live verification also requires the OAuth values above and an AdSense account. Every exposed endpoint accepts the AdSense read-only OAuth scope.

## Releasing

Releases are published to both npm and the official MCP Registry. The registry stores discovery metadata from `server.json`; the installable server itself is distributed through npm.

1. Update the version consistently in `package.json`, `package-lock.json`, `server.json` (including its npm package entry), `mcpb/manifest.json`, and the MCP server version in `src/index.ts`.
2. Run `npm test` and `npm pack --dry-run` to verify the build and published package contents. `npm test` first runs `npm run check:version`, which fails if any of the locations in step 1 disagree with `package.json`.
3. Commit and push the release to GitHub.
4. Publish the public scoped package with `npm publish --access public`.
5. Authenticate when necessary with `mcp-publisher login github`, then run `mcp-publisher publish` to publish the matching `server.json` version.

Publish npm before the MCP Registry because registry validation requires the referenced public package version to exist. Published versions are immutable, so corrections require a new version.

## License

[MIT](LICENSE)
