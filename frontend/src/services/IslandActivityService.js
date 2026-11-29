import { Capacitor, registerPlugin } from '@capacitor/core';

const IslandActivity = registerPlugin('IslandActivity');
const MIN_UPDATE_MS = 10000;

const active = new Map();
const inFlight = new Set();
let permissionDenied = false;
let actionListener = null;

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
        progress: input.progress,
        state: input.state || 'running',
        screen: input.screen || 'timer'
    };
}

export const islandActivityService = {
    async sync(input = {}) {
        if (Capacitor.getPlatform() !== 'android' || permissionDenied) return;
        const session = normalize(input);
        if (!session.title) {
            await this.end(session.kind);
            return;
        }
        if (session.state === 'completed') {
            await this.end(session.kind);
            return;
        }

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
