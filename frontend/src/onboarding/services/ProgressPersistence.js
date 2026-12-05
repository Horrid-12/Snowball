import { normalizeOnboardingState } from '../OnboardingConfig.js';

const LOCAL_KEY = 'snowball_onboarding_progress';

const readStore = () => {
    try {
        const raw = localStorage.getItem(LOCAL_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
};

const writeStore = (store) => {
    try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(store));
        return true;
    } catch {
        return false;
    }
};

export const readLocalProgress = (userId) => {
    if (!userId) return null;
    const entry = readStore()?.[String(userId)];
    if (!entry?.state) return null;
    return normalizeOnboardingState(entry.state);
};

export const writeLocalProgress = (userId, state) => {
    if (!userId) return false;
    const store = readStore();
    store[String(userId)] = {
        savedAt: new Date().toISOString(),
        state
    };
    return writeStore(store);
};

export const clearLocalProgress = (userId) => {
    if (!userId) return;
    const store = readStore();
    delete store[String(userId)];
    writeStore(store);
};

/**
 * Cloud state wins because it is the cross-device source of truth. Local state
 * is only used to recover a setup that was started while the cloud save failed.
 */
export const resolveInitialProgress = (user) => {
    const cloud = user?.appearance_settings?.onboarding;
    const remote = cloud && typeof cloud === 'object' ? normalizeOnboardingState(cloud) : null;
    const local = readLocalProgress(user?.id);

    if (!remote) return local?.required ? local : null;
    if (!local?.required) return remote;

    // A cloud save can lag behind (offline, failed request), so prefer the
    // copy that advanced most recently instead of always trusting the cloud.
    const remoteAt = Date.parse(remote.updatedAt || '') || 0;
    const localAt = Date.parse(local.updatedAt || '') || 0;
    return localAt > remoteAt ? local : remote;
};
