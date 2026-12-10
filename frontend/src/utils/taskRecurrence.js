// Pure date math for recurring tasks ('daily' | 'weekly' | 'monthly' |
// 'custom:<days>'). Kept free of React/browser imports for direct testing.

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export const parseDayKey = (value) => {
    const match = String(value || '').match(DAY_KEY_RE);
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
    return { y, m, d };
};

export const formatDayKey = (y, m, d) =>
    `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export const getLocalTodayKey = (now = new Date()) =>
    formatDayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());

export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const toUtcDays = ({ y, m, d }) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);

const fromUtcDays = (days) => {
    const date = new Date(days * 86400000);
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
};

// Step in days, or null for monthly / non-recurring.
export const recurrenceStepDays = (recurring) => {
    if (recurring === 'daily') return 1;
    if (recurring === 'weekly') return 7;
    if (typeof recurring === 'string' && recurring.startsWith('custom:')) {
        const n = parseInt(recurring.split(':')[1], 10);
        return n > 0 ? n : 1;
    }
    return null;
};

const addMonthsClamped = ({ y, m, d }, offset) => {
    const total = y * 12 + (m - 1) + offset;
    const ty = Math.floor(total / 12);
    const tm = (total % 12) + 1;
    return { y: ty, m: tm, d: Math.min(d, daysInMonth(ty, tm)) };
};

// Date key one period after dateKey, or null when not recurring/invalid.
export const addRecurrencePeriod = (dateKey, recurring) => {
    const anchor = parseDayKey(dateKey);
    if (!anchor) return null;
    const step = recurrenceStepDays(recurring);
    if (step !== null) {
        const next = fromUtcDays(toUtcDays(anchor) + step);
        return formatDayKey(next.y, next.m, next.d);
    }
    if (recurring === 'monthly') {
        const next = addMonthsClamped(anchor, 1);
        return formatDayKey(next.y, next.m, next.d);
    }
    return null;
};

// Smallest occurrence on/after todayKey, stepping from the stored anchor so
// monthly anchors keep their day-of-month (Jan 31 -> Feb 28 -> Mar 31).
// Returns the anchor unchanged when it is not before todayKey.
export const getNextOccurrenceOnOrAfter = (dateKey, recurring, todayKey) => {
    const anchor = parseDayKey(dateKey);
    const today = parseDayKey(todayKey);
    if (!anchor || !today) return null;
    const anchorKey = formatDayKey(anchor.y, anchor.m, anchor.d);
    if (anchorKey >= todayKey) return anchorKey;

    const step = recurrenceStepDays(recurring);
    if (step !== null) {
        const diff = toUtcDays(today) - toUtcDays(anchor);
        const next = fromUtcDays(toUtcDays(anchor) + Math.ceil(diff / step) * step);
        return formatDayKey(next.y, next.m, next.d);
    }
    if (recurring === 'monthly') {
        const diffMonths = (today.y - anchor.y) * 12 + (today.m - anchor.m);
        let candidate = addMonthsClamped(anchor, diffMonths);
        let candidateKey = formatDayKey(candidate.y, candidate.m, candidate.d);
        if (candidateKey < todayKey) {
            candidate = addMonthsClamped(anchor, diffMonths + 1);
            candidateKey = formatDayKey(candidate.y, candidate.m, candidate.d);
        }
        return candidateKey;
    }
    return null;
};

const isTaskComplete = (task) =>
    Number(task?.tasksAllocated || 0) > 0 && Number(task?.tasksCompleted || 0) >= Number(task.tasksAllocated);

const addOneDayKey = (dateKey) => {
    const parsed = parseDayKey(dateKey);
    if (!parsed) return null;
    const next = fromUtcDays(toUtcDays(parsed) + 1);
    return formatDayKey(next.y, next.m, next.d);
};

// Display-only roll-forward: a recurring task is shown on its next
// occurrence instead of the last one. Incomplete tasks roll once their date
// is in the past (keeping progress); a completed occurrence always rolls to
// the following occurrence — even when completed today or ahead of its
// date — and starts fresh (counters/hours reset). Returns the original
// task untouched when no roll applies, so any later edit/toggle persists
// the resolved date.
export const resolveRecurringTask = (task, todayKey = getLocalTodayKey()) => {
    const recurring = task?.recurring;
    if (!recurring || recurring === 'none' || !task.date) return task;
    let boundKey = todayKey;
    if (isTaskComplete(task)) {
        const afterStored = addOneDayKey(task.date);
        if (afterStored && afterStored > boundKey) boundKey = afterStored;
    }
    const effectiveKey = getNextOccurrenceOnOrAfter(task.date, recurring, boundKey);
    if (!effectiveKey) return task;
    const storedKey = String(task.date).slice(0, 10);
    if (effectiveKey === storedKey) return task;
    const resolved = { ...task, date: effectiveKey + String(task.date).slice(10) };
    if (isTaskComplete(task)) {
        resolved.tasksCompleted = 0;
        resolved.hoursTaken = 0;
    }
    return resolved;
};
