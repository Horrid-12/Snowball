import React, { useState } from 'react';
import { Calendar, Clock, CheckCircle2, Circle, GripVertical, Pin, Lock, Repeat, ChevronDown, ChevronUp } from 'lucide-react';
import { Reorder, useDragControls } from 'framer-motion';
import { getTagColor, loadTagColors, normalizeHexColor, parseTags, saveTagColors } from '../utils/tagColors.js';
import TagColorInput from './TagColorInput.jsx';
import { addRecurrencePeriod, getLocalTodayKey, resolveRecurringTask } from '../utils/taskRecurrence.js';
import { nativeConfirm } from '../utils/confirm.js';

const getNextOccurrence = (dateStr, recurring) => {
    const nextKey = addRecurrencePeriod(String(dateStr || '').split(' ')[0].split('T')[0], recurring);
    if (!nextKey) return '';
    const parts = nextKey.split('-');
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const DAY_MS = 24 * 60 * 60 * 1000;

const parseTaskDay = (value) => {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : date;
};

const getDayKey = (value) => {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
};

const isTaskComplete = (task) => task.tasksCompleted >= task.tasksAllocated && task.tasksAllocated > 0;

// Ordering used inside a day group (and for manual order): completed last,
// pinned first, then priority, then the user's drag position.
const compareTasks = (a, b) => {
    const aComplete = isTaskComplete(a);
    const bComplete = isTaskComplete(b);
    if (aComplete && !bComplete) return 1;
    if (!aComplete && bComplete) return -1;

    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;

    const pMap = { High: 3, Medium: 2, Low: 1, none: 0, '': 0 };
    const pA = pMap[a.priority] || 0;
    const pB = pMap[b.priority] || 0;
    if (pA !== pB) return pB - pA;

    return (a.position || 0) - (b.position || 0);
};

const formatDayLabel = (key, today = new Date()) => {
    const date = parseTaskDay(key);
    if (!date) return 'No date';

    const startOfToday = new Date(today);
    startOfToday.setHours(0, 0, 0, 0);
    const diff = Math.round((date - startOfToday) / DAY_MS);
    const formatted = date.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: date.getFullYear() === startOfToday.getFullYear() ? undefined : 'numeric'
    });

    if (diff === 0) return `Today · ${formatted}`;
    if (diff === 1) return `Tomorrow · ${formatted}`;
    if (diff === -1) return `Yesterday · ${formatted}`;
    return formatted;
};

