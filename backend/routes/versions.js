import express from 'express';
import { supabase as serviceDb } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { schemas, validate } from '../middleware/validate.js';

const getDb = (req) => req?.anonDb || serviceDb;
const MAX_PER_NOTE = 20;

const router = express.Router();
router.use(requireAuth);

// GET /api/versions?note_id=... — newest snapshots first.
router.get('/', async (req, res, next) => {
    try {
        const noteId = String(req.query.note_id || '').trim();
        if (!noteId) return res.status(400).json({ error: 'note_id is required.' });

        const { data, error } = await getDb(req)
            .from('note_versions')
            .select('version_id, note_id, title, content, created_at')
            .eq('user_id', req.user.id)
            .eq('note_id', noteId)
            .order('created_at', { ascending: false })
            .limit(MAX_PER_NOTE);

        if (error) throw error;
        res.json(data || []);
    } catch (error) {
        next(error);
    }
});

// POST /api/versions — upsert one snapshot and trim the per-note history.
router.post('/', validate(schemas.noteVersion), async (req, res, next) => {
    try {
        const { id, note_id, title, content, created_at } = req.validatedBody;
        const createdAt = created_at ? new Date(created_at) : new Date();
        if (Number.isNaN(createdAt.getTime())) {
            return res.status(400).json({ error: 'Invalid created_at.' });
        }

        const db = getDb(req);
        const { error } = await db.from('note_versions').upsert(
            {
                user_id: req.user.id,
                version_id: id,
                note_id,
                title: title || '',
                content,
                created_at: createdAt.toISOString()
            },
            { onConflict: 'user_id, version_id' }
        );
        if (error) throw error;

        const { data: rows } = await db
            .from('note_versions')
            .select('version_id')
            .eq('user_id', req.user.id)
            .eq('note_id', note_id)
            .order('created_at', { ascending: false });

        const excess = (rows || []).slice(MAX_PER_NOTE).map((row) => row.version_id);
        if (excess.length > 0) {
            await db.from('note_versions').delete().eq('user_id', req.user.id).in('version_id', excess);
        }

        res.status(201).json({ id, note_id });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/versions?note_id=... — purge history with a permanently deleted note.
router.delete('/', async (req, res, next) => {
    try {
        const noteId = String(req.query.note_id || '').trim();
        if (!noteId) return res.status(400).json({ error: 'note_id is required.' });

        const { error } = await getDb(req)
            .from('note_versions')
            .delete()
            .eq('user_id', req.user.id)
            .eq('note_id', noteId);
        if (error) throw error;

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});

export default router;
