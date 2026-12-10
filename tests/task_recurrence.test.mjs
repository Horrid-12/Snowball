import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    addRecurrencePeriod,
    getNextOccurrenceOnOrAfter,
    resolveRecurringTask
} from '../frontend/src/utils/taskRecurrence.js';

const TODAY = '2026-12-09'; // Wed
const weekly = { id: '1', date: '2026-12-07', recurring: 'weekly', tasksCompleted: 1, tasksAllocated: 1, hoursTaken: 2 };

test('completed weekly task from Mon 7 Dec shows on next appearance (Mon 14 Dec), fresh', () => {
    const resolved = resolveRecurringTask(weekly, TODAY);
    assert.equal(resolved.date, '2026-12-14');
    assert.equal(resolved.tasksCompleted, 0);
    assert.equal(resolved.hoursTaken, 0);
    assert.equal(weekly.date, '2026-12-07', 'stored task untouched');
});

test('incomplete past weekly task rolls to next occurrence but keeps progress', () => {
    const resolved = resolveRecurringTask({ ...weekly, tasksCompleted: 0 }, TODAY);
    assert.equal(resolved.date, '2026-12-14');
    assert.equal(resolved.tasksCompleted, 0);
    const partial = resolveRecurringTask({ ...weekly, tasksCompleted: 1, tasksAllocated: 3 }, TODAY);
    assert.equal(partial.date, '2026-12-14');
    assert.equal(partial.tasksCompleted, 1);
});

test('time suffix is preserved when rolling forward', () => {
    const resolved = resolveRecurringTask({ ...weekly, date: '2026-12-07 09:30' }, TODAY);
    assert.equal(resolved.date, '2026-12-14 09:30');
});

test('future and today occurrences are unchanged while incomplete', () => {
    const future = { ...weekly, date: '2026-12-21', tasksCompleted: 0 };
    assert.equal(resolveRecurringTask(future, TODAY), future);
    const today = { ...weekly, date: TODAY, tasksCompleted: 0 };
    assert.equal(resolveRecurringTask(today, TODAY), today);
});

test('completed today rolls to next appearance, fresh', () => {
    const resolvedWeekly = resolveRecurringTask({ ...weekly, date: '2026-12-10' }, '2026-12-10');
    assert.equal(resolvedWeekly.date, '2026-12-17');
    assert.equal(resolvedWeekly.tasksCompleted, 0);
    const resolvedDaily = resolveRecurringTask(
        { id: '2', date: '2026-12-10', recurring: 'daily', tasksCompleted: 1, tasksAllocated: 1, hoursTaken: 1 },
        '2026-12-10'
    );
    assert.equal(resolvedDaily.date, '2026-12-11');
    assert.equal(resolvedDaily.tasksCompleted, 0);
    assert.equal(resolvedDaily.hoursTaken, 0);
});

test('completed past occurrence viewed on its next occurrence day shows that day, not the one after', () => {
    const resolved = resolveRecurringTask(weekly, '2026-12-14');
    assert.equal(resolved.date, '2026-12-14');
    assert.equal(resolved.tasksCompleted, 0);
});

test('completed ahead of its date rolls to the occurrence after it', () => {
    const resolved = resolveRecurringTask({ ...weekly, date: '2026-12-14' }, TODAY);
    assert.equal(resolved.date, '2026-12-21');
    assert.equal(resolved.tasksCompleted, 0);
});

test('daily rolls to today; custom rolls by its step', () => {
    assert.equal(getNextOccurrenceOnOrAfter('2026-12-01', 'daily', TODAY), '2026-12-09');
    assert.equal(getNextOccurrenceOnOrAfter('2026-12-08', 'daily', TODAY), '2026-12-09');
    assert.equal(getNextOccurrenceOnOrAfter('2026-12-01', 'custom:5', TODAY), '2026-12-11');
    assert.equal(getNextOccurrenceOnOrAfter('2026-12-04', 'custom:5', TODAY), '2026-12-09');
});

test('monthly keeps anchor day-of-month, clamped to short months', () => {
    assert.equal(getNextOccurrenceOnOrAfter('2026-01-15', 'monthly', TODAY), '2026-12-15');
    assert.equal(getNextOccurrenceOnOrAfter('2026-01-31', 'monthly', '2026-02-27'), '2026-02-28');
    assert.equal(getNextOccurrenceOnOrAfter('2026-01-31', 'monthly', '2026-03-01'), '2026-03-31');
    assert.equal(getNextOccurrenceOnOrAfter('2026-12-31', 'monthly', '2027-01-15'), '2027-01-31');
    assert.equal(addRecurrencePeriod('2026-12-07', 'weekly'), '2026-12-14');
    assert.equal(addRecurrencePeriod('2026-01-31', 'monthly'), '2026-02-28');
});

test('non-recurring, undated and invalid tasks are unchanged', () => {
    const plain = { ...weekly, recurring: 'none' };
    assert.equal(resolveRecurringTask(plain, TODAY), plain);
    const undated = { ...weekly, date: '' };
    assert.equal(resolveRecurringTask(undated, TODAY), undated);
    const invalid = { ...weekly, date: '2026-13-40' };
    assert.equal(resolveRecurringTask(invalid, TODAY), invalid);
    assert.equal(addRecurrencePeriod('2026-12-07', 'none'), null);
});
