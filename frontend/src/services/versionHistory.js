// Version snapshots for notes/documents. Local-first (Dexie) with best-effort
// cloud sync so history is available across devices; one snapshot per save
// commit at most every MIN_INTERVAL_MS, capped per item.

import { db } from '../db/db.js';
import { apiFetch } from '../utils/apiClient.js';
import { fromCloudVersion, mergeVersions, VERSION_LIMIT } from '../utils/versionMerge.js';

const MIN_INTERVAL_MS = 5 * 60 * 1000;

const newVersionId = () =>
    globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const pushVersion = async ({ versionId, itemId, title, content, createdAt }) => {
    try {
        await apiFetch('/api/versions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: versionId,
                note_id: itemId,
                title: title || '',
                content,
                created_at: new Date(createdAt).toISOString()
            })
        });
    } catch {
        // Offline or signed out: the snapshot stays local and is unaffected.
    }
};

export const recordVersion = async (itemId, title, content) => {
    try {
        if (!itemId || !content) return;
        const id = String(itemId);
        const existing = await db.versions.where('itemId').equals(id).toArray();
        existing.sort((a, b) => b.createdAt - a.createdAt);
        const last = existing[0];
        const now = Date.now();
        if (last && last.content === content) return;
        if (last && now - last.createdAt < MIN_INTERVAL_MS) return;

        const versionId = newVersionId();
        await db.versions.add({ versionId, itemId: id, title: title || '', content, createdAt: now });
        void pushVersion({ versionId, itemId: id, title: title || '', content, createdAt: now });

        if (existing.length >= VERSION_LIMIT) {
            const excess = existing.slice(VERSION_LIMIT - 1).map((entry) => entry.id);
            if (excess.length > 0) await db.versions.bulkDelete(excess);
        }
    } catch {
        // History is best-effort; never block a save.
    }
};

export const listVersions = async (itemId) => {
    const id = String(itemId);
    let local = [];
    try {
        local = await db.versions.where('itemId').equals(id).toArray();
    } catch {
        local = [];
    }

    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        try {
            const response = await apiFetch(`/api/versions?note_id=${encodeURIComponent(id)}`);
            if (response.ok) {
                const rows = await response.json();
                const cloud = Array.isArray(rows) ? rows.map(fromCloudVersion) : [];
                return mergeVersions(local, cloud);
            }
        } catch {
            // Offline or signed out: fall back to local history.
        }
    }

    return mergeVersions(local, []);
};

export const deleteVersionsForItem = async (itemId) => {
    const id = String(itemId);
    try {
        await db.versions.where('itemId').equals(id).delete();
    } catch {
        // best-effort cleanup
    }
    try {
        await apiFetch(`/api/versions?note_id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
        // Offline: the cloud copies are trimmed server-side on the next insert.
    }
};
