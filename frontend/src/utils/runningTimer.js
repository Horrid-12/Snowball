export const ACTIVE_TIMER_KEY = 'snowball_study_timer_active';
export const TIMER_CONTROLS_KEY = 'snowball_study_timer_controls';
export const TIMER_STATE_EVENT = 'snowball-study-sessions-changed';
export const TIMER_CONTROLS_EVENT = 'snowball-study-timer-controls-changed';
export const TIMER_ACTION_EVENT = 'snowball-study-timer-action';

export const requestTimerAction = (id, action) => {
    if (typeof window !== 'undefined' && id && ['pause', 'resume', 'stop'].includes(action)) {
        window.dispatchEvent(new CustomEvent(TIMER_ACTION_EVENT, { detail: { id, action } }));
    }
};

const safeJson = (value, fallback) => {
    try {
        return value ? JSON.parse(value) : fallback;
    } catch {
        return fallback;
    }
};

export const getActiveSessionId = (session) =>
    session?.id ||
    (session?.startedAt && session?.subject
        ? `active_${new Date(session.startedAt).getTime() || 0}_${String(session.subject).trim()}`
        : null);

export const formatTimerClock = (durationMs) => {
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

// Mirrors the elapsed-time math used by DeepWorkTimer so the Notes topbar and
// the timer card never disagree about a paused or resumed session.
export const summarizeRunningSessions = (sessions, controls, at = Date.now()) => {
    const list = Array.isArray(sessions) ? sessions : [];
    const controlMap = controls && typeof controls === 'object' ? controls : {};

    return list
        .filter((session) => session?.subject && session?.startedAt)
        .map((session) => {
            const id = getActiveSessionId(session);
            const control = id ? controlMap[id] : null;
            const accumulatedMs = Math.max(0, Number(control?.accumulatedMs) || 0);
            let elapsedMs;

            if (!control || !control.resumedAt) {
                elapsedMs = Math.max(0, at - new Date(session.startedAt).getTime());
            } else if (control.paused) {
                elapsedMs = accumulatedMs;
            } else {
                elapsedMs = accumulatedMs + Math.max(0, at - new Date(control.resumedAt).getTime());
            }

            const targetMs = Number(control?.targetMs) > 0 ? Number(control.targetMs) : null;
            return {
                id,
                subject: String(session.subject),
                startedAt: session.startedAt,
                elapsedMs,
                targetMs,
                remainingMs: targetMs ? Math.max(0, targetMs - elapsedMs) : null,
                paused: Boolean(control?.paused)
            };
        });
};

export const readRunningTimerSnapshot = () => {
    if (typeof window === 'undefined') return [];
    try {
        return summarizeRunningSessions(
            safeJson(window.localStorage.getItem(ACTIVE_TIMER_KEY), []),
            safeJson(window.localStorage.getItem(TIMER_CONTROLS_KEY), {})
        );
    } catch {
        return [];
    }
};
