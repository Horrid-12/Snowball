import assert from 'node:assert/strict';
import test from 'node:test';
import {
    PDF_READING_MODES,
    PDF_VIEWER_MODE_STORAGE_KEY,
    clampPdfScale,
    computePdfFitScale,
    getPdfReadingMode,
    getPdfReadingModeFilter,
    normalizePdfReadingMode,
    persistPdfReadingMode,
    readStoredPdfReadingMode
} from '../frontend/src/utils/pdfViewer.js';

test('PDF reading modes expose the expected filters', () => {
    const filters = Object.fromEntries(PDF_READING_MODES.map((mode) => [mode.id, mode.filter]));
    assert.deepEqual(filters, {
        original: 'none',
        dark: 'invert(0.92) hue-rotate(180deg)',
        oled: 'invert(1) hue-rotate(180deg) contrast(1.15)',
        'high-contrast': 'grayscale(1) invert(1) contrast(1.3)'
    });
    assert.equal(getPdfReadingModeFilter('oled'), filters.oled);
    assert.equal(getPdfReadingMode('missing').id, 'original');
});

test('PDF reading mode defaults, normalizes, and persists through storage', () => {
    const store = new Map();
    const storage = {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, value)
    };

    assert.equal(normalizePdfReadingMode('nope'), 'original');
    assert.equal(readStoredPdfReadingMode(storage), 'original');

    persistPdfReadingMode('dark', storage);
    assert.equal(store.get(PDF_VIEWER_MODE_STORAGE_KEY), 'dark');
    assert.equal(readStoredPdfReadingMode(storage), 'dark');

    persistPdfReadingMode('bogus', storage);
    assert.equal(store.get(PDF_VIEWER_MODE_STORAGE_KEY), 'original');

    const brokenStorage = {
        getItem() {
            throw new Error('blocked');
        },
        setItem() {
            throw new Error('blocked');
        }
    };
    assert.equal(readStoredPdfReadingMode(brokenStorage), 'original');
    assert.doesNotThrow(() => persistPdfReadingMode('oled', brokenStorage));
});

test('PDF zoom scale clamps invalid and out-of-range values', () => {
    assert.equal(clampPdfScale(0), 1);
    assert.equal(clampPdfScale(Number.NaN), 1);
    assert.equal(clampPdfScale('0.5'), 0.5);
    assert.equal(clampPdfScale(0.01), 0.25);
    assert.equal(clampPdfScale(99), 5);
});

test('PDF fit scale picks width or the smaller page fit', () => {
    const page = { pageWidth: 600, pageHeight: 800, containerWidth: 648, containerHeight: 1000 };
    assert.equal(computePdfFitScale({ ...page, mode: 'fit-width', padding: 24 }), 1);
    assert.equal(computePdfFitScale({ ...page, mode: 'fit-page', padding: 24 }), 1);

    const shortViewport = {
        pageWidth: 600,
        pageHeight: 800,
        containerWidth: 1248,
        containerHeight: 400,
        padding: 24
    };
    assert.equal(computePdfFitScale({ ...shortViewport, mode: 'fit-width' }), 2);
    assert.equal(
        computePdfFitScale({ ...shortViewport, mode: 'fit-page' }),
        (400 - 48) / 800
    );
    assert.equal(
        computePdfFitScale({
            mode: 'fit-width',
            containerWidth: 0,
            containerHeight: 0,
            pageWidth: 600,
            pageHeight: 800
        }),
        1
    );
});
