import assert from 'node:assert/strict';
import test from 'node:test';

import {
    countPageBreaks,
    DEFAULT_DOC_META,
    estimatePages,
    getPageDims,
    parseDocumentContent,
    planPageBreaks,
    readingMinutes,
    sanitizeDocMeta,
    serializeDocumentContent
} from '../frontend/src/utils/wordDocUtils.js';

test('document envelope round-trips settings and body', () => {
    const stored = serializeDocumentContent(
        { page: 'letter', orientation: 'landscape', margin: 'narrow', archived: true },
        '<p>Hello</p>'
    );
    const parsed = parseDocumentContent(stored);
    assert.deepEqual(parsed.meta, {
        page: 'letter',
        orientation: 'landscape',
        margin: 'narrow',
        trashed: false,
        archived: true
    });
    assert.equal(parsed.body, '<p>Hello</p>');
});

test('plain HTML documents parse as defaults', () => {
    const parsed = parseDocumentContent('<p>Legacy</p>');
    assert.deepEqual(parsed.meta, DEFAULT_DOC_META);
    assert.equal(parsed.body, '<p>Legacy</p>');
});

test('invalid settings fall back to defaults', () => {
    assert.deepEqual(sanitizeDocMeta({ page: 'tabloid', orientation: 'diagonal', margin: 'huge' }), DEFAULT_DOC_META);
});

test('page dims swap for landscape and subtract margins', () => {
    assert.deepEqual(getPageDims(), {
        width: 794,
        height: 1123,
        margin: 96,
        contentWidth: 602,
        contentHeight: 931
    });
    assert.deepEqual(getPageDims({ page: 'letter', orientation: 'landscape', margin: 'narrow' }), {
        width: 1056,
        height: 816,
        margin: 48,
        contentWidth: 960,
        contentHeight: 720
    });
});

test('page estimation honours breaks and scroll height', () => {
    assert.equal(countPageBreaks('<hr data-page-break><p>x</p><hr data-page-break>'), 2);
    assert.equal(estimatePages({ scrollHeight: 900, pageContentHeight: 931, breaks: 0 }), 1);
    assert.equal(estimatePages({ scrollHeight: 2000, pageContentHeight: 931, breaks: 0 }), 3);
    assert.equal(estimatePages({ scrollHeight: 100, pageContentHeight: 931, breaks: 2 }), 3);
    assert.equal(readingMinutes(450), 3);
    assert.equal(readingMinutes(0), 1);
});

test('planPageBreaks moves whole blocks to the next page', () => {
    // 300 + 300 fit; the third block would overflow, so it starts page 2.
    assert.deepEqual(planPageBreaks([300, 300, 300], 700), [2]);
    assert.deepEqual(planPageBreaks([700, 10], 700), [1]);
    // A single block taller than a page never produces an infinite break list.
    assert.deepEqual(planPageBreaks([900, 100], 700), [1]);
    assert.deepEqual(planPageBreaks([], 700), []);
    assert.deepEqual(planPageBreaks([100, 100], 0), [1]);
});
