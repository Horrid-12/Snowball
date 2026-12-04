import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    clearHistoryForMode,
    createHistoryEntry,
    loadHistory,
    MAX_HISTORY_ENTRIES,
    prependHistoryEntry
} from '../frontend/src/utils/calculator/history.js';

test('history entries carry the mode needed to separate calculations', () => {
    const entry = createHistoryEntry({
        mode: 'scientific',
        expression: 'sin(30)',
        result: '0.5',
        meta: { angleMode: 'DEG' }
    });
    assert.equal(entry.mode, 'scientific');
    assert.equal(entry.expression, 'sin(30)');
    assert.equal(entry.result, '0.5');
    assert.equal(entry.meta.angleMode, 'DEG');
    assert.ok(entry.id);
    assert.ok(entry.timestamp > 0);
});

test('newest entries come first and the list is capped', () => {
    let history = [];
    for (let index = 0; index < MAX_HISTORY_ENTRIES + 5; index += 1) {
        history = prependHistoryEntry(
            history,
            createHistoryEntry({ mode: 'basic', expression: `${index}+1`, result: String(index + 1) })
        );
    }
    assert.equal(history.length, MAX_HISTORY_ENTRIES);
    assert.equal(history[0].expression, `${MAX_HISTORY_ENTRIES + 4}+1`);
});

test('clearing one mode preserves the other modes', () => {
    const history = [
        createHistoryEntry({ mode: 'basic', expression: '1+1', result: '2' }),
        createHistoryEntry({ mode: 'scientific', expression: 'log(10)', result: '1' }),
        createHistoryEntry({ mode: 'basic', expression: '2+2', result: '4' })
    ];
    const cleared = clearHistoryForMode(history, 'basic');
    assert.equal(cleared.length, 1);
    assert.equal(cleared[0].mode, 'scientific');
    assert.deepEqual(clearHistoryForMode(history, 'all'), []);
});

test('history loads safely when storage is unavailable', () => {
    // Node has no window.localStorage, so loadHistory must return an empty list.
    assert.deepEqual(loadHistory(), []);
});
