import assert from 'node:assert/strict';
import test from 'node:test';

import { getVirtualRows } from '../frontend/src/utils/virtualRows.js';

test('virtual rows include viewport rows and overscan with correct spacer heights', () => {
    assert.deepEqual(
        getVirtualRows({ scrollOffset: 360, viewportSize: 360, itemCount: 100, itemSize: 36, overscan: 2 }),
        { start: 8, end: 22, offsetTop: 288, offsetBottom: 2808 }
    );
});

test('virtual rows clamp at list boundaries', () => {
    assert.deepEqual(getVirtualRows({ scrollOffset: 0, viewportSize: 72, itemCount: 100, itemSize: 36, overscan: 2 }), {
        start: 0,
        end: 4,
        offsetTop: 0,
        offsetBottom: 3456
    });
    assert.deepEqual(
        getVirtualRows({ scrollOffset: 9000, viewportSize: 200, itemCount: 10, itemSize: 36, overscan: 2 }),
        { start: 8, end: 10, offsetTop: 288, offsetBottom: 0 }
    );
});

test('virtual rows handle empty lists and invalid item size', () => {
    assert.deepEqual(getVirtualRows({ itemCount: 0 }), { start: 0, end: 0, offsetTop: 0, offsetBottom: 0 });
    assert.deepEqual(getVirtualRows({ scrollOffset: 3, viewportSize: 2, itemCount: 5, itemSize: 0, overscan: 0 }), {
        start: 3,
        end: 5,
        offsetTop: 3,
        offsetBottom: 0
    });
});
