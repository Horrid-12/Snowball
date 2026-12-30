import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
    BookOpen,
    ChevronDown,
    ChevronUp,
    Clock,
    Edit3,
    Pause,
    Play,
    Plus,
    RotateCcw,
    Square,
    Trash2,
    X
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient.js';
import { mergeStudySessions } from '../utils/studySessions.js';
import { db, queueMutation } from '../db/db';
import { islandActivityService } from '../services/IslandActivityService.js';
import { getTagColor, loadTagColors, parseTags } from '../utils/tagColors.js';
import { nativeConfirm } from '../utils/confirm.js';
import { TIMER_ACTION_EVENT } from '../utils/runningTimer.js';

const SESSIONS_KEY = 'snowball_study_timer_sessions';
const ACTIVE_KEY = 'snowball_study_timer_active';
const CONTROLS_KEY = 'snowball_study_timer_controls';
const TARGET_KEY = 'snowball_study_timer_target_minutes';
const TARGET_PRESETS = [15, 25, 45, 60, 90];
const normalizeTargetMinutes = (value) => {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes <= 0) return 0;
    return Math.min(240, Math.max(5, Math.round(minutes)));
};
const SERVER_SKEW_KEY = 'snowball_server_clock_skew_ms';
let islandActionOwner = false;
const STOPPED_IDS_KEY = 'snowball_study_timer_stopped_ids';
const UNCOMMITTED_KEY = 'snowball_study_timer_uncommitted_ids';
const EXPANDED_KEY = 'snowball_study_timer_expanded';
const CUSTOM_SUBJECTS_KEY = 'snowball_study_custom_subjects';
const MAX_CONCURRENT_TIMERS = 3;
const MAX_STOPPED_IDS = 500;
const MAX_ACTIVE_SESSION_AGE_MS = 48 * 60 * 60 * 1000;

const readSavedServerSkew = () => {
    try {
        const raw = Number(localStorage.getItem(SERVER_SKEW_KEY));
        return Number.isFinite(raw) ? raw : 0;
    } catch (_e) {
        return 0;
    }
};

const getUncommittedIds = () => {
    const saved = safeJson(localStorage.getItem(UNCOMMITTED_KEY), []);
    return new Set(Array.isArray(saved) ? saved : []);
};

const markUncommittedSession = (sessionId) => {
    if (!sessionId) return;
    try {
        const next = [...new Set([...getUncommittedIds(), sessionId])];
        localStorage.setItem(UNCOMMITTED_KEY, JSON.stringify(next));
    } catch (_e) {
        /* ignore */
    }
};

const clearUncommittedSession = (sessionId) => {
    if (!sessionId) return;
    try {
        const set = getUncommittedIds();
        if (set.delete(sessionId)) {
            localStorage.setItem(UNCOMMITTED_KEY, JSON.stringify([...set]));
        }
    } catch (_e) {
        /* ignore */
    }
};

const clearAllUncommittedSessions = () => {
    try {
        localStorage.removeItem(UNCOMMITTED_KEY);
    } catch (_e) {
        /* ignore */
    }
};

const stableStringify = (value) => JSON.stringify(value || null);

const normalizeSessions = (value) => mergeStudySessions(value, []);

const getActiveSessionId = (s) =>
    s?.id ||
    (s?.startedAt && s?.subject ? `active_${new Date(s.startedAt).getTime() || 0}_${String(s.subject).trim()}` : null);

const normalizeActiveSessions = (value) => {
    const list = Array.isArray(value) ? value : value?.subject && value?.startedAt ? [value] : [];
    const now = Date.now();
    return list
        .filter((s) => {
            if (!s?.subject || !s?.startedAt) return false;
            const startedAtMs = new Date(s.startedAt).getTime();
            if (!Number.isFinite(startedAtMs)) return false;
            if (now - startedAtMs > MAX_ACTIVE_SESSION_AGE_MS) return false;
            return true;
        })
        .slice(0, MAX_CONCURRENT_TIMERS)
        .map((s) => ({
            id: getActiveSessionId(s),
            subject: String(s.subject).trim(),
            startedAt: new Date(s.startedAt).toISOString()
        }));
};

// Timers this device has ended. Stored ids (not a timestamp) because several
// timers can run at once: stopping one must not drop the others. The list is
// kept so a stop survives killing the app before the server hears about it, and
// so a device that has not caught up can never resurrect the session.
const getStoppedIds = () => {
    const saved = safeJson(localStorage.getItem(STOPPED_IDS_KEY), []);
    return new Set(Array.isArray(saved) ? saved : []);
};

const markStoppedSessions = (sessionIds = []) => {
    const ids = sessionIds.filter(Boolean);
    if (ids.length === 0) return;
    try {
        const next = [...new Set([...ids, ...getStoppedIds()])].slice(0, MAX_STOPPED_IDS);
        localStorage.setItem(STOPPED_IDS_KEY, JSON.stringify(next));
    } catch (_e) {
        /* ignore */
    }
};

const filterStoppedSessions = (sessions) => {
    const stopped = getStoppedIds();
    if (stopped.size === 0) return sessions;
    return sessions.filter((session) => {
        if (!session) return false;
        if (session.id && stopped.has(session.id)) return false;
        const canonical = getActiveSessionId(session);
        if (canonical && stopped.has(canonical)) return false;
        return true;
    });
};

const chooseActiveSessions = (localActive, remoteActive, remoteHasState) => {
    const local = filterStoppedSessions(normalizeActiveSessions(localActive));
    const remote = filterStoppedSessions(normalizeActiveSessions(remoteActive));

    if (!remoteHasState) return local;

    const uncommitted = getUncommittedIds();

    // Remote explicitly has no active sessions (timers were stopped/cleared).
    // Drop stale cached local timers; only keep timers explicitly started on THIS
    // device that have not yet been confirmed by the server.
    if (remote.length === 0) {
        return local.filter((s) => uncommitted.has(s.id) || uncommitted.has(getActiveSessionId(s)));
    }

    // Keep remote sessions + local uncommitted sessions started here that remote hasn't seen yet
    const remoteIds = new Set(remote.map((s) => s.id));
    const unseenLocal = local.filter(
        (s) => !remoteIds.has(s.id) && (uncommitted.has(s.id) || uncommitted.has(getActiveSessionId(s)))
    );
    return unseenLocal.length > 0 ? [...unseenLocal, ...remote].slice(0, MAX_CONCURRENT_TIMERS) : remote;
};

const normalizeControls = (value) => {
    const result = {};
    if (!value || typeof value !== 'object') return result;
    Object.entries(value).forEach(([id, control]) => {
        if (!id || !control || typeof control !== 'object') return;
        const targetMs = Number(control.targetMs);
        const accumulatedMs = Number(control.accumulatedMs);
        const resumedAt = new Date(control.resumedAt).getTime();
        const updatedAt = control.updatedAt ? new Date(control.updatedAt).getTime() : NaN;
        const entry = {
            targetMs: Number.isFinite(targetMs) && targetMs > 0 ? targetMs : null,
            accumulatedMs: Number.isFinite(accumulatedMs) && accumulatedMs >= 0 ? accumulatedMs : 0,
            resumedAt: Number.isFinite(resumedAt) ? new Date(resumedAt).toISOString() : null,
            paused: Boolean(control.paused)
        };
        if (Number.isFinite(updatedAt)) {
            entry.updatedAt = new Date(updatedAt).toISOString();
        }
        result[id] = entry;
    });
    return result;
};

const getElapsedMs = (active, controls, at = Date.now()) => {
    if (!active) return 0;
    const control = controls?.[getActiveSessionId(active)];
    if (!control || !control.resumedAt) return Math.max(0, at - new Date(active.startedAt).getTime());
    if (control.paused) return control.accumulatedMs;
    return control.accumulatedMs + Math.max(0, at - new Date(control.resumedAt).getTime());
};

const buildTimerState = (sessions, activeSessions, customSubjects, resetAt = null, controls = {}) => ({
    sessions: normalizeSessions(sessions),
    activeSessions: normalizeActiveSessions(activeSessions),
    activeSession: activeSessions?.length > 0 ? activeSessions[0] : null,
    customSubjects: Array.isArray(customSubjects) ? customSubjects : [],
    timerControls: normalizeControls(controls),
    stoppedIds: [...getStoppedIds()],
    resetAt: resetAt || null,
    updatedAt: new Date().toISOString()
});

// Identical shape on both sides of the "already synced" comparison, so adopting
// a remote snapshot can be marked as synced instead of echoing it back.
const serializeTimerState = (activeSessions, customSubjects, controls = {}) =>
    stableStringify({
        activeSessions: normalizeActiveSessions(activeSessions),
        customSubjects: Array.isArray(customSubjects) ? customSubjects : [],
        timerControls: normalizeControls(controls)
    });

const safeJson = (value, fallback) => {
    try {
        return value ? JSON.parse(value) : fallback;
    } catch (_e) {
        return fallback;
    }
};

const getStudyDayStart = (date = new Date(), offsetHours = 0) => {
    const start = new Date(date);
    const normalizedOffset = Number.isFinite(Number(offsetHours)) ? Number(offsetHours) : 0;
    start.setHours(normalizedOffset, 0, 0, 0);
    if (date.getTime() < start.getTime()) start.setDate(start.getDate() - 1);
    return start;
};

const getNextStudyDayStart = (date = new Date(), offsetHours = 0) => {
    const next = getStudyDayStart(date, offsetHours);
    next.setDate(next.getDate() + 1);
    return next;
};

const getDayKey = (date = new Date(), offsetHours = 0) => {
    const start = getStudyDayStart(date, offsetHours);
    return [
        start.getFullYear(),
        String(start.getMonth() + 1).padStart(2, '0'),
        String(start.getDate()).padStart(2, '0')
    ].join('-');
};

