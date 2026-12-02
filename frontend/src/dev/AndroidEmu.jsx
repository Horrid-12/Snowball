import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ANDROID_PREVIEW_PARAM } from '../config.js';
import './AndroidEmu.css';

const STORAGE_KEY = 'snowball_android_emu';
const LOOK_STYLE_ID = 'ae-look-style';
const FONT_LINK_ID = 'ae-roboto-link';
const ROBOTO_HREF = 'https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700&display=swap';

const PRESETS = [
    { id: 'pixel7', label: 'Pixel 7', width: 412, height: 915 },
    { id: 'compact', label: 'Compact', width: 360, height: 800 },
    { id: 'tall', label: 'Tall 20:9', width: 360, height: 1010 },
    { id: 'tablet', label: 'Tablet', width: 800, height: 1280 }
];

const DEFAULT_OPTIONS = {
    statusBar: true,
    navBar: true,
    ripple: true,
    roboto: true,
    hideScrollbars: true,
    safeArea: true,
    island: true
};

// Chrome heights emulated by the overlay bars. Used to fake env(safe-area-inset-*),
// which always resolves to 0 inside an iframe.
const INSET_TOP = 26;
const INSET_BOTTOM = 24;

const ISLAND_ICON = `${import.meta.env.BASE_URL}snowball.png`;
const ISLAND_DEMO_MS = 25 * 60 * 1000;
const pad2 = (value) => String(value).padStart(2, '0');

