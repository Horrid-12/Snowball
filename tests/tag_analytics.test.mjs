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

test('yearly range keeps tasks from the trailing year and drops older ones', () => {
    const tasks = [
        { id: 1, date: '2026-12-04', tags: 'CS' },
        { id: 2, date: '2026-01-01', tags: 'CS' },
        { id: 3, date: '2025-12-04', tags: 'Math' },
        { id: 4, date: '2026-12-05', tags: 'Physics' }
    ];
    const filtered = filterTasksForTagRange(tasks, {
        range: 'yearly',
        today: '2026-12-04',
        weeklyStartKey: '2026-11-29',
        monthlyStartKey: '2026-11-05',
        yearlyStartKey: '2025-12-05'
    });
    assert.deepEqual(filtered.map((task) => task.id), [1, 2]);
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
