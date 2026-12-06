import { Capacitor, registerPlugin } from '@capacitor/core';

const IslandActivity = registerPlugin('IslandActivity');
// Native plugin ticks every 10 s from the expected end timestamp; JS only sends
// state changes and occasional resyncs.
const MIN_UPDATE_MS = 30000;

const active = new Map();
const inFlight = new Set();
const generations = new Map();
const previewKinds = new Set();
const sweptEmptyKinds = new Set();
const ISLAND_ENABLED_KEY = 'snowball_dynamic_island_enabled';
let permissionDenied = false;
let actionListener = null;
let capabilitiesCache = null;

const isIslandEnabled = () => {
    if (typeof window === 'undefined') return true;
    try {
        return window.localStorage.getItem(ISLAND_ENABLED_KEY) !== 'false';
    } catch {
        return true;
    }
};

function bumpGeneration(key) {
    const next = (generations.get(key) || 0) + 1;
    generations.set(key, next);
    return next;
}

// The dev-only Android Preview hosts this app in an iframe; mirror session
// state to it so the Origin Island overlay can be inspected without a device.
function broadcastPreview(message) {
    if (typeof window === 'undefined' || window.parent === window) return;
    if (message.action === 'update' || message.action === 'syncGroup') {
        if (message.sessions?.length === 0) {
            if (!previewKinds.delete(message.kind)) return;
        } else {
            previewKinds.add(message.kind);
        }
    } else if (!previewKinds.delete(message.kind)) {
        return;
    }
    try {
        window.parent.postMessage({ source: 'snowball:island', ...message }, window.location.origin);
    } catch {
        // Cross-origin parent; nothing to mirror to.
    }
}

function normalize(input) {
    const kind = input.kind || 'deepWork';
    const title = input.title || input.subject;
    const id = input.id || `${kind}|${title}|${input.startedAt || ''}`;
    const key = input.key || (input.id ? `${kind}:${input.id}` : kind);
    return {
        kind,
        key,
        id,
        title,
        subtitle: input.subtitle || input.content,
        elapsedMs: input.elapsedMs,
        durationMs: input.durationMs,
        remainingMs: input.remainingMs,
        expectedEndAt: input.expectedEndAt,
        progress: input.progress,
        state: input.state || 'running',
        screen: input.screen || 'timer'
    };
}

