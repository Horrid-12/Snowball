# Chart

Stack: React 19 + Vite 7 + custom CSS (plus Framer Motion, Lucide, Tiptap/Dexie for notes/offline)
Platforms: Web PWA (Vercel), Windows/macOS/Linux desktop (Tauri v2), Android (Capacitor 8)
Visits: on

## Top tasks
1. View, complete, and quick-add tasks from the dashboard TaskBoard.
2. Run a Deep Work timer and check today's schedule/calendar.
3. Log daily habits and review activity stats/heatmap.

## Users and context
People using Snowball on phone or desktop as a daily productivity workspace, often offline or between devices; mobile use is one-handed with safe-area insets, desktop is a denser multi-column workspace.

## Brand
- Color: tokenized themes in `frontend/src/themeTokens.js` and `frontend/src/index.css`; primary accent `#0c51de` with Riff/Classic palettes and Android Material You dynamic color.
- Type: `Space Grotesk` for display/headings, `Inter` for body/UI copy, `JetBrains Mono` for timers/calculator/numeric readouts, loaded in `frontend/index.html` and mapped to `--font-display`/`--font-body`.
- Keep: Riff ink outlines, offset block shadows, dot texture, Snowball mascot/Doodles/ViewStickers, native platform safe-area handling.
- Style: riff/custom CSS on web and desktop, material-you on Android.

## Accepted
- Brand typography (`Space Grotesk` + `Inter` + `JetBrains Mono`): intentional three-font pairing; keep despite generic-Inter tell, decided 2026-12-31 during `/unslop-anything` audit follow-up.

## Off limits
- Auth/session architecture (`apiFetch`, HttpOnly cookie + Bearer fallback, CSRF header) and offline Dexie/outbox sync lifecycle: do not change for visual work.
