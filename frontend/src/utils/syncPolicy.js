// Pure decision rules for the offline outbox replay loop. Keeping them out of
// SyncService makes the retry/discard semantics testable without IndexedDB.

export const SYNC_RETRY_BASE_MS = 15 * 1000;
export const SYNC_RETRY_MAX_MS = 5 * 60 * 1000;
const DEFAULT_RETRY_AFTER_MS = 60 * 1000;

/**
 * @returns {{ action: 'done'|'stop'|'retry'|'discard', reason: string }}
 */
export const classifySyncResult = ({ ok = false, status = 0, type = '' } = {}) => {
    if (ok) return { action: 'done', reason: 'ok' };
    if (status === 404 && type === 'notes_delete') return { action: 'done', reason: 'already-deleted' };
    if (status === 401 || status === 403) return { action: 'stop', reason: 'auth' };
    if (status === 413) return { action: 'stop', reason: 'too-large' };
    if (status === 429) return { action: 'retry', reason: 'rate-limit' };
    if (status >= 500) return { action: 'retry', reason: 'server' };
    return { action: 'discard', reason: 'client' };
};

export const nextRetryDelay = (current = SYNC_RETRY_BASE_MS) => {
    const base = Number(current);
    const safe = Number.isFinite(base) && base > 0 ? base : SYNC_RETRY_BASE_MS;
    return Math.min(safe * 2, SYNC_RETRY_MAX_MS);
};

/** `Retry-After` is seconds; fall back to a minute when missing/invalid. */
export const parseRetryAfter = (value, fallbackMs = DEFAULT_RETRY_AFTER_MS) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return fallbackMs;
    return Math.min(Math.round(seconds * 1000), 30 * 60 * 1000);
};

/** Drop nothing on transient failures; only mutate the queue on success/discard. */
export const shouldDeleteMutation = (outcome) => outcome.action === 'done' || outcome.action === 'discard';
