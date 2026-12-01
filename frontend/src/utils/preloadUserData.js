import { db, getPendingNoteDeleteIds, getPendingNoteUpdateIds } from '../db/db';
import { apiFetch } from './apiClient.js';
import { checkSpotifyStatus } from './spotifyStatus.js';
import { saveTagColors } from './tagColors.js';

const TIMER_SESSIONS_KEY = 'snowball_study_timer_sessions';
const TIMER_ACTIVE_KEY = 'snowball_study_timer_active';
const TIMER_CONTROLS_KEY = 'snowball_study_timer_controls';
const TIMER_STOPPED_IDS_KEY = 'snowball_study_timer_stopped_ids';
const TIMER_CUSTOM_SUBJECTS_KEY = 'snowball_study_custom_subjects';
const ACTIVE_NOTE_KEY = 'snowball_active_note_id';

const MAX_CONCURRENT_TIMERS = 3;
const MAX_STOPPED_IDS = 500;
const MAX_ACTIVE_SESSION_AGE_MS = 48 * 60 * 60 * 1000;

const normalizeTimerSessions = (value) =>
    Array.isArray(value)
        ? value
              .filter((session) => session?.id && session?.subject && session?.startedAt && session?.endedAt)
              .slice(-500)
        : [];

const normalizeActiveTimerSessions = (value, stoppedSet = new Set()) => {
    const list = Array.isArray(value) ? value : value?.subject && value?.startedAt ? [value] : [];
    const now = Date.now();

    return list
        .filter((session) => {
            if (!session?.subject || !session?.startedAt) return false;
            const startedAtMs = new Date(session.startedAt).getTime();
            if (!Number.isFinite(startedAtMs)) return false;
            if (now - startedAtMs > MAX_ACTIVE_SESSION_AGE_MS) return false;
            const canonical = session.id || `active_${startedAtMs}_${String(session.subject).trim()}`;
            if (stoppedSet.has(session.id) || stoppedSet.has(canonical)) return false;
            return true;
        })
        .slice(0, MAX_CONCURRENT_TIMERS)
        .map((session) => {
            const startedAtMs = new Date(session.startedAt).getTime();
            return {
                id: session.id || `active_${startedAtMs}_${String(session.subject).trim()}`,
                subject: String(session.subject).trim(),
                startedAt: new Date(session.startedAt).toISOString()
            };
        });
};

const normalizeTimerControls = (value) => {
    const result = {};
    if (!value || typeof value !== 'object') return result;
    Object.entries(value).forEach(([id, control]) => {
        if (!id || !control || typeof control !== 'object') return;
        const targetMs = Number(control.targetMs);
        const accumulatedMs = Number(control.accumulatedMs);
        const resumedAt = new Date(control.resumedAt).getTime();
        result[id] = {
            targetMs: Number.isFinite(targetMs) && targetMs > 0 ? targetMs : null,
            accumulatedMs: Number.isFinite(accumulatedMs) && accumulatedMs >= 0 ? accumulatedMs : 0,
            resumedAt: Number.isFinite(resumedAt) ? new Date(resumedAt).toISOString() : null,
            paused: Boolean(control.paused)
        };
    });
    return result;
};

/**
 * Persists user profile fields (tag colors, reset offset, profile record)
 * to IndexedDB and localStorage without clearing auth tokens in `db.stats`.
 */
export const applyUserProfileLocally = async (authUser) => {
    if (!authUser?.id) return;

    await db.profile.put({ id: 'me', ...authUser });

    if (authUser.tag_colors && typeof authUser.tag_colors === 'object') {
        saveTagColors(authUser.tag_colors);
        window.dispatchEvent(new Event('snowball-tag-colors-changed'));
    }

    const existingLifetimeStats = await db.stats.get('lifetime');
    await db.stats.put({
        id: 'lifetime',
        user_offset: authUser.reset_offset_hours || 0,
        data: existingLifetimeStats?.data || {}
    });
};

