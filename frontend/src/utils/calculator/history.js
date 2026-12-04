/**
 * Calculator history persistence. Entries are intentionally small and mode
 * tagged so switching modes never mixes unrelated calculations.
 */
export const CALCULATOR_HISTORY_KEY = 'snowball_calculator_history';
export const MAX_HISTORY_ENTRIES = 120;

const isBrowser = () => typeof window !== 'undefined' && Boolean(window.localStorage);

const sanitizeEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return null;
    if (typeof entry.mode !== 'string' || typeof entry.expression !== 'string') return null;
    return {
        id: String(entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
        mode: entry.mode,
        expression: entry.expression,
        result: String(entry.result ?? ''),
        timestamp: Number(entry.timestamp) || Date.now(),
        meta: entry.meta && typeof entry.meta === 'object' ? entry.meta : {}
    };
};

export const loadHistory = () => {
    if (!isBrowser()) return [];
    try {
        const raw = window.localStorage.getItem(CALCULATOR_HISTORY_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(sanitizeEntry).filter(Boolean).slice(0, MAX_HISTORY_ENTRIES);
    } catch {
        return [];
    }
};

export const saveHistory = (entries) => {
    if (!isBrowser()) return;
    try {
        window.localStorage.setItem(
            CALCULATOR_HISTORY_KEY,
            JSON.stringify((entries || []).slice(0, MAX_HISTORY_ENTRIES))
        );
    } catch {
        /* Storage may be full or blocked; history simply stays in memory. */
    }
};

export const createHistoryEntry = ({ mode, expression, result, meta = {} }) => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mode,
    expression: String(expression ?? ''),
    result: String(result ?? ''),
    timestamp: Date.now(),
    meta
});

export const prependHistoryEntry = (entries, entry) => {
    const next = [sanitizeEntry(entry), ...(entries || [])].filter(Boolean).slice(0, MAX_HISTORY_ENTRIES);
    saveHistory(next);
    return next;
};

export const clearHistoryForMode = (entries, mode) => {
    const next = mode === 'all' ? [] : (entries || []).filter((entry) => entry.mode !== mode);
    saveHistory(next);
    return next;
};
