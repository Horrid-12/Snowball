# Multi-Provider Authentication: Architecture and Plan

> [!NOTE]
> **Historical design snapshot:** This document captures the initial implementation plan before Supabase Auth PKCE, `auth_oauth_results` / `POST /api/auth/providers/exchange`, and native Android Google Credential Manager (`POST /api/auth/providers/google/native`) were finalized. See [docs/multi-provider-auth.md](./multi-provider-auth.md) for the current setup and active endpoints.

## Existing architecture

- `public.users.id` is an integer primary key referenced by user-owned tables.
- Username/password registration and login live in `backend/routes/auth.js`.
- Passwords are bcrypt hashes in `users.password`.
- Sessions are Snowball-issued HS256 JWTs. The backend sets `snowball_token` as an
  HttpOnly cookie; web requests use that cookie and Tauri/Capacitor requests may
  also use an in-memory Bearer token persisted in IndexedDB.
- `backend/middleware/auth.js` verifies JWTs, checks the Supabase-backed token
  blacklist, and attaches the user-scoped Supabase client.
- `frontend/src/components/AuthModal.jsx` owns the existing login/registration
  form. `frontend/src/components/SettingsModal.jsx` owns account settings.
- Google Calendar is independent account data in
  `google_calendar_tokens`, keyed by Snowball `user_id`. Its callback stores
  Calendar access/refresh tokens and requests Calendar scopes. It must not be
  reused for sign-in.
- Calendar currently uses `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` and a
  Calendar-specific callback. Sign-in will use a separate callback URI and
  identity-only scopes, while leaving Calendar token rows untouched.
- Supabase migrations are applied manually and use service-role operations for
  backend account management. Existing RLS policies identify users from the
  Snowball JWT `id` claim.

## Design

Add:

1. `auth_identities`, keyed uniquely by `(provider, provider_user_id)`, with
   foreign-key ownership by `users.id`.
2. `auth_oauth_states`, containing short-lived one-time state records, intent
   (`login` or `link`), optional Snowball user, PKCE verifier, and nonce.
3. `auth_audit_events` for provider-link, unlink, collision, and callback
   outcomes without secrets.
4. `users.password_enabled`, defaulting to `true` for existing accounts.
   OAuth-only accounts receive a random unusable bcrypt value with this flag
   set to `false`; linking never disables password login.

Supabase Auth brokers Google and GitHub OAuth using PKCE. Snowball stores
one-time state/verifier records, exchanges Supabase's one-time code server-side,
validates the Supabase Auth user, and extracts the provider's stable identity
ID. Google identity scope is `openid email profile`; GitHub uses
`read:user user:email`. Supabase and provider tokens are discarded after
identity verification.

Login resolves only by provider identity. Email matches never merge accounts.
If a new provider identity's email belongs to another Snowball account, the
flow stops with an explicit conflict. Linking requires a recent Snowball
session, checks identity ownership, and relies on database uniqueness for
atomic collision prevention. Unlinking locks the account and refuses to remove
the last working login method.

## Implementation sequence

1. Add the Supabase migration and provider/security helpers.
2. Add backend Supabase Auth PKCE start/callback, identity/status, password
   setup/removal, and unlink endpoints while preserving existing password
   routes and Snowball session issuance.
3. Add login/registration provider buttons and callback handling.
4. Add Security & Login settings UI with connected identities and safe actions.
5. Add focused backend helper tests and frontend/provider-flow tests where the
   repository's existing test setup permits, plus environment/setup docs.
6. Run syntax/lint/build/test validation and document real-provider testing
   requirements separately from mocked/unit coverage.

## Deliberate non-goals

- No automatic account merge by email.
- No Calendar token migration, Calendar scope expansion, or forced Calendar
  reconnect.
- No provider access-token persistence.
- No replacement of the existing password/session system.
