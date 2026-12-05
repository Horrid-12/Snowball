import { apiFetch } from '../../utils/apiClient.js';
import { getTagColor, loadTagColors, saveTagColors, syncTagColorsToServer } from '../../utils/tagColors.js';
import { diffOwnedSubjects, STORAGE_KEYS } from '../OnboardingConfig.js';
import { writeLocalProgress } from './ProgressPersistence.js';

const safeGet = (key) => {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
};

const safeSet = (key, value) => {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch {
        return false;
    }
};

const parseList = (key) => {
    try {
        const raw = safeGet(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const unique = (values, maxLength = 60) => {
    const seen = new Set();
    const result = [];
    for (const value of values) {
        const text = String(value || '')
            .trim()
            .slice(0, maxLength);
        const key = text.toLowerCase();
        if (!text || seen.has(key)) continue;
        seen.add(key);
        result.push(text);
    }
    return result;
};

/**
 * Removes onboarding-deleted subjects from the server copy of the timer
 * state; otherwise the timer re-merges them back on its next pull. The
 * fetched state is written straight back with only customSubjects changed.
 */
const pruneRemovedTimerSubjects = async (removedSubjects) => {
    if (!removedSubjects.length) return;
    try {
        const profileResponse = await apiFetch('/api/auth/me');
        if (!profileResponse.ok) return;
        const profile = await profileResponse.json().catch(() => null);
        const timerState = profile?.study_timer_state;
        const remoteSubjects = Array.isArray(timerState?.customSubjects) ? timerState.customSubjects : null;
        if (!remoteSubjects) return;
        const filtered = remoteSubjects.filter(
            (subject) =>
                !removedSubjects.some((removed) => String(removed).toLowerCase() === String(subject).toLowerCase())
        );
        if (filtered.length === remoteSubjects.length) return;
        await apiFetch('/api/auth/me', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ study_timer_state: { ...timerState, customSubjects: filtered } })
        });
    } catch {
        /* Next onboarding change retries; timer local state is already pruned. */
    }
};

/**
 * Applies the canonical onboarding preferences to the local feature stores
 * that the existing Snowball widgets already read. Nothing here introduces a
 * second preference source: each key is owned by the feature that consumes it.
 */
export const applyOnboardingPreferencesToDevice = (state, { force = false } = {}) => {
    if (!state) return;
    const setIfNeeded = (key, value) => {
        if (!force && safeGet(key) !== null) return;
        safeSet(key, value);
    };

    const targetMinutes = Number(state.study?.targetMinutes);
    if (Number.isFinite(targetMinutes) && targetMinutes > 0) {
        setIfNeeded(STORAGE_KEYS.targetMinutes, String(Math.round(targetMinutes)));
    }

    const ownedSubjects = unique([
        ...(Array.isArray(state.workspace?.subjects) ? state.workspace.subjects : []),
        ...(Array.isArray(state.study?.subjects) ? state.study.subjects : [])
    ]);
    // One-time migration: setups created before owned-tracking have no
    // baseline key. For an in-progress setup, treat currently stored timer
    // subjects as previously owned so tags removed before this fix prune
    // on the next apply. Completed/review setups start with an empty
    // baseline and never prune timer-added subjects from before tracking.
    const storedCustomSubjects = parseList(STORAGE_KEYS.customSubjects);
    const previouslyOwnedSubjects =
        safeGet(STORAGE_KEYS.ownedSubjects) !== null
            ? parseList(STORAGE_KEYS.ownedSubjects)
            : state.status !== 'completed'
              ? storedCustomSubjects
              : [];
    const { subjects, removed: removedOwnedSubjects } = diffOwnedSubjects(
        previouslyOwnedSubjects,
        ownedSubjects,
        storedCustomSubjects
    );
    safeSet(STORAGE_KEYS.customSubjects, JSON.stringify(subjects));
    safeSet(STORAGE_KEYS.ownedSubjects, JSON.stringify(ownedSubjects));
    if (removedOwnedSubjects.length > 0) {
        pruneRemovedTimerSubjects(removedOwnedSubjects);
    }

    const taskSort = state.workspace?.defaultTaskSort === 'manual' ? 'manual' : 'day';
    setIfNeeded(STORAGE_KEYS.taskSort, taskSort);

    const priority = ['Low', 'Medium', 'High'].includes(state.productivity?.defaultPriority)
        ? state.productivity.defaultPriority
        : 'Medium';
    setIfNeeded(STORAGE_KEYS.defaultPriority, priority);

    const defaultTags = unique(state.productivity?.defaultTags || [], 40);
    setIfNeeded(STORAGE_KEYS.defaultTags, JSON.stringify(defaultTags));

    const recurring = ['none', 'daily', 'weekly', 'monthly'].includes(state.productivity?.defaultRecurring)
        ? state.productivity.defaultRecurring
        : 'none';
    setIfNeeded(STORAGE_KEYS.defaultRecurring, recurring);

    const categories = unique(state.workspace?.categories || [], 40);
    if (categories.length > 0 || removedOwnedSubjects.length > 0) {
        const colors = loadTagColors();
        let changed = false;
        for (const category of categories) {
            if (!colors[category]) {
                colors[category] = getTagColor(category, colors);
                changed = true;
            }
        }
        // Removed onboarding tags must also leave the colour map: the timer
        // lists colour keys as subjects, so a kept colour resurrects them.
        // Tags still used on tasks stay in the picker via the task itself.
        for (const removed of removedOwnedSubjects) {
            for (const key of Object.keys(colors)) {
                if (key.toLowerCase() === removed.toLowerCase()) {
                    delete colors[key];
                    changed = true;
                }
            }
        }
        if (changed) {
            saveTagColors(colors);
            syncTagColorsToServer(colors);
            window.dispatchEvent(new Event('snowball-tag-colors-changed'));
        }
    }

    window.dispatchEvent(new CustomEvent('snowball-study-target-changed', { detail: { minutes: targetMinutes } }));
    window.dispatchEvent(new CustomEvent('snowball-study-subjects-changed', { detail: { subjects } }));
    window.dispatchEvent(new CustomEvent('snowball-task-sort-changed', { detail: { sort: taskSort } }));
    window.dispatchEvent(
        new CustomEvent('snowball-task-defaults-changed', {
            detail: { priority, tags: defaultTags, recurring }
        })
    );
};

