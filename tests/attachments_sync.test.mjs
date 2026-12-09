import assert from 'node:assert/strict';
import test from 'node:test';

import {
    canInlineFallback,
    MAX_ATTACHMENT_BYTES,
    MAX_INLINE_BYTES,
    validateImageFile
} from '../frontend/src/utils/attachmentPolicy.js';
import {
    classifySyncResult,
    nextRetryDelay,
    parseRetryAfter,
    SYNC_RETRY_BASE_MS,
    SYNC_RETRY_MAX_MS,
    shouldDeleteMutation
} from '../frontend/src/utils/syncPolicy.js';
import { fromCloudVersion, mergeVersions, VERSION_LIMIT } from '../frontend/src/utils/versionMerge.js';

// ---------------------------------------------------------------- attachments

test('attachment validation accepts supported images within the cap', () => {
    assert.equal(validateImageFile({ type: 'image/png', size: 1024 }), '');
    assert.equal(validateImageFile({ type: 'image/avif', size: MAX_ATTACHMENT_BYTES }), '');
});

test('attachment validation rejects unsupported, empty and oversized files', () => {
    assert.match(validateImageFile({ type: 'image/bmp', size: 10 }), /PNG, JPEG/);
    assert.match(validateImageFile({ type: 'image/png', size: 0 }), /empty/);
    assert.match(validateImageFile({ type: 'image/png', size: MAX_ATTACHMENT_BYTES + 1 }), /8 MB/);
});

test('inline fallback only when offline/transient and small enough', () => {
    const small = MAX_INLINE_BYTES - 1;
    assert.equal(canInlineFallback(new Error('offline'), small), true);
    const rateLimited = Object.assign(new Error('slow down'), { status: 429 });
    assert.equal(canInlineFallback(rateLimited, small), true);
    const serverError = Object.assign(new Error('boom'), { status: 503 });
    assert.equal(canInlineFallback(serverError, small), true);

    const rejected = Object.assign(new Error('bad type'), { status: 415 });
    assert.equal(canInlineFallback(rejected, small), false);
    assert.equal(canInlineFallback(new Error('offline'), MAX_INLINE_BYTES + 1), false);
});

// ---------------------------------------------------------------- sync policy

test('sync classifies success, missing deletes, auth and payload failures', () => {
    assert.equal(classifySyncResult({ ok: true, status: 200 }).action, 'done');
    assert.equal(classifySyncResult({ ok: false, status: 404, type: 'notes_delete' }).action, 'done');
    assert.equal(classifySyncResult({ ok: false, status: 401 }).action, 'stop');
    assert.equal(classifySyncResult({ ok: false, status: 403 }).action, 'stop');
    assert.equal(classifySyncResult({ ok: false, status: 413 }).action, 'stop');
});

test('sync retries rate limits and server errors, discards client errors', () => {
    assert.deepEqual(classifySyncResult({ ok: false, status: 429 }), { action: 'retry', reason: 'rate-limit' });
    assert.deepEqual(classifySyncResult({ ok: false, status: 500 }), { action: 'retry', reason: 'server' });
    assert.deepEqual(classifySyncResult({ ok: false, status: 400 }), { action: 'discard', reason: 'client' });
});

test('retry delay doubles and clamps; retry-after parses seconds', () => {
    assert.equal(nextRetryDelay(SYNC_RETRY_BASE_MS), SYNC_RETRY_BASE_MS * 2);
    assert.equal(nextRetryDelay(SYNC_RETRY_MAX_MS), SYNC_RETRY_MAX_MS);
    assert.equal(nextRetryDelay(SYNC_RETRY_MAX_MS * 10), SYNC_RETRY_MAX_MS);
    assert.equal(nextRetryDelay(0), SYNC_RETRY_BASE_MS * 2);
    assert.equal(parseRetryAfter('30'), 30000);
    assert.equal(parseRetryAfter('0'), 60000);
    assert.equal(parseRetryAfter('nonsense'), 60000);
});

test('queue entries survive retries and are removed only on terminal outcomes', () => {
    assert.equal(shouldDeleteMutation(classifySyncResult({ ok: true, status: 200 })), true);
    assert.equal(shouldDeleteMutation(classifySyncResult({ ok: false, status: 400 })), true);
    assert.equal(shouldDeleteMutation(classifySyncResult({ ok: false, status: 500 })), false);
    assert.equal(shouldDeleteMutation(classifySyncResult({ ok: false, status: 429 })), false);
    assert.equal(shouldDeleteMutation(classifySyncResult({ ok: false, status: 401 })), false);
});

// ---------------------------------------------------------------- versions

test('cloud version rows map to local snapshot shape', () => {
    const mapped = fromCloudVersion({
        version_id: 'v1',
        note_id: 'n1',
        title: 'Draft',
        content: '<p>hi</p>',
        created_at: '2026-01-02T03:04:05.000Z'
    });
    assert.equal(mapped.versionId, 'v1');
    assert.equal(mapped.itemId, 'n1');
    assert.equal(mapped.createdAt, Date.parse('2026-01-02T03:04:05.000Z'));
});

test('mergeVersions dedupes by id, prefers local, newest first, capped', () => {
    const local = [{ versionId: 'a', itemId: 'n1', content: 'local-a', createdAt: 300 }];
    const cloud = [
        { version_id: 'a', note_id: 'n1', content: 'cloud-a', created_at: new Date(100).toISOString() },
        { version_id: 'b', note_id: 'n1', content: 'cloud-b', created_at: new Date(200).toISOString() }
    ];
    const merged = mergeVersions(local, cloud);
    assert.deepEqual(
        merged.map((entry) => entry.versionId),
        ['a', 'b']
    );
    assert.equal(merged[0].content, 'local-a');

    const many = Array.from({ length: VERSION_LIMIT + 5 }, (_, index) => ({
        versionId: `v${index}`,
        itemId: 'n1',
        content: `c${index}`,
        createdAt: index
    }));
    const capped = mergeVersions(many, []);
    assert.equal(capped.length, VERSION_LIMIT);
    assert.equal(capped[0].versionId, `v${VERSION_LIMIT + 4}`);
});

test('mergeVersions drops entries without ids or content', () => {
    const merged = mergeVersions(
        [
            { versionId: '', content: 'x', createdAt: 1 },
            { versionId: 'ok', content: '', createdAt: 2 }
        ],
        [null]
    );
    assert.deepEqual(merged, []);
});