const preloadTasks = async ({ authUser, onTasksLoaded, checkAndResetTasks }) => {
    const response = await apiFetch(`/api/tasks?_t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return;

    const data = await response.json();
    const taskList = Array.isArray(data) ? data : [];

    const pendingTaskMutations = await db.outbox.where('type').startsWith('task_').count();
    if (pendingTaskMutations === 0) {
        await db.tasks.clear();
    }
    if (taskList.length > 0) {
        await db.tasks.bulkPut(taskList);
    }

    onTasksLoaded?.(taskList);
    await checkAndResetTasks?.(authUser?.reset_offset_hours || 0);
};

const preloadNotes = async () => {
    const response = await apiFetch('/api/notes');
    if (!response.ok) return;

    const cloudNotes = await response.json();
    if (!Array.isArray(cloudNotes)) return;

    const [deletedIds, pendingUpdateIds] = await Promise.all([getPendingNoteDeleteIds(), getPendingNoteUpdateIds()]);
    const cloudIds = new Set();

    for (const cloudNote of cloudNotes) {
        const cloudId = String(cloudNote.note_id);
        cloudIds.add(cloudId);
        if (deletedIds.has(cloudId)) continue;

        const localNote = await db.notes.get(cloudId);
        const cloudUpdated = new Date(cloudNote.updated_at).getTime();
        const localUpdated = localNote?.updatedAt || 0;

        if (!localNote || (!pendingUpdateIds.has(cloudId) && cloudUpdated > localUpdated)) {
            await db.notes.put({
                id: cloudId,
                title: cloudNote.title,
                content: cloudNote.content,
                updatedAt: cloudUpdated,
                syncedAt: Date.now()
            });
        }
    }

    if (cloudNotes.length > 0) {
        const localNotes = await db.notes.toArray();
        for (const localNote of localNotes) {
            const localId = String(localNote.id);
            if (
                localNote.syncedAt &&
                !cloudIds.has(localId) &&
                !pendingUpdateIds.has(localId) &&
                !deletedIds.has(localId)
            ) {
                await db.notes.delete(localId);
                await db.noteSecrets.delete(localId);
            }
        }
    }

    const currentActiveId = localStorage.getItem(ACTIVE_NOTE_KEY);
    const activeExists = currentActiveId ? await db.notes.get(currentActiveId) : null;
    if (!activeExists) {
        const allLocal = await db.notes.toArray();
        if (allLocal.length > 0) {
            const latest = allLocal.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
            localStorage.setItem(ACTIVE_NOTE_KEY, latest.id);
        } else {
            localStorage.removeItem(ACTIVE_NOTE_KEY);
        }
    }
    window.dispatchEvent(new Event('snowball-active-note-changed'));
};

const preloadTimer = async ({ authUser }) => {
    const hasEmbeddedState = Boolean(authUser && Object.hasOwn(authUser, 'study_timer_state'));

    const [sessionsRes, stateRes] = await Promise.all([
        apiFetch('/api/timer/sessions'),
        hasEmbeddedState ? Promise.resolve(null) : apiFetch('/api/timer/state')
    ]);

    if (sessionsRes?.ok) {
        const rawSessions = await sessionsRes.json();
        const normalizedSessions = normalizeTimerSessions(rawSessions);
        localStorage.setItem(TIMER_SESSIONS_KEY, JSON.stringify(normalizedSessions));
    }

    let remoteState = hasEmbeddedState ? authUser.study_timer_state : null;
    if (!hasEmbeddedState && stateRes?.ok) {
        const statePayload = await stateRes.json();
        remoteState = statePayload?.study_timer_state ?? null;
    }

    if (remoteState) {
        const stoppedIds = Array.isArray(remoteState.stoppedIds)
            ? remoteState.stoppedIds.filter(Boolean).slice(-MAX_STOPPED_IDS)
            : [];
        localStorage.setItem(TIMER_STOPPED_IDS_KEY, JSON.stringify(stoppedIds));

        const activeSessions = normalizeActiveTimerSessions(
            remoteState.activeSessions || (remoteState.activeSession ? [remoteState.activeSession] : []),
            new Set(stoppedIds)
        );
        if (activeSessions.length > 0) {
            localStorage.setItem(TIMER_ACTIVE_KEY, JSON.stringify(activeSessions));
        } else {
            localStorage.removeItem(TIMER_ACTIVE_KEY);
        }

        const customSubjects = Array.isArray(remoteState.customSubjects)
            ? remoteState.customSubjects.filter((s) => typeof s === 'string')
            : [];
        localStorage.setItem(TIMER_CUSTOM_SUBJECTS_KEY, JSON.stringify(customSubjects));

        const timerControls = normalizeTimerControls(remoteState.timerControls);
        localStorage.setItem(TIMER_CONTROLS_KEY, JSON.stringify(timerControls));
    }

    window.dispatchEvent(new Event('snowball-study-sessions-changed'));
};

const preloadHeatmap = async () => {
    const res = await apiFetch('/api/activity/heatmap');
    if (!res.ok) return;
    const data = await res.json();
    const map = Array.isArray(data)
        ? data.reduce((acc, curr) => {
              acc[curr.date] = curr.totalScore;
              return acc;
          }, {})
        : {};
    await db.heatmap.put({ id: 'history', data: map });
};

const preloadArchivedTasks = async () => {
    const res = await apiFetch('/api/tasks/history');
    if (!res.ok) return;
    const historyData = await res.json();
    const list = Array.isArray(historyData) ? historyData : [];
    await db.heatmap.put({ id: 'archivedTasks', data: list });
};

const preloadHabitLogs = async () => {
    const res = await apiFetch('/api/habits/history');
    if (!res.ok) return;
    const habitLogs = await res.json();
    const list = Array.isArray(habitLogs) ? habitLogs : [];
    await db.heatmap.put({ id: 'habitLogs', data: list });
};

const preloadFriends = async () => {
    const res = await apiFetch('/api/friends');
    if (!res.ok) return;
    const payload = await res.json().catch(() => null);
    if (!payload) return;
    await db.profile.put({
        id: 'friends',
        data: {
            friends: payload?.friends || [],
            incoming: payload?.incoming || [],
            outgoing: payload?.outgoing || []
        }
    });
};

const preloadCalendarEvents = async () => {
    const res = await apiFetch('/api/calendar/events');
    if (!res.ok) return;
    const data = await res.json();
    if (!Array.isArray(data)) return;

    await db.calendarEvents.clear();
    if (data.length > 0) {
        await db.calendarEvents.bulkPut(data);
    }
    await db.profile.put({ id: 'calendarEventsMeta', syncedAt: Date.now() });
};

const preloadSpotify = async (onSpotifyStatusLoaded) => {
    const result = await checkSpotifyStatus();
    if (result && !result.isTemporary) {
        onSpotifyStatusLoaded?.(result.connected);
    }
};

/**
 * Clears user-scoped localStorage caches on logout while preserving device UI
 * preferences (theme, style, intensity, zoom level).
 */
export const clearUserLocalStorageCaches = () => {
    const keys = [
        ACTIVE_NOTE_KEY,
        TIMER_SESSIONS_KEY,
        TIMER_ACTIVE_KEY,
        TIMER_CONTROLS_KEY,
        TIMER_STOPPED_IDS_KEY,
        TIMER_CUSTOM_SUBJECTS_KEY,
        'snowball_study_timer_uncommitted_ids',
        'snowball_last_used_subject',
        'snowball_tag_colors',
        'snowball_spotify_connected',
        'snowball_dashboard_cards'
    ];
    for (const key of keys) {
        try {
            localStorage.removeItem(key);
        } catch {
            /* storage unavailable */
        }
    }
};

/**
 * Fetches and caches all core user datasets and lazy UI chunks while the
 * loading animation is visible so every tab renders populated immediately.
 */
export const preloadAllUserData = async ({
    authUser,
    fetchHabits,
    fetchStats,
    onTasksLoaded,
    onSpotifyStatusLoaded,
    checkAndResetTasks,
    chunkLoaders = [],
    timeoutMs = 12000
}) => {
    const preloadPromise = Promise.allSettled([
        applyUserProfileLocally(authUser),
        preloadTasks({ authUser, onTasksLoaded, checkAndResetTasks }),
        fetchHabits?.(),
        fetchStats?.(),
        preloadNotes(),
        preloadTimer({ authUser }),
        preloadHeatmap(),
        preloadArchivedTasks(),
        preloadHabitLogs(),
        preloadFriends(),
        preloadCalendarEvents(),
        preloadSpotify(onSpotifyStatusLoaded),
        ...chunkLoaders.map((loadChunk) => loadChunk())
    ]);

    const timeoutPromise = new Promise((resolve) => {
        setTimeout(resolve, timeoutMs);
    });

    await Promise.race([preloadPromise, timeoutPromise]);
};