const readInitialEnabled = () => {
    try {
        const forced = new URLSearchParams(window.location.search).get('android');
        if (forced === '1' || forced === 'true') return true;
        if (forced === '0' || forced === 'false') return false;
        return window.localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
};

const buildPreviewSrc = () => {
    try {
        const url = new URL(window.location.href);
        url.searchParams.delete('android');
        url.searchParams.set(ANDROID_PREVIEW_PARAM, '1');
        url.hash = '';
        return url.toString();
    } catch {
        return window.location.href;
    }
};

const parseRgb = (value) => {
    const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(value || '');
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
};

// Relative luminance, used to pick status-bar ink that stays readable over the app.
const readableInk = (colorValue) => {
    const rgb = parseRgb(colorValue);
    if (!rgb) return '#f8fafc';
    const channels = rgb.map((value) => {
        const normalized = value / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    return luminance > 0.45 ? '#0f172a' : '#f8fafc';
};

const buildLookCss = (options) => `
/* Injected by the Android preview (dev only). */

${
    options.roboto
        ? `
html, body, #root, button, input, textarea, select, .tiptap-editor, .ProseMirror {
    font-family: 'Roboto', system-ui, -apple-system, sans-serif !important;
}
`
        : ''
}

${
    options.hideScrollbars
        ? `
/* Android overlay scrollbars have no track or thumb. */
::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
* { scrollbar-width: none !important; }
`
        : ''
}

${
    options.ripple
        ? `
/* Approximates Material touch feedback without a JS ripple layer. */
button:not(:disabled):active,
[role='button']:not([aria-disabled='true']):active,
.metadata-item:active,
.bottom-nav button:active {
    background-image: radial-gradient(circle at center,
        rgba(var(--accent-rgb, 59, 130, 246), 0.30) 0%,
        rgba(var(--accent-rgb, 59, 130, 246), 0.16) 42%,
        transparent 72%) !important;
    background-repeat: no-repeat !important;
    background-size: 240% 240% !important;
    background-position: 50% 50% !important;
    opacity: 0.82;
    transition: opacity 110ms ease-out !important;
}
`
        : ''
}

${
    options.safeArea
        ? `
/* A WebView with viewport-fit=cover reports real insets here; an iframe never does.
   Re-declare the app's inset-aware rules against the emulated bar heights. */
.bottom-nav { padding-bottom: calc(0.45rem + ${INSET_BOTTOM}px) !important; }

@media (max-width: 768px) {
    .expanded-notes-overlay {
        padding:
            max(0.5rem, ${INSET_TOP}px)
            max(0.5rem, 0px)
            max(0.5rem, ${INSET_BOTTOM}px)
            max(0.5rem, 0px) !important;
    }
}

@media (max-width: 480px) {
    .bottom-nav { padding-bottom: calc(0.28rem + ${INSET_BOTTOM}px) !important; }
}

@media (max-width: 380px) {
    .bottom-nav { padding-bottom: calc(0.22rem + ${INSET_BOTTOM}px) !important; }
}
`
        : ''
}
`;

const injectLook = (doc, options) => {
    if (!doc) return;

    if (options.roboto && !doc.getElementById(FONT_LINK_ID)) {
        const link = doc.createElement('link');
        link.id = FONT_LINK_ID;
        link.rel = 'stylesheet';
        link.href = ROBOTO_HREF;
        doc.head.appendChild(link);
    }

    let style = doc.getElementById(LOOK_STYLE_ID);
    if (!style) {
        style = doc.createElement('style');
        style.id = LOOK_STYLE_ID;
        doc.head.appendChild(style);
    }
    style.textContent = buildLookCss(options);
};

const useClock = () => {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = window.setInterval(() => setNow(new Date()), 20000);
        return () => window.clearInterval(id);
    }, []);
    return now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

const SignalIcon = () => (
    <svg width="15" height="12" viewBox="0 0 15 12" aria-hidden="true">
        <rect x="0" y="8" width="2.6" height="4" rx="0.6" />
        <rect x="4.1" y="5.6" width="2.6" height="6.4" rx="0.6" />
        <rect x="8.2" y="3" width="2.6" height="9" rx="0.6" />
        <rect x="12.3" y="0" width="2.6" height="12" rx="0.6" opacity="0.35" />
    </svg>
);

const WifiIcon = () => (
    <svg width="15" height="12" viewBox="0 0 15 12" aria-hidden="true">
        <path d="M7.5 9.1a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z" />
        <path
            d="M4.2 6.3a4.7 4.7 0 0 1 6.6 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
        />
        <path
            d="M1.6 3.6a8.4 8.4 0 0 1 11.8 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
        />
    </svg>
);

const BatteryIcon = () => (
    <svg width="20" height="12" viewBox="0 0 20 12" aria-hidden="true">
        <rect className="ae-battery" x="0.5" y="0.5" width="16" height="11" rx="3" />
        <rect className="ae-battery-low" x="2.3" y="2.3" width="2.6" height="7.4" rx="1.2" />
        <path d="M18.4 4v4a2.1 2.1 0 0 0 0-4Z" fill="currentColor" opacity="0.5" />
    </svg>
);

// Remaining time always comes from an absolute deadline, mirroring the native
// plugin, so the preview shows real drift behaviour instead of interval ticks.
const islandRemaining = (session, at) => {
    if (!session) return 0;
    if (session.state === 'paused') return Math.max(0, session.remainingMs ?? 0);
    if (session.expectedEndAt) return Math.max(0, session.expectedEndAt - at);
    return Math.max(0, session.remainingMs ?? 0);
};

const islandClock = (ms) => {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`;
};

const islandProgress = (session, remaining) => {
    if (!session) return 0;
    if (session.durationMs > 0) {
        const ratio = (session.durationMs - remaining) / session.durationMs;
        return Math.min(100, Math.max(0, ratio * 100));
    }
    return Number.isFinite(session.progress) ? Math.min(100, Math.max(0, session.progress)) : 0;
};

function OriginIsland({ sessions, expanded, now, onToggle, onPause, onStop }) {
    if (!sessions || sessions.length === 0) return null;

    const primary = sessions[0];
    const extraCount = sessions.length - 1;
    const icon = <img className="ae-island-icon" src={ISLAND_ICON} alt="" />;

    if (!expanded) {
        const remaining = islandRemaining(primary, now);
        const paused = primary.state === 'paused';
        const openEnded = !primary.durationMs && !primary.expectedEndAt;
        const display = openEnded ? Math.max(0, primary.elapsedMs ?? 0) : remaining;
        return (
            <div className="ae-island-layer">
                <button
                    type="button"
                    className="ae-island-pill"
                    data-paused={paused}
                    onClick={onToggle}
                    title="Origin Island (collapsed) — click to expand"
                >
                    {icon}
                    <span className="ae-island-pill-title">
                        {primary.title}
                        {extraCount > 0 ? ` +${extraCount}` : ''}
                    </span>
                    <span className="ae-island-pill-time">{islandClock(display)}</span>
                </button>
            </div>
        );
    }

    return (
        <div className="ae-island-layer ae-island-stack">
            {sessions.map((session) => {
                const remaining = islandRemaining(session, now);
                const progress = islandProgress(session, remaining);
                const paused = session.state === 'paused';
                // Open-ended sessions have no deadline; the native notification shows elapsed.
                const openEnded = !session.durationMs && !session.expectedEndAt;
                const display = openEnded ? Math.max(0, session.elapsedMs ?? 0) : remaining;
                return (
                    <div key={session.key || session.id} className="ae-island-card" data-paused={paused}>
                        <button
                            type="button"
                            className="ae-island-head"
                            onClick={onToggle}
                            title="Collapse Origin Island"
                        >
                            {icon}
                            <span className="ae-island-text">
                                <span className="ae-island-title">{session.title}</span>
                                <span className="ae-island-status">
                                    {paused ? 'Paused' : openEnded ? 'Elapsed' : 'Deep Work'}
                                </span>
                            </span>
                            <span className="ae-island-live" aria-hidden="true" />
                        </button>
                        <div className="ae-island-clock">{islandClock(display)}</div>
                        {!openEnded && (
                            <div className="ae-island-track" aria-hidden="true">
                                <span style={{ width: `${progress}%` }} />
                            </div>
                        )}
                        <div className="ae-island-controls" onClick={(event) => event.stopPropagation()}>
                            <button
                                type="button"
                                className="ae-island-btn"
                                data-primary="true"
                                onClick={() => onPause(session)}
                            >
                                {paused ? 'Resume' : 'Pause'}
                            </button>
                            <button
                                type="button"
                                className="ae-island-btn"
                                data-danger="true"
                                onClick={() => onStop(session)}
                            >
                                Stop
                            </button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function AndroidEmu() {
    const [enabled, setEnabled] = useState(readInitialEnabled);
    const [presetId, setPresetId] = useState(PRESETS[0].id);
    const [options, setOptions] = useState(DEFAULT_OPTIONS);
    const [panelOpen, setPanelOpen] = useState(false);
    const [ink, setInk] = useState('#f8fafc');
    const [scale, setScale] = useState(1);
    const [reloadKey, setReloadKey] = useState(0);

    const [liveIslands, setLiveIslands] = useState([]);
    const [demoIsland, setDemoIsland] = useState(null);
    const [islandExpanded, setIslandExpanded] = useState(false);
    const [islandNow, setIslandNow] = useState(() => Date.now());
    const islandIdRef = useRef(null);
    const islands = useMemo(
        () => (liveIslands.length > 0 ? liveIslands : demoIsland ? [demoIsland] : []),
        [liveIslands, demoIsland]
    );

    const stageRef = useRef(null);
    const frameRef = useRef(null);
    const optionsRef = useRef(options);
    optionsRef.current = options;

    const preset = useMemo(() => PRESETS.find((entry) => entry.id === presetId) || PRESETS[0], [presetId]);

    const previewSrc = useMemo(buildPreviewSrc, [reloadKey]);
    const clock = useClock();

    const syncInk = useCallback(() => {
        const doc = frameRef.current?.contentDocument;
        if (!doc?.body) return;
        try {
            setInk(readableInk(window.getComputedStyle(doc.body).backgroundColor));
        } catch {
            /* frame not ready yet */
        }
    }, []);

    const applyLook = useCallback(() => {
        injectLook(frameRef.current?.contentDocument, optionsRef.current);
    }, []);

    // Keep the hidden page behind the stage from scrolling or taking focus.
    useEffect(() => {
        const root = document.documentElement;
        root.classList.toggle('ae-active', enabled);
        const appRoot = document.getElementById('root');
        if (appRoot) appRoot.inert = enabled;
        return () => root.classList.remove('ae-active');
    }, [enabled]);

    useEffect(() => {
        try {
            window.localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
        } catch {
            /* storage unavailable */
        }
    }, [enabled]);

    // Shortcut: Ctrl+Shift+A (the parent page only sees its own key events; the
    // preview iframe has a separate document, so this cannot shadow app shortcuts).
    useEffect(() => {
        const onKeyDown = (event) => {
            if (!event.ctrlKey || !event.shiftKey) return;
            if (event.key.toLowerCase() !== 'a') return;
            event.preventDefault();
            setEnabled((prev) => !prev);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    // Scale the device down only when the browser window is smaller than it.
    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return undefined;
        const measure = () => {
            const { width, height } = stage.getBoundingClientRect();
            const next = Math.min(1, (width - 36) / preset.width, (height - 36) / preset.height);
            setScale(Number.isFinite(next) && next > 0 ? next : 1);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(stage);
        return () => observer.disconnect();
    }, [enabled, preset]);

    // Poll the preview's painted background so the system bars follow the app theme.
    useEffect(() => {
        if (!enabled) return undefined;
        syncInk();
        const id = window.setInterval(syncInk, 1000);
        return () => window.clearInterval(id);
    }, [enabled, syncInk]);

    useEffect(() => {
        if (enabled) applyLook();
    }, [enabled, applyLook, options, reloadKey]);

    // The previewed app broadcasts its island session(s) from inside the iframe.
    useEffect(() => {
        const onMessage = (event) => {
            if (event.origin !== window.location.origin) return;
            const data = event.data;
            if (data?.source !== 'snowball:island') return;

            if (data.action === 'syncGroup' && Array.isArray(data.sessions)) {
                setLiveIslands(data.sessions);
                if (data.sessions.length > 0) {
                    setDemoIsland(null);
                    const primaryId = data.sessions[0].id;
                    if (islandIdRef.current !== primaryId) {
                        islandIdRef.current = primaryId;
                        setIslandExpanded(false);
                    }
                } else {
                    islandIdRef.current = null;
                }
                return;
            }
            if (data.action === 'update' && data.session) {
                setLiveIslands((prev) => {
                    const idx = prev.findIndex((s) => (s.key || s.id) === (data.session.key || data.session.id));
                    if (idx === -1) return [...prev, data.session];
                    const next = [...prev];
                    next[idx] = data.session;
                    return next;
                });
                // A real timer takes over from the demo session.
                setDemoIsland(null);
                // A fresh session starts collapsed, like OriginOS does.
                if (islandIdRef.current !== data.session.id) {
                    islandIdRef.current = data.session.id;
                    setIslandExpanded(false);
                }
                return;
            }
            if (data.action === 'end') {
                setLiveIslands((prev) =>
                    prev.filter((s) => (data.key ? (s.key || s.id) !== data.key : s.kind !== data.kind))
                );
            }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, []);

    // One-second tick; remaining is recomputed from the deadline, not decremented.
    useEffect(() => {
        if (!enabled || !options.island || islands.length === 0) return undefined;
        setIslandNow(Date.now());
        const id = window.setInterval(() => setIslandNow(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, [enabled, options.island, islands]);

    const toggleIsland = useCallback(() => setIslandExpanded((prev) => !prev), []);

    const startIslandDemo = useCallback(() => {
        const now = Date.now();
        setDemoIsland({
            kind: 'deepWork',
            id: `preview-demo-${now}`,
            title: 'CS',
            state: 'running',
            durationMs: ISLAND_DEMO_MS,
            expectedEndAt: now + ISLAND_DEMO_MS,
            remainingMs: ISLAND_DEMO_MS,
            progress: 0
        });
        setIslandExpanded(true);
    }, []);

    const stopIslandDemo = useCallback(() => {
        setDemoIsland(null);
        setIslandExpanded(false);
    }, []);

    const toggleIslandDemoPause = useCallback(() => {
        setDemoIsland((prev) => {
            if (!prev) return prev;
            if (prev.state === 'paused') {
                const remaining = islandRemaining(prev, Date.now());
                return { ...prev, state: 'running', expectedEndAt: Date.now() + remaining, remainingMs: remaining };
            }
            return { ...prev, state: 'paused', remainingMs: islandRemaining(prev, Date.now()) };
        });
    }, []);

    const sendPreviewAction = useCallback((session, action) => {
        try {
            frameRef.current?.contentWindow?.postMessage(
                { source: 'snowball:island-action', kind: session.kind, id: session.id, action },
                window.location.origin
            );
        } catch {
            /* cross-origin frame */
        }
    }, []);

    const handleIslandPause = useCallback(
        (session) => {
            if (liveIslands.length > 0) {
                sendPreviewAction(session, session.state === 'paused' ? 'resume' : 'pause');
                return;
            }
            toggleIslandDemoPause();
        },
        [liveIslands.length, sendPreviewAction, toggleIslandDemoPause]
    );

    const handleIslandStop = useCallback(
        (session) => {
            if (liveIslands.length > 0) {
                sendPreviewAction(session, 'stop');
                return;
            }
            stopIslandDemo();
        },
        [liveIslands.length, sendPreviewAction, stopIslandDemo]
    );

    const handleBack = useCallback(() => {
        try {
            frameRef.current?.contentWindow?.history.back();
        } catch {
            /* cross-origin frame */
        }
    }, []);

    const toggleOption = useCallback((key) => {
        setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
    }, []);

    return (
        <>
            {enabled && (
                <div className="ae-stage" ref={stageRef}>
                    <div className="ae-device" style={{ transform: `scale(${scale})` }}>
                        <div className="ae-screen" style={{ width: preset.width, height: preset.height }}>
                            <iframe
                                key={reloadKey}
                                ref={frameRef}
                                className="ae-viewport"
                                title="Snowball Android preview"
                                src={previewSrc}
                                onLoad={applyLook}
                            />

                            {options.statusBar && (
                                <div className="ae-statusbar" style={{ '--ae-ink': ink }}>
                                    <span className="ae-statusbar-clock">{clock}</span>
                                    <span className="ae-statusbar-icons">
                                        <SignalIcon />
                                        <WifiIcon />
                                        <BatteryIcon />
                                    </span>
                                </div>
                            )}

                            {options.island && (
                                <OriginIsland
                                    sessions={islands}
                                    expanded={islandExpanded}
                                    now={islandNow}
                                    onToggle={toggleIsland}
                                    onPause={handleIslandPause}
                                    onStop={handleIslandStop}
                                />
                            )}

                            {options.navBar && (
                                <div className="ae-navbar" style={{ '--ae-ink': ink }}>
                                    <button
                                        type="button"
                                        className="ae-pill"
                                        title="Android back gesture"
                                        aria-label="Android back gesture"
                                        onClick={handleBack}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            <button
                type="button"
                className="ae-toggle"
                data-on={enabled}
                onClick={() => {
                    setPanelOpen(!enabled);
                    setEnabled(!enabled);
                }}
                title="Toggle Android preview (Ctrl+Shift+A)"
            >
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="6" y="2" width="12" height="20" rx="2.5" />
                    <path d="M10.5 18.5h3" />
                </svg>
                ANDROID
            </button>

            {panelOpen && (
                <aside className="ae-panel">
                    <div className="ae-panel-head">
                        <span className="ae-panel-title">Android Preview</span>
                        <button
                            type="button"
                            className="ae-panel-close"
                            onClick={() => setPanelOpen(false)}
                            aria-label="Close panel"
                        >
                            &times;
                        </button>
                    </div>

                    <fieldset className="ae-panel-section">
                        <legend className="ae-panel-label">Device</legend>
                        <div className="ae-presets">
                            {PRESETS.map((entry) => (
                                <button
                                    key={entry.id}
                                    type="button"
                                    className="ae-preset"
                                    data-active={entry.id === presetId}
                                    onClick={() => setPresetId(entry.id)}
                                >
                                    {entry.label}
                                    <span className="ae-preset-size">
                                        {entry.width}&times;{entry.height}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset className="ae-panel-section">
                        <legend className="ae-panel-label">Emulation</legend>
                        <div className="ae-options">
                            {[
                                ['statusBar', 'Status bar'],
                                ['navBar', 'Gesture nav bar'],
                                ['ripple', 'Material press feedback'],
                                ['roboto', 'Roboto system font'],
                                ['hideScrollbars', 'Hide scrollbars'],
                                ['safeArea', 'Safe-area insets']
                            ].map(([key, label]) => (
                                <label key={key} className="ae-option">
                                    <input type="checkbox" checked={options[key]} onChange={() => toggleOption(key)} />
                                    {label}
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset className="ae-panel-section">
                        <legend className="ae-panel-label">Origin Island</legend>
                        <div className="ae-options">
                            <label className="ae-option">
                                <input
                                    type="checkbox"
                                    checked={options.island}
                                    onChange={() => toggleOption('island')}
                                />
                                Notch overlay
                            </label>
                        </div>
                        <div className="ae-presets ae-island-seg">
                            <button
                                type="button"
                                className="ae-preset"
                                data-active={!islandExpanded}
                                onClick={() => setIslandExpanded(false)}
                            >
                                Collapsed
                            </button>
                            <button
                                type="button"
                                className="ae-preset"
                                data-active={islandExpanded}
                                onClick={() => setIslandExpanded(true)}
                            >
                                Expanded
                            </button>
                        </div>
                        <button
                            type="button"
                            className="ae-restart"
                            onClick={demoIsland ? stopIslandDemo : startIslandDemo}
                        >
                            {demoIsland ? 'Stop demo session' : 'Start demo session'}
                        </button>
                    </fieldset>

                    <button type="button" className="ae-restart" onClick={() => setReloadKey((prev) => prev + 1)}>
                        Restart preview app
                    </button>

                    <p className="ae-panel-note">
                        <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> toggles the preview. The preview runs a second app
                        instance on the same account in an iframe, so <code>vh</code> units and media queries resolve
                        exactly as they do on a device. Tap the gesture pill to go back. The island mirrors a running
                        Deep Work timer; the demo session exercises its pause and stop controls.
                    </p>
                </aside>
            )}
        </>
    );
}

export function mountAndroidEmu() {
    if (document.getElementById('android-emu-root')) return;
    const host = document.createElement('div');
    host.id = 'android-emu-root';
    document.body.appendChild(host);
    createRoot(host).render(<AndroidEmu />);
}
