# Origin Island integration (Android)

## Audit findings (2026-11-30)

- Capacitor 8.2.0; `appId: com.howwid.snowball`; Android project at `frontend/android`, package `com.howwid.snowball`, minSdk 24 / targetSdk 36.
- Native code was Java only (`MainActivity`, `DynamicColorPlugin`, `DocumentSaverPlugin`). Kotlin was absent from the app module; added Kotlin Gradle plugin 2.2.10 (cached locally; 2.2.20's stdlib was unavailable offline).
- `POST_NOTIFICATIONS` was already in `AndroidManifest.xml`. `@capacitor/local-notifications` was already installed and used by `NotificationService.js` for task/habit reminders; no ongoing-notification plugin existed.
- Deep Work Timer is an **open-ended stopwatch**: active records hold only `{id, subject, startedAt}`. No duration, remaining, progress, pause/resume, or completion event. Elapsed is recomputed from wall clock each second. State lives in localStorage + `users.study_timer_state`; Dexie holds only the outbox.
- No Pomodoro code anywhere. No foreground service, no notification-tap handling, no deep links. Screen selection is `activeTab` state (`'timer'`), not a URL.

Consequence: the notification displays **subject + live elapsed time**. `remaining` / `progress` are supported by the native API but unused until a duration-bearing timer exists.

## Plugin contract

`IslandActivity` (Kotlin, `IslandActivityPlugin.kt`):

| Method | Input | Effect |
| --- | --- | --- |
| `startIslandActivity` | `kind`, `title`/`subject`, `elapsedMs`/`remainingMs`, `progress` (0–100), `state`, `screen` | Posts ongoing notification, `superx.operation = 0` |
| `updateIslandActivity` | same | Updates the kind's notification id, `operation = 1` |
| `endIslandActivity` | `kind` | Posts `operation = 2` unmount hint, then cancels |
| `checkPermission` | — | Returns `{ granted }` |

- Channel `snowball_live_activity`, IMPORTANCE_LOW, silent, no vibration.
- Per-kind notification ids: 2401 deep work, 2402 pomodoro focus, 2403 pomodoro break, 2404 active task (no collisions with reminder id ranges).
- `PendingIntent` opens `MainActivity` with `snowball_island_open=true`, `snowball_target=timer`; `MainActivity.onCreate`/`onNewIntent` forward it to the plugin, which emits retained `islandOpened` to JS. `App.jsx` switches `activeTab` to `'timer'`.
- Permission requested via Capacitor alias on first post; denial is latched in JS so it does not re-prompt every tick.
- JS throttles updates to 10 s; the 1 s web clock is untouched.

## OriginOS extras (experimental)

Keys are from the Aliyun vivo Atomic Island guide (https://help.aliyun.com/en/document_detail/3030718.html) and the reverse-engineered sender in `CunnyPlayground` `originos-experimental` / its port in `cameleonnbss/originos-toolkit`. They are **not public Android APIs**. Unknown keys are ignored by other ROMs; the ordinary `NotificationCompat` content is the fallback.

- Root: `notification.superx.operation` (0 create / 1 update / 2 end), `showNotify=true`, `template` (1 base / 2 progress), `scene=TRAIN`, `changedRecord=0`, `clickResp`.
- Bundles: `baseInfos` (title/content/icon), `capsule` (state/content/icon), `infos` (progress + node icons, or describe/coreInfo/image), `shortInfos`, `island` (`leftTemplate=1`, `rightTemplate=2` progress or `4` text+icon, plus `leftInfo`/`rightInfo`).
- `setSuperXInfosSceneList` is called by reflection with **Snowball's own package name**, best-effort and non-fatal. Absence is normal on stock Android; nothing depends on it.
- Documented `changeRecord` vs upstream-observed `changedRecord` differ; only the observed key is written.
- No package spoofing, no privileged/system-signature API, no hidden permission bypass.

## Verification status

Passed on 2026-11-30:
- `npm run build` (Vite) — success.
- `./gradlew :app:compileDebugKotlin :app:compileDebugJavaWithJavac --offline` — success.
- `./gradlew :app:assembleDebug --offline` — success.

**Device result (user-reported, 2026-11-30):** on a Vivo Y200e running OriginOS 6, starting a Deep Work session (`CS`) produced the Snowball live notification and the **expanded Origin Island view** was visible, showing the subject and `Session started`. This confirms the `notification.superx.*` payload was accepted by OriginOS 6 on that device — it is not merely a stock notification. Evidence: user screenshot.

**Device result (user-reported, second pass, 2026-11-30):** user reports the five re-checks working on the Y200e — elapsed refresh, no duplicate notification, tap → Timer, stop dismiss, and background/reopen. No independent logs or screenshots for these five; recorded as user report, not agent-verified.

Device checklist:

1. Start a Deep Work session — **PASS** (Y200e, expanded Origin Island view; subject `CS`, `Session started`; screenshot).
2. Elapsed updates after ~10 s, same notification id, no duplicates — **PASS** (user report).
3. Pause/resume — not applicable to the current stopwatch; re-test if duration support is added.
4. Completing a session — timer stop dismisses the notification — **PASS** (user report).
5. Manually stopping — notification disappears immediately — **PASS** (user report).
6. Tapping notification — opens Timer tab — **PASS** (user report).
7. Background/reopen — notification persists; time stays synced from `startedAt` — **PASS** (user report).
8. Deny notification permission — no crash, no repeated prompt — not yet reported.
9. Collapsed island around the camera cutout — **PASS** (user report).
10. Ignore extras (stock Android/other OEM) — ordinary notification only — not yet reported.

Deep Work integration is considered verified on the Y200e by user report; stock-Android fallback and permission denial remain untested. The pause/target-duration build and the subsequent number-conversion fix have **not** been device-tested yet.

Known fix: Capacitor delivers JS numbers as `Integer`, while `PluginCall.getLong()` accepts only `Long`. Elapsed, remaining and progress were therefore discarded before this fix; the island showed only `Session started`. Converted via `asLong()` and covered by `IslandNumberTest.kt`.

**Device observation (user screenshots, 2026-11-30, build before redesign):** expanded island showed `CS` / `16m 05s` plus a three-icon progress timeline with blue icon backgrounds. Collapsed pill showed only `CS`. The three icons are OriginOS rendering the `notification.superx.infos.nodeIcon` (two) and `indicatorIcon` (one) keys we supplied. Countdown was static. Evidence: two user screenshots. This confirms the progress template renders on OriginOS 6, but does not prove live refresh.

The redesign below removes those icon keys, supplies a monotonically increasing `changedRecord`, and moves countdown updates to a native timestamp ticker. It has **not** been device-tested yet.

## Redesign + live countdown (current build)

**Cause of static countdown:** JS `setInterval` cannot be relied on while the WebView is backgrounded or the screen is locked; additionally `getLong()` discarded JS numbers, so remaining/progress never reached Kotlin. Both are fixed.

**Timestamp contract:** JS sends `expectedEndAt` (absolute epoch ms), `durationMs` (target), `remainingMs` (only when paused) and `state`. Kotlin stores a `LiveSession` per kind and recomputes `remaining = expectedEndAt - System.currentTimeMillis()` on every update. Pausing snapshots `remainingMs` and stops ticking; resuming sends a fresh `expectedEndAt` and restarts the ticker. This avoids interval drift.

**Update mechanism:** same notification id per kind; `NotificationManager.notify()` with `notification.superx.operation = 1` for updates, `0` for create, `2` + cancel for end. A main-thread `Handler` posts every 10 s while a targeted session runs. JS throttles its own syncs to 30 s, so the native ticker is the live clock. No foreground service: the app process stays alive while backgrounded; after process death or reboot, React restores the session from persisted `study_timer_state.timerControls` and reposts with a fresh end timestamp.

**Island extras:** user reported the island disappeared from the notch when icon keys were removed, so all icon keys OriginOS uses for template resolution are restored (`baseInfos`, `capsule`, `infos`, `shortInfos`, both island sides). Only the repeated timeline nodes use a transparent drawable, so the three blue faces should be gone while the pill remains. `changedRecord` was restored to `0` to match the known-working payload. `baseInfos.content` is the large countdown, `baseInfos.subText = "Deep Work"` gives status, `capsule.content` carries subject + remaining, progress color is Snowball purple `#8B5CF6`, and the standard notification is tinted with the same color. OriginOS still controls final layout, dimensions and which keys render.

**Android Preview island:** the dev-only Android Preview (`frontend/src/dev/AndroidEmu.*`, toggle with `Ctrl+Shift+A` or `?android=1`) draws an Origin Island overlay inside the emulated device matching the Vivo Y200e screenshots:
- Collapsed pill: black capsule spanning the top center with `[icon] [subject]` on the left and `[content] [icon]` on the right.
- Expanded card: pure black rounded card (`~85%` width) with a top row (`icon`, `title` + `content`, muted `subText` on the right) and a bottom body (`kicker` + large `core` time, plus a large rounded-square icon for open-ended base sessions or a `#8B5CF6` progress bar for timed sessions; demo sessions also expose Pause/Resume and Stop).
- The previewed app mirrors its timer through `postMessage` from `IslandActivityService` (iframe only), and the overlay recomputes remaining from `expectedEndAt`. This is a desktop design aid — it does not prove what OriginOS renders.

## Limitations

- Target duration is optional (`No limit` default). Open-ended sessions show elapsed only, with no progress percentage.
- Pause/resume is derived from wall-clock control records synced in `study_timer_state.timerControls`; the completed-session clock excludes paused time.
- If the timer is stopped by another device while this app is unmounted, the notification is dismissed on next mount.
- Desktop dashboard: notification tap switches the mobile tab; a hidden desktop timer card is not force-shown.
- Scene registration, extra keys and template ids may change or be ignored by any OriginOS build.

## Deep Work controls + Phase 5 extension architecture

`IslandActivityService.sync()` is the single JS seam to the native plugin. Features pass a normalized session descriptor; the plugin stays feature-agnostic.

Descriptor accepted today (only `title`/`subject` required; `id` defaults to `kind|title|startedAt`):

```
{
  id,           // stable session identity; dedupe key
  kind,         // deepWork | pomodoroFocus | pomodoroBreak | activeTask
  title,        // primary line (today: subject)
  subtitle,     // secondary line (today: elapsed)
  elapsedMs,
  durationMs,   // null = open-ended; today's Deep Work Timer is this case
  remainingMs,  // derived when durationMs is set
  progress,     // 0..100; omitted when open-ended
  state,        // running | paused | completed
  screen        // timer | pomodoro | tasks
}
```

Mapping:

| Descriptor event | Native call |
| --- | --- |
| new `id`, running | `startIslandActivity` (operation 0) |
| same `id`, running | `updateIslandActivity` (operation 1), throttled 10 s |
| paused | immediate update (1), state reflected in subtitle |
| completed / stopped | `endIslandActivity` (operation 2) + cancel |

Rules:

- One owner per session kind. `DeepWorkTimer` is the only owner today; Pomodoro and active tasks must not post to the same notification id concurrently.
- Dedupe by `id`, not title: Pomodoro cycles repeat the same title.
- No per-second native writes. Elapsed comes from wall clock and is recomputed on resume.
- Per-kind notification ids are implemented: 2401 deep work, 2402 pomodoro focus, 2403 pomodoro break, 2404 active task. `endIslandActivity({ kind })` targets the matching id.
- Plugin display handles `state=paused` (prefixes `Paused`) and `remainingMs` (used as the subtitle when present). `progress` selects the progress island template.
- `EXTRA_SCREEN` is forwarded by `MainActivity` to the JS `islandOpened` event; `App.jsx` currently maps every screen to the Timer tab because no Pomodoro/task tab exists.

Deep Work now has an optional target (15/25/45/60/90 min), pause/resume, auto-complete at the target, and a Pause/Resume + Stop action row in the app UI. Notification actions (`Pause`/`Resume`, `Stop`) post through a non-exported `IslandActionReceiver` and emit `islandAction` to JS; one mounted timer card owns that listener at a time.

Implemented: descriptor normalization, per-kind dedupe/throttle, completion auto-dismiss, per-kind native ids, paused/remaining display, notification actions. Not implemented: Pomodoro timer, break cycles, active-task live sessions, and their UI adapters — no such session state exists in the repo. Stock-Android fallback, permission denial, and this new build remain untested on device.