const readErrorMessage = async (response) => {
    const payload = await response.json().catch(() => null);
    return payload?.error?.message || payload?.error || payload?.message || `Save failed (${response.status})`;
};

/**
 * Persists through the existing PUT /api/auth/me endpoint. The onboarding
 * object lives inside users.appearance_settings, so no parallel settings table
 * or duplicate preference rows are created.
 */
export const persistOnboardingState = async ({ user, state, appearanceBase, onUpdateUser }) => {
    writeLocalProgress(user?.id, state);

    if (!user?.id) {
        return { ok: false, error: 'Sign in again to save your setup.' };
    }

    const baseAppearance =
        appearanceBase ??
        (user.appearance_settings && typeof user.appearance_settings === 'object' ? user.appearance_settings : {});

    const nextAppearance = {
        ...baseAppearance,
        onboarding: state,
        dashboard_cards: state.workspace?.dashboardCards || baseAppearance.dashboard_cards
    };

    let response;
    try {
        response = await apiFetch('/api/auth/me', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                appearance_settings: nextAppearance,
                ...(state.profile?.timezoneOffsetMinutes !== null &&
                state.profile?.timezoneOffsetMinutes !== undefined &&
                Number.isFinite(Number(state.profile.timezoneOffsetMinutes))
                    ? { timezone_offset_minutes: Number(state.profile.timezoneOffsetMinutes) }
                    : {}),
                ...(state.profile?.profileIcon && state.profile.profileIcon !== user?.profile_icon
                    ? { profile_icon: state.profile.profileIcon }
                    : {})
            })
        });
    } catch (error) {
        return {
            ok: false,
            error: error?.message?.includes('fetch')
                ? 'Could not reach Snowball. Your setup is saved on this device and will retry.'
                : error?.message || 'Could not save your setup.'
        };
    }

    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            return { ok: false, error: 'Your session expired. Sign in again to continue setup.', authExpired: true };
        }
        return { ok: false, error: await readErrorMessage(response) };
    }

    const updatedUser = await response.json();
    if (onUpdateUser) onUpdateUser(updatedUser);
    return { ok: true, user: updatedUser, appearance: updatedUser?.appearance_settings || nextAppearance };
};

export const deleteOnboardingProgress = (userId) => {
    if (!userId) return;
    try {
        const raw = localStorage.getItem('snowball_onboarding_progress');
        if (!raw) return;
        const store = JSON.parse(raw);
        delete store[String(userId)];
        localStorage.setItem('snowball_onboarding_progress', JSON.stringify(store));
    } catch {
        /* storage unavailable */
    }
};
