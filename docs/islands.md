# Islands (Android)

Snowball has one Island feature with multiple platform integrations, not three
separate features. The vivo/iQOO OriginOS implementation is the source of truth
for session state, timers, interactions and lifecycle; Samsung Now Bar, OnePlus
Live Alerts and stock Android consume the same sessions through Android 16 Live
Updates. Unsupported devices get the standard ongoing notification.

## Architecture

| File | Responsibility |
| --- | --- |
| `frontend/android/.../IslandSession.kt` | Shared `LiveSession` model (timer math, pause/resume, progress) and `IslandSessionStore` (per-session keys, notification ids, lock). |
| `frontend/android/.../IslandTickerService.kt` | Shared foreground service. Ticks every active session once per second while the app is backgrounded or the screen is locked. |
| `frontend/android/.../IslandActionReceiver.kt` | Shared notification actions (pause/resume/stop) and Live Update dismissal. |
| `frontend/android/.../IslandNotifier.kt` | Builds the one `NotificationCompat` notification (title, status, clock, progress, chronometer, actions) and delegates decoration to the adapter. |
| `frontend/android/.../IslandPlatform.kt` | Capability detection, the `IslandPlatformAdapter` seam, platform adapters, standard fallback, and the vivo `superx` extras. |
| `frontend/android/.../IslandActivityPlugin.kt` | Capacitor bridge only: JS payloads, permission results, capability reporting, notification action forwarding. |
| `frontend/src/services/IslandActivityService.js` | JS seam: descriptor normalization, dedupe/throttle, per-key generations, preview mirror, `getCapabilities()`. |

Platform-specific code only decides how a finished notification is surfaced. No
platform re-implements timers, pause/resume, session completion, progress, or
notification actions.

## Capability detection

`IslandPlatforms.detect(sdkInt, manufacturer, canPromote)` is pure and unit
tested. `IslandPlatforms.capabilities(context)` supplies the runtime values:

- `canPromote` = `NotificationManager.canPostPromotedNotifications()` on API 36+.
  It reflects the user's Live Updates setting for the app, so a device that
  supports the API but has the feature disabled is reported as `standard`.
- vivo/iQOO (`Build.MANUFACTURER` = `vivo` or `iqoo`) always uses the OriginOS
  extras path and does not request Live Update promotion.
- Samsung + API 36 + promotion allowed -> `samsung` (Now Bar).
- OnePlus + API 36 + promotion allowed -> `oneplus` (Live Alerts).
- Any other API 36+ device with promotion allowed -> `android` (stock Live Updates).
- Everything else -> `standard` (plain ongoing notification).

Detection is capability-based, not a hardcoded device allow-list. If runtime
detection cannot confirm a surface, the app falls back instead of claiming it.
`IslandActivity.getCapabilities()` exposes the result to JS:

```js
{ platform: 'vivo' | 'samsung' | 'oneplus' | 'android' | 'standard',
  originOSExtras: boolean,
  liveUpdates: boolean,
  notificationsGranted: boolean,
  sdkInt: number }
```

## Plugin contract

`IslandActivity` (Kotlin, `IslandActivityPlugin.kt`):

| Method | Input | Effect |
| --- | --- | --- |
| `startIslandActivity` | `id`, `key`, `kind`, `title`, `content` (from JS `subtitle`), `elapsedMs`, `durationMs`, `remainingMs`, `expectedEndAt`, `progress` (0–100), `state`, `screen` | Creates `LiveSession` and starts `IslandTickerService` (or publishes when paused) with `operation = 0` (`superx.operation = 0` on vivo) |
| `updateIslandActivity` | same | Updates the session's notification id (`operation = 1`) and refreshes ticker/notification |
| `endIslandActivity` | `key`, `kind` | Posts `operation = 2` (`showNotify = false`) unmount hint, cancels notification + 150 ms safety cancel, updates/stops ticker, and sweeps orphaned notifications |
| `checkPermission` | — | Returns `{ granted }` |
| `getCapabilities` | — | Returns the capability report above |

