# Security Policy for Snowball

The Snowball team takes the security of our application, server infrastructure, and users' data seriously. As an offline-first productivity and habit-tracking application built across Web (PWA), Desktop (Tauri/Rust), Android (Capacitor), and Serverless Cloud (Express/Supabase), our security model prioritizes local data ownership, strict transport security, and defense-in-depth isolation.

## Supported Versions

We actively maintain and provide security updates for the following versions of Snowball:

| Version  | Supported | Status                                     |
| -------- | --------- | ------------------------------------------ |
| >= 8.5.x | ✅        | Actively supported with hotfixes & patches |
| < 8.5.0  | ❌        | End of Life                                |

*Note: Since Snowball relies on system native WebViews (via Tauri on desktop and Capacitor on Android), we strongly recommend users keep their host operating systems updated to receive the latest WebView and runtime security patches.*

## Security Architecture & Invariants

Snowball enforces strict security invariants across both frontend clients and backend APIs:

1. **Authentication & Token Isolation**:

   - Web sessions use `HttpOnly` cookies (`Secure; SameSite=None` in production, `SameSite=Lax` in local development).
   - Native desktop (Tauri) and mobile (Android) clients isolate Bearer tokens in IndexedDB (`SnowballDB`) and in-memory stores; `localStorage` stores only the boolean `snowball_session_active` flag (no raw JWTs or user profile PII).
   - Token revocation is backed by a persistent Supabase `token_blacklist` table (including per-user revocation sentinels on account deletion).
2. **Cross-Site Request Forgery (CSRF) Protection**:

   - State-changing API endpoints (`POST`, `PUT`, `DELETE`, `PATCH`) require custom request header validation (`X-Requested-With: XMLHttpRequest`), except the three unauthenticated public auth endpoints (`/api/auth/login`, `/api/auth/register`, `/api/auth/forgot-password`).
3. **Database & Row-Level Security (RLS)**:

   - User-scoped queries on RLS-enabled tables (tasks, habits, notes, calendar) pass authenticated user JWTs via `req.anonDb` to enforce Supabase Row Level Security policies.
   - Administrative and backend-only operations use the service-role client exclusively on the server with explicit `req.user.id` scoping and never expose service keys to frontend clients.
4. **Cross-Site Scripting (XSS) & Code Execution Protections**:

   - Dynamic user content and rich-text note previews are sanitized using `DOMPurify` before DOM injection.
   - Expression evaluation in the calculator uses a hand-written recursive descent parser (`evaluateExpression`), with no `eval` or `new Function()`.
5. **Desktop & Mobile Sandbox Guarantees**:

   - Desktop builds (Tauri v2) configure plugin permissions, dialog/filesystem capabilities, and `http:allow-fetch` origin allowlists in `frontend/src-tauri/capabilities/default.json` and `desktop.json`, while `frontend/src-tauri/tauri.conf.json` configures windowing and signed updater endpoints.

## Reporting a Vulnerability

If you discover a security vulnerability or potential exploit within Snowball, please **do not open a public GitHub issue**. We ask that you practice responsible, coordinated disclosure.

### Preferred Reporting Channels:

1. **GitHub Private Vulnerability Reporting (Recommended)**:

   - Navigate to the repository's **Security** tab -> **Advisories** -> **Report a vulnerability**.
2. **Security Contact Email**:

   - Email me directly at: **Swarg1408@gmail.com**
   - Please include `[SECURITY] Vulnerability Report` in the subject line.

### What to include in your report:

To help us triage and resolve the issue quickly, please include:

- **Type of issue:** (e.g., Auth bypass, RLS policy gap, XSS, CSRF, IPC escape, dependency advisory).
- **Affected Component:** Specific route, file, or platform (Web, Desktop, Android, Backend).
- **Reproduction Steps:** Step-by-step instructions or scripts to reproduce the behavior.
- **Impact Assessment:** Severity and what an attacker could achieve.
- **Proof of Concept (PoC):** Minimal reproduction payload or screenshots.

### Response Timeline

* **Acknowledgment:** We will acknowledge receipt of your report within **48 hours**.
* **Triage & Assessment:** We will verify and assess the vulnerability within **7 business days**.
* **Remediation & Patch:** We will prepare, test, and deploy a security hotfix in an expedited release cycle.

## Coordinated Disclosure

Once a vulnerability is validated and patched:

- We will release an updated version and publish a GitHub Security Advisory detailing the fix.
- We will gladly credit you for the responsible disclosure in our release notes and advisory (unless you prefer anonymity).

---

*Thank you for helping keep Snowball and its community safe!*
