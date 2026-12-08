import { db } from '../db/db.js';
import { serializeNoteContent } from '../utils/noteMeta.js';
import { parseDocumentContent } from '../utils/wordDocUtils.js';
import { persistNote } from './notesStorage.js';

// One-time migration: Word documents created before Notes/Word unification
// lived in their own Dexie table. Move any remaining local documents into
// the unified notes collection as kind='document' records, then clear the
// old table. Idempotent: documents already present in notes are skipped.
export const migrateLocalDocuments = async ({ isOnline = true } = {}) => {
    let oldDocs = [];
    try {
        oldDocs = await db.documents.toArray();
    } catch {
        return 0;
    }
    if (oldDocs.length === 0) return 0;

    let migrated = 0;
    for (const doc of oldDocs) {
        const existing = await db.notes.get(String(doc.id));
        if (!existing) {
            const parsed = parseDocumentContent(doc.content);
            const record = {
                id: String(doc.id),
                title: doc.title || 'Untitled document',
                content: '',
                updatedAt: doc.updatedAt || Date.now(),
                syncedAt: null
            };
            record.content = serializeNoteContent(
                {
                    kind: 'document',
                    page: parsed.meta.page,
                    orientation: parsed.meta.orientation,
                    margin: parsed.meta.margin,
                    trashed: parsed.meta.trashed,
                    archived: parsed.meta.archived,
                    folder: 'Inbox',
                    folders: ['Inbox'],
                    tags: [],
                    createdAt: doc.createdAt || doc.updatedAt || Date.now()
                },
                parsed.body
            );
            try {
                await persistNote(record, { isOnline });
            } catch (error) {
                if (!error?.queued) throw error;
            }
            migrated += 1;
        }
        await db.documents.delete(String(doc.id));
    }
    return migrated;
};