export const islandActivityService = {
    isEnabled() {
        return isIslandEnabled();
    },

    setEnabled(enabled) {
        const next = Boolean(enabled);
        try {
            window.localStorage.setItem(ISLAND_ENABLED_KEY, next ? 'true' : 'false');
        } catch {
            // Storage unavailable; the in-memory service still honours the
            // current call until the page reloads.
        }
        if (!next) {
            // Dismiss an island that is already showing.
            this.end('deepWork', 'deepWork').catch(() => {});
        }
        try {
            window.dispatchEvent(new Event('snowball-dynamic-island-changed'));
        } catch {
            // Non-browser runtime.
        }
        return next;
    },

    async sync(input = {}, { skipPreview = false } = {}) {
        if (!isIslandEnabled()) {
            await this.end(input.key || 'deepWork', input.kind);
            return;
        }
        const session = normalize(input);
        if (!session.title || session.state === 'completed') {
            await this.end(session.key, session.kind);
            return;
        }
        if (!skipPreview) {
            broadcastPreview({ action: 'update', kind: session.kind, session });
        }
        if (Capacitor.getPlatform() !== 'android' || permissionDenied) return;

        const previous = active.get(session.key);
        if (inFlight.has(session.key)) return;
        const isNew = !previous || previous.id !== session.id;
        const stateChanged = !previous || previous.state !== session.state;
        if (!isNew && !stateChanged && Date.now() - previous.lastPushAt < MIN_UPDATE_MS) return;

        sweptEmptyKinds.delete(session.kind);
        const gen = bumpGeneration(session.key);
        inFlight.add(session.key);
        try {
            const payload = {
                id: session.id,
                key: session.key,
                kind: session.kind,
                title: session.title,
                content: session.subtitle,
                elapsedMs: session.elapsedMs,
                durationMs: session.durationMs,
                remainingMs: session.remainingMs,
                expectedEndAt: session.expectedEndAt,
                progress: session.progress,
                state: session.state,
                screen: session.screen
            };
            const result = isNew
                ? await IslandActivity.startIslandActivity(payload)
                : await IslandActivity.updateIslandActivity(payload);
            // If end() ran while this native call was in flight, immediately unmount it.
            if (generations.get(session.key) !== gen) {
                await IslandActivity.endIslandActivity({ key: session.key, kind: session.kind }).catch(() => {});
                return;
            }
            if (result?.granted === false) {
                permissionDenied = true;
                return;
            }
            if (result?.posted === false) return;
            active.set(session.key, {
                id: session.id,
                kind: session.kind,
                state: session.state,
                lastPushAt: Date.now()
            });
        } catch {
            // Native plugin unavailable (web, desktop, old Android build).
        } finally {
            inFlight.delete(session.key);
        }
    },

    async syncGroup(kind = 'deepWork', inputs = []) {
        if (!isIslandEnabled()) {
            // Also used when the setting is switched off mid-session, so any
            // surface already showing must be dismissed, not just skipped.
            await this.end(kind, kind);
            return;
        }
        const normalized = inputs
            .map((item) => normalize({ ...item, kind }))
            .filter((s) => s.title && s.state !== 'completed');
        broadcastPreview({ action: 'syncGroup', kind, sessions: normalized });

        if (normalized.length === 0) {
            await this.end(kind, kind, { skipPreview: true });
            return;
        }

        const keepKeys = new Set(normalized.map((s) => s.key));
        const staleKeys = new Set([
            ...[...active.entries()].filter(([, entry]) => entry.kind === kind).map(([key]) => key),
            ...[...inFlight].filter((key) => key.startsWith(`${kind}:`) || key === kind)
        ]);
        keepKeys.forEach((key) => {
            staleKeys.delete(key);
        });

        await Promise.all([
            ...[...staleKeys].map((key) => this.end(key, kind, { skipPreview: true })),
            ...normalized.map((session) => this.sync(session, { skipPreview: true }))
        ]);
    },

    async end(keyOrKind = 'deepWork', explicitKind, { skipPreview = false } = {}) {
        const kind = explicitKind || (active.get(keyOrKind)?.kind ?? keyOrKind);
        if (!skipPreview) {
            broadcastPreview({ action: 'end', kind, key: keyOrKind });
        }

        // Gather both settled and in-flight keys so stopping mid-flight still cancels native state.
        const matchingKeys = new Set();
        if (active.has(keyOrKind) || inFlight.has(keyOrKind)) {
            matchingKeys.add(keyOrKind);
        } else {
            for (const [key, entry] of active.entries()) {
                if (entry.kind === keyOrKind) matchingKeys.add(key);
            }
            for (const key of inFlight) {
                if (key === keyOrKind || key.startsWith(`${keyOrKind}:`)) matchingKeys.add(key);
            }
        }

        if (matchingKeys.size === 0) {
            // Even when JS has no tracked sessions (e.g. cold restart), sweep once on native
            // in case an ongoing notification/service survived in the background.
            if (Capacitor.getPlatform() === 'android' && !sweptEmptyKinds.has(kind)) {
                sweptEmptyKinds.add(kind);
                try {
                    await IslandActivity.endIslandActivity({ kind });
                } catch {
                    // Nothing to dismiss if the plugin is unavailable.
                }
            }
            return;
        }

        sweptEmptyKinds.delete(kind);
        await Promise.all(
            [...matchingKeys].map(async (key) => {
                bumpGeneration(key);
                const entryKind = active.get(key)?.kind || kind;
                active.delete(key);
                try {
                    await IslandActivity.endIslandActivity({ key, kind: entryKind });
                } catch {
                    // Nothing to dismiss if the plugin is unavailable.
                }
            })
        );
    },

    onOpen(listener) {
        return IslandActivity.addListener('islandOpened', listener);
    },

    /**
     * Which system surface this device will use: vivo island, Samsung Now Bar,
     * OnePlus Live Alerts, stock Live Updates, or the standard notification.
     * Never claims a surface the native capability check rejected.
     */
    async getCapabilities() {
        if (capabilitiesCache) return capabilitiesCache;
        if (Capacitor.getPlatform() !== 'android') {
            capabilitiesCache = {
                platform: Capacitor.getPlatform(),
                originOSExtras: false,
                liveUpdates: false,
                notificationsGranted: false
            };
            return capabilitiesCache;
        }
        try {
            const result = await IslandActivity.getCapabilities();
            capabilitiesCache = { ...result, platform: result?.platform || 'standard' };
        } catch {
            // Older native build without the capability method.
            capabilitiesCache = {
                platform: 'standard',
                originOSExtras: false,
                liveUpdates: false,
                notificationsGranted: false
            };
        }
        return capabilitiesCache;
    },

    // One owner at a time: two mounted timer cards must not toggle twice.
    onAction(listener) {
        if (actionListener) actionListener.remove();
        actionListener = null;

        let previewHandler = null;
        if (typeof window !== 'undefined' && window.parent !== window) {
            previewHandler = (event) => {
                if (event.origin !== window.location.origin) return;
                const data = event.data;
                if (data?.source !== 'snowball:island-action') return;
                listener({ kind: data.kind || 'deepWork', id: data.id || '', action: data.action });
            };
            window.addEventListener('message', previewHandler);
        }

        const nativePromise = Promise.resolve(
            IslandActivity.addListener('islandAction', (data) => {
                if (actionListener) listener(data);
            })
        ).catch(() => null);

        return nativePromise.then((nativeHandle) => {
            const handle = {
                remove: async () => {
                    if (previewHandler) window.removeEventListener('message', previewHandler);
                    if (nativeHandle) await nativeHandle.remove();
                }
            };
            actionListener = handle;
            return handle;
        });
    }
};
