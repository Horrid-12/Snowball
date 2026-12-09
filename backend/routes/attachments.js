import { randomUUID } from 'node:crypto';
import express from 'express';
import { getServiceClient } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

// Images that are too large for inline base64 go to a private Supabase Storage
// bucket. Objects are namespaced per user and served through long-lived signed
// URLs, so the bucket itself never has to be public.

const BUCKET = 'note-attachments';
const MAX_BYTES = 8 * 1024 * 1024;
const EXTENSIONS = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif'
};

let bucketReady = null;

const ensureBucket = () => {
    if (!bucketReady) {
        bucketReady = (async () => {
            const storage = getServiceClient().storage;
            const existing = await storage.getBucket(BUCKET);
            if (!existing.error) return;
            const created = await storage.createBucket(BUCKET, {
                public: false,
                fileSizeLimit: MAX_BYTES
            });
            if (created.error) throw created.error;
        })().catch((error) => {
            bucketReady = null;
            throw error;
        });
    }
    return bucketReady;
};

const router = express.Router();
router.use(requireAuth);

// POST /api/attachments — upload one image, return a signed URL.
router.post('/', async (req, res, next) => {
    try {
        const { filename = 'image', contentType = '', data = '', noteId = '' } = req.body || {};
        const extension = EXTENSIONS[contentType];
        if (!extension) {
            return res.status(415).json({ error: 'Unsupported image type. Use PNG, JPEG, WebP, GIF or AVIF.' });
        }
        if (typeof data !== 'string' || data.length === 0) {
            return res.status(400).json({ error: 'Missing image data.' });
        }

        const buffer = Buffer.from(data, 'base64');
        if (buffer.length === 0) {
            return res.status(400).json({ error: 'Invalid image data.' });
        }
        if (buffer.length > MAX_BYTES) {
            return res.status(413).json({ error: 'Image is too large (max 8 MB).' });
        }

        await ensureBucket();

        const owner = String(req.user.id);
        const folder =
            String(noteId || 'misc')
                .replace(/[^a-zA-Z0-9_-]/g, '')
                .slice(0, 60) || 'misc';
        const path = `${owner}/${folder}/${Date.now()}-${randomUUID().slice(0, 8)}.${extension}`;
        const storage = getServiceClient().storage;

        const upload = await storage.from(BUCKET).upload(path, buffer, {
            contentType,
            upsert: false,
            cacheControl: '31536000'
        });
        if (upload.error) throw upload.error;

        const signed = await storage.from(BUCKET).createSignedUrl(path, 365 * 24 * 60 * 60);
        if (signed.error) throw signed.error;

        res.status(201).json({
            path,
            url: signed.data.signedUrl,
            filename: String(filename).slice(0, 200)
        });
    } catch (error) {
        next(error);
    }
});

export default router;
