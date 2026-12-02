import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeStudySessions } from '../frontend/src/utils/studySessions.js';

const localCopy = {
    id: '2026-12-02T12:15:00.000Z_2026-12-02T15:15:00.000Z',
    subject: 'CS',
    startedAt: '2026-12-02T12:15:00.000Z',
    endedAt: '2026-12-02T15:15:00.000Z'
};

test('collapses local and server copies of one completed session', () => {
    const sessions = mergeStudySessions([localCopy], [{
        id: 'b1b62c43-1ca4-4c31-a35f-989f7d6fd432',
        subject: 'CS',
        startedAt: '2026-12-02T12:15:00+00:00',
        endedAt: '2026-12-02T15:15:00+00:00'
    }]);

    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, 'b1b62c43-1ca4-4c31-a35f-989f7d6fd432');
});

test('keeps the later stop when duplicate copies disagree', () => {
    const sessions = mergeStudySessions([localCopy], [{
        id: 'b1b62c43-1ca4-4c31-a35f-989f7d6fd432',
        subject: 'CS',
        startedAt: '2026-12-02T12:15:00.000Z',
        endedAt: '2026-12-02T15:20:00.000Z'
    }]);

    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].endedAt, '2026-12-02T15:20:00.000Z');
});
