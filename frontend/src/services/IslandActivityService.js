import { Capacitor, registerPlugin } from '@capacitor/core';

const IslandActivity = registerPlugin('IslandActivity');
// Native plugin ticks every 10 s from the expected end timestamp; JS only sends
// state changes and occasional resyncs.
const MIN_UPDATE_MS = 30000;

const active = new Map();
const inFlight = new Set();
const previewKinds = new Set();
let permissionDenied = false;
let actionListener = null;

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
    async sync(input = {}, { skipPreview = false } = {}) {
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
        const normalized = inputs
            .map((item) => normalize({ ...item, kind }))
            .filter((s) => s.title && s.state !== 'completed');
        broadcastPreview({ action: 'syncGroup', kind, sessions: normalized });

        const keepKeys = new Set(normalized.map((s) => s.key));
        const staleKeys = [...active.entries()]
            .filter(([, entry]) => entry.kind === kind)
            .map(([key]) => key)
            .filter((key) => !keepKeys.has(key));

        await Promise.all([
            ...staleKeys.map((key) => this.end(key, kind, { skipPreview: true })),
            ...normalized.map((session) => this.sync(session, { skipPreview: true }))
        ]);
    },

    async end(keyOrKind = 'deepWork', explicitKind, { skipPreview = false } = {}) {
        const kind = explicitKind || (active.get(keyOrKind)?.kind ?? keyOrKind);
        if (!skipPreview) {
            broadcastPreview({ action: 'end', kind, key: keyOrKind });
        }

        // If called with bare kind (e.g. end('deepWork')), clear every active entry of that kind.
        const matchingKeys = active.has(keyOrKind)
            ? [keyOrKind]
            : [...active.entries()].filter(([, entry]) => entry.kind === keyOrKind).map(([key]) => key);

        if (matchingKeys.length === 0) return;

        await Promise.all(
            matchingKeys.map(async (key) => {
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
