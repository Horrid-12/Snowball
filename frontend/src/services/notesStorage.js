import { API_URL } from '../config.js';
import {
    clearNoteDeletionMark,
    db,
    getPendingNoteDeleteIds,
    getPendingNoteUpdateIds,
    markNoteDeleted,
    queueMutation
} from '../db/db.js';
import { apiFetch } from '../utils/apiClient.js';

// Persistence shared by the Notes workspace. Mirrors the proven sync rules in
// the original editor: local-first writes, tombstones win over cloud reads,
// and a blank cloud response never deletes local-only notes.

export const loadLocalNotes = async () =>
    (await db.notes.toArray()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

export const fetchCloudNotes = async () => {
    const response = await apiFetch('/api/notes');
    if (!response.ok) {
        throw new Error(`Notes sync failed (HTTP ${response.status})`);
    }
    return response.json();
};

export const reconcileCloudNotes = async (cloudNotes = []) => {
    const deletedIds = await getPendingNoteDeleteIds();
    const pendingUpdateIds = await getPendingNoteUpdateIds();
    const cloudIds = new Set();
    let hasMerged = false;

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
            hasMerged = true;
        }
    }

    // A 200 with [] is indistinguishable from an auth/RLS blip, so it must not
    // wipe notes that exist only on this device.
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
                hasMerged = true;
            }
        }
    }

    return hasMerged;
};

/**
 * Persist one note locally and, when possible, to the cloud.
 * `record` must contain id, title, content and updatedAt.
 *
 * @returns {Promise<{ record: object, status: 'saved'|'queued'|'unsynced' }>}
 */
export const persistNote = async (record, { isOnline = true, queueOnly = false } = {}) => {
    const normalized = {
        ...record,
        syncedAt: record.syncedAt ?? null
    };

    await db.notes.put(normalized);
    await clearNoteDeletionMark(normalized.id);

    const mutationBody = {
        note_id: normalized.id,
        title: normalized.title,
        content: normalized.content
    };

    if (queueOnly || !isOnline) {
        await queueMutation('notes_update', 'PUT', `${API_URL}/api/notes`, mutationBody);
        return { record: normalized, status: 'queued' };
    }

    let response;
    try {
        response = await apiFetch('/api/notes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mutationBody)
        });
    } catch (networkError) {
        await queueMutation('notes_update', 'PUT', `${API_URL}/api/notes`, mutationBody);
        const error = new Error(`Network sync failed: ${networkError?.message || networkError}`);
        error.queued = true;
        throw error;
    }

    if (!response.ok) {
        const error = new Error(`Sync failed (HTTP ${response.status})`);
        error.status = response.status;
        if (response.status >= 500) {
            await queueMutation('notes_update', 'PUT', `${API_URL}/api/notes`, mutationBody);
            error.queued = true;
        }
        throw error;
    }

    await db.notes.update(normalized.id, { syncedAt: Date.now() });
    return {
        record: { ...normalized, syncedAt: Date.now() },
        status: 'saved'
    };
};

export const deleteNoteForever = async (id, { isOnline = true } = {}) => {
    await markNoteDeleted(id);
    await db.notes.delete(id);
    await db.noteSecrets.delete(id);

    if (!isOnline) {
        await queueMutation('notes_delete', 'DELETE', `${API_URL}/api/notes/${id}`, { note_id: id });
        return 'queued';
    }

    try {
        const response = await apiFetch(`/api/notes/${id}`, { method: 'DELETE' });
        if (response.ok || response.status === 404) {
            await clearNoteDeletionMark(id);
            return 'deleted';
        }
        await queueMutation('notes_delete', 'DELETE', `${API_URL}/api/notes/${id}`, { note_id: id });
        return 'queued';
    } catch {
        await queueMutation('notes_delete', 'DELETE', `${API_URL}/api/notes/${id}`, { note_id: id });
        return 'queued';
    }
};
