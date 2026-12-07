# Supabase Auth Provider Setup

Snowball uses Supabase Auth as the Google/GitHub OAuth broker. Snowball still
owns usernames, password login, integer `users.id` values, its HS256 session
cookies, and user data. Supabase Auth verifies provider identities; Snowball
maps each provider's stable ID into `auth_identities` and issues its existing
session. Supabase provider access/refresh tokens are not retained.

## Free plan

Supabase Free includes social OAuth and up to 50,000 monthly active users.
Free projects may pause after one week of inactivity. See
[Supabase pricing](https://supabase.com/pricing).

## Required migration

Run `backend/auth_identities_migration.sql` in the Supabase SQL editor before
deploying. It adds `users.password_enabled`, provider identity/state/result and
audit tables, and service-role-only functions. It preserves all existing user
IDs, data, and Google Calendar token records.

## Supabase dashboard

In **Authentication → URL Configuration**:

- Set the Site URL to the Snowball frontend URL.
- Add the allowed redirect URLs:
  - `http://localhost:3000/api/auth/providers/google/callback*`
  - `http://localhost:3000/api/auth/providers/github/callback*`
  - `https://<backend-host>/api/auth/providers/google/callback*`
  - `https://<backend-host>/api/auth/providers/github/callback*`

In **Authentication → Providers**, enable Google and GitHub. Enter each
provider's OAuth client ID and client secret in the Supabase dashboard. Snowball
does not need provider secrets in frontend or backend environment variables.
Use GitHub scopes `read:user user:email`; do not grant repository or
organization permissions. Google sign-in uses identity/profile scopes only;
do not add Calendar scopes.

Supabase shows a provider callback URL, normally
`https://<project-ref>.supabase.co/auth/v1/callback`. Register that URL with the
provider console. Supabase then redirects to Snowball's callback, which is
separately allow-listed above.

## Google Cloud Console

Create or reuse a Google OAuth 2.0 Web client. Register the **Supabase provider
callback shown in the dashboard**, not Snowball's callback, as the authorized
redirect URI. Configure the consent screen for:

- `openid`
- `email`
- `profile`

If reusing the existing Calendar OAuth client, keep its current
`/api/calendar/google/callback` redirect registered too. Google Sign-In and
Calendar remain distinct: Sign-In does not request Calendar permission, alter
`google_calendar_tokens`, or force Calendar reconnection. The existing
Calendar integration still uses its existing backend credentials and flow.

## Native Android Google sign-in

Android uses the Credential Manager account picker through
`@capawesome/capacitor-google-sign-in`, rather than loading Google OAuth inside
the WebView. The plugin returns an ID token to
`POST /api/auth/providers/google/native`; the backend verifies its signature,
audience, expiry, nonce, and verified email, then maps Google's stable subject
to the existing `auth_identities` record and issues the normal Snowball session.

Configure all of the following in the same Google Cloud project:

1. **Web OAuth client** — reuse the Supabase Google provider web client when
   possible. Its public client ID is not a secret:
   - set it as `VITE_GOOGLE_WEB_CLIENT_ID` when building the frontend;
   - set it as `GOOGLE_SIGN_IN_WEB_CLIENT_IDS` on the backend (comma-separate
     additional accepted web client IDs if needed).
2. **Android OAuth client for every signing key** — package name
   `com.howwid.snowball` plus the SHA-1 fingerprint for each key that produces
   installs users will run:
   - the local debug key, for development builds;
   - the release upload key, for direct release APK/AAB testing;
   - the Play App Signing SHA-1 from Play Console, when Play App Signing is on.
   Missing any one of these causes Credential Manager provider-configuration
   errors for builds signed with that key.
3. **OAuth consent screen** — while the app is in Testing, add every test Google
   account under Audience → Test users.

No client secret, `google-services.json`, or Google API access token is needed
for authentication-only native sign-in, and no Calendar scopes are requested.
If `VITE_GOOGLE_WEB_CLIENT_ID` is absent, Android keeps using the existing
Supabase browser redirect flow. The same browser flow is used as a fallback
when Credential Manager rejects the selected account (for example, an account
that is not a consent-screen test user), reports no credential, or reports a
provider configuration error; a genuine user cancellation does not fall back.
The native endpoint returns `503` until a backend audience is configured, in
which case Android also falls back to the browser flow.

## GitHub OAuth App

Create an OAuth App and register the **Supabase provider callback shown in the
dashboard** as its callback URL. Use only `read:user user:email`. Snowball does
not request repository or organization access.

## Backend environment

Set the existing `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY`. Set `FRONTEND_URL` to the public web origin for
default post-auth redirects and CORS (local development defaults to
`http://localhost:5173`). Set `BACKEND_URL` to the stable public backend
origin in production (for example `https://api.example.com`; on Vercel,
`VERCEL_PROJECT_PRODUCTION_URL` is used as a fallback if `BACKEND_URL` is unset,
and local development defaults to `http://localhost:3000`). For native Android
Google Sign-In verification, set `GOOGLE_SIGN_IN_WEB_CLIENT_IDS` (with
`GOOGLE_WEB_CLIENT_ID` accepted as a singular fallback). Keep `JWT_SECRET` as
required by Snowball's existing session system. No Supabase Auth service-role
secret or provider secret is exposed to the frontend.

## Flow and endpoints

- `GET /api/auth/providers/:provider/start` — begin provider login
- `GET /api/auth/providers/:provider/callback` — receive Supabase's one-time
  PKCE code, verify the Supabase Auth user, and redirect with a short-lived
  one-time `auth_code`
- `POST /api/auth/providers/exchange` — exchange the one-time `auth_code` from
  the browser callback redirect for a Snowball JWT, `isNewUser`, and user payload
- `POST /api/auth/providers/google/native` — verify an Android Credential
  Manager Google ID token and issue a Snowball session
- `GET /api/auth/providers/:provider/link` — begin authenticated linking
- `GET /api/auth/providers/identities` — list linked methods
- `DELETE /api/auth/providers/:provider` — unlink a provider
- `POST /api/auth/providers/password` — set/change Snowball password login
- `DELETE /api/auth/providers/password` — remove it after confirmation

Snowball keeps its own expiring, one-time OAuth state and PKCE verifier, then
exchanges Supabase's authorization code server-side. The Supabase access token
is used only to fetch the verified user and is discarded. Email matches never
merge Snowball accounts: an identity not already linked to a Snowball user is
blocked if its verified email belongs to another account.

Provider linking/unlinking and password-method changes require a Snowball
session issued within the last ten minutes. Users cannot remove their last
working login method. Provider link results are protected by database
uniqueness and atomic removal functions.

## Verification limits

Automated helper tests do not validate project dashboard settings, real
provider-console callback exchange, production cookies, or real Calendar sync.
After configuring providers, test new login, existing-account linking,
email-collision rejection, unlink safeguards, and Calendar sync before rollout.
