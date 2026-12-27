const parseTags = (value) => {
    if (Array.isArray(value)) {
        return value.map((tag) => String(tag).trim()).filter(Boolean);
    }

    return String(value || '')
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean);
};

const extractDate = (value) => {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
};

const getLogicalDate = (task, resetOffsetHours = 0) => {
    const rawDate = String(task?.date || '');
    const date = extractDate(rawDate);
    if (!date) return null;

    if (!/\s+\d{1,2}:\d{2}/.test(rawDate)) return date;

    const parsed = new Date(`${date}T${rawDate.trim().split(/\s+/)[1]}:00`);
    if (Number.isNaN(parsed.getTime())) return date;
    parsed.setTime(parsed.getTime() - Number(resetOffsetHours || 0) * 60 * 60 * 1000);
    return [
        parsed.getFullYear(),
        String(parsed.getMonth() + 1).padStart(2, '0'),
        String(parsed.getDate()).padStart(2, '0')
    ].join('-');
};

const isBareDate = (task) => !/\s+\d{1,2}:\d{2}/.test(String(task?.date || ''));

const isArchived = (task) => Boolean(task?.is_archived ?? task?.isArchived);

export const getTaskTags = (task) => parseTags(task?.tags ?? task?.tag);

export const buildTagBreakdown = (tasks = [], limit = 6) => {
    const counts = new Map();

    tasks.forEach((task) => {
        getTaskTags(task).forEach((tag) => {
            counts.set(tag, (counts.get(tag) || 0) + 1);
        });
    });

    const sorted = Array.from(counts.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((left, right) => right.count - left.count);

    return limit === Infinity ? sorted : sorted.slice(0, Math.max(0, limit));
};

export const filterTasksForTagRange = (
    tasks = [],
    {
        range = 'weekly',
        today,
        weeklyStartKey,
        monthlyStartKey,
        yearlyStartKey,
        calendarToday = today,
        calendarWeeklyStartKey = weeklyStartKey,
        calendarMonthlyStartKey = monthlyStartKey,
        calendarYearlyStartKey = yearlyStartKey,
        resetOffsetHours = 0
    } = {}
) => tasks.filter((task) => {
    const bareDate = isBareDate(task);
    const logicalDate = getLogicalDate(task, resetOffsetHours);
    if (!logicalDate) return !isArchived(task);
    const comparisonToday = bareDate ? calendarToday : today;
    if (range === 'today') return logicalDate === comparisonToday;
    if (range === 'yearly') {
        const start = bareDate ? calendarYearlyStartKey : yearlyStartKey;
        return Boolean(start) && logicalDate >= start && logicalDate <= comparisonToday;
    }
    if (range === 'monthly') {
        const start = bareDate ? calendarMonthlyStartKey : monthlyStartKey;
        return logicalDate >= start && logicalDate <= comparisonToday;
    }
    const start = bareDate ? calendarWeeklyStartKey : weeklyStartKey;
    return logicalDate >= start && logicalDate <= comparisonToday;
});
