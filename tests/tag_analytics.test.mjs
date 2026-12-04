import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildTagBreakdown,
    filterTasksForTagRange
} from '../frontend/src/utils/tagAnalytics.js';

test('weekly tag breakdown includes bare-date tasks on the current day', () => {
    const tasks = [{ id: 1, date: '2026-12-04', tags: 'CS, notes' }];
    const filtered = filterTasksForTagRange(tasks, {
        range: 'weekly',
        today: '2026-12-04',
        weeklyStartKey: '2026-11-29',
        monthlyStartKey: '2026-11-05'
    });

    assert.deepEqual(buildTagBreakdown(filtered), [
        { tag: 'CS', count: 1 },
        { tag: 'notes', count: 1 }
    ]);
});

test('bare-date tags use calendar today even when logical today is still yesterday', () => {
    const tasks = [{ id: 1, date: '2026-12-04', tags: 'CS' }];
    const filtered = filterTasksForTagRange(tasks, {
        range: 'today',
        today: '2026-12-03',
        calendarToday: '2026-12-04',
        weeklyStartKey: '2026-11-29',
        monthlyStartKey: '2026-11-05',
        calendarWeeklyStartKey: '2026-11-29',
        calendarMonthlyStartKey: '2026-11-05'
    });

    assert.deepEqual(buildTagBreakdown(filtered), [{ tag: 'CS', count: 1 }]);
});

test('tag breakdown accepts array tags and does not lose active tasks with camelCase archive flags', () => {
    const tasks = [
        { id: 1, date: '2026-12-04', tags: ['CS', 'notes'], isArchived: false },
        { id: 2, date: '2026-12-04', tags: 'CS', is_archived: false }
    ];

    const filtered = filterTasksForTagRange(tasks, {
        range: 'today',
        today: '2026-12-04',
        weeklyStartKey: '2026-11-29',
        monthlyStartKey: '2026-11-05'
    });

    assert.deepEqual(buildTagBreakdown(filtered), [
        { tag: 'CS', count: 2 },
        { tag: 'notes', count: 1 }
    ]);
});
