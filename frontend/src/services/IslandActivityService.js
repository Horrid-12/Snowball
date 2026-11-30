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
    if (message.action === 'update') previewKinds.add(message.kind);
    else if (!previewKinds.delete(message.kind)) return;
    try {
        window.parent.postMessage({ source: 'snowball:island', ...message }, window.location.origin);
    } catch {
        // Cross-origin parent; nothing to mirror to.
    }
}

function normalize(input) {
    const kind = input.kind || 'deepWork';
    const title = input.title || input.subject;
    return {
        kind,
        id: input.id || `${kind}|${title}|${input.startedAt || ''}`,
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
    async sync(input = {}) {
        const session = normalize(input);
        if (!session.title || session.state === 'completed') {
            await this.end(session.kind);
            return;
        }
        broadcastPreview({ action: 'update', kind: session.kind, session });
        if (Capacitor.getPlatform() !== 'android' || permissionDenied) return;

        const previous = active.get(session.kind);
        if (inFlight.has(session.kind)) return;
        const isNew = !previous || previous.key !== session.id;
        const stateChanged = !previous || previous.state !== session.state;
        if (!isNew && !stateChanged && Date.now() - previous.lastPushAt < MIN_UPDATE_MS) return;

        inFlight.add(session.kind);
        try {
            const payload = {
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
            active.set(session.kind, { key: session.id, state: session.state, lastPushAt: Date.now() });
        } catch {
            // Native plugin unavailable (web, desktop, old Android build).
        } finally {
            inFlight.delete(session.kind);
        }
    },

    async end(kind = 'deepWork') {
        broadcastPreview({ action: 'end', kind });
        if (!active.has(kind)) return;
        active.delete(kind);
        try {
            await IslandActivity.endIslandActivity({ kind });
        } catch {
            // Nothing to dismiss if the plugin is unavailable.
        }
    },

    onOpen(listener) {
        return IslandActivity.addListener('islandOpened', listener);
    },

    // One owner at a time: two mounted timer cards must not toggle twice.
    onAction(listener) {
        if (actionListener) actionListener.remove();
        actionListener = null;
        return IslandActivity.addListener('islandAction', (data) => {
            if (actionListener) listener(data);
        }).then((handle) => {
            actionListener = handle;
            return handle;
        });
    }
};