const TaskBoard = React.memo(({ tasks, onTaskUpdate, onTaskDelete, onClearAll, onFinalizeProductivity, onReorder, error = null, onRetry, onCreateTask }) => {
    const [selectedTag, setSelectedTag] = useState('');
    const [tagColors, setTagColors] = useState(() => loadTagColors());
    const [sortMode, setSortMode] = useState(() => (
        localStorage.getItem('snowball_task_sort') === 'manual' ? 'manual' : 'day'
    ));

    React.useEffect(() => {
        localStorage.setItem('snowball_task_sort', sortMode);
    }, [sortMode]);

    React.useEffect(() => {
        const applySort = (event) => {
            const next = event?.detail?.sort;
            if (next === 'manual' || next === 'day') setSortMode(next);
        };
        window.addEventListener('snowball-task-sort-changed', applySort);
        return () => window.removeEventListener('snowball-task-sort-changed', applySort);
    }, []);

    React.useEffect(() => {
        const syncTagColors = () => setTagColors(loadTagColors());
        window.addEventListener('snowball-tag-colors-changed', syncTagColors);
        window.addEventListener('storage', syncTagColors);
        return () => {
            window.removeEventListener('snowball-tag-colors-changed', syncTagColors);
            window.removeEventListener('storage', syncTagColors);
        };
    }, []);

    // Past-dated recurring tasks display on their next occurrence, not the last.
    const resolvedTasks = (tasks || []).map((t) => resolveRecurringTask(t, getLocalTodayKey()));

    const handleReorder = (newOrder) => {
        // Optimistic update
        const reordered = newOrder.map((task, index) => ({ ...task, position: index }));
        onReorder(reordered);
    };

    const handleToggleComplete = (task) => {
        const newCompleted = task.tasksCompleted < task.tasksAllocated ? task.tasksAllocated : 0;
        onTaskUpdate({ ...task, tasksCompleted: newCompleted });
    };

    const handleDelete = async (id) => {
        const task = resolvedTasks.find((t) => t.id === id);
        const label = task?.title ? `"${task.title}"` : 'this task';
        if (!(await nativeConfirm(`Delete ${label}?`))) return;
        onTaskDelete(id);
    };

    const finalizeScoreMessage = "Your current productivity score will be saved as today's final score.";

    const handleClearAllInternal = async () => {
        const hasClearableTasks = resolvedTasks.some(t => !t.isSticky && (!t.recurring || t.recurring === 'none'));
        if (!hasClearableTasks) return;
        if (!(await nativeConfirm(`Are you sure you want to clear ALL tasks? This cannot be undone!\n\n${finalizeScoreMessage}`))) return;
        await onFinalizeProductivity?.();
        onClearAll();
    };

    const handleClearCompletedInternal = async () => {
        const completedTasks = resolvedTasks.filter(t => t.tasksCompleted >= t.tasksAllocated && t.tasksAllocated > 0 && !t.isSticky && (!t.recurring || t.recurring === 'none'));
        if (completedTasks.length === 0) return;
        if (!(await nativeConfirm(`Are you sure you want to clear ${completedTasks.length} completed task${completedTasks.length === 1 ? '' : 's'}?\n\n${finalizeScoreMessage}`))) return;
        await onFinalizeProductivity?.();
        completedTasks.forEach((t) => {
            onTaskDelete(t.id);
        });
    };

    const renderErrorBanner = () => (
        error ? (
            <div role="alert" style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem',
                padding: '0.6rem 0.75rem', borderRadius: '0.75rem',
                background: 'color-mix(in srgb, var(--danger-color) 10%, var(--bg-secondary))',
                border: '1px solid var(--danger-color)', fontSize: '0.8rem', color: 'var(--text-primary)'
            }}>
                <span>{error}</span>
                {onRetry && (
                    <button
                        type="button"
                        onClick={() => onRetry()}
                        style={{ background: 'var(--danger-color)', color: '#fff', border: 'none', borderRadius: '0.5rem', padding: '0.3rem 0.6rem', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}
                    >
                        Retry
                    </button>
                )}
            </div>
        ) : null
    );

    if (!resolvedTasks || resolvedTasks.length === 0) {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {renderErrorBanner()}
                {!error && (
                    <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                        <p>No tasks yet</p>
                        {onCreateTask && (
                            <button
                                type="button"
                                onClick={onCreateTask}
                                style={{ marginTop: '0.5rem', background: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)', border: 'none', borderRadius: '0.75rem', padding: '0.5rem 0.9rem', fontWeight: 600, cursor: 'pointer' }}
                            >
                                Create task
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    }

    const extractedTags = resolvedTasks.flatMap(t => (t.tags || '').split(',').map(tag => tag.trim()).filter(Boolean));
    const tagCounts = {};
    extractedTags.forEach(tag => {
        tagCounts[tag] = (tagCounts[tag] || 0) + 1;
    });
    
    const allTags = Array.from(new Set(extractedTags)).sort((a, b) => {
        if (tagCounts[b] !== tagCounts[a]) return tagCounts[b] - tagCounts[a];
        return a.localeCompare(b);
    });

    const filteredTasks = selectedTag
        ? resolvedTasks.filter(t => (t.tags || '').split(',').map(tag => tag.trim()).includes(selectedTag))
        : resolvedTasks;

    // Manual order keeps the legacy behaviour: completed to the bottom, pinned
    // first, then priority, then drag position. Day-wise order groups by the
    // task date (undated last) and applies the same ordering inside each day.
    const displayTasks = [...filteredTasks].sort(compareTasks);

    const dayGroups = [];
    const groupIndex = new Map();
    filteredTasks.forEach((task) => {
        const key = getDayKey(task.date);
        if (!groupIndex.has(key)) {
            groupIndex.set(key, dayGroups.length);
            dayGroups.push({ key, label: formatDayLabel(key), tasks: [] });
        }
        dayGroups[groupIndex.get(key)].tasks.push(task);
    });
    dayGroups.sort((a, b) => {
        if (!a.key) return 1;
        if (!b.key) return -1;
        return a.key.localeCompare(b.key);
    });
    dayGroups.forEach((group) => group.tasks.sort(compareTasks));

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {renderErrorBanner()}
            {allTags.length > 0 && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-color)' }}>
                    <button
                        onClick={() => setSelectedTag('')}
                        style={{
                            fontSize: '0.75rem', padding: '0.2rem 0.6rem', borderRadius: '1rem',
                            border: '1px solid var(--border-color)',
                            background: selectedTag === '' ? 'var(--accent-color)' : 'var(--bg-secondary)',
                            color: selectedTag === '' ? '#fff' : 'var(--text-primary)',
                            cursor: 'pointer'
                        }}
                    >
                        All
                    </button>
                    {allTags.map(tag => (
                        <button
                            key={tag}
                            onClick={() => setSelectedTag(tag)}
                            style={{
                                fontSize: '0.75rem', padding: '0.2rem 0.6rem', borderRadius: '1rem',
                                border: `1px solid ${selectedTag === tag ? getTagColor(tag, tagColors) : 'var(--border-color)'}`,
                                background: selectedTag === tag ? 'var(--accent-color)' : 'var(--bg-secondary)',
                                color: selectedTag === tag ? '#fff' : 'var(--text-primary)',
                                cursor: 'pointer'
                            }}
                        >
                            {tag}
                        </button>
                    ))}
                </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                <button
                    onClick={() => setSortMode((mode) => (mode === 'day' ? 'manual' : 'day'))}
                    aria-pressed={sortMode === 'day'}
                    title={sortMode === 'day' ? 'Switch to manual drag order' : 'Switch to day-wise sort'}
                    style={{
                        fontSize: '0.75rem', color: sortMode === 'day' ? 'var(--accent-color)' : 'var(--text-secondary)', padding: '0.2rem 0.5rem',
                        border: '1px solid var(--border-color)', borderRadius: '0.25rem', cursor: 'pointer', background: 'transparent'
                    }}
                >
                    {sortMode === 'day' ? 'Sort: Day-wise' : 'Sort: Manual'}
                </button>
                <button
                    onClick={handleClearCompletedInternal}
                    style={{
                        fontSize: '0.75rem', color: 'var(--text-secondary)', padding: '0.2rem 0.5rem',
                        border: '1px solid var(--border-color)', borderRadius: '0.25rem', cursor: 'pointer', background: 'transparent'
                    }}
                >
                    Clear Completed
                </button>
                <button
                    onClick={handleClearAllInternal}
                    style={{
                        fontSize: '0.75rem', color: 'var(--text-secondary)', padding: '0.2rem 0.5rem',
                        border: '1px solid var(--border-color)', borderRadius: '0.25rem', cursor: 'pointer', background: 'transparent'
                    }}
                >
                    Clear All Tasks
                </button>
            </div>

            {filteredTasks.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                    No tasks match this tag.
                </div>
            ) : sortMode === 'manual' ? (
                <Reorder.Group axis="y" values={displayTasks} onReorder={handleReorder} style={{ listStyle: 'none', padding: 0, display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {displayTasks.map(task => (
                        <TaskItem
                            key={task.id}
                            task={task}
                            onUpdate={onTaskUpdate}
                            onDelete={handleDelete}
                            onToggleComplete={handleToggleComplete}
                        />
                    ))}
                </Reorder.Group>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                    {dayGroups.map(group => (
                        <section key={group.key || 'no-date'} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                                <span style={{
                                    fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.06em',
                                    textTransform: 'uppercase', color: 'var(--text-secondary)', whiteSpace: 'nowrap'
                                }}>
                                    {group.label}
                                </span>
                                <span style={{ fontSize: '0.67rem', color: 'var(--text-secondary)', opacity: 0.7, whiteSpace: 'nowrap' }}>
                                    {group.tasks.length} {group.tasks.length === 1 ? 'task' : 'tasks'}
                                </span>
                                <span style={{ flex: 1, height: '1px', background: 'var(--border-color)' }} />
                            </div>
                            {group.tasks.map(task => (
                                <TaskItem
                                    key={task.id}
                                    task={task}
                                    onUpdate={onTaskUpdate}
                                    onDelete={handleDelete}
                                    onToggleComplete={handleToggleComplete}
                                    sortable={false}
                                />
                            ))}
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
});

const TaskItem = React.memo(({ task, onUpdate, onDelete, onToggleComplete, sortable = true }) => {
    // Shared debounce timer for all inputs in this specific task
    const saveTimerRef = React.useRef(null);

    // Parse date and time from combined string
    const parseDatePart = (dateStr) => {
        if (!dateStr) return '';
        return dateStr.split(' ')[0] || '';
    };
    const parseTimePart = (dateStr) => {
        if (!dateStr) return '';
        return dateStr.split(' ')[1] || '';
    };

    // Local state for immediate typing feedback
    const [localTitle, setLocalTitle] = useState(task.title);
    const [localDesc, setLocalDesc] = useState(task.description || '');
    const [localDate, setLocalDate] = useState(parseDatePart(task.date));
    const [localTime, setLocalTime] = useState(parseTimePart(task.date));
    const [localTags, setLocalTags] = useState(task.tags || '');
    const [localTasksCompleted, setLocalTasksCompleted] = useState(task.tasksCompleted ?? 0);
    const [localTasksAllocated, setLocalTasksAllocated] = useState(task.tasksAllocated || 0);
    const [localHoursTaken, setLocalHoursTaken] = useState(task.hoursTaken ?? 0);
    const [localHoursAllocated, setLocalHoursAllocated] = useState(task.hoursAllocated || 0);
    const [localIsPinned, setLocalIsPinned] = useState(!!task.isPinned);
    const [localIsSticky, setLocalIsSticky] = useState(!!task.isSticky);
    const [localRecurring, setLocalRecurring] = useState(task.recurring || 'none');
    const [showCustomRecurrence, setShowCustomRecurrence] = useState(false);
    const [customRecurrenceDays, setCustomRecurrenceDays] = useState('5');
    const [tagColors, setTagColors] = useState(() => loadTagColors());
    const [isCompactExpanded, setIsCompactExpanded] = useState(false);

    React.useEffect(() => {
        const syncTagColors = () => setTagColors(loadTagColors());
        window.addEventListener('snowball-tag-colors-changed', syncTagColors);
        window.addEventListener('storage', syncTagColors);
        return () => {
            window.removeEventListener('snowball-tag-colors-changed', syncTagColors);
            window.removeEventListener('storage', syncTagColors);
        };
    }, []);

    // Sync local state if task prop changes externally (e.g. from server/sync)
    React.useEffect(() => {
        setLocalTitle(task.title);
        setLocalDesc(task.description || '');
        setLocalDate(parseDatePart(task.date));
        setLocalTime(parseTimePart(task.date));
        setLocalTags(task.tags || '');
        setLocalTasksCompleted(task.tasksCompleted ?? 0);
        setLocalTasksAllocated(task.tasksAllocated || 0);
        setLocalHoursTaken(task.hoursTaken ?? 0);
        setLocalHoursAllocated(task.hoursAllocated || 0);
        setLocalIsPinned(!!task.isPinned);
        setLocalIsSticky(!!task.isSticky);
        setLocalRecurring(task.recurring || 'none');
    }, [task.title, task.description, task.date, task.tags, task.tasksCompleted, task.tasksAllocated, task.hoursTaken, task.hoursAllocated, task.isPinned, task.isSticky, task.recurring]);

    const handleLocalUpdate = (updatedTask) => {
        // Centralized sync (DB/Outbox)
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            onUpdate(updatedTask);
        }, 800);
    };

    // Immediate save (no debounce) for toggle actions
    const handleImmediateUpdate = (updatedTask) => {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        onUpdate(updatedTask);
    };

    const applyRecurrence = (newVal) => {
        setLocalRecurring(newVal);
        handleImmediateUpdate({ ...task, recurring: newVal });
    };

    const handleRecurrenceCycle = () => {
        if (localRecurring === 'none') applyRecurrence('daily');
        else if (localRecurring === 'daily') applyRecurrence('weekly');
        else if (localRecurring === 'weekly') applyRecurrence('monthly');
        else if (localRecurring === 'monthly') setShowCustomRecurrence(true);
        else applyRecurrence('none');
    };

    const applyCustomRecurrence = () => {
        const days = Number.parseInt(customRecurrenceDays, 10);
        if (!Number.isFinite(days) || days < 1) return;
        applyRecurrence(`custom:${days}`);
        setShowCustomRecurrence(false);
    };

    const isComplete = task.tasksCompleted >= task.tasksAllocated && task.tasksAllocated > 0;
    const controls = useDragControls();

    let priorityColor = 'var(--text-secondary)';
    let priorityBg = 'transparent';
    if (task.priority === 'High') { priorityColor = 'var(--status-overdue)'; priorityBg = 'color-mix(in srgb, var(--status-overdue) 16%, transparent)'; }
    else if (task.priority === 'Medium') { priorityColor = 'var(--warning-color)'; priorityBg = 'color-mix(in srgb, var(--warning-color) 16%, transparent)'; }
    else if (task.priority === 'Low') { priorityColor = 'var(--status-done)'; priorityBg = 'color-mix(in srgb, var(--status-done) 16%, transparent)'; }

    const parsedTags = parseTags(localTags);
    const showDetails = isCompactExpanded;
    const dueLabel = [localDate, localTime].filter(Boolean).join(' ');
    const nextOccLabel = localRecurring !== 'none' ? getNextOccurrence(localDate, localRecurring) : '';

    const handleTagColorChange = (tag, color) => {
        const nextMap = {
            ...tagColors,
            [tag]: normalizeHexColor(color, getTagColor(tag, tagColors))
        };
        setTagColors(nextMap);
        saveTagColors(nextMap);
    };

    const card = (
            <div className="task-card card-container task-compact-card" style={{
                background: 'var(--bg-card)',
                padding: '0.5rem 0.7rem',
                borderRadius: 'var(--radius)',
                border: `1px solid ${isComplete ? 'var(--success-color)' : 'var(--border-color)'}`,
                display: 'flex', flexDirection: 'column', gap: '0.1rem',
                opacity: isComplete ? 0.8 : 1, userSelect: 'none',
                width: '100%', boxSizing: 'border-box'
            }}>
                <div
                    className="task-compact-row"
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.75rem'
                    }}
                >
                    <div style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', flex: 1 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.2rem', paddingTop: '0' }}>
                            <button
                                type="button"
                                onClick={() => onToggleComplete(task)}
                                aria-label={isComplete ? `Mark ${localTitle || 'task'} as incomplete` : `Mark ${localTitle || 'task'} as complete`}
                                aria-pressed={isComplete}
                                style={{ color: isComplete ? 'var(--success-color)' : 'var(--text-secondary)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                            >
                                {isComplete ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                            </button>
                        </div>

                        <div className="task-compact-copy" style={{ flex: 1, minWidth: 0 }}>
                                <button
                                    type="button"
                                    onClick={() => setIsCompactExpanded((prev) => !prev)}
                                    style={{
                                        width: '100%',
                                        background: 'transparent',
                                        border: 'none',
                                        padding: 0,
                                        margin: 0,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '0.75rem',
                                        textAlign: 'left',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <div className="task-compact-stack" style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', minWidth: 0 }}>
                                        <div style={{
                                            fontSize: '0.95rem',
                                            fontWeight: 700,
                                            color: isComplete ? 'var(--text-secondary)' : 'var(--text-primary)',
                                            textDecoration: isComplete ? 'line-through' : 'none',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap'
                                        }}>
                                            {localTitle || 'Untitled task'}
                                        </div>
                                        <div className="task-compact-pills" style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                                            <span style={{
                                                fontSize: '0.64rem',
                                                fontWeight: '700',
                                                padding: '0.18rem 0.42rem',
                                                borderRadius: '999px',
                                                background: priorityBg,
                                                color: priorityColor
                                            }}>
                                                {task.priority || 'Medium'}
                                            </span>
                                            {dueLabel && (
                                                <span style={{
                                                    fontSize: '0.64rem',
                                                    padding: '0.18rem 0.42rem',
                                                    borderRadius: '999px',
                                                    background: 'var(--bg-secondary)',
                                                    color: 'var(--text-secondary)'
                                                }}>
                                                    {dueLabel}
                                                </span>
                                            )}
                                            <span style={{
                                                fontSize: '0.64rem',
                                                padding: '0.18rem 0.42rem',
                                                borderRadius: '999px',
                                                background: 'var(--bg-secondary)',
                                                color: 'var(--text-secondary)'
                                            }}>
                                                {localTasksCompleted}/{localTasksAllocated || 0} steps
                                            </span>
                                            {localIsPinned && <Pin size={12} style={{ color: 'var(--accent-color)' }} />}
                                            {localIsSticky && <Lock size={12} style={{ color: 'var(--accent-color)' }} />}
                                            {localRecurring !== 'none' && (
                                                <span style={{
                                                    fontSize: '0.6rem',
                                                    padding: '0.15rem 0.35rem',
                                                    borderRadius: '999px',
                                                    background: 'var(--accent-color)',
                                                    color: 'var(--on-accent)',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '0.2rem',
                                                    fontWeight: '600'
                                                }}>
                                                    <Repeat size={10} />
                                                    {nextOccLabel ? `Next: ${nextOccLabel}` : localRecurring === 'daily' ? 'D' : localRecurring === 'weekly' ? 'W' : localRecurring === 'monthly' ? 'M' : localRecurring.split(':')[1]}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)' }}>
                                        {sortable && (
                                            <div style={{ cursor: 'grab', opacity: 0.4, display: 'flex' }} className="drag-handle" onPointerDown={(e) => controls.start(e)}>
                                                <GripVertical size={14} />
                                            </div>
                                        )}
                                        {isCompactExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                    </div>
                                </button>
                        </div>
                    </div>

                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
                    {showCustomRecurrence && (
                        <div style={{
                            position: 'absolute', top: '100%', right: 0, zIndex: 30, marginTop: '0.25rem',
                            display: 'flex', alignItems: 'center', gap: '0.3rem', padding: '0.4rem 0.5rem',
                            borderRadius: '0.5rem', border: '1px solid var(--border-color)',
                            background: 'var(--bg-card)', boxShadow: '0 8px 20px rgba(0,0,0,0.2)', whiteSpace: 'nowrap'
                        }}>
                            <input
                                type="number"
                                min="1"
                                step="1"
                                autoFocus
                                aria-label="Custom recurrence interval in days"
                                value={customRecurrenceDays}
                                onChange={(e) => setCustomRecurrenceDays(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        applyCustomRecurrence();
                                    } else if (e.key === 'Escape') {
                                        setShowCustomRecurrence(false);
                                    }
                                }}
                                style={{ width: '54px', padding: '0.25rem 0.35rem', fontSize: '0.75rem' }}
                            />
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>days</span>
                            <button type="button" onClick={applyCustomRecurrence} style={{ padding: '0.25rem 0.45rem', borderRadius: '0.4rem', background: 'var(--accent-color)', color: 'var(--on-accent)', fontSize: '0.68rem', fontWeight: 600 }}>Apply</button>
                            <button type="button" onClick={() => setShowCustomRecurrence(false)} style={{ padding: '0.25rem 0.45rem', borderRadius: '0.4rem', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.68rem' }}>Cancel</button>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={handleRecurrenceCycle}
                        aria-expanded={localRecurring === 'monthly' ? showCustomRecurrence : undefined}
                        style={{ color: localRecurring !== 'none' ? 'var(--accent-color)' : 'var(--text-secondary)', opacity: localRecurring !== 'none' ? 1 : 0.4, background: 'none', border: 'none', cursor: 'pointer', padding: '0.1rem', display: 'flex', alignItems: 'center', gap: '0.15rem' }}
                        title={localRecurring === 'none' ? 'No Recurrence' : `Recurs: ${localRecurring}`}
                        aria-label={localRecurring === 'none' ? 'Set task recurrence' : `Task recurrence: ${localRecurring}. Change recurrence`}
                    >
                        <Repeat size={14} />
                        {localRecurring !== 'none' && (
                            <span style={{ fontSize: '0.6rem', fontWeight: 'bold' }}>
                                {localRecurring === 'daily' ? 'D' : localRecurring === 'weekly' ? 'W' : localRecurring === 'monthly' ? 'M' : localRecurring?.startsWith('custom:') ? `${localRecurring.split(':')[1]}d` : ''}
                                {nextOccLabel ? ` · ${nextOccLabel}` : ''}
                            </span>
                        )}
                    </button>
                    <button
                        onClick={() => {
                            const newVal = !localIsPinned;
                            setLocalIsPinned(newVal);
                            handleImmediateUpdate({ ...task, isPinned: newVal });
                        }}
                        style={{ color: localIsPinned ? 'var(--accent-color)' : 'var(--text-secondary)', opacity: localIsPinned ? 1 : 0.4, background: 'none', border: 'none', cursor: 'pointer', padding: '0.1rem' }}
                        title="Pin to Top"
                        aria-label={localIsPinned ? 'Unpin task' : 'Pin task to top'}
                        aria-pressed={localIsPinned}
                    >
                        <Pin size={14} />
                    </button>
                    <button
                        onClick={() => {
                            const newVal = !localIsSticky;
                            setLocalIsSticky(newVal);
                            handleImmediateUpdate({ ...task, isSticky: newVal });
                        }}
                        style={{ color: localIsSticky ? 'var(--accent-color)' : 'var(--text-secondary)', opacity: localIsSticky ? 1 : 0.4, background: 'none', border: 'none', cursor: 'pointer', padding: '0.1rem' }}
                        title="Sticky (Immune to Clear All)"
                        aria-label={localIsSticky ? 'Allow task to be cleared' : 'Keep task when clearing all'}
                        aria-pressed={localIsSticky}
                    >
                        <Lock size={14} />
                    </button>
                    <button
                        type="button"
                        onClick={() => onDelete(task.id)}
                        style={{ color: 'var(--danger-color)', fontSize: '0.7rem', background: 'none', border: 'none', borderLeft: '1px solid var(--border-color)', cursor: 'pointer', marginLeft: '0.4rem', paddingLeft: '0.5rem' }}
                    >
                        Delete
                    </button>
                </div>
                </div>

                {showDetails && (
                    <>
                        <div style={{ paddingLeft: '2rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                                        <select
                                            value={task.priority || 'Medium'}
                                            onChange={(e) => handleLocalUpdate({ ...task, priority: e.target.value })}
                                            style={{
                                                fontSize: '0.7rem', fontWeight: '600', padding: '0.1rem 0.4rem', borderRadius: '1rem',
                                                backgroundColor: priorityBg, color: priorityColor, border: 'none', cursor: 'pointer'
                                            }}
                                        >
                                            <option value="Low">LOW</option>
                                            <option value="Medium">MEDIUM</option>
                                            <option value="High">HIGH</option>
                                        </select>
                                        <input
                                            value={localTags}
                                            aria-label="Task subjects"
                                            placeholder="Subjects..."
                                            onChange={(e) => {
                                                setLocalTags(e.target.value);
                                                handleLocalUpdate({ ...task, tags: e.target.value });
                                            }}
                                            style={{
                                                fontSize: '0.7rem', fontWeight: '600', padding: '0.1rem 0.4rem', borderRadius: '1rem',
                                                backgroundColor: 'var(--bg-primary)', color: 'var(--text-secondary)',
                                                border: '1px solid var(--border-color)', width: '100px'
                                            }}
                                        />
                                    </div>
                                    <input
                                        value={localTitle}
                                        aria-label="Task title"
                                        onChange={(e) => {
                                            setLocalTitle(e.target.value);
                                            handleLocalUpdate({ ...task, title: e.target.value });
                                        }}
                                        style={{
                                            marginTop: '0.6rem',
                                            width: '100%',
                                            fontSize: '0.95rem',
                                            fontWeight: '700',
                                            background: 'transparent',
                                            border: 'none',
                                            color: 'var(--text-primary)'
                                        }}
                                    />
                                    <textarea
                                        value={localDesc}
                                        aria-label="Task description"
                                        placeholder="Add a description..."
                                        onChange={(e) => {
                                            setLocalDesc(e.target.value);
                                            handleLocalUpdate({ ...task, description: e.target.value });
                                        }}
                                        rows="2"
                                        style={{
                                            marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)',
                                            background: 'transparent', border: 'none', padding: 0,
                                            width: '100%', resize: 'vertical', borderRadius: '4px'
                                        }}
                                    />

                            {parsedTags.length > 0 && (
                                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                                    {parsedTags.map((tag) => (
                                        <label
                                            key={tag}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.35rem',
                                                padding: '0.18rem 0.45rem',
                                                borderRadius: '999px',
                                                background: 'var(--bg-secondary)',
                                                border: '1px solid var(--border-color)',
                                                fontSize: '0.68rem',
                                                color: 'var(--text-secondary)'
                                            }}
                                        >
                                            <span style={{
                                                width: '8px',
                                                height: '8px',
                                                borderRadius: '999px',
                                                background: getTagColor(tag, tagColors),
                                                flexShrink: 0
                                            }} />
                                            <span>{tag}</span>
                                            <TagColorInput
                                                value={getTagColor(tag, tagColors)}
                                                onChange={(color) => handleTagColorChange(tag, color)}
                                                style={{
                                                    width: '78px',
                                                    padding: '0.15rem 0.35rem',
                                                    fontSize: '0.66rem'
                                                }}
                                            />
                                        </label>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="responsive-grid" style={{ marginLeft: '2rem', marginTop: '0.4rem', opacity: 0.9 }}>
                <div className="metadata-item" style={{ position: 'relative', cursor: 'pointer', overflow: 'visible' }}>
                        <Calendar size={12} />
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                            {localDate || 'Date'}
                        </span>
                        <input
                            type="date" value={localDate}
                            onClick={(e) => e.target.showPicker?.()}
                            onChange={(e) => {
                                setLocalDate(e.target.value);
                                const combined = e.target.value ? `${e.target.value}${localTime ? ` ${localTime}` : ''}` : '';
                                handleLocalUpdate({ ...task, date: combined });
                            }}
                            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', zIndex: 2 }}
                        />
                    </div>

                <div className="metadata-item">
                    <Clock size={14} />
                    <input
                        type="text"
                        value={localTime}
                        placeholder="HH:MM"
                        onChange={(e) => {
                            setLocalTime(e.target.value);
                            const combined = localDate ? `${localDate}${e.target.value ? ` ${e.target.value}` : ''}` : '';
                            handleLocalUpdate({ ...task, date: combined });
                        }}
                        aria-label="Task time (HH:MM)"
                        style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', background: 'transparent', border: 'none', padding: 0, width: '45px' }}
                    />
                </div>

                <div className="metadata-item">
                    <CheckCircle2 size={14} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                        <input
                            type="number" value={localTasksCompleted}
                            onChange={(e) => {
                                const val = parseInt(e.target.value, 10) || 0;
                                setLocalTasksCompleted(val);
                                handleLocalUpdate({ ...task, tasksCompleted: val });
                            }}
                            style={{ width: '30px', background: 'transparent', border: 'none', color: 'var(--text-primary)', textAlign: 'center', padding: 0, fontWeight: 'bold' }}
                        />
                        <span>/</span>
                        <input
                            type="number" value={localTasksAllocated}
                            onChange={(e) => {
                                const val = parseInt(e.target.value, 10) || 0;
                                setLocalTasksAllocated(val);
                                handleLocalUpdate({ ...task, tasksAllocated: val });
                            }}
                            style={{ width: '30px', background: 'transparent', border: 'none', color: 'var(--text-primary)', textAlign: 'center', padding: 0, fontWeight: 'bold' }}
                        />
                        <span style={{ fontSize: '0.7rem', opacity: 0.7 }}>steps</span>
                    </div>
                </div>

                <div className="metadata-item">
                    <Clock size={14} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                        <input
                            type="number" step="0.1" value={localHoursTaken}
                            onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                setLocalHoursTaken(val);
                                handleLocalUpdate({ ...task, hoursTaken: val });
                            }}
                            style={{ width: '35px', background: 'transparent', border: 'none', color: 'var(--text-primary)', textAlign: 'center', padding: 0, fontWeight: 'bold' }}
                        />
                        <span>/</span>
                        <input
                            type="number" step="0.1" value={localHoursAllocated}
                            onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                setLocalHoursAllocated(val);
                                handleLocalUpdate({ ...task, hoursAllocated: val });
                            }}
                            style={{ width: '35px', background: 'transparent', border: 'none', color: 'var(--text-primary)', textAlign: 'center', padding: 0, fontWeight: 'bold' }}
                        />
                        <span style={{ fontSize: '0.7rem', opacity: 0.7 }}>hrs</span>
                    </div>
                </div>
                        </div>
                    </>
                )}
            </div>
    );

    if (!sortable) {
        return <div style={{ width: '100%' }}>{card}</div>;
    }

    return (
        <Reorder.Item value={task} dragListener={false} dragControls={controls} style={{ listStyleType: 'none', width: '100%' }}>
            {card}
        </Reorder.Item>
    );
});

export default TaskBoard;
