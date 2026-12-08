import { db } from '../db/db.js';

// Local-only version snapshots for notes/documents. One snapshot per save
// commit at most every MIN_INTERVAL_MS (and never for unchanged content),
// capped per item. Versions are not synced to the cloud in this iteration.

const MAX_PER_ITEM = 20;
const MIN_INTERVAL_MS = 5 * 60 * 1000;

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

        await db.versions.add({ itemId: id, title: title || '', content, createdAt: now });

        if (existing.length >= MAX_PER_ITEM) {
            const excess = existing.slice(MAX_PER_ITEM - 1).map((entry) => entry.id);
            if (excess.length > 0) await db.versions.bulkDelete(excess);
        }
    } catch {
        // History is best-effort; never block a save.
    }
};

export const listVersions = async (itemId) => {
    try {
        const rows = await db.versions.where('itemId').equals(String(itemId)).toArray();
        return rows.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
        return [];
    }
};

export const deleteVersionsForItem = async (itemId) => {
    try {
        await db.versions.where('itemId').equals(String(itemId)).delete();
    } catch {
        // best-effort cleanup
    }
};
