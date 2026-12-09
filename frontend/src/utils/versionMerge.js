// Pure merge helpers for version history (local Dexie rows + cloud rows), kept
// out of the service so they can be tested without IndexedDB.

export const VERSION_LIMIT = 20;

const normalize = (entry) => {
    const versionId = String(entry?.versionId || entry?.version_id || entry?.id || '');
    if (!versionId) return null;
    const createdAt = Number(entry?.createdAt ?? Date.parse(entry?.created_at || '')) || 0;
    return {
        id: versionId,
        versionId,
        itemId: String(entry?.itemId || entry?.note_id || ''),
        title: String(entry?.title || ''),
        content: String(entry?.content || ''),
        createdAt
    };
};

/**
 * Merge local and cloud snapshots by version id (local wins on conflicts),
 * newest first, capped at the per-item limit.
 */
export const mergeVersions = (local = [], cloud = []) => {
    const byId = new Map();
    for (const entry of [...(cloud || []), ...(local || [])]) {
        const normalized = normalize(entry);
        if (normalized) byId.set(normalized.versionId, normalized);
    }
    return [...byId.values()]
        .filter((entry) => entry.content)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, VERSION_LIMIT);
};

/** Map a `note_versions` row from the API into the local snapshot shape. */
export const fromCloudVersion = (row = {}) => ({
    versionId: String(row.version_id || ''),
    itemId: String(row.note_id || ''),
    title: String(row.title || ''),
    content: String(row.content || ''),
    createdAt: Date.parse(row.created_at) || 0
});
