import assert from 'node:assert/strict';
import test from 'node:test';

import { formatTimerClock, getActiveSessionId, summarizeRunningSessions } from '../frontend/src/utils/runningTimer.js';

const now = Date.parse('2026-12-07T10:00:00.000Z');

test('running session without controls counts from startedAt', () => {
    const sessions = summarizeRunningSessions(
        [{ id: 'a', subject: 'CS', startedAt: '2026-12-07T09:55:00.000Z' }],
        {},
        now
    );

    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].elapsedMs, 5 * 60 * 1000);
    assert.equal(sessions[0].paused, false);
});

test('paused session uses accumulated time and ignores wall clock', () => {
    const sessions = summarizeRunningSessions(
        [{ id: 'a', subject: 'CS', startedAt: '2026-12-07T09:00:00.000Z' }],
        { a: { paused: true, accumulatedMs: 90_000, resumedAt: '2026-12-07T09:30:00.000Z' } },
        now
    );

    assert.equal(sessions[0].elapsedMs, 90_000);
    assert.equal(sessions[0].paused, true);
});

test('resumed session adds time since resumedAt', () => {
    const sessions = summarizeRunningSessions(
        [{ id: 'a', subject: 'CS', startedAt: '2026-12-07T09:00:00.000Z' }],
        { a: { paused: false, accumulatedMs: 60_000, resumedAt: '2026-12-07T09:59:00.000Z' } },
        now
    );

    assert.equal(sessions[0].elapsedMs, 120_000);
});

test('remaining time derives from the target and never goes negative', () => {
    const [running] = summarizeRunningSessions(
        [{ id: 'a', subject: 'CS', startedAt: '2026-12-07T09:55:00.000Z' }],
        { a: { targetMs: 10 * 60 * 1000 } },
        now
    );
    const [over] = summarizeRunningSessions(
        [{ id: 'b', subject: 'CS', startedAt: '2026-12-07T09:40:00.000Z' }],
        { b: { targetMs: 10 * 60 * 1000 } },
        now
    );

    assert.equal(running.remainingMs, 5 * 60 * 1000);
    assert.equal(over.remainingMs, 0);
});

test('invalid sessions are ignored and canonical ids match the timer', () => {
    const sessions = summarizeRunningSessions(
        [{ id: '', subject: '', startedAt: '2026-12-07T09:55:00.000Z' }, { subject: 'CS' }],
        {},
        now
    );
    assert.deepEqual(sessions, []);
    assert.equal(
        getActiveSessionId({ subject: 'CS', startedAt: '2026-12-07T09:55:00.000Z' }),
        `active_${Date.parse('2026-12-07T09:55:00.000Z')}_CS`
    );
});

test('formatTimerClock pads hours, minutes, and seconds', () => {
    assert.equal(formatTimerClock(0), '00:00:00');
    assert.equal(formatTimerClock(65_000), '00:01:05');
    assert.equal(formatTimerClock(3_725_000), '01:02:05');
    assert.equal(formatTimerClock(-500), '00:00:00');
});
