import { useState, useEffect, useCallback, useMemo } from 'react';
import {
    CalendarDays, ChevronDown, ChevronUp,
    Repeat, Plus, ExternalLink, Timer
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient.js';
import { db } from '../db/db';
import { getTagColor, loadTagColors, parseTags, getReadableTextColor } from '../utils/tagColors.js';
import {
    getDDayText, formatDateStr, splitDateTime,
    getEventTime, isEventOnDate
} from './Calendar.jsx';
import { SkeletonBox } from './Skeletons.jsx';

const CalendarSummaryCard = ({ onOpenCalendar }) => {
    const [isExpanded, setIsExpanded] = useState(() => {
        const saved = localStorage.getItem('snowball_calendar_summary_expanded');
        return saved !== null ? JSON.parse(saved) : true;
    });

    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState(null);
    const [tagColors, setTagColors] = useState(() => loadTagColors());

    useEffect(() => {
        localStorage.setItem('snowball_calendar_summary_expanded', JSON.stringify(isExpanded));
    }, [isExpanded]);

    const fetchEvents = useCallback(async () => {
        try {
            const res = await apiFetch('/api/calendar/events');
            if (res?.ok) {
                const data = await res.json();
                if (Array.isArray(data)) {
                    setEvents(data);
                    await db.calendarEvents.clear();
                    if (data.length > 0) await db.calendarEvents.bulkPut(data);
                    await db.profile.put({ id: 'calendarEventsMeta', syncedAt: Date.now() });
                    setFetchError(null);
                } else if (res && !res.ok) {
                    setFetchError('Could not load calendar events.');
                }
            } else {
                setFetchError('Could not load calendar events.');
            }
        } catch (err) {
            console.error('Failed to fetch calendar events in summary card:', err);
            setFetchError('Could not load calendar events. Check your connection.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
        const init = async () => {
            try {
                const [cachedEvents, meta] = await Promise.all([
                    db.calendarEvents.toArray(),
                    db.profile.get('calendarEventsMeta')
                ]);
                if (active && (cachedEvents.length > 0 || meta?.syncedAt)) {
                    setEvents(cachedEvents);
                    setLoading(false);
                }
            } catch {}
            if (active) {
                fetchEvents();
            }
        };
        init();

        const handleCalendarUpdated = (e) => {
            if (e?.detail && Array.isArray(e.detail)) {
                setEvents(e.detail);
            } else {
                fetchEvents();
            }
        };

        const handleTagColorsChanged = () => {
            setTagColors(loadTagColors());
        };

        window.addEventListener('snowball-calendar-updated', handleCalendarUpdated);
        window.addEventListener('snowball-tag-colors-changed', handleTagColorsChanged);

        return () => {
            window.removeEventListener('snowball-calendar-updated', handleCalendarUpdated);
            window.removeEventListener('snowball-tag-colors-changed', handleTagColorsChanged);
        };
    }, [fetchEvents]);

    const today = useMemo(() => new Date(), []);
    const todayStr = useMemo(() => formatDateStr(today), [today]);

    // Compute today's scheduled events (handling recurring + multi-day spans)
    const todayEvents = useMemo(() => {
        const list = events.filter((ev) => isEventOnDate(ev, todayStr));
        return list.sort((a, b) => {
            if (a.is_all_day && !b.is_all_day) return -1;
            if (!a.is_all_day && b.is_all_day) return 1;
            const timeA = splitDateTime(a.event_date).time || '00:00';
            const timeB = splitDateTime(b.event_date).time || '00:00';
            return timeA.localeCompare(timeB);
        });
    }, [events, todayStr]);

    // Compute upcoming D-Day countdowns
    const ddayList = useMemo(() => {
        const todayStart = new Date(today);
        todayStart.setHours(0, 0, 0, 0);

        return events
            .filter((e) => e.is_dday && e.event_date)
            .map((e) => {
                const targetStr = String(e.event_date).slice(0, 10);
                const target = new Date(`${targetStr}T00:00:00`);
                const diff = Math.round((target - todayStart) / (1000 * 60 * 60 * 24));
                return {
                    ...e,
                    diff,
                    dText: getDDayText(targetStr)
                };
            })
            .sort((a, b) => {
                // Future/today first (diff >= 0), ascending by distance
                if (a.diff >= 0 && b.diff < 0) return -1;
                if (a.diff < 0 && b.diff >= 0) return 1;
                if (a.diff >= 0 && b.diff >= 0) return a.diff - b.diff;
                // Past D-Days descending
                return b.diff - a.diff;
            });
    }, [events, today]);

    const nearestDDay = ddayList.length > 0 ? ddayList[0] : null;

    const formattedDate = useMemo(() => {
        return today.toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric'
        });
    }, [today]);

    return (
        <div
            className="dashboard-card card-container grid-stack"
            style={{
                background: 'var(--bg-secondary)',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border-color)',
                width: '100%',
                boxSizing: 'border-box',
                overflow: 'hidden'
            }}
        >
            {/* Header with Title, D-Day counter pill, and Collapse trigger */}
            <div
                style={{
                    padding: '0.75rem 1rem',
                    background: 'var(--bg-secondary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderBottom: isExpanded ? '1px solid var(--border-color)' : 'none',
                    gap: '0.5rem'
                }}
            >
                <button
                    type="button"
                    onClick={() => setIsExpanded(!isExpanded)}
                    aria-expanded={isExpanded}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        flex: 1,
                        minWidth: 0,
                        padding: 0,
                        border: 'none',
                        background: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        textAlign: 'left'
                    }}
                >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                        <CalendarDays size={16} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                        <h3
                            style={{
                                fontSize: '0.85rem',
                                color: 'var(--text-secondary)',
                                textTransform: 'uppercase',
                                letterSpacing: '0.05em',
                                margin: 0,
                                fontWeight: '600',
                                whiteSpace: 'nowrap'
                            }}
                        >
                            Schedule
                        </h3>
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', color: 'var(--text-secondary)' }}>
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </span>
                </button>

                {nearestDDay && (
                    <button
                        type="button"
                        onClick={() => {
                            if (onOpenCalendar) onOpenCalendar();
                        }}
                        title={`D-Day: ${nearestDDay.title} (${String(nearestDDay.event_date).slice(0, 10)})`}
                        aria-label={`Open calendar for D-Day ${nearestDDay.title}`}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '2px 8px',
                            borderRadius: '999px',
                            fontSize: '0.72rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                            flexShrink: 0,
                            background:
                                nearestDDay.diff === 0
                                    ? 'rgba(239, 68, 68, 0.15)'
                                    : 'rgba(var(--accent-rgb), 0.12)',
                            border:
                                nearestDDay.diff === 0
                                    ? '1px solid rgba(239, 68, 68, 0.35)'
                                    : '1px solid rgba(var(--accent-rgb), 0.25)',
                            color: nearestDDay.diff === 0 ? 'var(--status-overdue)' : 'var(--accent-color)',
                            transition: 'border-color 0.15s ease, background-color 0.15s ease'
                        }}
                    >
                        <Timer size={12} />
                        <span>{nearestDDay.dText}</span>
                        <span style={{ opacity: 0.4 }}>|</span>
                        <span
                            style={{
                                maxWidth: '90px',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                color: 'var(--text-primary)'
                            }}
                        >
                            {nearestDDay.title}
                        </span>
                    </button>
                )}
            </div>

            {/* Expanded Body */}
            {isExpanded && (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {/* Sub-bar: Overview date and Google sync status */}
                    <div
                        style={{
                            padding: '0.45rem 1rem',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: '0.75rem',
                            color: 'var(--text-secondary)',
                            borderBottom: '1px solid var(--border-color)',
                            backgroundColor: 'rgba(0, 0, 0, 0.02)'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                            {loading ? (
                                <SkeletonBox width="80px" height="13px" />
                            ) : (
                                <span style={{ fontWeight: '600', color: 'var(--text-primary)' }}>
                                    {todayEvents.length} event{todayEvents.length === 1 ? '' : 's'} today
                                </span>
                            )}
                            <span>•</span>
                            <span>{formattedDate}</span>
                        </div>
                    </div>

                    {fetchError && (
                        <div role="alert" style={{ margin: '0.6rem 1rem 0', padding: '0.55rem 0.7rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', borderRadius: '0.6rem', border: '1px solid var(--danger-color)', background: 'color-mix(in srgb, var(--danger-color) 10%, var(--bg-secondary))', fontSize: '0.78rem', color: 'var(--text-primary)' }}>
                            <span>{fetchError}</span>
                            <button type="button" onClick={() => fetchEvents()} style={{ background: 'var(--danger-color)', color: '#fff', border: 'none', borderRadius: '0.45rem', padding: '0.3rem 0.55rem', fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}>
                                Retry
                            </button>
                        </div>
                    )}

                    {/* Today's Events Timeline */}
                    <div
                        style={{
                            padding: '0.75rem 1rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.5rem',
                            maxHeight: '260px',
                            overflowY: 'auto'
                        }}
                    >
                        {loading ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', padding: '0.25rem 0' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <SkeletonBox width="4px" height="32px" borderRadius="2px" />
                                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                        <SkeletonBox width="65%" height="13px" />
                                        <SkeletonBox width="35%" height="11px" />
                                    </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <SkeletonBox width="4px" height="32px" borderRadius="2px" />
                                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                        <SkeletonBox width="80%" height="13px" />
                                        <SkeletonBox width="40%" height="11px" />
                                    </div>
                                </div>
                            </div>
                        ) : todayEvents.length === 0 ? (
                            fetchError ? null : (
                                <div
                                    style={{
                                        padding: '1.25rem 0.5rem',
                                        textAlign: 'center',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        gap: '0.4rem'
                                    }}
                                >
                                    <CalendarDays size={20} style={{ color: 'var(--text-secondary)', opacity: 0.6 }} />
                                    <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                        No events scheduled for today
                                    </span>
                                </div>
                            )
                        ) : (
                            todayEvents.map((ev) => {
                                const parsedTags = parseTags(ev.tags);
                                const eventTime = getEventTime(ev);
                                const isRecurring = /FREQ=/.test(String(ev.recurrence_rule || ''));

                                return (
                                    <button
                                        type="button"
                                        key={ev.id || ev.google_event_id || ev.title}
                                        onClick={() => {
                                            if (onOpenCalendar) onOpenCalendar();
                                        }}
                                        aria-label={`Open calendar for event ${ev.title}`}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: '0.65rem',
                                            padding: '0.5rem 0.65rem',
                                            borderRadius: 'calc(var(--radius) - 2px)',
                                            background: 'var(--bg-primary)',
                                            border: '1px solid var(--border-color)',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            color: 'inherit',
                                            transition: 'border-color 0.15s ease'
                                        }}
                                        onMouseEnter={(e) => {
                                            e.currentTarget.style.borderColor = 'var(--accent-color)';
                                        }}
                                        onMouseLeave={(e) => {
                                            e.currentTarget.style.borderColor = 'var(--border-color)';
                                        }}
                                    >
                                        {/* Time badge */}
                                        <div
                                            style={{
                                                fontSize: '0.72rem',
                                                fontFamily: 'monospace',
                                                padding: '2px 6px',
                                                borderRadius: '4px',
                                                background: 'rgba(0, 0, 0, 0.05)',
                                                color: 'var(--text-secondary)',
                                                whiteSpace: 'nowrap',
                                                flexShrink: 0,
                                                marginTop: '2px'
                                            }}
                                        >
                                            {ev.is_all_day ? 'All Day' : eventTime || 'Scheduled'}
                                        </div>

                                        {/* Event Details */}
                                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                <span
                                                    style={{
                                                        fontSize: '0.85rem',
                                                        fontWeight: '600',
                                                        color: 'var(--text-primary)',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis'
                                                    }}
                                                >
                                                    {ev.title}
                                                </span>

                                                {isRecurring && (
                                                    <Repeat
                                                        size={12}
                                                        style={{ color: 'var(--text-secondary)', flexShrink: 0 }}
                                                        title="Recurring Event"
                                                    />
                                                )}
                                            </div>

                                            {/* Tag badges */}
                                            {parsedTags.length > 0 && (
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '2px' }}>
                                                    {parsedTags.map((tag) => {
                                                        const bg = getTagColor(tag, tagColors);
                                                        const fg = getReadableTextColor(bg);
                                                        return (
                                                            <span
                                                                key={tag}
                                                                style={{
                                                                    fontSize: '0.68rem',
                                                                    padding: '1px 6px',
                                                                    borderRadius: '4px',
                                                                    backgroundColor: bg,
                                                                    color: fg,
                                                                    fontWeight: '600'
                                                                }}
                                                            >
                                                                {tag}
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>

                    {/* Footer Quick Action Buttons */}
                    <div
                        style={{
                            padding: '0.6rem 1rem',
                            display: 'flex',
                            gap: '0.5rem',
                            borderTop: '1px solid var(--border-color)',
                            backgroundColor: 'rgba(0, 0, 0, 0.02)'
                        }}
                    >
                        <button
                            type="button"
                            onClick={() => {
                                if (onOpenCalendar) onOpenCalendar();
                            }}
                            style={{
                                flex: 1,
                                padding: '0.45rem 0.65rem',
                                borderRadius: 'calc(var(--radius) - 2px)',
                                border: '1px solid var(--border-color)',
                                background: 'var(--bg-primary)',
                                color: 'var(--text-primary)',
                                fontSize: '0.8rem',
                                fontWeight: '500',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.35rem',
                                cursor: 'pointer',
                                transition: 'background-color 0.15s ease'
                            }}
                        >
                            <Plus size={14} style={{ color: 'var(--accent-color)' }} />
                            <span>Add Event</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                if (onOpenCalendar) onOpenCalendar();
                            }}
                            style={{
                                flex: 1,
                                padding: '0.45rem 0.65rem',
                                borderRadius: 'calc(var(--radius) - 2px)',
                                border: 'none',
                                background: 'var(--btn-primary-bg)',
                                color: 'var(--btn-primary-text)',
                                fontSize: '0.8rem',
                                fontWeight: '600',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.35rem',
                                cursor: 'pointer',
                                transition: 'opacity 0.15s ease'
                            }}
                        >
                            <ExternalLink size={13} />
                            <span>Open Calendar</span>
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default CalendarSummaryCard;