- Channel `snowball_live_activity`, IMPORTANCE_LOW, silent, no vibration.
- Per-kind notification ids: 2401 deep work, 2402 pomodoro focus, 2403 pomodoro break, 2404 active task, plus `2410+` dynamically allocated for concurrent sessions (no collisions with reminder id ranges).
- `PendingIntent` opens `MainActivity` with `snowball_island_open=true`, `snowball_target=timer`; `MainActivity.onCreate`/`onNewIntent` forward it to the plugin, which emits retained `islandOpened` to JS. `App.jsx` switches `activeTab` to `'timer'`.
- Permission requested via Capacitor alias on first post; denial is latched in JS so it does not re-prompt every tick.
- JS throttles native updates to 30 s; state changes (pause/resume/stop) post immediately. The 1 s web clock is untouched.

## vivo / iQOO OriginOS (`VivoOriginAdapter`)

### Audit findings (2026-11-30)

- Capacitor 8.2.0; `appId: com.howwid.snowball`; Android project at `frontend/android`, package `com.howwid.snowball`, minSdk 24 / targetSdk 36.
- Native code was Java only (`MainActivity`, `DynamicColorPlugin`, `DocumentSaverPlugin`). Kotlin was absent from the app module; added Kotlin Gradle plugin 2.2.10 (cached locally; 2.2.20's stdlib was unavailable offline).
- `POST_NOTIFICATIONS` was already in `AndroidManifest.xml`. `@capacitor/local-notifications` was already installed and used by `NotificationService.js` for task/habit reminders; no ongoing-notification plugin existed.
- Deep Work Timer is an **open-ended stopwatch**: active records hold only `{id, subject, startedAt}`. Elapsed is recomputed from wall clock each second. State lives in localStorage + `users.study_timer_state`; Dexie holds only the outbox. Optional target duration, pause/resume and progress were added later (see below).

### OriginOS extras (experimental)

Keys are from the Aliyun vivo Atomic Island guide (https://help.aliyun.com/en/document_detail/3030718.html) and the reverse-engineered sender in `CunnyPlayground` `originos-experimental` / its port in `cameleonnbss/originos-toolkit`. They are **not public Android APIs**. Unknown keys are ignored by other ROMs; the ordinary `NotificationCompat` content is the fallback.

- Root: `notification.superx.operation` (0 create / 1 update / 2 end), `showNotify` (`true` on create/update, `false` on end), `template = 4` (Base template), `scene=TRAIN`, `changedRecord`, `clickResp`.
- Bundles: `baseInfos` (title/content/icon + `subInfo = 4` clickable action icons), `capsule` (`state`/`content`, no icon), `infos` (empty `Bundle`), `shortInfos`, and the island bundle stored under the root key **`notification.superx.island`** (`leftTemplate=1`, `rightTemplate=6` text capsule, plus `leftInfo`/`rightInfo`). The island bundle's outer key must stay `notification.superx.island`: OriginOS reads that key (confirmed against the system Clock notification on OriginOS 7), and a notification with the extras under any other key is still tagged `VIVO_SUPERX_TAG` but never renders.
- `setSuperXInfosSceneList` is called by reflection with **Snowball's own package name**, best-effort and non-fatal. Absence is normal on stock Android; nothing depends on it.
- Documented `changeRecord` vs upstream-observed `changedRecord` differ; only the observed key is written.
- No package spoofing, no privileged/system-signature API, no hidden permission bypass.

### Live countdown and concurrency

- **Static countdown fix:** JS `setInterval` cannot be relied on while the WebView is backgrounded or the screen is locked; additionally Capacitor delivers JS numbers as `Integer` while `PluginCall.getLong()` accepts only `Long`, so remaining/progress were discarded. Both are fixed (`asLong()`, covered by `IslandNumberTest.kt`).
- **Timestamp contract:** JS sends `expectedEndAt` (absolute epoch ms), `durationMs` (target), `remainingMs` (only when paused) and `state`. Kotlin stores a `LiveSession` per kind and recomputes `remaining = expectedEndAt - System.currentTimeMillis()` on every update. Pausing snapshots `remainingMs` and stops ticking; resuming sends a fresh `expectedEndAt` and restarts the ticker.
- **Concurrent sessions:** each active session has its own key (`deepWork:<sessionId>`) and unique notification id (`2401` for the primary, `2410+` for concurrent sessions; `PendingIntent` request codes `id*10+1` / `id*10+2`). `actionIntent()` uses an explicit `Intent(context, IslandActionReceiver::class.java)` so OEM broadcast handling never drops Pause/Stop taps.
- **End path:** `notify()` with `operation = 2` (`showNotify = false`), then cancel, a 150 ms safety cancel, and `sweepOrphanedNotifications()`. All session reads, publishes, ticks and cancellations synchronize under `IslandSessionStore.lock` with a `cancelled` flag so a background ticker can never re-post after `cancel()`. On the JS side, `IslandActivityService` tracks a per-key generation counter so `end()` cancels even in-flight calls and sweeps stale native notifications after a reload.
- **Ticker:** one `IslandTickerService` (`foregroundServiceType="specialUse"`) ticks all active non-paused sessions every second aligned to each session's exact second boundary (`lastPublishedSecond` dedupes writes), promoting another running session to `startForeground` if one pauses or stops. `DeepWorkTimer` syncs every active session via `islandActivityService.syncGroup('deepWork', descriptors)`.
- **Expanded card:** `template = 4` (official Base template): single Snowball icon, `title` = `"$subject · $clock"`, `content` = status (`Deep Work · 42%` / `Paused · 42%` / `Elapsed`), `subInfo = 4` with clickable Pause/Resume (`#E5FF64` on `#221D35`) and Stop (`#FF795C` on `#2D1A18`) actions. `IslandActionReceiver` updates state and the ticker immediately even when the WebView is suspended, then forwards `pause`/`resume`/`stop` + session `id` to `DeepWorkTimer`.
- **Collapsed island:** `leftTemplate = 1` (icon + subject) and `rightTemplate = 6` (lime/coral `m:ss` clock capsule). Multiple running timers each post their own notification; OriginOS decides how they stack.
- **Android Preview island:** the dev-only Android Preview (`frontend/src/dev/AndroidEmu.*`, toggle with `Ctrl+Shift+A` or `?android=1`) mirrors all concurrent timers (`syncGroup`), showing a `+N` count badge and stacked interactive cards.

### Verification status (vivo)

Passed on 2026-11-30:

- `npm run build` (Vite) — success.
- `./gradlew :app:compileDebugKotlin :app:compileDebugJavaWithJavac --offline` — success.
- `./gradlew :app:assembleDebug --offline` — success.

**Device result (user-reported, 2026-11-30):** on a Vivo Y200e running OriginOS 6, starting a Deep Work session (`CS`) produced the Snowball live notification and the **expanded Origin Island view** was visible, showing the subject and `Session started`. This confirms the `notification.superx.*` payload was accepted by OriginOS 6 on that device — it is not merely a stock notification. Evidence: user screenshot.

**Device result (user-reported, second pass, 2026-11-30):** user reports the five re-checks working on the Y200e — elapsed refresh, no duplicate notification, tap → Timer, stop dismiss, and background/reopen. No independent logs or screenshots for these five; recorded as user report, not agent-verified.

**Device observation (user screenshots, 2026-11-30, build before redesign):** expanded island showed `CS` / `16m 05s` plus a three-icon progress timeline with blue icon backgrounds. Collapsed pill showed only `CS`. The three icons were OriginOS rendering the `notification.superx.infos.nodeIcon` (two) and `indicatorIcon` (one) keys we supplied. Countdown was static. Evidence: two user screenshots.

**Device result (user screenshots, 2026-11-30, clean redesign):** on the Vivo Y200e (OriginOS 6), both the collapsed notch pill (`[icon] CS [0:10]`) and expanded card (`[icon] CS / Elapsed [0:20]`) rendered cleanly with a single Snowball icon (no blue background, no duplicate icons, no redundant text), dark-purple capsule (`#221D35`), and Acid Lime clock (`#E5FF64`), updating at 10 s intervals.

Device checklist:

1. Start a Deep Work session — **PASS** (Y200e, expanded Origin Island view; subject `CS`, `Session started`; screenshot).
2. Elapsed updates after ~10 s, same notification id, no duplicates — **PASS** (user report).
3. Pause/resume — re-tested after target-duration support; user report.
4. Completing a session — timer stop dismisses the notification — **PASS** (user report).
5. Manually stopping — notification disappears immediately — **PASS** (user report).
6. Tapping notification — opens Timer tab — **PASS** (user report).
7. Background/reopen — notification persists; time stays synced from `startedAt` — **PASS** (user report).
8. Deny notification permission — no crash, no repeated prompt — not yet reported.
9. Collapsed island around the camera cutout — **PASS** (user report).
10. Ignore extras (stock Android/other OEM) — ordinary notification only — not yet reported.

## Samsung Now Bar (`SamsungNowBarAdapter`)

Uses Android 16 Live Updates — the only documented third-party path into Now Bar
(One UI 8). No Samsung SDK, overlay, or hidden API is used.

- Requests promotion with `NotificationCompat.Builder#setRequestPromotedOngoing(true)`.
- Keeps the notification ongoing, with `contentTitle`, no custom view, no group summary, and a non-`IMPORTANCE_MIN` channel.
- Running sessions rely on the system chronometer; paused sessions set a static short critical text (`m:ss`) for the status chip.
- The system decides whether to promote; if the user disables Live Updates the same notification is still shown as a normal ongoing notification.
- Dismissing/demoting the promoted notification stops re-promotion for that session (`LiveSession.liveUpdateDismissed`).

Samsung's own "Live Notifications for all apps" developer toggle (One UI 8 betas)
is not required on stable builds that honour the API; when the OS reports the app
cannot post promoted notifications, Snowball falls back automatically.

## OnePlus Live Alerts (`OnePlusLiveAlertsAdapter`)

Same Live Updates path as Samsung (OxygenOS 16 is based on Android 16), with the
same promotion request, chip rules, and fallback.

- The user must enable "Show Live Updates on Live Alerts" for Snowball in
  OxygenOS Settings; without it the notification remains a standard ongoing
  notification.
- OxygenOS 15 and older report API < 36 and therefore use the standard fallback.
- Promoted notifications must not be colorized, so OxygenOS keeps the card
  surface, title, and chronometer system-themed. Snowball's lime (running) and
  coral (paused) accents are applied through the notification accent color and
  a colored `ProgressStyle` segment (indeterminate for open-ended sessions).

## Stock Android and standard fallback

Stock Android 16+ gets the same promoted Live Update (`AndroidLiveUpdatesAdapter`).
Unsupported devices and older OS versions get the plain ongoing notification
(`StandardNotificationAdapter`) with chronometer, progress, and Pause/Resume +
Stop actions — identical content, just no OEM surface.

## Live Update requirements implemented

- `android.permission.POST_PROMOTED_NOTIFICATIONS` in `AndroidManifest.xml`.
- `setRequestPromotedOngoing(true)` for active sessions only.
- `setOngoing(true)`, `contentTitle`, no `RemoteViews`, no colorized/group-summary notification, channel importance `LOW`.
- Status chip text only for paused clocks (static). Running clocks use the chronometer so the chip keeps counting; text longer than 7 characters is left to the system.
- `ProgressStyle` with a single colored segment: determinate for targeted sessions, indeterminate for open-ended sessions. The segment uses the running lime or paused coral accent; the card is deliberately not colorized, which would lose promotion.
- `setDeleteIntent` records dismissal so a demoted update is not re-promoted.

## JS descriptor contract

`IslandActivityService.sync()` / `syncGroup()` is the single JS seam to the native
plugin. Features pass a normalized descriptor; the plugin stays feature-agnostic.

```
{
  id,           // stable session identity; dedupe key
  kind,         // deepWork | pomodoroFocus | pomodoroBreak | activeTask
  title,        // primary line (today: subject)
  subtitle,     // secondary line
  elapsedMs,
  durationMs,   // null = open-ended
  remainingMs,  // derived when durationMs is set
  expectedEndAt,// absolute epoch ms for the native countdown
  progress,     // 0..100; omitted when open-ended
  state,        // running | paused | completed
  screen        // timer | pomodoro | tasks
}
```

Mapping:

| Descriptor event | Native call |
| --- | --- |
| new `id`, running | `startIslandActivity` (operation 0) |
| same `id`, running | `updateIslandActivity` (operation 1), throttled 30 s |
| paused | immediate update (1), state reflected in subtitle |
| completed / stopped | `endIslandActivity` (operation 2) + cancel |

Rules:

- One owner per session kind. `DeepWorkTimer` is the only owner today; Pomodoro and active tasks must not post to the same notification id concurrently.
- Dedupe by `id`, not title: Pomodoro cycles repeat the same title.
- No per-second native writes from JS. Elapsed comes from wall clock and is recomputed on resume; the native ticker drives notification updates.
- `EXTRA_SCREEN` is forwarded by `MainActivity` to the JS `islandOpened` event; `App.jsx` currently maps every screen to the Timer tab because no Pomodoro/task tab exists.

## Testing

Unit tests (`frontend/android`):

```
./gradlew :app:testDebugUnitTest
```

- `IslandNumberTest` — JSON number conversion, timer math, tick alignment, ids.
- `IslandPlatformTest` — detection matrix (vivo, Samsung with/without promotion, OnePlus 16/15, stock 16, older devices), adapter selection, chip rules.

Manual checks still required on physical devices (compile success is not
compatibility proof):

1. Start a Deep Work session; confirm the ongoing notification appears.
2. Confirm the clock counts (timed countdown and open-ended elapsed).
3. Pause/resume from the notification; confirm the clock freezes and resumes.
4. Stop from the notification; confirm the notification disappears.
5. Background the app and lock the screen; confirm the clock keeps updating.
6. Reopen the app; confirm the notification is not duplicated.
7. Samsung: confirm the session appears in Now Bar / Live Notifications when enabled, and that disabling Live Updates for Snowball falls back cleanly.
8. OnePlus: enable "Show Live Updates on Live Alerts", confirm the Live Alert appears; disable it and confirm the standard notification remains.
9. Unsupported device / API < 36: confirm a normal ongoing notification with working actions.

## Limitations

- Samsung and OnePlus publish no public third-party API for their island surfaces; both are reached exclusively through Android 16 Live Updates.
- Promotion, chip visibility, and lock-screen presentation are decided by the OS/OEM and can change between builds; the app cannot force them.
- No overlay permission is requested and no OEM UI is imitated.
- Samsung One UI 8 and OnePlus OxygenOS 16 have not been verified on physical hardware in this repository; only compilation and unit tests are verified.
- Target duration is optional (`No limit` default). Open-ended sessions show elapsed only, with no progress percentage.
- Pause/resume is derived from wall-clock control records synced in `study_timer_state.timerControls`; the completed-session clock excludes paused time.
- If the timer is stopped by another device while this app is unmounted, the notification is dismissed on next mount (`App.jsx` keeps `DeepWorkTimer` mounted via `display: none` across mobile tabs while the app is open).
- Device-local toggle: **Settings → General → Notifications** exposes a **Dynamic island** switch (`snowball_dynamic_island_enabled` in `localStorage`, defaulting to on) on native Android and the Android preview; turning it off dismisses any active island immediately without affecting reminder notifications.
- Desktop dashboard: notification tap switches the mobile tab; a hidden desktop timer card is not force-shown.
- Scene registration, extra keys and template ids may change or be ignored by any OriginOS build.
- Not implemented: Pomodoro timer, break cycles, active-task live sessions, and their UI adapters — no such session state exists in the repo.
