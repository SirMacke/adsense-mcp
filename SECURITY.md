# Security policy

Do not open a public issue for a suspected vulnerability or for exposed OAuth
credentials. Instead, contact the repository owner privately through GitHub.

## If you expose a credential

Act before reporting it. Removing a credential from a commit does not make it
safe. The token file saved by the one-time authorization holds both a refresh
token and the client secret, so if that file leaks, do both of the following.

### An access token or refresh token

Remove the app's access in the Google Account that authorized it, not in Google
Cloud:

1. Open <https://myaccount.google.com/linkedapps> and select **Access to your
   Google Account**.
2. Select the app, then **See details**, **Remove access**, and **Confirm**.
3. Authorize again to get a new refresh token, and update your MCP
   configuration.

Google then invalidates the tokens issued to every OAuth client in the same
Google Cloud project, so other tools that use the project may also need to
authorize again. It can take some time before this has full effect.
See [Google's help on third-party access](https://support.google.com/accounts/answer/13533235)
and [token revocation](https://developers.google.com/identity/protocols/oauth2/native-app#tokenrevoke).

### A client secret

Replace it in Google Cloud, in the project that owns the OAuth client:

1. Open the [Clients page](https://console.developers.google.com/auth/clients),
   select the client, and select **Add Secret**. Google allows two secrets, so
   with two you must disable and delete one first.
2. Put the new secret in your MCP configuration and check that it works. Also
   replace it in the downloaded client JSON file, or the next one-time
   authorization fails.
3. Select **Disable** next to the old secret, then delete it. The old secret
   keeps working until you disable it.

Do not rely on a new secret to stop a leaked token; remove the app's access as
described above. See [Google's help on rotating client secrets](https://support.google.com/cloud/answer/15549257).