const getSessionDurationForDay = (session, dayStart, dayEnd) => {
    const start = new Date(session.startedAt).getTime();
    const end = new Date(session.endedAt).getTime();
    const overlapStart = Math.max(start, dayStart.getTime());
    const overlapEnd = Math.min(end, dayEnd.getTime());
    return Math.max(0, overlapEnd - overlapStart);
};

const formatClock = (durationMs) => {
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const formatDuration = (durationMs) => {
    const totalMinutes = Math.max(0, Math.floor(durationMs / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours <= 0) return `${minutes}m`;
    if (minutes <= 0) return `${hours}h`;
    return `${hours}h ${minutes}m`;
};

const buildSubjectsFromTasks = (tasks = []) => {
    return tasks.flatMap((task) => parseTags(task?.tags || '')).filter(Boolean);
};

const formatDateTimeLocal = (isoString) => {
    if (!isoString) return '';
    const d = new Date(isoString);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// --- SessionEditorModal ---

const SessionEditorModal = ({ sessions, dayStart, dayEnd, subjects, tagColors, onClose, onDelete, onUpdate }) => {
    const daySessions = sessions.filter((s) => getSessionDurationForDay(s, dayStart, dayEnd) > 0);
    const [editingId, setEditingId] = useState(null);
    const [editForm, setEditForm] = useState({});

    const startEdit = (session) => {
        setEditingId(session.id);
        setEditForm({
            subject: session.subject,
            startedAt: formatDateTimeLocal(session.startedAt),
            endedAt: formatDateTimeLocal(session.endedAt)
        });
    };

    const saveEdit = () => {
        if (!editForm.startedAt || !editForm.endedAt) return;
        const startedAt = new Date(editForm.startedAt).toISOString();
        const endedAt = new Date(editForm.endedAt).toISOString();
        const durationMs = Math.max(0, new Date(endedAt).getTime() - new Date(startedAt).getTime());
        onUpdate(editingId, {
            subject: editForm.subject,
            started_at: startedAt,
            ended_at: endedAt,
            duration_ms: durationMs
        });
        setEditingId(null);
    };

    return (
        <div
            className="modal-scroll-lock"
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 9999,
                background: 'rgba(0,0,0,0.5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding:
                    'calc(var(--safe-top) + 1rem) max(1rem, var(--safe-right)) calc(var(--safe-bottom) + 1rem) max(1rem, var(--safe-left))'
            }}
            onClick={onClose}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    background: 'var(--bg-secondary)',
                    borderRadius: '1rem',
                    border: '1px solid var(--border-color)',
                    width: '100%',
                    maxWidth: '480px',
                    maxHeight: '80vh',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden'
                }}
            >
                <div
                    style={{
                        padding: '1rem 1.25rem',
                        borderBottom: '1px solid var(--border-color)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                    }}
                >
                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                        Today's Sessions
                    </h3>
                    <button
                        onClick={onClose}
                        style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--text-secondary)',
                            padding: '0.25rem'
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div style={{ overflowY: 'auto', padding: '0.75rem 1.25rem', flex: 1 }}>
                    {daySessions.length === 0 && (
                        <div
                            style={{
                                padding: '2rem 0',
                                textAlign: 'center',
                                color: 'var(--text-secondary)',
                                fontSize: '0.85rem'
                            }}
                        >
                            No sessions recorded today.
                        </div>
                    )}

                    {daySessions.map((session) => {
                        const color = getTagColor(session.subject, tagColors);
                        const duration = new Date(session.endedAt).getTime() - new Date(session.startedAt).getTime();
                        const isEditing = editingId === session.id;

                        return (
                            <div
                                key={session.id}
                                style={{
                                    padding: '0.75rem',
                                    marginBottom: '0.5rem',
                                    borderRadius: '0.65rem',
                                    border: '1px solid var(--border-color)',
                                    background: 'var(--bg-card)'
                                }}
                            >
                                {isEditing ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        <select
                                            value={editForm.subject}
                                            onChange={(e) => setEditForm((p) => ({ ...p, subject: e.target.value }))}
                                            style={{
                                                padding: '0.5rem',
                                                borderRadius: '0.45rem',
                                                border: '1px solid var(--border-color)',
                                                background: 'var(--bg-primary)',
                                                color: 'var(--text-primary)',
                                                fontSize: '0.82rem'
                                            }}
                                        >
                                            {subjects.map((s) => (
                                                <option key={s} value={s}>
                                                    {s}
                                                </option>
                                            ))}
                                        </select>
                                        <div
                                            style={{
                                                display: 'grid',
                                                gridTemplateColumns: '1fr 1fr',
                                                gap: '0.5rem',
                                                overflow: 'hidden'
                                            }}
                                        >
                                            <label
                                                style={{
                                                    fontSize: '0.7rem',
                                                    color: 'var(--text-secondary)',
                                                    minWidth: 0
                                                }}
                                            >
                                                Start
                                                <input
                                                    type="datetime-local"
                                                    value={editForm.startedAt}
                                                    onChange={(e) =>
                                                        setEditForm((p) => ({ ...p, startedAt: e.target.value }))
                                                    }
                                                    style={{
                                                        width: '100%',
                                                        padding: '0.45rem',
                                                        borderRadius: '0.45rem',
                                                        border: '1px solid var(--border-color)',
                                                        background: 'var(--bg-primary)',
                                                        color: 'var(--text-primary)',
                                                        fontSize: '0.8rem',
                                                        marginTop: '0.2rem',
                                                        boxSizing: 'border-box',
                                                        minWidth: 0
                                                    }}
                                                />
                                            </label>
                                            <label
                                                style={{
                                                    fontSize: '0.7rem',
                                                    color: 'var(--text-secondary)',
                                                    minWidth: 0
                                                }}
                                            >
                                                End
                                                <input
                                                    type="datetime-local"
                                                    value={editForm.endedAt}
                                                    onChange={(e) =>
                                                        setEditForm((p) => ({ ...p, endedAt: e.target.value }))
                                                    }
                                                    style={{
                                                        width: '100%',
                                                        padding: '0.45rem',
                                                        borderRadius: '0.45rem',
                                                        border: '1px solid var(--border-color)',
                                                        background: 'var(--bg-primary)',
                                                        color: 'var(--text-primary)',
                                                        fontSize: '0.8rem',
                                                        marginTop: '0.2rem',
                                                        boxSizing: 'border-box',
                                                        minWidth: 0
                                                    }}
                                                />
                                            </label>
                                        </div>
                                        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                                            <button
                                                onClick={() => setEditingId(null)}
                                                style={{
                                                    padding: '0.4rem 0.7rem',
                                                    borderRadius: '0.45rem',
                                                    border: '1px solid var(--border-color)',
                                                    background: 'transparent',
                                                    color: 'var(--text-secondary)',
                                                    cursor: 'pointer',
                                                    fontSize: '0.78rem'
                                                }}
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                onClick={saveEdit}
                                                style={{
                                                    padding: '0.4rem 0.7rem',
                                                    borderRadius: '0.45rem',
                                                    border: 'none',
                                                    background: 'var(--btn-primary-bg)',
                                                    color: 'var(--btn-primary-text)',
                                                    cursor: 'pointer',
                                                    fontSize: '0.78rem',
                                                    fontWeight: 600
                                                }}
                                            >
                                                Save
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center'
                                        }}
                                    >
                                        <div style={{ minWidth: 0 }}>
                                            <div
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.4rem',
                                                    marginBottom: '0.25rem'
                                                }}
                                            >
                                                <span
                                                    style={{
                                                        width: '8px',
                                                        height: '8px',
                                                        borderRadius: '999px',
                                                        background: color,
                                                        flexShrink: 0
                                                    }}
                                                />
                                                <span
                                                    style={{
                                                        fontSize: '0.85rem',
                                                        fontWeight: 650,
                                                        color: 'var(--text-primary)',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap'
                                                    }}
                                                >
                                                    {session.subject}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                                {new Date(session.startedAt).toLocaleTimeString([], {
                                                    hour: '2-digit',
                                                    minute: '2-digit'
                                                })}
                                                {' → '}
                                                {new Date(session.endedAt).toLocaleTimeString([], {
                                                    hour: '2-digit',
                                                    minute: '2-digit'
                                                })}
                                                {' · '}
                                                {formatDuration(duration)}
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', gap: '0.35rem', flexShrink: 0 }}>
                                            <button
                                                onClick={() => startEdit(session)}
                                                style={{
                                                    background: 'none',
                                                    border: 'none',
                                                    cursor: 'pointer',
                                                    color: 'var(--text-secondary)',
                                                    padding: '0.3rem'
                                                }}
                                                title="Edit session"
                                            >
                                                <Edit3 size={15} />
                                            </button>
                                            <button
                                                onClick={() => onDelete(session.id)}
                                                style={{
                                                    background: 'none',
                                                    border: 'none',
                                                    cursor: 'pointer',
                                                    color: 'var(--danger-color)',
                                                    padding: '0.3rem'
                                                }}
                                                title="Delete session"
                                            >
                                                <Trash2 size={15} />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

// --- AddSessionForm ---

const AddSessionForm = ({ subjects, onAdd, onCancel }) => {
    const [subject, setSubject] = useState(subjects[0] || 'Study');
    const now = formatDateTimeLocal(new Date().toISOString());
    const oneHourAgo = formatDateTimeLocal(new Date(Date.now() - 3600000).toISOString());
    const [startedAt, setStartedAt] = useState(oneHourAgo);
    const [endedAt, setEndedAt] = useState(now);
    const [formError, setFormError] = useState('');

    const handleAdd = () => {
        if (!startedAt || !endedAt) return;
        const start = new Date(startedAt);
        const end = new Date(endedAt);
        if (end <= start) {
            setFormError('End time must be after start time.');
            return;
        }
        setFormError('');
        onAdd({
            subject,
            startedAt: start.toISOString(),
            endedAt: end.toISOString(),
            durationMs: end.getTime() - start.getTime()
        });
    };

    return (
        <div
            style={{
                padding: '0.75rem',
                borderRadius: '0.65rem',
                border: '1px solid var(--accent-color)',
                background: 'var(--bg-card)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem'
            }}
        >
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)' }}>Add Session</div>
            {formError && (
                <div role="alert" style={{ fontSize: '0.72rem', color: 'var(--danger-color)' }}>
                    {formError}
                </div>
            )}
            <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                style={{
                    padding: '0.5rem',
                    borderRadius: '0.45rem',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem'
                }}
            >
                {subjects.map((s) => (
                    <option key={s} value={s}>
                        {s}
                    </option>
                ))}
            </select>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', overflow: 'hidden' }}>
                <label style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', minWidth: 0 }}>
                    Start
                    <input
                        type="datetime-local"
                        value={startedAt}
                        onChange={(e) => setStartedAt(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '0.45rem',
                            borderRadius: '0.45rem',
                            border: '1px solid var(--border-color)',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            fontSize: '0.8rem',
                            marginTop: '0.2rem',
                            boxSizing: 'border-box',
                            minWidth: 0
                        }}
                    />
                </label>
                <label style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', minWidth: 0 }}>
                    End
                    <input
                        type="datetime-local"
                        value={endedAt}
                        onChange={(e) => setEndedAt(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '0.45rem',
                            borderRadius: '0.45rem',
                            border: '1px solid var(--border-color)',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            fontSize: '0.8rem',
                            marginTop: '0.2rem',
                            boxSizing: 'border-box',
                            minWidth: 0
                        }}
                    />
                </label>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                <button
                    onClick={onCancel}
                    style={{
                        padding: '0.4rem 0.7rem',
                        borderRadius: '0.45rem',
                        border: '1px solid var(--border-color)',
                        background: 'transparent',
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                        fontSize: '0.78rem'
                    }}
                >
                    Cancel
                </button>
                <button
                    onClick={handleAdd}
                    style={{
                        padding: '0.4rem 0.7rem',
                        borderRadius: '0.45rem',
                        border: 'none',
                        background: 'var(--btn-primary-bg)',
                        color: 'var(--btn-primary-text)',
                        cursor: 'pointer',
                        fontSize: '0.78rem',
                        fontWeight: 600
                    }}
                >
                    Add
                </button>
            </div>
        </div>
    );
};

// --- DeepWorkTimer ---

const DeepWorkTimer = ({ tasks = [], resetOffsetHours = 0 }) => {
    const [now, setNow] = useState(Date.now());
    const serverSkewRef = useRef(readSavedServerSkew());
    const hasCalibratedSkewRef = useRef(false);
    const hasLoadedRemoteRef = useRef(false);
    const syncTimerRef = useRef(null);
    const syncReqSeqRef = useRef(0);
    const lastSyncedStateRef = useRef('');
    const pendingPushRef = useRef(null);
    const pushInFlightRef = useRef(false);
    const lastLocalChangeRef = useRef(0);
    const activeSessionsRef = useRef([]);
    const customSubjectsRef = useRef([]);
    const mountedRef = useRef(true);
    const intentRef = useRef(0);
    const pushedIntentRef = useRef(0);
    const lastPublishRef = useRef(0);
    const resetAtRef = useRef(null);
    const lastSessionsFetchRef = useRef(0);
    const inFlightSessionMutationRef = useRef(0);
    const [intentSeq, setIntentSeq] = useState(0);
    const [tagColors, setTagColors] = useState(() => loadTagColors());
    const [isExpanded, setIsExpanded] = useState(() => {
        const saved = localStorage.getItem(EXPANDED_KEY);
        return saved !== null ? Boolean(safeJson(saved, true)) : true;
    });
    const [sessions, setSessions] = useState(() => {
        const saved = safeJson(localStorage.getItem(SESSIONS_KEY), []);
        return normalizeSessions(saved);
    });
    const [activeSessions, setActiveSessions] = useState(() => {
        const saved = safeJson(localStorage.getItem(ACTIVE_KEY), null);
        return filterStoppedSessions(normalizeActiveSessions(saved));
    });
    const [customSubjects, setCustomSubjects] = useState(() => {
        const saved = safeJson(localStorage.getItem(CUSTOM_SUBJECTS_KEY), []);
        return Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : [];
    });
    const [timerControls, setTimerControls] = useState(() =>
        normalizeControls(safeJson(localStorage.getItem(CONTROLS_KEY), {}))
    );
    const timerControlsRef = useRef(timerControls);
    const completingRef = useRef(new Set());
    const actionsRef = useRef(null);
    const [targetMinutes, setTargetMinutes] = useState(() => normalizeTargetMinutes(localStorage.getItem(TARGET_KEY)));
    const [showAddForm, setShowAddForm] = useState(false);
    const [showSessionEditor, setShowSessionEditor] = useState(false);
    const [showAddSubject, setShowAddSubject] = useState(false);
    const [newSubjectName, setNewSubjectName] = useState('');

    const storedSubjects = useMemo(() => Object.keys(tagColors), [tagColors]);
    const taskSubjects = useMemo(() => buildSubjectsFromTasks(tasks), [tasks]);
    const subjects = useMemo(() => {
        const counts = {};
        taskSubjects.forEach((s) => {
            counts[s] = (counts[s] || 0) + 1;
        });

        const next = [...new Set([...taskSubjects, ...storedSubjects, ...customSubjects])].sort((a, b) => {
            if (counts[b] !== counts[a]) return (counts[b] || 0) - (counts[a] || 0);
            return a.localeCompare(b);
        });

        activeSessions.forEach((s) => {
            if (s?.subject && !next.includes(s.subject)) next.unshift(s.subject);
        });
        return next.length > 0 ? next : ['Study'];
    }, [activeSessions, customSubjects, storedSubjects, taskSubjects]);

    const [selectedSubject, setSelectedSubject] = useState(() => {
        const lastUsed =
            typeof window !== 'undefined' ? window.localStorage.getItem('snowball_last_used_subject') : null;
        if (lastUsed && subjects.includes(lastUsed)) return lastUsed;
        return subjects[0] || 'Study';
    });

    useEffect(() => {
        if (!subjects.includes(selectedSubject)) {
            setSelectedSubject(subjects[0] || 'Study');
        }
    }, [selectedSubject, subjects]);

    useEffect(() => {
        const refreshTagColors = () => setTagColors(loadTagColors());
        window.addEventListener('snowball-tag-colors-changed', refreshTagColors);
        return () => window.removeEventListener('snowball-tag-colors-changed', refreshTagColors);
    }, []);

    useEffect(() => {
        const applyTarget = (event) => {
            const next = normalizeTargetMinutes(event?.detail?.minutes ?? localStorage.getItem(TARGET_KEY));
            setTargetMinutes(next);
        };
        const applySubjects = (event) => {
            const incoming = Array.isArray(event?.detail?.subjects)
                ? event.detail.subjects
                : safeJson(localStorage.getItem(CUSTOM_SUBJECTS_KEY), []);
            if (!Array.isArray(incoming)) return;
            const cleaned = incoming.map((subject) => String(subject || '').trim()).filter(Boolean);
            // The dispatcher (onboarding) sends the authoritative stored
            // list, including removals — replace instead of unioning, or
            // deleted setup tags would stick forever.
            setCustomSubjects(cleaned);
        };
        window.addEventListener('snowball-study-target-changed', applyTarget);
        window.addEventListener('snowball-study-subjects-changed', applySubjects);
        return () => {
            window.removeEventListener('snowball-study-target-changed', applyTarget);
            window.removeEventListener('snowball-study-subjects-changed', applySubjects);
        };
    }, []);

    useEffect(() => {
        localStorage.setItem(EXPANDED_KEY, JSON.stringify(isExpanded));
    }, [isExpanded]);

    useEffect(() => {
        localStorage.setItem(CUSTOM_SUBJECTS_KEY, JSON.stringify(customSubjects));
    }, [customSubjects]);

    useEffect(() => {
        localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(-500)));
        window.dispatchEvent(new Event('snowball-study-sessions-changed'));
    }, [sessions]);

    useEffect(() => {
        if (activeSessions.length > 0) {
            localStorage.setItem(ACTIVE_KEY, JSON.stringify(activeSessions));
        } else {
            localStorage.removeItem(ACTIVE_KEY);
        }
        window.dispatchEvent(new Event('snowball-study-sessions-changed'));
    }, [activeSessions]);

    // Cross-tab: when another tab starts/stops a timer, adopt its state so a stop
    // in tab A can't be re-pushed as still-running by tab B (ghost → duplicates).
    useEffect(() => {
        const handleStorage = (e) => {
            if (e.key !== null && e.key !== ACTIVE_KEY && e.key !== STOPPED_IDS_KEY) return;
            const next = filterStoppedSessions(
                normalizeActiveSessions(safeJson(localStorage.getItem(ACTIVE_KEY), null))
            );
            setActiveSessions((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    // Keeps the refs aligned with state so pulls/pushes always reason about the
    // latest local timers without stale closures.
    useEffect(() => {
        activeSessionsRef.current = activeSessions;
    }, [activeSessions]);

    useEffect(() => {
        customSubjectsRef.current = customSubjects;
    }, [customSubjects]);

    useEffect(() => {
        timerControlsRef.current = timerControls;
        localStorage.setItem(CONTROLS_KEY, JSON.stringify(timerControls));
        // Lets always-mounted (but independently lazy-loaded) surfaces such as
        // the Notes topbar reflect pause/resume immediately.
        window.dispatchEvent(new Event('snowball-study-timer-controls-changed'));
    }, [timerControls]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const toServerTimeMs = useCallback((localMs = Date.now()) => localMs + serverSkewRef.current, []);

    const updateServerClockSkew = useCallback((serverNowIso, reqStartedAt, reqFinishedAt) => {
        if (!serverNowIso) return;
        const serverMs = new Date(serverNowIso).getTime();
        if (!Number.isFinite(serverMs)) return;
        const rtt = Math.max(0, reqFinishedAt - reqStartedAt);
        if (rtt > 10000) return;
        const sampleSkew = serverMs - (reqStartedAt + rtt / 2);
        if (hasCalibratedSkewRef.current && Math.abs(sampleSkew - serverSkewRef.current) < 1500) {
            return;
        }
        hasCalibratedSkewRef.current = true;
        serverSkewRef.current = sampleSkew;
        try {
            localStorage.setItem(SERVER_SKEW_KEY, String(Math.round(sampleSkew)));
        } catch (_e) {
            /* ignore */
        }
        if (mountedRef.current) {
            setNow(Date.now());
        }
    }, []);

    // Every local decision (start, stop, reset, new subject, day split) bumps the
    // intent counter. Only a bumped intent is ever pushed: adopting a snapshot from
    // another device must never be echoed back, otherwise two open devices keep
    // overwriting each other with stale state.
    const bumpIntent = useCallback(() => {
        intentRef.current += 1;
        lastLocalChangeRef.current = Date.now();
        setIntentSeq(intentRef.current);
    }, []);

    const reconcileRemoteSessions = useCallback(async (remoteSessions) => {
        if (!remoteSessions || !mountedRef.current) return;
        if (inFlightSessionMutationRef.current > 0) {
            setSessions((current) => mergeStudySessions(current, remoteSessions));
            return;
        }
        try {
            const pending = await db.outbox
                .where('type')
                .anyOf(['study_session_create', 'timer_session_delete', 'timer_sessions_delete'])
                .toArray();
            if (!mountedRef.current || inFlightSessionMutationRef.current > 0) return;

            if (pending.length === 0) {
                const next = mergeStudySessions([], remoteSessions);
                setSessions((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
                return;
            }

            if (pending.some((m) => m.type === 'timer_sessions_delete')) {
                return;
            }

            const pendingCreateStarts = new Set(
                pending
                    .filter((m) => m.type === 'study_session_create' && m.body?.started_at)
                    .map((m) => new Date(m.body.started_at).getTime())
                    .filter(Number.isFinite)
            );
            const pendingDeleteIds = new Set(
                pending
                    .filter((m) => m.type === 'timer_session_delete' && m.url)
                    .map((m) => m.url.split('/').pop())
                    .filter(Boolean)
            );

            setSessions((current) => {
                const pendingLocal = current.filter((s) => pendingCreateStarts.has(new Date(s.startedAt).getTime()));
                const merged = mergeStudySessions(pendingLocal, remoteSessions).filter(
                    (s) => !pendingDeleteIds.has(s.id)
                );
                return JSON.stringify(current) === JSON.stringify(merged) ? current : merged;
            });
        } catch (_err) {
            setSessions((current) => mergeStudySessions(current, remoteSessions));
        }
    }, []);

    const applyRemoteTimerState = useCallback(
        (remoteState, remoteSessions = null) => {
            if (!mountedRef.current) return;

            // Learn which sessions were stopped elsewhere before choosing what to show,
            // so this snapshot is already filtered with the same rule.
            const remoteStoppedIds = Array.isArray(remoteState?.stoppedIds) ? remoteState.stoppedIds : [];
            if (remoteStoppedIds.length > 0) markStoppedSessions(remoteStoppedIds);

            const remoteActive = normalizeActiveSessions(
                remoteState?.activeSessions || (remoteState?.activeSession ? [remoteState.activeSession] : [])
            );
            const remoteHasState = remoteState != null;

            if (remoteSessions) {
                reconcileRemoteSessions(remoteSessions);
            }

            if (remoteState?.resetAt) {
                if (!resetAtRef.current || new Date(remoteState.resetAt) > new Date(resetAtRef.current)) {
                    resetAtRef.current = remoteState.resetAt;
                }
            }

            remoteActive.forEach((s) => {
                if (s.id) clearUncommittedSession(s.id);
                const canonical = getActiveSessionId(s);
                if (canonical) clearUncommittedSession(canonical);
            });

            const nextActive = chooseActiveSessions(activeSessionsRef.current, remoteActive, remoteHasState);
            if (JSON.stringify(normalizeActiveSessions(activeSessionsRef.current)) !== JSON.stringify(nextActive)) {
                activeSessionsRef.current = nextActive;
                setActiveSessions(nextActive);
            }

            // Merge remote custom subjects with local ones so they sync across devices
            const remoteCustom = Array.isArray(remoteState?.customSubjects) ? remoteState.customSubjects : [];
            const currentCustom = customSubjectsRef.current;
            const mergedCustom =
                remoteCustom.length > 0 ? [...new Set([...currentCustom, ...remoteCustom])] : currentCustom;
            if (mergedCustom.length !== currentCustom.length) {
                customSubjectsRef.current = mergedCustom;
                setCustomSubjects(mergedCustom);
            }

            const remoteControls = normalizeControls(remoteState?.timerControls);
            const currentControls = normalizeControls(timerControlsRef.current);
            const activeKeySet = new Set(nextActive.flatMap((s) => [s.id, getActiveSessionId(s)].filter(Boolean)));
            const mergedControls = {};
            activeKeySet.forEach((id) => {
                const rem = remoteControls[id];
                const cur = currentControls[id];
                if (rem && cur) {
                    const remTs = rem.updatedAt ? new Date(rem.updatedAt).getTime() : NaN;
                    const curTs = cur.updatedAt ? new Date(cur.updatedAt).getTime() : NaN;
                    if (Number.isFinite(remTs) && Number.isFinite(curTs)) {
                        mergedControls[id] = remTs >= curTs ? rem : cur;
                    } else {
                        mergedControls[id] = rem;
                    }
                } else if (rem || cur) {
                    mergedControls[id] = rem || cur;
                }
            });
            if (JSON.stringify(currentControls) !== JSON.stringify(mergedControls)) {
                timerControlsRef.current = mergedControls;
                setTimerControls(mergedControls);
            }

            // Adopted state is marked as synced so adopting a remote snapshot never triggers an echo push
            if (remoteHasState) {
                lastSyncedStateRef.current = serializeTimerState(nextActive, mergedCustom, mergedControls);
            }
        },
        [reconcileRemoteSessions]
    );

    // Republishes this device's view when it still differs from the server, with
    // a short cooldown so a disagreement can never turn into a request loop.
    const republishIfDiverged = useCallback(
        ({ bypassCooldown = false } = {}) => {
            // Only republish if this device has an unpushed local decision
            if (intentRef.current === pushedIntentRef.current) return;
            const now = Date.now();
            if (!bypassCooldown && now - lastPublishRef.current < 3000) return;
            const serialized = serializeTimerState(
                activeSessionsRef.current,
                customSubjectsRef.current,
                timerControlsRef.current
            );
            if (serialized === lastSyncedStateRef.current) return;
            lastPublishRef.current = now;
            bumpIntent();
        },
        [bumpIntent]
    );

    const pullTimerState = useCallback(
        async ({ includeSessions = false } = {}) => {
            const requestedAt = Date.now();
            let applied = false;
            try {
                if (includeSessions) {
                    const reqStartedAt = Date.now();
                    const [profileRes, sessionsRes] = await Promise.all([
                        apiFetch('/api/auth/me'),
                        apiFetch('/api/timer/sessions')
                    ]);
                    const reqFinishedAt = Date.now();
                    if (!profileRes.ok) throw new Error(`HTTP ${profileRes.status}`);
                    const profile = await profileRes.json();
                    updateServerClockSkew(profile?.serverNow, reqStartedAt, reqFinishedAt);

                    let remoteSessions = null;
                    if (sessionsRes.ok) {
                        remoteSessions = normalizeSessions(await sessionsRes.json());
                        lastSessionsFetchRef.current = Date.now();
                    } else {
                        // Keep local sessions when the fetch fails — replacing with
                        // [] would wipe locally recorded history.
                        console.warn('Failed to load remote sessions: HTTP', sessionsRes.status);
                    }

                    // A local start/stop made while this request was in flight is newer
                    // than the snapshot it returns — never let it clobber that change.
                    if (lastLocalChangeRef.current > requestedAt) return false;
                    applyRemoteTimerState(profile?.study_timer_state ?? null, remoteSessions);
                    applied = true;
                } else {
                    const reqStartedAt = Date.now();
                    const stateRes = await apiFetch('/api/timer/state');
                    const reqFinishedAt = Date.now();
                    if (!stateRes.ok) throw new Error(`HTTP ${stateRes.status}`);
                    const payload = await stateRes.json();
                    updateServerClockSkew(payload?.serverNow, reqStartedAt, reqFinishedAt);

                    if (lastLocalChangeRef.current > requestedAt) return false;
                    const prevActiveIds = activeSessionsRef.current.map((s) => getActiveSessionId(s)).filter(Boolean);
                    applyRemoteTimerState(payload?.study_timer_state ?? null);
                    applied = true;

                    // If an active timer was stopped elsewhere (or our cached completed list is stale),
                    // fetch /api/timer/sessions right away so Today totals converge immediately.
                    const nextActiveIds = new Set(
                        activeSessionsRef.current.map((s) => getActiveSessionId(s)).filter(Boolean)
                    );
                    const stoppedRemotely = prevActiveIds.some((id) => !nextActiveIds.has(id));
                    const staleSessions =
                        document.visibilityState === 'visible' && Date.now() - lastSessionsFetchRef.current >= 30000;
                    if (stoppedRemotely || staleSessions) {
                        const sessionsRes = await apiFetch('/api/timer/sessions');
                        if (sessionsRes.ok && lastLocalChangeRef.current <= requestedAt) {
                            const remoteSessions = normalizeSessions(await sessionsRes.json());
                            lastSessionsFetchRef.current = Date.now();
                            await reconcileRemoteSessions(remoteSessions);
                        }
                    }
                }
            } catch (error) {
                console.warn('Failed to sync study timer state', error);
            } finally {
                if (mountedRef.current) {
                    const isInitialLoad = !hasLoadedRemoteRef.current;
                    hasLoadedRemoteRef.current = true;
                    // Push any local changes made before initial load completed, or
                    // republish if this device's unpushed intent still diverges.
                    if (applied || isInitialLoad || intentRef.current !== pushedIntentRef.current) {
                        republishIfDiverged({ bypassCooldown: isInitialLoad || !applied });
                    }
                }
            }
            return applied;
        },
        [applyRemoteTimerState, reconcileRemoteSessions, republishIfDiverged, updateServerClockSkew]
    );

    useEffect(() => {
        pullTimerState({ includeSessions: true });
    }, [pullTimerState]);

    useEffect(() => {
        if (!hasLoadedRemoteRef.current) return;

        const intent = intentRef.current;
        if (intent === pushedIntentRef.current) {
            // Nothing local happened since the last successful write — this render
            // is only the result of adopting another device's snapshot.
            pendingPushRef.current = null;
            return;
        }

        const nextState = buildTimerState([], activeSessions, customSubjects, resetAtRef.current, timerControls);
        const serialized = serializeTimerState(activeSessions, customSubjects, timerControls);
        if (serialized === lastSyncedStateRef.current) {
            // The server already has this exact state; nothing to send.
            pendingPushRef.current = null;
            pushedIntentRef.current = intent;
            return;
        }

        if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
        syncReqSeqRef.current += 1;
        const localSeq = syncReqSeqRef.current;
        // Track the payload until it is either PUT successfully or queued — the
        // unmount flush below picks it up if the component dies mid-debounce
        // (e.g. mobile tab switch within 150 ms of pressing stop).
        pendingPushRef.current = nextState;
        syncTimerRef.current = window.setTimeout(async () => {
            pendingPushRef.current = null;
            pushInFlightRef.current = true;
            // Stamp at send time so a delayed debounce never publishes an older
            // `updatedAt` than the change it represents (the server orders by it).
            const outgoing = { ...nextState, updatedAt: new Date(toServerTimeMs()).toISOString() };
            try {
                const reqStartedAt = Date.now();
                const response = await apiFetch('/api/auth/me', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ study_timer_state: outgoing })
                });
                const reqFinishedAt = Date.now();
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                if (syncReqSeqRef.current === localSeq) {
                    pushedIntentRef.current = intent;
                    lastSyncedStateRef.current = serialized;
                    // Adopt whatever the server kept: it drops stale sessions from
                    // devices that have not seen a stop yet, and the answer tells
                    // this device what actually won.
                    const body = await response.json().catch(() => null);
                    updateServerClockSkew(body?.serverNow, reqStartedAt, reqFinishedAt);
                    if (intentRef.current === intent && body?.study_timer_state !== undefined) {
                        applyRemoteTimerState(body.study_timer_state);
                    }
                }
            } catch (error) {
                console.warn('Failed to sync study timer state', error);
                if (syncReqSeqRef.current === localSeq) {
                    await queueMutation('timer_state_update', 'PUT', '/api/auth/me', { study_timer_state: outgoing });
                }
            } finally {
                pushInFlightRef.current = false;
            }
        }, 150);

        return () => {
            if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
        };
    }, [
        activeSessions,
        customSubjects,
        timerControls,
        intentSeq,
        applyRemoteTimerState,
        toServerTimeMs,
        updateServerClockSkew
    ]);

    // On unmount, flush any still-pending timer state to the outbox so a stop
    // made right before unmount is never silently dropped.
    useEffect(
        () => () => {
            if (syncTimerRef.current) {
                window.clearTimeout(syncTimerRef.current);
                syncTimerRef.current = null;
            }
            const pending = pendingPushRef.current;
            if (pending) {
                pendingPushRef.current = null;
                queueMutation('timer_state_update', 'PUT', '/api/auth/me', { study_timer_state: pending }).catch(
                    (err) => console.warn('Failed to queue pending timer state on unmount', err)
                );
            }
        },
        []
    );

    // Cross-device propagation: other devices may start/stop timers at any time.
    // Without a periodic pull an app left open (or restored from "close all")
    // keeps showing a timer that was stopped elsewhere until it is resumed.
    useEffect(() => {
        const poll = () => {
            if (document.visibilityState !== 'visible' && activeSessionsRef.current.length === 0) return;
            if (!hasLoadedRemoteRef.current || mountedRef.current === false) return;
            if (pendingPushRef.current || pushInFlightRef.current) return;
            pullTimerState({ includeSessions: false });
        };
        // When active timers are running, poll every 5s for snappy cross-device sync.
        // When idle, poll every 8s while visible so new timers on another device appear promptly.
        const pollInterval = activeSessions.length > 0 ? 5000 : 8000;
        const interval = window.setInterval(poll, pollInterval);
        return () => window.clearInterval(interval);
    }, [activeSessions.length, pullTimerState]);

    // Full re-sync (state + completed sessions) when the app is resumed, the tab
    // regains focus, or the page becomes visible again.
    useEffect(() => {
        const syncNow = () => {
            if (!hasLoadedRemoteRef.current) return;
            pullTimerState({ includeSessions: true });
        };
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') syncNow();
        };

        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('focus', syncNow);

        let appStateListener = null;
        let cancelled = false;
        if (Capacitor.isNativePlatform()) {
            // Android/iOS WebViews do not reliably fire visibilitychange when the
            // app is resumed from recents, so hook the native event too.
            CapacitorApp.addListener('appStateChange', ({ isActive }) => {
                if (isActive) syncNow();
            })
                .then((listener) => {
                    if (cancelled) {
                        listener.remove();
                        return;
                    }
                    appStateListener = listener;
                })
                .catch(() => {});
        }

        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('focus', syncNow);
            if (appStateListener) appStateListener.remove();
        };
    }, [pullTimerState]);

    useEffect(() => {
        const interval = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(interval);
    }, []);

    const effectiveNow = toServerTimeMs(now);

    // Mirror all active sessions into the Android live activities / Origin Island.
    useEffect(() => {
        if (activeSessions.length === 0) {
            islandActivityService.syncGroup('deepWork', []);
            return;
        }
        const descriptors = activeSessions.map((active) => {
            const canonicalId = getActiveSessionId(active);
            const control = timerControls[canonicalId];
            const elapsedMs = getElapsedMs(active, timerControls, effectiveNow);
            const targetMs = control?.targetMs || null;
            const remainingMs = targetMs ? Math.max(0, targetMs - elapsedMs) : null;
            const paused = Boolean(control?.paused);
            return {
                id: canonicalId,
                key: `deepWork:${canonicalId}`,
                kind: 'deepWork',
                subject: active.subject,
                startedAt: active.startedAt,
                elapsedMs,
                durationMs: targetMs || undefined,
                remainingMs: remainingMs ?? undefined,
                expectedEndAt: targetMs && !paused ? now + remainingMs : undefined,
                progress: targetMs ? Math.min(100, Math.round((elapsedMs * 100) / targetMs)) : undefined,
                state: paused ? 'paused' : 'running',
                screen: 'timer'
            };
        });
        islandActivityService.syncGroup('deepWork', descriptors);
    }, [now, effectiveNow, activeSessions, timerControls]);

    // Finish a targeted session when its clock runs out.
    useEffect(() => {
        activeSessions.forEach((active) => {
            const id = active.id;
            const control = timerControls[getActiveSessionId(active)];
            if (!control?.targetMs || control.paused || completingRef.current.has(id)) return;
            if (getElapsedMs(active, timerControls, effectiveNow) < control.targetMs) return;
            completingRef.current.add(id);
            stopTimer(id);
        });
    }, [effectiveNow, activeSessions, timerControls]);

    // Day-boundary split for all active sessions
    useEffect(() => {
        if (activeSessions.length === 0) return;

        const dayStart = getStudyDayStart(new Date(effectiveNow), resetOffsetHours);
        const needsSplit = [];

        activeSessions.forEach((active) => {
            const startedAt = new Date(active.startedAt);
            if (startedAt.getTime() < dayStart.getTime()) needsSplit.push(active);
        });

        if (needsSplit.length === 0) return;

        needsSplit.forEach((active) => {
            const splitDuration = getElapsedMs(active, timerControlsRef.current, dayStart.getTime());
            if (splitDuration > 0) {
                addCompletedSession({
                    id: `${active.startedAt}_${active.subject}_split`,
                    subject: active.subject,
                    startedAt: active.startedAt,
                    endedAt: dayStart.toISOString(),
                    durationMs: splitDuration
                });
            }
        });

        const splitStamp = new Date(toServerTimeMs()).toISOString();
        setTimerControls((prev) => {
            const next = { ...prev };
            needsSplit.forEach((active) => {
                const id = getActiveSessionId(active);
                if (next[id])
                    next[id] = {
                        ...next[id],
                        accumulatedMs: 0,
                        resumedAt: dayStart.toISOString(),
                        updatedAt: splitStamp
                    };
            });
            return next;
        });
        setActiveSessions((prev) =>
            prev.map((active) => {
                if (needsSplit.some((s) => s.id === active.id)) {
                    return { ...active, startedAt: dayStart.toISOString() };
                }
                return active;
            })
        );
        bumpIntent();
    }, [activeSessions, effectiveNow, resetOffsetHours]); // eslint-disable-line react-hooks/exhaustive-deps

    const dayStart = useMemo(
        () => getStudyDayStart(new Date(effectiveNow), resetOffsetHours),
        [effectiveNow, resetOffsetHours]
    );
    const dayEnd = useMemo(
        () => getNextStudyDayStart(new Date(effectiveNow), resetOffsetHours),
        [effectiveNow, resetOffsetHours]
    );
    // eslint-disable-next-line no-unused-vars
    const _dayKey = useMemo(
        () => getDayKey(new Date(effectiveNow), resetOffsetHours),
        [effectiveNow, resetOffsetHours]
    );

    const totals = useMemo(() => {
        const bySubject = {};
        sessions.forEach((session) => {
            const duration = getSessionDurationForDay(session, dayStart, dayEnd);
            if (duration <= 0) return;
            bySubject[session.subject] = (bySubject[session.subject] || 0) + duration;
        });

        activeSessions.forEach((active) => {
            const startedAt = new Date(active.startedAt).getTime();
            const dayStartMs = dayStart.getTime();
            const endMs = Math.min(effectiveNow, dayEnd.getTime());
            const duration =
                startedAt >= dayStartMs
                    ? getElapsedMs(active, timerControls, endMs)
                    : Math.min(getElapsedMs(active, timerControls, endMs), Math.max(0, endMs - dayStartMs));
            bySubject[active.subject] = (bySubject[active.subject] || 0) + duration;
        });

        const total = Object.values(bySubject).reduce((sum, value) => sum + value, 0);
        return { total, bySubject };
    }, [activeSessions, dayEnd, dayStart, effectiveNow, sessions, timerControls]);

    const totalActiveElapsed = activeSessions.reduce((sum, active) => {
        return sum + getElapsedMs(active, timerControls, effectiveNow);
    }, 0);
    const totalStudyMinutes = Math.floor(totals.total / 60000);
    const activeStudyMinutes = Math.floor(totalActiveElapsed / 60000);

    useEffect(() => {
        window.dispatchEvent(
            new CustomEvent('snowball-study-presence', {
                detail: {
                    isActive: activeSessions.length > 0,
                    subject: activeSessions[0]?.subject || selectedSubject,
                    totalMinutes: totalStudyMinutes,
                    activeMinutes: activeStudyMinutes
                }
            })
        );
    }, [activeSessions, activeStudyMinutes, selectedSubject, totalStudyMinutes]);

    const logMomentum = async (durationMs) => {
        if (durationMs < 60000) return;
        try {
            await apiFetch('/api/activity/log', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    type: 'DEEP_WORK',
                    score: Math.max(0.5, Math.min(6, durationMs / 1800000))
                })
            });
        } catch (error) {
            console.error('Failed to log study momentum', error);
        }
    };

    const addCompletedSession = async (sessionData) => {
        setSessions((prev) => mergeStudySessions(prev, [sessionData]));
        // client_id makes the create idempotent: outbox replays and lost-response
        // retries upsert instead of inserting a duplicate row.
        const payload = {
            client_id: sessionData.id,
            subject: sessionData.subject,
            started_at: sessionData.startedAt,
            ended_at: sessionData.endedAt,
            duration_ms: sessionData.durationMs
        };
        inFlightSessionMutationRef.current += 1;
        try {
            const res = await apiFetch('/api/timer/sessions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error();
            // Server may return the existing (possibly updated) session on a
            // duplicate-start collision. Adopt its data so the local list
            // matches the DB (which only keeps one row per startedAt).
            try {
                const serverSession = await res.json();
                if (serverSession?.id) {
                    setSessions((prev) =>
                        mergeStudySessions(prev, [
                            {
                                id: serverSession.id,
                                subject: serverSession.subject,
                                startedAt: serverSession.startedAt,
                                endedAt: serverSession.endedAt,
                                durationMs: serverSession.durationMs
                            }
                        ])
                    );
                }
            } catch (_parseErr) {
                /* 204 or non-JSON is fine */
            }
        } catch (_error) {
            await queueMutation('study_session_create', 'POST', '/api/timer/sessions', payload);
        } finally {
            inFlightSessionMutationRef.current = Math.max(0, inFlightSessionMutationRef.current - 1);
        }
    };

    const startTimer = () => {
        if (activeSessions.length >= MAX_CONCURRENT_TIMERS) return;
        if (activeSessions.some((s) => s.subject === selectedSubject)) return;
        const startedAt = new Date(toServerTimeMs()).toISOString();
        const newSession = {
            id: `active_${Date.now()}`,
            subject: selectedSubject,
            startedAt
        };
        markUncommittedSession(newSession.id);
        setTimerControls((prev) => ({
            ...prev,
            [newSession.id]: {
                targetMs: targetMinutes > 0 ? targetMinutes * 60000 : null,
                accumulatedMs: 0,
                resumedAt: startedAt,
                paused: false,
                updatedAt: startedAt
            }
        }));
        setActiveSessions((prev) => [...prev, newSession]);
        bumpIntent();
    };

    const setTimerPaused = (activeId, paused) => {
        const active = activeSessions.find((s) => s.id === activeId || getActiveSessionId(s) === activeId);
        if (!active) return;
        const id = getActiveSessionId(active);
        setTimerControls((prev) => {
            const control = normalizeControls(prev)[id] || {
                targetMs: null,
                accumulatedMs: 0,
                resumedAt: active.startedAt,
                paused: false
            };
            if (control.paused === paused) return prev;
            const serverNowMs = toServerTimeMs();
            const stamp = new Date(serverNowMs).toISOString();
            return {
                ...prev,
                [id]: paused
                    ? {
                          ...control,
                          accumulatedMs: getElapsedMs(active, prev, serverNowMs),
                          paused: true,
                          updatedAt: stamp
                      }
                    : { ...control, resumedAt: stamp, paused: false, updatedAt: stamp }
            };
        });
        bumpIntent();
    };

    const togglePauseTimer = (activeId) => {
        const active = activeSessions.find((s) => s.id === activeId || getActiveSessionId(s) === activeId);
        if (!active) return;
        const id = getActiveSessionId(active);
        const paused = Boolean(timerControlsRef.current[id]?.paused);
        setTimerPaused(active.id, !paused);
    };

    const stopTimer = async (activeId) => {
        const active = activeSessions.find((s) => s.id === activeId || getActiveSessionId(s) === activeId);
        if (!active) return;
        const canonicalId = getActiveSessionId(active);
        // Record the stop before anything async — this id is never adopted again,
        // even if another device republishes the snapshot it still has.
        markStoppedSessions([active.id, canonicalId]);
        clearUncommittedSession(active.id);
        clearUncommittedSession(canonicalId);
        const endedAt = new Date(toServerTimeMs());
        const durationMs = getElapsedMs(active, timerControlsRef.current, endedAt.getTime());

        if (durationMs > 0) {
            addCompletedSession({
                id: `${active.startedAt}_${endedAt.toISOString()}`,
                subject: active.subject,
                startedAt: active.startedAt,
                endedAt: endedAt.toISOString(),
                durationMs
            });
            logMomentum(durationMs);
        }
        setActiveSessions((prev) => prev.filter((s) => s.id !== active.id && getActiveSessionId(s) !== canonicalId));
        setTimerControls((prev) => {
            const next = { ...prev };
            delete next[active.id];
            delete next[canonicalId];
            return next;
        });
        completingRef.current.delete(active.id);
        bumpIntent();
    };

    actionsRef.current = { setTimerPaused, stopTimer };

    useEffect(() => {
        const handleTimerAction = (event) => {
            const { id, action } = event.detail || {};
            const active = activeSessionsRef.current.find(
                (session) => session.id === id || getActiveSessionId(session) === id
            );
            if (!active || !actionsRef.current) return;
            if (action === 'pause') actionsRef.current.setTimerPaused(active.id, true);
            if (action === 'resume') actionsRef.current.setTimerPaused(active.id, false);
            if (action === 'stop') actionsRef.current.stopTimer(active.id);
        };
        window.addEventListener(TIMER_ACTION_EVENT, handleTimerAction);
        return () => window.removeEventListener(TIMER_ACTION_EVENT, handleTimerAction);
    }, []);

    useEffect(() => {
        if (islandActionOwner) return undefined;
        islandActionOwner = true;
        let handle;
        islandActivityService
            .onAction(({ kind, id, action }) => {
                if (kind !== 'deepWork' || !actionsRef.current) return;
                const active = id
                    ? activeSessionsRef.current.find((s) => s.id === id || getActiveSessionId(s) === id)
                    : activeSessionsRef.current[0];
                if (!active) return;
                if (action === 'pause') actionsRef.current.setTimerPaused(active.id, true);
                if (action === 'resume') actionsRef.current.setTimerPaused(active.id, false);
                if (action === 'stop') actionsRef.current.stopTimer(active.id);
            })
            .then((listener) => {
                handle = listener;
            })
            .catch(() => {});
        return () => {
            islandActionOwner = false;
            if (handle) handle.remove();
        };
    }, []);

    const resetToday = async () => {
        const confirmed = await nativeConfirm("Reset today's study timer totals?");
        if (!confirmed) return;

        const idsToStop = activeSessions.flatMap((s) => [s.id, getActiveSessionId(s)].filter(Boolean));
        markStoppedSessions(idsToStop);
        clearAllUncommittedSessions();
        setActiveSessions([]);
        setTimerControls({});
        setSessions((prev) => prev.filter((session) => getSessionDurationForDay(session, dayStart, dayEnd) <= 0));
        resetAtRef.current = new Date(toServerTimeMs()).toISOString();
        bumpIntent();

        const fromISO = dayStart.toISOString();
        const toISO = dayEnd.toISOString();
        inFlightSessionMutationRef.current += 1;
        try {
            // Active timers are synced by the shared state path (bumpIntent above);
            // here we only clear the completed sessions for the day.
            const delRes = await apiFetch(
                `/api/timer/sessions?from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
                { method: 'DELETE' }
            );
            if (!delRes.ok) throw new Error(`DELETE ${delRes.status}`);
        } catch (error) {
            console.warn('Failed to sync timer reset, queueing for later', error);
            await queueMutation(
                'timer_sessions_delete',
                'DELETE',
                `/api/timer/sessions?from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
                {}
            );
        } finally {
            inFlightSessionMutationRef.current = Math.max(0, inFlightSessionMutationRef.current - 1);
        }
    };

    const handleAddManualSession = async (sessionData) => {
        await addCompletedSession({ id: `manual_${Date.now()}`, ...sessionData });
        setShowAddForm(false);
    };

    const handleAddSubject = () => {
        const name = newSubjectName.trim();
        if (!name) return;
        if (subjects.includes(name)) {
            setSelectedSubject(name);
        } else {
            setCustomSubjects((prev) => [...prev, name]);
            setSelectedSubject(name);
            bumpIntent();
        }
        setNewSubjectName('');
        setShowAddSubject(false);
    };

    const handleDeleteSession = async (sessionId) => {
        const confirmed = await nativeConfirm('Delete this study session?');
        if (!confirmed) return;
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        inFlightSessionMutationRef.current += 1;
        try {
            const res = await apiFetch(`/api/timer/sessions/${sessionId}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(`DELETE ${res.status}`);
        } catch (error) {
            console.warn('Failed to delete session remotely, queueing for later', error);
            await queueMutation('timer_session_delete', 'DELETE', `/api/timer/sessions/${sessionId}`, {});
        } finally {
            inFlightSessionMutationRef.current = Math.max(0, inFlightSessionMutationRef.current - 1);
        }
    };

    const handleUpdateSession = async (sessionId, updates) => {
        setSessions((prev) =>
            prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                    ...s,
                    subject: updates.subject || s.subject,
                    startedAt: updates.started_at || s.startedAt,
                    endedAt: updates.ended_at || s.endedAt,
                    durationMs: updates.duration_ms ?? s.durationMs
                };
            })
        );
        inFlightSessionMutationRef.current += 1;
        try {
            await apiFetch(`/api/timer/sessions/${sessionId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updates)
            });
        } catch (error) {
            console.warn('Failed to update session remotely', error);
        } finally {
            inFlightSessionMutationRef.current = Math.max(0, inFlightSessionMutationRef.current - 1);
        }
    };

    const topSubjects = [...new Set([...subjects, ...Object.keys(totals.bySubject)])]
        .map((subject) => ({ subject, duration: totals.bySubject[subject] || 0 }))
        .filter(
            (entry) =>
                entry.duration > 0 ||
                entry.subject === selectedSubject ||
                activeSessions.some((s) => s.subject === entry.subject)
        )
        .sort((a, b) => b.duration - a.duration);

    const canStartNew =
        activeSessions.length < MAX_CONCURRENT_TIMERS && !activeSessions.some((s) => s.subject === selectedSubject);

    return (
        <div
            className="timer-card"
            style={{
                background: 'var(--bg-card)',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border-color)',
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
                boxSizing: 'border-box',
                width: '100%',
                overflow: 'hidden',
                boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
            }}
        >
            {/* Header */}
            <button
                type="button"
                onClick={() => setIsExpanded(!isExpanded)}
                aria-expanded={isExpanded}
                style={{
                    padding: '0.75rem 1rem',
                    background: 'var(--bg-secondary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    cursor: 'pointer',
                    border: 'none',
                    width: '100%',
                    fontFamily: 'inherit',
                    color: 'inherit',
                    textAlign: 'left',
                    borderBottom: isExpanded ? '1px solid var(--border-color)' : 'none'
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                    <BookOpen size={16} style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                        <h3
                            style={{
                                margin: 0,
                                fontSize: '0.85rem',
                                fontWeight: '700',
                                color: 'var(--text-primary)',
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em'
                            }}
                        >
                            Study Timer
                        </h3>
                        {!isExpanded && (
                            <div
                                style={{
                                    fontSize: '0.72rem',
                                    color: 'var(--text-secondary)',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                {formatDuration(totals.total)} today
                                {activeSessions.length > 0
                                    ? ` · ${activeSessions.map((s) => s.subject).join(', ')}`
                                    : ''}
                            </div>
                        )}
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <span
                        style={{
                            fontSize: '0.72rem',
                            color: activeSessions.length > 0 ? 'var(--accent-color)' : 'var(--text-secondary)',
                            fontWeight: 700
                        }}
                    >
                        {activeSessions.length > 0 ? formatClock(totalActiveElapsed) : formatDuration(totals.total)}
                    </span>
                    {isExpanded ? (
                        <ChevronUp size={16} style={{ color: 'var(--text-secondary)' }} />
                    ) : (
                        <ChevronDown size={16} style={{ color: 'var(--text-secondary)' }} />
                    )}
                </div>
            </button>

            {isExpanded && (
                <div style={{ padding: '0.9rem 1rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                    {/* Subject selector row */}
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr auto auto',
                            gap: '0.5rem',
                            alignItems: 'center'
                        }}
                    >
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', minWidth: 0 }}>
                            <span
                                style={{
                                    fontSize: '0.72rem',
                                    color: 'var(--text-secondary)',
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.04em'
                                }}
                            >
                                Subject
                            </span>
                            <select
                                value={selectedSubject}
                                onChange={(event) => {
                                    setSelectedSubject(event.target.value);
                                    window.localStorage.setItem('snowball_last_used_subject', event.target.value);
                                }}
                                style={{
                                    width: '100%',
                                    minWidth: 0,
                                    padding: '0.65rem 0.7rem',
                                    borderRadius: '0.55rem',
                                    border: '1px solid var(--border-color)',
                                    background: 'var(--bg-card)',
                                    color: 'var(--text-primary)',
                                    fontSize: '0.88rem',
                                    fontWeight: 600
                                }}
                            >
                                {subjects.map((subject) => (
                                    <option key={subject} value={subject}>
                                        {subject}
                                    </option>
                                ))}
                            </select>
                        </label>

                        {/* Add subject button */}
                        <button
                            onClick={() => {
                                setShowAddSubject(!showAddSubject);
                                setNewSubjectName('');
                            }}
                            style={{
                                alignSelf: 'end',
                                width: '40px',
                                height: '40px',
                                borderRadius: '0.55rem',
                                border: '1px solid var(--border-color)',
                                background: showAddSubject ? 'var(--accent-color)' : 'var(--bg-card)',
                                color: showAddSubject ? '#fff' : 'var(--text-secondary)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer'
                            }}
                            title="Add new subject"
                        >
                            <Plus size={18} />
                        </button>

                        {/* Start timer button */}
                        <button
                            onClick={canStartNew ? startTimer : undefined}
                            disabled={!canStartNew}
                            style={{
                                alignSelf: 'end',
                                width: '48px',
                                height: '48px',
                                borderRadius: '999px',
                                border: '1px solid var(--accent-color)',
                                background: canStartNew ? 'var(--accent-color)' : 'var(--bg-card)',
                                color: canStartNew ? '#ffffff' : 'var(--text-secondary)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: canStartNew ? 'pointer' : 'not-allowed',
                                boxShadow: '0 8px 18px rgba(0,0,0,0.16)',
                                opacity: canStartNew ? 1 : 0.5
                            }}
                            title={
                                activeSessions.length >= MAX_CONCURRENT_TIMERS
                                    ? `Max ${MAX_CONCURRENT_TIMERS} timers`
                                    : activeSessions.some((s) => s.subject === selectedSubject)
                                      ? 'Already timing this subject'
                                      : 'Start study session'
                            }
                        >
                            <Play size={22} fill="currentColor" style={{ marginLeft: '2px' }} />
                        </button>
                    </div>

                    {/* Optional session target */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span
                            style={{
                                fontSize: '0.72rem',
                                color: 'var(--text-secondary)',
                                fontWeight: 700,
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em'
                            }}
                        >
                            Target
                        </span>
                        <select
                            value={targetMinutes}
                            onChange={(event) => {
                                const minutes = Number(event.target.value);
                                setTargetMinutes(minutes);
                                localStorage.setItem(TARGET_KEY, String(minutes));
                            }}
                            style={{
                                padding: '0.4rem 0.55rem',
                                borderRadius: '0.45rem',
                                border: '1px solid var(--border-color)',
                                background: 'var(--bg-card)',
                                color: 'var(--text-primary)',
                                fontSize: '0.8rem',
                                fontWeight: 600
                            }}
                        >
                            <option value={0}>No limit</option>
                            {(targetMinutes > 0 && !TARGET_PRESETS.includes(targetMinutes)
                                ? [...TARGET_PRESETS, targetMinutes].sort((a, b) => a - b)
                                : TARGET_PRESETS
                            ).map((minutes) => (
                                <option key={minutes} value={minutes}>
                                    {minutes} min
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Add subject inline input */}
                    {showAddSubject && (
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                            <input
                                type="text"
                                aria-label="New subject name"
                                value={newSubjectName}
                                onChange={(e) => setNewSubjectName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleAddSubject();
                                    if (e.key === 'Escape') setShowAddSubject(false);
                                }}
                                placeholder="New subject name..."
                                autoFocus
                                style={{
                                    flex: 1,
                                    minWidth: 0,
                                    padding: '0.5rem 0.65rem',
                                    borderRadius: '0.45rem',
                                    border: '1px solid var(--border-color)',
                                    background: 'var(--bg-card)',
                                    color: 'var(--text-primary)',
                                    fontSize: '0.82rem'
                                }}
                            />
                            <button
                                onClick={handleAddSubject}
                                style={{
                                    padding: '0.45rem 0.6rem',
                                    borderRadius: '0.45rem',
                                    border: 'none',
                                    background: 'var(--btn-primary-bg)',
                                    color: 'var(--btn-primary-text)',
                                    cursor: 'pointer',
                                    fontSize: '0.78rem',
                                    fontWeight: 600
                                }}
                            >
                                Add
                            </button>
                            <button
                                onClick={() => setShowAddSubject(false)}
                                style={{
                                    padding: '0.45rem 0.6rem',
                                    borderRadius: '0.45rem',
                                    border: '1px solid var(--border-color)',
                                    background: 'transparent',
                                    color: 'var(--text-secondary)',
                                    cursor: 'pointer',
                                    fontSize: '0.78rem'
                                }}
                            >
                                Cancel
                            </button>
                        </div>
                    )}

                    {/* Active timer rows */}
                    {activeSessions.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                            {activeSessions.map((active) => {
                                const control = timerControls[getActiveSessionId(active)];
                                const elapsed = getElapsedMs(active, timerControls, effectiveNow);
                                const remaining = control?.targetMs ? Math.max(0, control.targetMs - elapsed) : null;
                                const color = getTagColor(active.subject, tagColors);
                                return (
                                    <div
                                        key={active.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            padding: '0.6rem 0.75rem',
                                            borderRadius: '0.6rem',
                                            border: '1px solid var(--accent-color)',
                                            background: 'var(--bg-card)'
                                        }}
                                    >
                                        <div
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.45rem',
                                                minWidth: 0
                                            }}
                                        >
                                            <span
                                                style={{
                                                    width: '8px',
                                                    height: '8px',
                                                    borderRadius: '999px',
                                                    background: color,
                                                    flexShrink: 0
                                                }}
                                            />
                                            <span
                                                style={{
                                                    fontSize: '0.82rem',
                                                    fontWeight: 650,
                                                    color: 'var(--text-primary)',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap'
                                                }}
                                            >
                                                {active.subject}
                                            </span>
                                        </div>
                                        <div
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.5rem',
                                                flexShrink: 0
                                            }}
                                        >
                                            <span
                                                style={{
                                                    fontSize: '0.85rem',
                                                    fontWeight: 700,
                                                    color: 'var(--accent-color)',
                                                    fontVariantNumeric: 'tabular-nums'
                                                }}
                                            >
                                                {formatClock(elapsed)}
                                                {remaining !== null && (
                                                    <span
                                                        style={{
                                                            fontSize: '0.7rem',
                                                            fontWeight: 600,
                                                            color: 'var(--text-secondary)',
                                                            marginLeft: '0.35rem'
                                                        }}
                                                    >
                                                        / {formatClock(remaining)} left
                                                    </span>
                                                )}
                                            </span>
                                            <button
                                                onClick={() => togglePauseTimer(active.id)}
                                                style={{
                                                    width: '32px',
                                                    height: '32px',
                                                    borderRadius: '999px',
                                                    border: '1px solid var(--accent-color)',
                                                    background: 'var(--bg-card)',
                                                    color: 'var(--accent-color)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    cursor: 'pointer'
                                                }}
                                                title={control?.paused ? 'Resume this timer' : 'Pause this timer'}
                                            >
                                                {control?.paused ? (
                                                    <Play size={13} fill="currentColor" />
                                                ) : (
                                                    <Pause size={13} fill="currentColor" />
                                                )}
                                            </button>
                                            <button
                                                onClick={() => stopTimer(active.id)}
                                                style={{
                                                    width: '32px',
                                                    height: '32px',
                                                    borderRadius: '999px',
                                                    border: '1px solid var(--accent-color)',
                                                    background: 'var(--bg-card)',
                                                    color: 'var(--accent-color)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    cursor: 'pointer'
                                                }}
                                                title="Stop this timer"
                                            >
                                                <Square size={13} fill="currentColor" />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* Today / Active stat cards */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                        <div
                            style={{
                                padding: '0.75rem',
                                borderRadius: '0.75rem',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-color)'
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.35rem',
                                    color: 'var(--text-secondary)',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                    marginBottom: '0.35rem'
                                }}
                            >
                                <Clock size={13} /> Today
                            </div>
                            <div
                                style={{
                                    fontSize: '1.45rem',
                                    fontWeight: 800,
                                    color: 'var(--text-primary)',
                                    fontVariantNumeric: 'tabular-nums'
                                }}
                            >
                                {formatClock(totals.total)}
                            </div>
                        </div>
                        <div
                            style={{
                                padding: '0.75rem',
                                borderRadius: '0.75rem',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-color)'
                            }}
                        >
                            <div
                                style={{
                                    color: 'var(--text-secondary)',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                    marginBottom: '0.35rem'
                                }}
                            >
                                Active ({activeSessions.length})
                            </div>
                            <div
                                style={{
                                    fontSize: '1.45rem',
                                    fontWeight: 800,
                                    color: activeSessions.length > 0 ? 'var(--accent-color)' : 'var(--text-primary)',
                                    fontVariantNumeric: 'tabular-nums'
                                }}
                            >
                                {formatClock(totalActiveElapsed)}
                            </div>
                        </div>
                    </div>

                    {/* Subject totals */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div
                            style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '0.75rem'
                            }}
                        >
                            <span
                                style={{
                                    fontSize: '0.72rem',
                                    color: 'var(--text-secondary)',
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.04em'
                                }}
                            >
                                Subject Totals
                            </span>
                            <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                                <button
                                    onClick={() => setShowAddForm(!showAddForm)}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        cursor: 'pointer',
                                        color: 'var(--accent-color)',
                                        padding: '0.2rem',
                                        display: 'flex',
                                        alignItems: 'center'
                                    }}
                                    title="Add manual session"
                                >
                                    <Plus size={16} />
                                </button>
                                <button
                                    onClick={() => setShowSessionEditor(true)}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        cursor: 'pointer',
                                        color: 'var(--text-secondary)',
                                        padding: '0.2rem',
                                        display: 'flex',
                                        alignItems: 'center'
                                    }}
                                    title="Edit sessions"
                                >
                                    <Edit3 size={14} />
                                </button>
                            </div>
                        </div>

                        {showAddForm && (
                            <AddSessionForm
                                subjects={subjects}
                                onAdd={handleAddManualSession}
                                onCancel={() => setShowAddForm(false)}
                            />
                        )}

                        {topSubjects.slice(0, 6).map(({ subject, duration }) => {
                            const color = getTagColor(subject, tagColors);
                            const width =
                                totals.total > 0 && duration > 0
                                    ? `${Math.max(4, (duration / totals.total) * 100)}%`
                                    : '0%';
                            return (
                                <div key={subject} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                                    <div
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            gap: '0.75rem',
                                            fontSize: '0.8rem'
                                        }}
                                    >
                                        <span
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.45rem',
                                                minWidth: 0,
                                                color: 'var(--text-primary)',
                                                fontWeight: 650
                                            }}
                                        >
                                            <span
                                                style={{
                                                    width: '10px',
                                                    height: '10px',
                                                    borderRadius: '999px',
                                                    background: color,
                                                    flexShrink: 0
                                                }}
                                            />
                                            <span
                                                style={{
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap'
                                                }}
                                            >
                                                {subject}
                                            </span>
                                        </span>
                                        <span
                                            style={{
                                                color: 'var(--text-secondary)',
                                                fontVariantNumeric: 'tabular-nums',
                                                flexShrink: 0
                                            }}
                                        >
                                            {formatDuration(duration)}
                                        </span>
                                    </div>
                                    <div
                                        style={{
                                            height: '6px',
                                            borderRadius: '999px',
                                            background: 'var(--heatmap-empty)',
                                            overflow: 'hidden'
                                        }}
                                    >
                                        <div
                                            style={{ width, height: '100%', borderRadius: '999px', background: color }}
                                        />
                                    </div>
                                </div>
                            );
                        })}

                        {topSubjects.length === 0 && (
                            <div
                                style={{
                                    padding: '0.85rem',
                                    borderRadius: '0.75rem',
                                    background: 'var(--bg-card)',
                                    color: 'var(--text-secondary)',
                                    fontSize: '0.8rem',
                                    textAlign: 'center'
                                }}
                            >
                                Pick a subject and start studying.
                            </div>
                        )}
                    </div>

                    <button
                        onClick={resetToday}
                        style={{
                            alignSelf: 'flex-start',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.45rem 0.65rem',
                            borderRadius: '0.55rem',
                            border: '1px solid var(--border-color)',
                            background: 'transparent',
                            color: 'var(--text-secondary)',
                            cursor: 'pointer',
                            fontSize: '0.78rem',
                            fontWeight: 650
                        }}
                    >
                        <RotateCcw size={14} />
                        Reset Today
                    </button>
                </div>
            )}

            {showSessionEditor && (
                <SessionEditorModal
                    sessions={sessions}
                    dayStart={dayStart}
                    dayEnd={dayEnd}
                    subjects={subjects}
                    tagColors={tagColors}
                    onClose={() => setShowSessionEditor(false)}
                    onDelete={handleDeleteSession}
                    onUpdate={handleUpdateSession}
                />
            )}
        </div>
    );
};

export default DeepWorkTimer;
