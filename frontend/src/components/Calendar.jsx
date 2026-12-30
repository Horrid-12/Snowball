import { AnimatePresence, motion } from 'framer-motion';
import {Calendar as CalendarIcon,CalendarRange, Check, 
    ChevronLeft, ChevronRight, Clock,
    Cloud, Edit2, List, LogOut, Plus, RefreshCcw, 
    RefreshCw, Repeat, Trash2, Undo2, X 
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/db';
import { apiFetch } from '../utils/apiClient.js';
import { nativeConfirm } from '../utils/confirm.js';
import { isEventOnDate } from '../utils/eventRecurrence.js';
import { parseRecurrencePhrase } from '../utils/recurrencePhrase.js';
import { getReadableTextColor, getTagColor, loadTagColors, normalizeHexColor, parseTags, saveTagColors, syncTagColorsToServer } from '../utils/tagColors.js';
import { stripUrlParams } from '../utils/urlParams.js';
import { ListView, ScopeDialog, toDateKey, WeekView } from './CalendarViews.jsx';
import TagColorInput from './TagColorInput.jsx';

const VIEW_KEY = 'snowball_calendar_view';
const DEFAULT_VIEW_KEY = 'snowball_calendar_default_view';
const VIEW_REVISION_KEY = 'snowball_calendar_view_revision';
const DEVICE_KEY = 'snowball_gcal_device_id';
const WATERMARK_KEY = 'snowball_gcal_change_watermark';
const DEFAULT_CALENDAR_KEY = 'snowball_gcal_default_calendar';
const UNDO_MS = 10000;

const readSetting = (key, fallback = null) => {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
    } catch {
        return fallback;
    }
};

const writeSetting = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        /* storage unavailable — settings stay per-session */
    }
};

const getDeviceId = () => {
    let id = readSetting(DEVICE_KEY);
    if (!id) {
        id = globalThis.crypto?.randomUUID?.() || `device-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        writeSetting(DEVICE_KEY, id);
    }
    return id;
};

const COLOR_PRESETS = [
    { name: 'Red', value: '#ef4444' },
    { name: 'Blue', value: '#3b82f6' },
    { name: 'Green', value: '#22c55e' },
    { name: 'Yellow', value: '#eab308' },
    { name: 'Purple', value: '#a855f7' },
    { name: 'Orange', value: '#f97316' },
    { name: 'Teal', value: '#14b8a6' },
    { name: 'Pink', value: '#ec4899' }
];

// Date-only values must be built in local time. `new Date('YYYY-MM-DD')` parses
// as UTC, which can shift the day backwards in negative-offset timezones and
// make the countdown off by one.
const parseLocalDay = (value) => {
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const parsed = new Date(value);
    parsed.setHours(0, 0, 0, 0);
    return parsed;
};

export const getDDayText = (targetDate) => {
    if (!targetDate) return '';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = parseLocalDay(targetDate);
    const diff = Math.round((target - today) / (1000 * 60 * 60 * 24));
    if (diff === 0) return 'D-DAY!';
    if (diff > 0) return `D-${diff}`;
    return `D+${Math.abs(diff)}`;
};

export const formatDateStr = (d) => {
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const dy = String(d.getDate()).padStart(2, '0');
    return `${yr}-${mo}-${dy}`;
};

const RECURRENCE_OPTIONS = [
    { value: '', label: 'Does not repeat' },
    { value: 'FREQ=DAILY', label: 'Daily' },
    { value: 'FREQ=WEEKLY', label: 'Weekly' },
    { value: 'FREQ=MONTHLY', label: 'Monthly' },
    { value: 'FREQ=YEARLY', label: 'Yearly' },
    { value: 'CUSTOM', label: 'Custom (choose days)' }
];

const WEEKDAY_OPTIONS = [
    { key: 'MO', label: 'Mon' },
    { key: 'TU', label: 'Tue' },
    { key: 'WE', label: 'Wed' },
    { key: 'TH', label: 'Thu' },
    { key: 'FR', label: 'Fri' },
    { key: 'SA', label: 'Sat' },
    { key: 'SU', label: 'Sun' }
];

const getBydayDays = (rule) => {
    const m = String(rule || '').match(/BYDAY=([A-Z]+(?:,[A-Z]+)*)/i);
    return m ? m[1].toUpperCase().split(',') : [];
};

const buildBydayRule = (days) => {
    const ordered = WEEKDAY_OPTIONS.map(w => w.key).filter(day => days.includes(day));
    return ordered.length ? `FREQ=WEEKLY;BYDAY=${ordered.join(',')}` : '';
};

const isCustomWeeklyRule = (rule) => {
    const r = String(rule || '').toUpperCase();
    return /FREQ=WEEKLY/i.test(r) && /BYDAY=/.test(r);
};

const getRruleLabel = (rule) => {
    const r = String(rule || '').toUpperCase();
    if (!/FREQ=/.test(r)) return '';
    const intervalMatch = r.match(/INTERVAL=(\d+)/);
    const interval = intervalMatch ? parseInt(intervalMatch[1], 10) : 1;
    const freq = r.includes('YEARLY') ? 'year' : r.includes('MONTHLY') ? 'month' : r.includes('WEEKLY') ? 'week' : r.includes('DAILY') ? 'day' : null;
    if (!freq) return '';
    const bydayMatch = r.match(/BYDAY=([A-Z]+(?:,[A-Z]+)*)/);
    if (freq === 'week' && bydayMatch) {
        const dayLabels = { SU: 'Sun', MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat' };
        const days = bydayMatch[1].split(',').map(d => dayLabels[d] || d);
        const base = interval === 1 ? 'Weekly' : `Every ${interval} weeks`;
        return `${base} on ${days.join(', ')}`;
    }
    if (interval === 1) {
        const labels = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' };
        return labels[freq];
    }
    return `Every ${interval} ${freq}s`;
};

// Splits a stored timestamp into an editable date ('YYYY-MM-DD') + time ('HH:MM').
// Handles naive values ('2026-09-01', '2026-09-01T17:15') and full Google ISO
// values ('2026-09-01T17:15:00+05:30') — keeps the wall-clock time as-is.
export const splitDateTime = (value) => {
    if (!value) return { date: '', time: '' };
    const s = String(value);
    const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::\d{2})?.*)?$/);
    if (!m) return { date: s.slice(0, 10), time: '' };
    return { date: m[1], time: m[2] ? `${m[2]}:${m[3]}` : '' };
};

// "5:15 PM" style wall-clock display for the detail panel.
export const getEventTime = (ev) => {
    if (!ev || ev.is_all_day || !ev.event_date) return '';
    const { time } = splitDateTime(ev.event_date);
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

// Recombines a date + optional 'HH:MM' time into a stored timestamp.
const withTime = (date, time) => (
    date && time && /^\d{2}:\d{2}$/.test(time) ? `${date}T${time}` : (date || null)
);

// Turns a synced Google event into a pre-filled "Add Event" form, kept fully
// editable so the user can fix titles, dates, times and tags before it lands.
// The calendar-name tag is NOT auto-applied — that's what caused tag duplication
// (Google "Computer Science" vs the app's "CS"). _import carries the original
// link so the saved event still keeps google_event_id + source.
const buildImportPrefill = (ev) => {
    const start = splitDateTime(ev.event_date);
    const end = splitDateTime(ev.end_date);
    return {
        title: ev.title || '',
        event_date: start.date,
        end_date: end.date,
        event_start_time: ev.is_all_day ? '' : start.time,
        end_time: ev.is_all_day ? '' : (end.date ? end.time : ''),
        is_all_day: !!ev.is_all_day,
        description: ev.description || '',
        color: COLOR_PRESETS[0].value,
        tags: '',
        is_dday: false,
        recurrence_rule: ev.recurrence_rule || '',
        _import: {
            google_event_id: ev.google_event_id,
            source: 'google',
            calendar_id: ev.calendar_id || 'primary',
            series_id: ev.series_id || ev.google_event_id,
            google_etag: ev.google_etag || null,
            google_updated_at: ev.google_updated_at || null
        }
    };
};

// Shared payload builder for Save, Skip and "import all with these settings".
// Times are recombined into the stored timestamp; the google link is attached
// only for brand-new imported events (edits carry no _import meta).
const makeEventPayload = (data) => {
    const payload = {
        title: data.title,
        event_date: data.is_all_day ? data.event_date : withTime(data.event_date, data.event_start_time),
        end_date: data.is_all_day ? (data.end_date || null) : (data.end_date ? withTime(data.end_date, data.end_time) : null),
        is_all_day: !!data.is_all_day,
        description: data.description || null,
        color: data.color || COLOR_PRESETS[1].value,
        tags: data.tags || null,
        // D-Day always targets the event's own day; there is no separate date.
        is_dday: !!data.is_dday,
        dday_target_date: data.is_dday ? data.event_date : null,
        recurrence_rule: data.recurrence_rule || null
    };
    if (data._import?.google_event_id) {
        payload.google_event_id = data._import.google_event_id;
        payload.source = 'google';
        payload.calendar_id = data._import.calendar_id || 'primary';
        payload.series_id = data._import.series_id || data._import.google_event_id;
        payload.google_etag = data._import.google_etag || null;
        payload.google_updated_at = data._import.google_updated_at || null;
        payload.calendarId = data._import.calendar_id || 'primary';
    }
    return payload;
};

// Memoized import row: toggling one checkbox is an O(1) props diff per row instead
// of re-rendering all ~250 listed events on every selection change.
const GoogleEventRow = memo(({ ev, isImported, isSelected, onToggle, rruleLabel }) => (
    <button
        type="button"
        onClick={() => !isImported && onToggle(ev.google_event_id)}
        disabled={isImported}
        aria-pressed={isSelected}
        aria-label={`${isImported ? 'Already imported' : isSelected ? 'Deselect' : 'Select'} event ${ev.title}`}
        style={{
            display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem',
            width: '100%', textAlign: 'left', fontFamily: 'inherit', color: 'inherit',
            borderBottom: '1px solid var(--border-color)',
            backgroundColor: isImported ? 'var(--bg-primary)' : isSelected ? 'rgba(var(--accent-rgb), 0.1)' : 'transparent',
            cursor: isImported ? 'default' : 'pointer',
            opacity: isImported ? 0.6 : 1
        }}
    >
        <div style={{
            width: '20px', height: '20px', borderRadius: '50%',
            border: `2px solid ${isImported || isSelected ? 'var(--calendar-highlight)' : 'var(--text-secondary)'}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            backgroundColor: isImported || isSelected ? 'var(--calendar-highlight)' : 'transparent'
        }}>
            {(isImported || isSelected) && <Check size={14} color="var(--on-calendar)" />}
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</span>
                {isImported && <span style={{ fontSize: '0.7rem', padding: '2px 6px', background: 'var(--bg-secondary)', borderRadius: '4px', flexShrink: 0 }}>Imported</span>}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                <span style={{ whiteSpace: 'nowrap' }}>{String(ev.event_date).slice(0, 10)} {ev.is_all_day ? '(All Day)' : ''}</span>
                {rruleLabel && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><Repeat size={11} /> {rruleLabel}</span>}
            </div>
        </div>
    </button>
));

// Memoized month-grid cell: clicking a day (selectedDate change) re-renders only the
// previously-selected and newly-selected cells instead of the whole 42-cell grid.
const CalendarCell = memo(({ dateStr, day, currentMonth, isToday, isSelected, dayEvents, onSelect, getEventColor }) => {
    const recurringEvents = dayEvents.filter(ev => /FREQ=/.test(String(ev.recurrence_rule || '')));
    const ddayEvents = dayEvents.filter(e => e.is_dday && String(e.event_date).slice(0, 10) === dateStr);

    return (
        <button
            type="button"
            onClick={() => onSelect(new Date(`${dateStr}T00:00:00`))}
            aria-label={`Select ${dateStr}`}
            aria-pressed={isSelected}
            style={{
                minHeight: '80px',
                minWidth: 0,
                containerType: 'inline-size',
                width: '100%',
                fontFamily: 'inherit',
                color: 'inherit',
                textAlign: 'left',
                padding: '4px',
                borderRadius: '0.5rem',
                border: isSelected ? '2px solid var(--calendar-highlight)' : '1px solid var(--border-color)',
                backgroundColor: isSelected
                    ? 'color-mix(in srgb, var(--calendar-highlight) 12%, var(--bg-card))'
                    : (currentMonth ? 'var(--bg-primary)' : 'var(--bg-secondary)'),
                boxShadow: isSelected ? '0 0 0 1px var(--calendar-highlight)' : 'none',
                opacity: currentMonth ? 1 : 0.55,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                boxSizing: 'border-box'
            }}
        >
            <div className="cell-day-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', overflow: 'hidden', minWidth: 0 }}>
                <span style={{
                    width: '24px',
                    height: '24px',
                    minWidth: '24px',
                    minHeight: '24px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: '50%',
                    backgroundColor: isSelected
                        ? 'var(--calendar-highlight)'
                        : (isToday ? 'color-mix(in srgb, var(--calendar-highlight) 24%, transparent)' : 'transparent'),
                    color: isSelected
                        ? 'var(--on-calendar)'
                        : (isToday ? 'var(--calendar-highlight)' : 'var(--text-primary)'),
                    fontSize: '0.85rem',
                    fontWeight: (isSelected || isToday) ? 700 : 500,
                    border: (isToday && !isSelected) ? '1.5px solid var(--calendar-highlight)' : 'none',
                    boxSizing: 'border-box'
                }}>
                    {day}
                </span>
                {isToday && (
                    <span className="cell-today-label" style={{
                        fontSize: '0.65rem',
                        fontWeight: 700,
                        color: isSelected ? 'var(--accent-color)' : 'var(--text-secondary)',
                        letterSpacing: '0.3px',
                        marginRight: '2px'
                    }}>
                        Today
                    </span>
                )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '2px', flex: 1, overflow: 'hidden' }}>
                {dayEvents.slice(0, 3).map((ev, i) => (
                    <div key={i} className="calendar-event-bar" style={{
                        backgroundColor: getEventColor(ev),
                        color: getReadableTextColor(getEventColor(ev))
                    }}>
                        {recurringEvents.includes(ev) ? '\u21BB ' : ''}{ev.title}
                    </div>
                ))}
                {dayEvents.length > 3 && (
                    <div className="calendar-event-more calendar-event-more-wide">
                        +{dayEvents.length - 3} more
                    </div>
                )}
                {dayEvents.length > 2 && (
                    <div className="calendar-event-more calendar-event-more-compact">
                        +{dayEvents.length - 2} more
                    </div>
                )}
            </div>
            {ddayEvents.length > 0 && (
                <div style={{ display: 'flex', gap: '2px', flexWrap: 'wrap', overflow: 'hidden', minWidth: 0 }}>
                    {ddayEvents.slice(0, 2).map((ev, i) => {
                        const dText = getDDayText(ev.event_date);
                        const isDDay = dText === 'D-DAY!';
                        return (
                            <span key={`dday-${i}`} style={{
                                background: isDDay ? 'rgba(239, 68, 68, 0.15)' : 'rgba(var(--accent-rgb), 0.15)',
                                color: isDDay ? 'var(--status-overdue)' : 'var(--accent-color)',
                                fontSize: '0.65rem',
                                fontWeight: 800,
                                borderRadius: '999px',
                                padding: '1px 6px',
                                whiteSpace: 'nowrap',
                                minWidth: 0,
                                maxWidth: '100%',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                            }}>
                                {dText}
                            </span>
                        );
                    })}
                </div>
            )}
        </button>
    );
});

// Recurrence matching lives in a pure, testable util. Re-exported here because
// CalendarSummaryCard imports it from this module.
export { isEventOnDate };

const EventFormModal = ({ open, initialData, formKey, onClose, onSubmit, onSaveAll, tagColors, onTagColorChange, importRemaining = 0, onStopImport }) => {
    const [formData, setFormData] = useState(initialData);
    const [recurrenceText, setRecurrenceText] = useState('');
    const [recurrenceHint, setRecurrenceHint] = useState(null);

    // Reset local form state whenever a (new/edit) form is opened
    useEffect(() => {
        if (open) {
            setFormData(initialData);
            setRecurrenceText(getRruleLabel(initialData?.recurrence_rule) || '');
            setRecurrenceHint(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, formKey]);

    if (!open) return null;

    return (
        <AnimatePresence>
            <motion.div
                className="modal-scroll-lock"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                style={{
position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.5)',
                        display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000
                    }}
                    onClick={onClose}
                >
                    <motion.div
                        initial={{ y: 50, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 50, opacity: 0 }}
                        onClick={e => e.stopPropagation()}
                        style={{
                            backgroundColor: 'var(--bg-card)', padding: '2rem', borderRadius: '1rem',
                            width: '100%', maxWidth: '500px', boxSizing: 'border-box', border: '1px solid var(--border-color)',
                            maxHeight: '90vh', overflowY: 'auto'
                        }}
                    >
                    <h2 style={{ marginTop: 0, marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '1.25rem' }}>
                            {initialData?.id ? 'Edit Event' : (initialData?._import
                                ? `Import Event — edit before saving${importRemaining > 0 ? ` (${importRemaining} more behind it)` : ''}`
                                : 'Add Event')}
                        </span>
                        <button type="button" onClick={onClose} aria-label="Close event form" style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}><X size={20} /></button>
                    </h2>
                    <form onSubmit={(e) => { e.preventDefault(); onSubmit(formData); }} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Title</label>
                            <input
                                type="text" required value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })}
                                style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                            />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                            <div>
                                <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Date</label>
                                <input
                                    type="date" required value={formData.event_date} onChange={e => setFormData({ ...formData, event_date: e.target.value })}
                                    style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                />
                            </div>
                            <div>
                                <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>End Date (Optional)</label>
                                <input
                                    type="date" value={formData.end_date} onChange={e => setFormData({ ...formData, end_date: e.target.value })}
                                    style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                />
                            </div>
                        </div>
                        {formData.end_date && formData.end_date >= formData.event_date && !formData.recurrence_rule && (
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                This event will span every day from {formData.event_date} to {formData.end_date}.
                            </p>
                        )}
                        {!formData.is_all_day && (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Start Time</label>
                                    <input
                                        type="time"
                                        value={formData.event_start_time || ''}
                                        onChange={e => setFormData({ ...formData, event_start_time: e.target.value })}
                                        style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>End Time (Optional)</label>
                                    <input
                                        type="time"
                                        value={formData.end_time || ''}
                                        onChange={e => setFormData({ ...formData, end_time: e.target.value })}
                                        style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                    />
                                </div>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, is_all_day: !prev.is_all_day }))}
                            aria-pressed={formData.is_all_day}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', userSelect: 'none', background: 'none', border: 'none', padding: 0, color: 'inherit', fontFamily: 'inherit', alignSelf: 'flex-start' }}
                        >
                            <div style={{
                                width: '20px', height: '20px', minWidth: '20px', minHeight: '20px',
                                borderRadius: '50%',
                                border: `2px solid ${formData.is_all_day ? 'var(--accent-color)' : 'var(--text-secondary)'}`,
                                backgroundColor: formData.is_all_day ? 'var(--accent-color)' : 'transparent',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                flexShrink: 0, boxSizing: 'border-box', transition: 'background-color 0.15s ease, border-color 0.15s ease'
                            }}>
                                {formData.is_all_day && <Check size={13} color="var(--on-accent)" strokeWidth={3} />}
                            </div>
                            <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>All Day</span>
                        </button>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Repeat</label>
                            <select
                                value={isCustomWeeklyRule(formData.recurrence_rule) ? 'CUSTOM' : formData.recurrence_rule || ''}
                                onChange={e => {
                                    const value = e.target.value;
                                    if (value === 'CUSTOM') {
                                        const existing = getBydayDays(formData.recurrence_rule);
                                        const days = existing.length > 0 ? existing : ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
                                        setFormData({ ...formData, recurrence_rule: buildBydayRule(days) });
                                    } else {
                                        setFormData({ ...formData, recurrence_rule: value });
                                    }
                                }}
                                style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                            >
                                {RECURRENCE_OPTIONS.map(opt => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                            {formData.recurrence_rule && (
                                <p style={{ marginTop: '0.35rem', marginBottom: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                    {getRruleLabel(formData.recurrence_rule)} — repeats from {formData.event_date}{formData.end_date ? ` until ${formData.end_date}` : ''}.
                                </p>
                            )}
                            {isCustomWeeklyRule(formData.recurrence_rule) && (
                                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                                    {WEEKDAY_OPTIONS.map(day => {
                                        const active = getBydayDays(formData.recurrence_rule).includes(day.key);
                                        return (
                                            <button
                                                key={day.key}
                                                type="button"
                                                onClick={() => {
                                                    const current = getBydayDays(formData.recurrence_rule);
                                                    const next = active ? current.filter(d => d !== day.key) : [...current, day.key];
                                                    setFormData({ ...formData, recurrence_rule: buildBydayRule(next) });
                                                }}
                                                style={{
                                                    padding: '0.3rem 0.65rem',
                                                    borderRadius: '999px',
                                                    fontSize: '0.75rem',
                                                    cursor: 'pointer',
                                                    border: '1px solid var(--border-color)',
                                                    backgroundColor: active ? 'var(--accent-color)' : 'var(--bg-primary)',
                                                    color: active ? '#fff' : 'var(--text-primary)'
                                                }}
                                            >
                                                {day.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                Or describe the pattern — e.g. "every 2 weeks on mon,thu until 2026-12-31"
                            </label>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <input
                                    type="text"
                                    value={recurrenceText}
                                    onChange={(e) => setRecurrenceText(e.target.value)}
                                    placeholder="every monday, weekdays, daily for 5 times…"
                                    style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '0.65rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        const result = parseRecurrencePhrase(recurrenceText);
                                        if (result.error || !result.rule) {
                                            setRecurrenceHint({ error: result.error || 'Could not understand that pattern.' });
                                            return;
                                        }
                                        setFormData(prev => ({ ...prev, recurrence_rule: result.rule }));
                                        setRecurrenceHint({ label: result.label });
                                    }}
                                    style={{ padding: '0.65rem 0.9rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', cursor: 'pointer', fontWeight: 600 }}
                                >
                                    Apply
                                </button>
                            </div>
                            {recurrenceHint && (
                                <div style={{ fontSize: '0.75rem', color: recurrenceHint.error ? 'var(--status-overdue)' : 'var(--text-secondary)' }}>
                                    {recurrenceHint.error || `Applied: ${recurrenceHint.label} → ${getRruleLabel(formData.recurrence_rule)}`}
                                </div>
                            )}
                            {Array.isArray(initialData?.excluded_dates) && initialData.excluded_dates.length > 0 && (
                                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                    Skipped occurrences: {initialData.excluded_dates.join(', ')}
                                </div>
                            )}
                        </div>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Description</label>
                            <textarea
                                rows="3" value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })}
                                style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', resize: 'vertical' }}
                            />
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Subjects</label>
                            <input
                                type="text"
                                placeholder="Subjects (comma-separated, e.g. Work, Health)"
                                value={formData.tags}
                                onChange={e => setFormData({ ...formData, tags: e.target.value })}
                                style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                            />
                            {parseTags(formData.tags).length > 0 && (
                                <div style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.5rem',
                                    marginTop: '0.75rem',
                                    padding: '0.75rem',
                                    backgroundColor: 'var(--bg-secondary)',
                                    borderRadius: '0.5rem',
                                    border: '1px solid var(--border-color)'
                                }}>
                                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                        Subject colors
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                        {parseTags(formData.tags).map((tag) => (
                                            <div key={tag} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                                                    <span style={{
                                                        width: '10px',
                                                        height: '10px',
                                                        borderRadius: '999px',
                                                        background: getTagColor(tag, tagColors),
                                                        flexShrink: 0
                                                    }} />
                                                    <span style={{ fontSize: '0.78rem', color: 'var(--text-primary)' }}>{tag}</span>
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                                    <span style={{
                                                        width: '18px',
                                                        height: '18px',
                                                        borderRadius: '999px',
                                                        background: getTagColor(tag, tagColors),
                                                        border: '1px solid var(--border-color)',
                                                        flexShrink: 0
                                                    }} />
                                                    <TagColorInput
                                                        value={getTagColor(tag, tagColors)}
                                                        onChange={(color) => onTagColorChange(tag, color)}
                                                        style={{
                                                            width: '84px',
                                                            height: '24px',
                                                            padding: '0 4px',
                                                            fontSize: '0.75rem'
                                                        }}
                                                    />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div style={{ padding: '1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '0.5rem', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}>
                            <button
                                type="button"
                                onClick={() => setFormData(prev => ({ ...prev, is_dday: !prev.is_dday }))}
                                aria-pressed={formData.is_dday}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', userSelect: 'none', background: 'none', border: 'none', padding: 0, color: 'inherit', fontFamily: 'inherit' }}
                            >
                                <div style={{
                                    width: '20px', height: '20px', minWidth: '20px', minHeight: '20px',
                                    borderRadius: '50%',
                                    border: `2px solid ${formData.is_dday ? 'var(--accent-color)' : 'var(--text-secondary)'}`,
                                    backgroundColor: formData.is_dday ? 'var(--accent-color)' : 'transparent',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    flexShrink: 0, boxSizing: 'border-box', transition: 'background-color 0.15s ease, border-color 0.15s ease'
                                }}>
                                    {formData.is_dday && <Check size={13} color="var(--on-accent)" strokeWidth={3} />}
                                </div>
                                <span style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-primary)' }}>Enable D-Day Countdown</span>
                            </button>
                            {formData.is_dday && (
                                <p style={{ margin: '0.5rem 0 0 1.85rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                    Counts down to this event&apos;s start date.
                                </p>
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
                            <button type="button" onClick={onClose} style={{ flex: 1, padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                                {initialData?._import ? 'Skip' : 'Cancel'}
                            </button>
                            <button type="submit" style={{ flex: 1, padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)', border: 'none', cursor: 'pointer' }}>
                                Save Event
                            </button>
                        </div>
                        {initialData?._import && importRemaining > 0 && onSaveAll && (
                            <button
                                type="button"
                                onClick={() => onSaveAll(formData)}
                                style={{
                                    width: '100%', padding: '0.75rem', marginTop: '0.75rem', borderRadius: '0.5rem',
                                    backgroundColor: 'rgba(var(--accent-rgb), 0.15)', color: 'var(--accent-color)',
                                    border: '1px solid var(--accent-color)', cursor: 'pointer', fontWeight: 600
                                }}
                            >
                                Import remaining with their own settings ({importRemaining + 1}) — no more windows
                            </button>
                        )}
                        {initialData?._import && importRemaining > 0 && (
                            <div style={{ textAlign: 'center', marginTop: '0.75rem' }}>
                                <button
                                    type="button"
                                    onClick={onStopImport}
                                    style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.78rem', textDecoration: 'underline' }}
                                >
                                    Stop import ({importRemaining + 1} left) — discard the rest
                                </button>
                            </div>
                        )}
                    </form>
                </motion.div>
            </motion.div>
        </AnimatePresence>
    );
};

const Calendar = ({ resetOffsetHours = 0 }) => {
    const [currentDate, setCurrentDate] = useState(new Date());
    const [events, setEvents] = useState([]);
    const [_fetchError, setFetchError] = useState(false);
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [showEventForm, setShowEventForm] = useState(false);
    const [editingEvent, setEditingEvent] = useState(null);
    const [importQueue, setImportQueue] = useState(null);
    const [showGoogleSync, setShowGoogleSync] = useState(false);
    const [googleEvents, setGoogleEvents] = useState([]);
    const [googleStatus, setGoogleStatus] = useState({ connected: false, email: null });
    const [syncing, setSyncing] = useState(false);
    const [selectedGoogleEvents, setSelectedGoogleEvents] = useState(new Set());
    const [googleCalendars, setGoogleCalendars] = useState([]);
    const [selectedGoogleCalendar, setSelectedGoogleCalendar] = useState('primary');
    const selectedGoogleCalendarRef = useRef('primary');
    const selectableGoogleEventIds = useMemo(
        () => googleEvents.filter(e => !e.already_imported).map(e => e.google_event_id),
        [googleEvents]
    );
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState('');
    const [tagColors, setTagColors] = useState(loadTagColors());
    const [view, setViewState] = useState(() => {
        const revision = readSetting(VIEW_REVISION_KEY, 0);
        const stored = readSetting(VIEW_KEY, null);
        return stored?.view && stored.revision === revision ? stored.view : (readSetting(DEFAULT_VIEW_KEY, 'month') || 'month');
    });
    const [pendingScope, setPendingScope] = useState(null);
    const [undoState, setUndoState] = useState(null);
    const [syncState, setSyncState] = useState({ lastSyncedAt: null, changes: 0 });

    // Phone-sized screens get the compact Samsung-style month view below.
    const [isCompactView, setIsCompactView] = useState(
        () => typeof window !== 'undefined' && window.innerWidth <= 560
    );
    useEffect(() => {
        const handleResize = () => setIsCompactView(window.innerWidth <= 560);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const setView = useCallback((next) => {
        setViewState(next);
        writeSetting(VIEW_KEY, { view: next, revision: readSetting(VIEW_REVISION_KEY, 0) });
    }, []);

    useEffect(() => {
        const syncTagColors = () => setTagColors(loadTagColors());
        window.addEventListener('snowball-tag-colors-changed', syncTagColors);
        window.addEventListener('storage', syncTagColors);
        return () => {
            window.removeEventListener('snowball-tag-colors-changed', syncTagColors);
            window.removeEventListener('storage', syncTagColors);
        };
    }, []);

    const handleTagColorChange = useCallback((tag, color) => {
        setTagColors((prev) => {
            const nextMap = {
                ...prev,
                [tag]: normalizeHexColor(color, getTagColor(tag, prev))
            };
            saveTagColors(nextMap);
            return nextMap;
        });
    }, []);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get('gcal') === 'connected') {
            window.history.replaceState(window.history.state, '', stripUrlParams(['gcal']));
            setNotice('Google Calendar connected!');
            window.dispatchEvent(new Event('snowball-gcal-connected'));
            const t = setTimeout(() => setNotice(''), 6000);
            return () => clearTimeout(t);
        }
        if (params.get('gcal') === 'error') {
            window.history.replaceState(window.history.state, '', stripUrlParams(['gcal']));
            setNotice('Google Calendar connection failed. Please try again.');
            const t = setTimeout(() => setNotice(''), 8000);
            return () => clearTimeout(t);
        }
    }, []);

    useEffect(() => {
        let active = true;
        const init = async () => {
            let hasCached = false;
            try {
                const [cachedEvents, meta] = await Promise.all([
                    db.calendarEvents.toArray(),
                    db.profile.get('calendarEventsMeta')
                ]);
                if (active && (cachedEvents.length > 0 || meta?.syncedAt)) {
                    setEvents(cachedEvents);
                    setLoading(false);
                    hasCached = true;
                }
            } catch {}
            if (active) {
                fetchEvents({ silent: hasCached });
                checkGoogleStatus();
            }
        };
        init();
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentDate.getMonth(), currentDate.getFullYear()]);

    const fetchEvents = useCallback(async ({ silent = false } = {}) => {
        if (!silent) {
            setLoading(true);
        }
        setFetchError(false);
        try {
            const res = await apiFetch('/api/calendar/events');
            if (res?.ok) {
                const data = await res.json();
                if (Array.isArray(data)) {
                    setEvents(data);
                    await db.calendarEvents.clear();
                    if (data.length > 0) await db.calendarEvents.bulkPut(data);
                    await db.profile.put({ id: 'calendarEventsMeta', syncedAt: Date.now() });
                    window.dispatchEvent(new CustomEvent('snowball-calendar-updated', { detail: { source: 'calendar' } }));
                } else if (!silent) {
                    setFetchError(true);
                }
            } else if (!silent) {
                setFetchError(true);
            }
        } catch (error) {
            console.error("Failed to fetch events:", error);
            if (!silent) {
                setFetchError(true);
            }
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        const refresh = (event) => {
            if (event?.detail?.source === 'calendar') return;
            fetchEvents();
        };
        window.addEventListener('snowball-calendar-updated', refresh);
        return () => window.removeEventListener('snowball-calendar-updated', refresh);
    }, [fetchEvents]);

    const checkGoogleStatus = useCallback(async () => {
        try {
            const res = await apiFetch('/api/calendar/google/status');
            if (res?.ok) {
                const data = await res.json();
                if (data && data.connected !== undefined) {
                    setGoogleStatus(data);
                }
            }
        } catch (error) {
            console.error("Failed to check Google status:", error);
        }
    }, []);

    const applyGoogleChange = useCallback(async (change) => {
        const payload = change?.payload || {};
        const googleId = change?.google_event_id || payload.google_event_id;
        if (!googleId) return;
        const existing = events.find((item) => item.google_event_id === googleId);
        const cancelled = change?.status === 'cancelled' || payload.status === 'cancelled';

        if (cancelled) {
            if (existing) {
                await apiFetch(`/api/calendar/events/${existing.id}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ skipGooglePush: true })
                });
            }
            return;
        }
        // The change feed updates events Snowball already knows about. Brand-new
        // Google events go through the explicit Import flow instead — auto-creating
        // them pulled in subscribed/group calendars the user never selected.
        if (!existing) return;
        if (!payload.event_date) return;

        const body = JSON.stringify({
            title: payload.title || 'Untitled Event',
            event_date: payload.event_date,
            end_date: payload.end_date || null,
            is_all_day: !!payload.is_all_day,
            description: payload.description || null,
            color: existing?.color || COLOR_PRESETS[1].value,
            tags: existing?.tags || null,
            is_dday: !!existing?.is_dday,
            dday_target_date: existing?.dday_target_date || null,
            recurrence_rule: payload.recurrence_rule || null,
            source: 'google',
            google_event_id: googleId,
            series_id: payload.series_id || null,
            calendar_id: payload.calendar_id || null,
            google_etag: payload.google_etag || null,
            google_updated_at: payload.google_updated_at || null,
            skipGooglePush: true,
            calendarId: payload.calendar_id || readSetting(DEFAULT_CALENDAR_KEY, 'primary')
        });

        if (existing) {
            await apiFetch(`/api/calendar/events/${existing.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body
            });
        } else {
            await apiFetch('/api/calendar/events', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body
            });
        }
    }, [events]);

    const syncGoogleChanges = useCallback(async (manual = false) => {
        const since = readSetting(WATERMARK_KEY, null);
        try {
            const res = await apiFetch('/api/calendar/google/changes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    deviceId: getDeviceId(),
                    since,
                    calendarId: readSetting(DEFAULT_CALENDAR_KEY, 'primary')
                })
            });
            if (res?.status === 401) {
                setGoogleStatus({ connected: false, email: null });
                if (manual) setNotice('Google authorization expired. Reconnect Google Calendar to sync again.');
                return;
            }
            if (!res?.ok) {
                if (manual) setNotice('Failed to sync Google changes.');
                return;
            }
            const data = await res.json();
            if (data.schemaMissing) {
                if (manual) setNotice(data.warning || 'Two-way sync is not set up yet — run the calendar sync migration.');
                return;
            }
            if (data.checkedAt) writeSetting(WATERMARK_KEY, data.checkedAt);
            const changes = Array.isArray(data.changes) ? data.changes : [];
            for (const change of changes) {
                await applyGoogleChange(change);
            }
            if (changes.length > 0) await fetchEvents();
            setSyncState({ lastSyncedAt: data.checkedAt, changes: changes.length });
            if (manual) setNotice(`Synced ${changes.length} change${changes.length === 1 ? '' : 's'} from Google.`);
        } catch (error) {
            console.error('Failed to sync Google changes:', error);
            if (manual) setNotice('Failed to sync Google changes.');
        }
    }, [applyGoogleChange, fetchEvents]);

    useEffect(() => {
        const handleChanges = () => syncGoogleChanges(false);
        window.addEventListener('snowball-gcal-changes', handleChanges);
        return () => window.removeEventListener('snowball-gcal-changes', handleChanges);
    }, [syncGoogleChanges]);

    const handleConnectGoogle = useCallback(async () => {
        try {
            const res = await apiFetch('/api/calendar/google/auth-url');
            if (res?.ok) {
                const data = await res.json();
                if (data?.url) {
                    window.location.href = data.url;
                    return;
                }
            }
            setNotice('Failed to start Google connection. Please try again.');
        } catch (error) {
            console.error("Failed to get Google auth URL:", error);
            setNotice('Failed to start Google connection. Please try again.');
        }
    }, []);

    const handleDisconnectGoogle = useCallback(async () => {
        if (!(await nativeConfirm('Are you sure you want to disconnect Google Calendar?'))) return;
        setSyncing(true);
        try {
            const res = await apiFetch('/api/calendar/google/disconnect', { method: 'DELETE' });
            if (res?.ok) {
                setGoogleStatus({ connected: false, email: null });
                setShowGoogleSync(false);
                window.dispatchEvent(new Event('snowball-gcal-disconnected'));
            }
        } catch (error) {
            console.error("Failed to disconnect Google Calendar:", error);
        }
        setSyncing(false);
    }, []);

    const fetchGoogleEvents = useCallback(async (calendarId) => {
        setSyncing(true);
        try {
            const res = await apiFetch('/api/calendar/google/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ calendarId: calendarId || 'primary' })
            });
            if (!res?.ok) {
                if (res && res.status === 401) {
                    setGoogleStatus({ connected: false, email: null });
                    setNotice('Google authorization expired. Reconnect your Google Calendar to sync again.');
                } else {
                    setNotice('Failed to sync Google events. Ensure you are connected.');
                }
            } else {
                const data = await res.json();
                const eventsList = Array.isArray(data) ? data : (data?.events) || [];
                const importedIds = new Set(events.filter(e => e.google_event_id).map(e => e.google_event_id));
                // A recurring series is stored locally under its first instance id
                // (`<seriesId>_<timestamp>`), while the sync response exposes the
                // stable `series_id`. Compare both so an already-imported weekly
                // meeting is not offered again just because its next occurrence has
                // a new instance id.
                const importedSeries = new Set();
                for (const id of importedIds) {
                    const match = String(id).match(/^(.+)_\d{8}T\d{6}Z$/);
                    if (match) importedSeries.add(match[1]);
                }
                setGoogleEvents(eventsList.map(ev => ({
                    ...ev,
                    already_imported: importedIds.has(ev.google_event_id)
                        || (ev.series_id && (importedIds.has(ev.series_id) || importedSeries.has(ev.series_id)))
                })));
                setSelectedGoogleEvents(new Set());
                setShowGoogleSync(true);
            }
        } catch (error) {
            console.error("Failed to sync Google events:", error);
            setNotice('Failed to sync Google events. Ensure you are connected.');
        } finally {
            setSyncing(false);
        }
    }, [events]);

    const loadGoogleCalendars = useCallback(async () => {
        try {
            const res = await apiFetch('/api/calendar/google/calendars');
            if (!res?.ok) return null;
            const data = await res.json();
            const list = Array.isArray(data) ? data : [];
            setGoogleCalendars(list);
            return list;
        } catch (error) {
            console.error("Failed to load Google calendars:", error);
            return null;
        }
    }, []);

    const setGoogleCalendarSelection = useCallback((id) => {
        selectedGoogleCalendarRef.current = id;
        setSelectedGoogleCalendar(id);
    }, []);

    // Open the import modal immediately (loading state), then load the calendar
    // list, keep the current selection if it still exists, then sync that calendar.
    const openGoogleSync = useCallback(async () => {
        setGoogleEvents([]);
        setSyncing(true);
        setShowGoogleSync(true);
        const list = await loadGoogleCalendars();
        let calendarId = selectedGoogleCalendarRef.current || 'primary';
        if (list && list.length > 0 && !list.some((c) => c.id === calendarId)) {
            const primary = list.find((c) => c.is_primary) || list[0];
            calendarId = primary ? primary.id : 'primary';
        }
        setGoogleCalendarSelection(calendarId);
        await fetchGoogleEvents(calendarId);
    }, [loadGoogleCalendars, setGoogleCalendarSelection, fetchGoogleEvents]);

    // The summary prompt in App.jsx sets this flag before opening the Calendar
    // overlay. Wait for the local event list so `already_imported` is accurate,
    // then open the import modal automatically.
    useEffect(() => {
        if (loading) return;
        let pending = false;
        try {
            pending = sessionStorage.getItem('snowball_open_gcal_import') === '1';
            if (pending) sessionStorage.removeItem('snowball_open_gcal_import');
        } catch {
            /* storage unavailable — fall back to manual import */
        }
        if (!pending) return;
        openGoogleSync();
    }, [loading, openGoogleSync]);

    // The summary prompt in App.jsx can also fire while this overlay is already
    // mounted; in that case the sessionStorage flag is not re-read, so listen for
    // the direct request instead.
    useEffect(() => {
        const handleImportRequest = () => {
            try {
                sessionStorage.removeItem('snowball_open_gcal_import');
            } catch {
                /* ignore */
            }
            openGoogleSync();
        };
        window.addEventListener('snowball-gcal-import-requested', handleImportRequest);
        return () => window.removeEventListener('snowball-gcal-import-requested', handleImportRequest);
    }, [openGoogleSync]);

    const registerSubmittedTags = useCallback((submittedTags) => {
        if (!submittedTags || submittedTags.length === 0) return;
        const currentColors = loadTagColors();
        let hasNewTags = false;
        const nextMap = { ...currentColors };
        for (const tag of submittedTags) {
            if (!nextMap[tag]) {
                nextMap[tag] = getTagColor(tag, currentColors);
                hasNewTags = true;
            }
        }
        if (!hasNewTags) return;
        setTagColors(nextMap);
        saveTagColors(nextMap);
        syncTagColorsToServer(nextMap);
        window.dispatchEvent(new Event('snowball-tag-colors-changed'));
    }, []);

    // Opens the "Add Event" form pre-filled from each selected Google event so the
// user can edit titles/dates/times/tags (e.g. tag the calendar as "CS", not
// "Computer Science") before it's saved. One event at a time, then advances.
const importSelectedGoogleEvents = useCallback(() => {
        const eventsToImport = googleEvents.filter(e => selectedGoogleEvents.has(e.google_event_id));
        if (eventsToImport.length === 0) {
            setNotice('Select at least one event to import.');
            return;
        }
        setImportQueue(eventsToImport.map(buildImportPrefill));
        setShowGoogleSync(false);
        setShowEventForm(true);
    }, [googleEvents, selectedGoogleEvents]);

    const toggleGoogleEventSelection = useCallback((id) => {
        setSelectedGoogleEvents((prev) => {
            const newSet = new Set(prev);
            if (newSet.has(id)) {
                newSet.delete(id);
            } else {
                newSet.add(id);
            }
            return newSet;
        });
    }, []);

    const handleSaveEvent = useCallback(async (data) => {
        if (!data.title || !data.event_date) return;
        const payload = makeEventPayload(data);
        payload.calendarId = readSetting(DEFAULT_CALENDAR_KEY, 'primary');
        try {
            let res;
            if (data._singleOccurrence) {
                // Editing one occurrence of a series: exclude it from the series,
                // then save a standalone event at the edited date/time.
                await apiFetch(`/api/calendar/events/${data._singleOccurrence.sourceId}/exclude`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        date: data._singleOccurrence.date,
                        occurrenceStart: data._singleOccurrence.occurrenceStart
                    })
                });
                res = await apiFetch('/api/calendar/events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            } else if (editingEvent) {
                res = await apiFetch(`/api/calendar/events/${editingEvent.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            } else {
                res = await apiFetch('/api/calendar/events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            }

            if (!res?.ok) {
                console.error("[apiFetch] save event failed:", res?.status);
                setNotice('Failed to save event. Please try again.');
                return;
            }

            try {
                const saved = await res.json();
                if (saved?.googleSyncError) {
                    setNotice(`Saved in Snowball, but Google sync failed: ${saved.googleSyncError}`);
                }
            } catch { /* response had no body */ }

            registerSubmittedTags(parseTags(data.tags));

            if (importQueue && importQueue.length > 0) {
                const [, ...rest] = importQueue;
                setImportQueue(rest);
                if (rest.length === 0) {
                    setShowEventForm(false);
                    setEditingEvent(null);
                    setImportQueue(null);
                    setNotice('All events imported.');
                } else {
                    setNotice(`Saved — edit the next one (${rest.length} left).`);
                }
            } else {
                setShowEventForm(false);
                setEditingEvent(null);
            }
            await fetchEvents();
        } catch (error) {
            console.error("Failed to save event:", error);
            setNotice('Failed to save event. Please try again.');
        }
    }, [editingEvent, fetchEvents, registerSubmittedTags, importQueue]);

    const deleteEventById = useCallback(async (id) => {
        try {
            const res = await apiFetch(`/api/calendar/events/${id}`, { method: 'DELETE' });
            if (res.ok) await fetchEvents();
        } catch (error) {
            console.error("Failed to delete event:", error);
        }
    }, [fetchEvents]);

    // Bulk import: save the current event as edited, then import every remaining
    // queued event with its OWN pre-filled Google settings. Only the event the
    // user actually reviewed adopts the form's edits.
    const handleSaveAll = useCallback(async (data) => {
        if (!importQueue || importQueue.length === 0) return;
        const rest = importQueue.slice(1);
        let saved = 0;
        let failed = 0;

        const postOne = async (formData) => {
            try {
                const res = await apiFetch('/api/calendar/events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(makeEventPayload(formData))
                });
                if (res?.ok) saved += 1; else failed += 1;
            } catch (error) {
                console.error("Failed to bulk-import event:", error);
                failed += 1;
            }
        };

        await postOne(data);
        for (const q of rest) {
            await postOne(q);
        }

        registerSubmittedTags(parseTags(data.tags));
        for (const q of rest) {
            registerSubmittedTags(parseTags(q.tags));
        }
        setImportQueue(null);
        setShowEventForm(false);
        setEditingEvent(null);
        await fetchEvents();
        setNotice(saved > 0
            ? `${failed === 0 ? 'Imported' : 'Imported with errors'} ${saved} event${saved === 1 ? '' : 's'}.${failed > 0 ? ` ${failed} failed.` : ''}`
            : 'Import failed. Please try again.');
    }, [importQueue, fetchEvents, registerSubmittedTags]);

    // During a multi-event import, closing the form (Cancel / X / backdrop)
    // must NOT discard the events still waiting in the queue like it used to —
    // it skips the current one and keeps the form open on the next. Only the
    // explicit "Stop import" button fully abandons the remaining queue.
    const handleCloseEventForm = useCallback(() => {
        if (importQueue && importQueue.length > 0) {
            const rest = importQueue.slice(1);
            if (rest.length > 0) {
                setImportQueue(rest);
                setNotice(`Skipped this event — ${rest.length} still to review.`);
                return;
            }
        }
        setShowEventForm(false);
        setEditingEvent(null);
        setImportQueue(null);
    }, [importQueue]);

    const handleStopImport = useCallback(() => {
        setShowEventForm(false);
        setEditingEvent(null);
        setImportQueue(null);
    }, []);

    // Two-way delete: hide immediately, then commit on both sides after the
    // ten-second undo window. Undo simply cancels the pending request.
    const commitDelete = useCallback(async (ev, scope, date, occurrenceStart) => {
        try {
            const isSingle = scope === 'single' && date;
            const res = await apiFetch(
                isSingle ? `/api/calendar/events/${ev.id}/exclude` : `/api/calendar/events/${ev.id}`,
                isSingle
                    ? {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ date, occurrenceStart })
                    }
                    : { method: 'DELETE' }
            );
            try {
                const body = await res.json();
                if (body?.googleSyncError) {
                    setNotice(`Deleted in Snowball, but Google sync failed: ${body.googleSyncError}`);
                }
            } catch { /* no response body */ }
        } catch (error) {
            console.error('Failed to delete event:', error);
            setNotice('Failed to delete event.');
        }
        await fetchEvents();
    }, [fetchEvents]);

    const hideDeleted = useCallback((ev, date) => {
        if (date) {
            setEvents(prev => prev.map((item) => String(item.id) === String(ev.id)
                ? { ...item, excluded_dates: [...(item.excluded_dates || []), date] }
                : item));
        } else {
            setEvents(prev => prev.filter((item) => String(item.id) !== String(ev.id)));
        }
        const timer = setTimeout(async () => {
            await commitDelete(ev, date ? 'single' : 'series', date, ev.event_date);
            setUndoState(null);
        }, UNDO_MS);
        setUndoState({ event: ev, timer, date });
    }, [commitDelete]);

    const deleteEvent = useCallback((ev, dateKey) => {
        const isRecurring = /FREQ=/.test(String((ev?.recurrence_rule) || ''));
        if (!isRecurring) {
            hideDeleted(ev, null);
            return;
        }
        const date = dateKey || toDateKey(selectedDate);
        setPendingScope({
            action: 'delete',
            event: ev,
            date,
            onConfirm: (scope) => {
                setPendingScope(null);
                hideDeleted(ev, scope === 'single' ? date : null);
            }
        });
    }, [hideDeleted, selectedDate]);

    const undoDelete = useCallback(() => {
        if (!undoState) return;
        clearTimeout(undoState.timer);
        setUndoState(null);
        fetchEvents();
        setNotice('Delete cancelled.');
    }, [undoState, fetchEvents]);

    const openEventForm = useCallback((event = null) => {
        setEditingEvent(event);
        setShowEventForm(true);
    }, []);

    // Drag-to-reschedule. A recurring event goes through the same scope dialog
    // as delete/edit: either move one occurrence (exclude + standalone copy) or
    // move the whole series.
    const moveEventTo = useCallback((id, dateStr, hour) => {
        const ev = events.find((item) => String(item.id) === String(id));
        if (!ev) return;
        const time = splitDateTime(ev.event_date).time || '00:00';
        const newStart = hour === null
            ? (ev.is_all_day ? dateStr : `${dateStr}T${time}`)
            : `${dateStr}T${String(hour).padStart(2, '0')}:${time.split(':')[1] || '00'}`;
        const payload = {
            title: ev.title,
            event_date: newStart,
            end_date: ev.end_date || null,
            is_all_day: !!ev.is_all_day,
            description: ev.description || null,
            color: ev.color,
            tags: ev.tags,
            is_dday: !!ev.is_dday,
            dday_target_date: ev.dday_target_date || null,
            recurrence_rule: ev.recurrence_rule || null,
            calendarId: ev.calendar_id || readSetting(DEFAULT_CALENDAR_KEY, 'primary')
        };

        const perform = async (scope) => {
            setPendingScope(null);
            try {
                if (scope === 'single') {
                    const originalDate = String(ev.event_date).slice(0, 10);
                    await apiFetch(`/api/calendar/events/${ev.id}/exclude`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ date: originalDate, occurrenceStart: ev.event_date })
                    });
                    await apiFetch('/api/calendar/events', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ...payload, recurrence_rule: null })
                    });
                } else {
                    await apiFetch(`/api/calendar/events/${ev.id}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                }
                await fetchEvents();
            } catch (error) {
                console.error('Failed to move event:', error);
                setNotice('Failed to move event.');
            }
        };

        if (/FREQ=/.test(String(ev.recurrence_rule || ''))) {
            setPendingScope({ action: 'move', event: ev, date: dateStr, onConfirm: perform });
        } else {
            perform('series');
        }
    }, [events, fetchEvents]);

    const requestEdit = useCallback((ev, dateKey) => {
        if (!/FREQ=/.test(String(ev?.recurrence_rule || ''))) {
            openEventForm(ev);
            return;
        }
        const date = dateKey || toDateKey(selectedDate);
        setPendingScope({
            action: 'edit',
            event: ev,
            date,
            onConfirm: (scope) => {
                setPendingScope(null);
                if (scope === 'single') {
                    const time = splitDateTime(ev.event_date).time || '00:00';
                    openEventForm({
                        ...ev,
                        event_date: `${date}T${time}`,
                        recurrence_rule: null,
                        _singleOccurrence: { sourceId: ev.id, date, occurrenceStart: `${date}T${time}` }
                    });
                } else {
                    openEventForm(ev);
                }
            }
        });
    }, [openEventForm, selectedDate]);

    const formInitialData = useMemo(() => {
        if (importQueue && importQueue.length > 0) {
            return importQueue[0];
        }
        const date = selectedDate;
        const ev = editingEvent;
        if (ev) {
            const start = splitDateTime(ev.event_date);
            const end = splitDateTime(ev.end_date);
            return {
                id: ev.id,
                title: ev.title || '',
                event_date: start.date || formatDateStr(date),
                end_date: end.date || '',
                event_start_time: ev.is_all_day ? '' : start.time,
                end_time: ev.is_all_day ? '' : (end.date ? end.time : ''),
                is_all_day: !!ev.is_all_day,
                description: ev.description || '',
                color: ev.color || COLOR_PRESETS[1].value,
                tags: ev.tags || '',
                is_dday: !!ev.is_dday,
                recurrence_rule: ev.recurrence_rule || '',
                _singleOccurrence: ev._singleOccurrence || undefined
            };
        }
        return {
            title: '',
            event_date: formatDateStr(date),
            end_date: '',
            event_start_time: '',
            end_time: '',
            is_all_day: false,
            description: '',
            color: COLOR_PRESETS[1].value,
            tags: '',
            is_dday: false,
            recurrence_rule: ''
        };
    }, [editingEvent, selectedDate, importQueue]);

    // Window of 42 dates rendered by the month grid (recomputed only when the month changes)
    const gridDates = useMemo(() => {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const startPadding = firstDay.getDay(); // 0=Sun
        const totalDays = lastDay.getDate();
        const prevMonthLastDay = new Date(year, month, 0).getDate();

        const dates = [];
        for (let i = startPadding - 1; i >= 0; i--) {
            dates.push(new Date(year, month - 1, prevMonthLastDay - i));
        }
        for (let d = 1; d <= totalDays; d++) {
            dates.push(new Date(year, month, d));
        }
        const remaining = 42 - dates.length;
        for (let d = 1; d <= remaining; d++) {
            dates.push(new Date(year, month + 1, d));
        }
        return dates;
    }, [currentDate]);

    // Index events per day (YYYY-MM-DD) once per events/window change so grid cells
    // are O(1) lookups instead of re-filtering the full event list ~43 times per render.
    const eventsByDate = useMemo(() => {
        const lookups = gridDates.map(formatDateStr);
        const map = new Map();
        for (const dateStr of lookups) {
            map.set(dateStr, events.filter(e => isEventOnDate(e, dateStr)));
        }
        return map;
    }, [events, gridDates]);

    const getEventsForDate = useCallback((date) => {
        const dateStr = formatDateStr(date);
        if (eventsByDate.has(dateStr)) return eventsByDate.get(dateStr);
        return events.filter(e => isEventOnDate(e, dateStr));
    }, [eventsByDate, events]);

    const getEventColor = useCallback((ev) => {
        if (ev.tags) {
            const parsed = parseTags(ev.tags);
            if (parsed.length > 0) {
                return getTagColor(parsed[0], tagColors);
            }
        }
        return ev.color || 'var(--accent-color)';
    }, [tagColors]);

    const nextMonth = useCallback(() => {
        setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
    }, [currentDate]);

    const prevMonth = useCallback(() => {
        setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
    }, [currentDate]);


    const renderCalendarGrid = useCallback(() => {
        const month = currentDate.getMonth();
        const cells = gridDates.map(date => ({
            day: date.getDate(),
            currentMonth: date.getMonth() === month,
            date,
            dateStr: formatDateStr(date)
        }));

        const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const todayStr = formatDateStr(new Date());
        const selectedStr = formatDateStr(selectedDate);

        return (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', marginBottom: '8px' }}>
                    {daysOfWeek.map(day => (
                        <div key={day} style={{ textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                            {day}
                        </div>
                    ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px' }}>
                    {cells.map((cell) => (
                        <CalendarCell
                            key={cell.dateStr}
                            dateStr={cell.dateStr}
                            day={cell.day}
                            currentMonth={cell.currentMonth}
                            isToday={cell.dateStr === todayStr}
                            isSelected={cell.dateStr === selectedStr}
                            dayEvents={getEventsForDate(cell.date)}
                            onSelect={setSelectedDate}
                            getEventColor={getEventColor}
                        />
                    ))}
                </div>
            </div>
        );
    }, [currentDate, gridDates, selectedDate, getEventsForDate, getEventColor]);

    const renderDetailPanel = useCallback(() => {
        const selectedEvents = getEventsForDate(selectedDate);
        const selectedStr = formatDateStr(selectedDate);

        return (
            <div style={{ marginTop: '1rem', padding: '1rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-secondary)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <CalendarIcon size={18} />
                        {selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                    </h3>
                </div>

                {selectedEvents.length === 0 ? (
                    <p style={{ color: 'var(--text-secondary)', textAlign: 'center', padding: '2rem 0' }}>No events for this date.</p>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {selectedEvents.map(ev => {
                            const rrule = getRruleLabel(ev.recurrence_rule);
                            const ddayText = ev.is_dday && String(ev.event_date).slice(0, 10) === selectedStr
                                ? getDDayText(ev.event_date)
                                : '';
                            return (
                                <div key={ev.id} style={{
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
                                    padding: '1rem', backgroundColor: 'var(--bg-card)',
                                    borderRadius: '0.5rem', border: '1px solid var(--border-color)',
                                    borderLeft: `4px solid ${getEventColor(ev)}`
                                }}>
                                    <div>
                                        <h4 style={{ margin: '0 0 0.25rem 0', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                            {ev.title}
                                            {ev.tags && parseTags(ev.tags).map(tag => (
                                                <span key={tag} style={{
                                                    fontSize: '0.65rem',
                                                    padding: '2px 6px',
                                                    borderRadius: '4px',
                                                    backgroundColor: 'var(--bg-secondary)',
                                                    border: `1px solid ${getTagColor(tag, tagColors)}`,
                                                    color: 'var(--text-primary)'
                                                }}>
                                                    {tag}
                                                </span>
                                            ))}
                                            {rrule && (
                                                <span style={{
                                                    display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                                                    fontSize: '0.65rem', padding: '2px 8px', borderRadius: '999px',
                                                    backgroundColor: 'rgba(var(--accent-rgb), 0.12)',
                                                    border: '1px solid var(--border-color)',
                                                    color: 'var(--text-primary)'
                                                }}>
                                                    <Repeat size={11} style={{ flexShrink: 0 }} /> {rrule}
                                                </span>
                                            )}
                                            {ddayText && (
                                                <span style={{
                                                    background: ddayText === 'D-DAY!' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(var(--accent-rgb), 0.15)',
                                                    color: ddayText === 'D-DAY!' ? 'var(--status-overdue)' : 'var(--accent-color)',
                                                    fontSize: '0.7rem', fontWeight: 800, borderRadius: '999px', padding: '2px 8px'
                                                }}>
                                                    {ddayText}
                                                </span>
                                            )}
                                        </h4>
                                        <div style={{ display: 'flex', gap: '1rem', color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: ev.description ? '0.5rem' : '0' }}>
                                            {ev.is_all_day ? <span>All Day</span> : (getEventTime(ev) && <span><Clock size={12} style={{ marginRight: '4px' }} /> {getEventTime(ev)}</span>)}
                                            {ev.end_date && String(ev.end_date).slice(0, 10) > String(ev.event_date).slice(0, 10) && (
                                                <span><CalendarIcon size={12} style={{ marginRight: '4px' }} /> until {String(ev.end_date).slice(0, 10)}</span>
                                            )}
                                        </div>
                                        {ev.source === 'google' && (
                                            <span style={{
                                                fontSize: '0.65rem', padding: '1px 6px', borderRadius: '4px',
                                                backgroundColor: '#4285F4', color: '#fff', marginTop: '0.25rem', display: 'inline-block'
                                            }}>
                                                Google
                                            </span>
                                        )}
                                        {ev.description && <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-primary)' }}>{ev.description}</p>}
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        <button onClick={() => requestEdit(ev)} style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                            <Edit2 size={16} />
                                        </button>
                                        <button onClick={() => deleteEvent(ev)} style={{ background: 'transparent', border: 'none', color: 'var(--status-overdue)', cursor: 'pointer' }}>
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    }, [selectedDate, getEventsForDate, getEventColor, tagColors, requestEdit, deleteEvent]);

    // Compact phone month view: borderless date grid with slim event bars,
    // a flat agenda for the selected day, and a bottom "add event" field.
    const renderCompactMonthView = useCallback(() => {
        const weekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
        const todayStr = formatDateStr(new Date());
        const selectedStr = formatDateStr(selectedDate);
        const agendaEvents = getEventsForDate(selectedDate);

        return (
            <div className="calendar-compact">
                <div className="calendar-compact-grid">
                    {weekdays.map((label, index) => (
                        <div key={index} className="calendar-compact-weekday">{label}</div>
                    ))}
                    {gridDates.map((date) => {
                        const dateKey = formatDateStr(date);
                        const events = getEventsForDate(date);
                        const isSelected = dateKey === selectedStr;
                        const isToday = dateKey === todayStr;
                        const isMuted = date.getMonth() !== currentDate.getMonth();
                        return (
                            <button
                                key={dateKey}
                                type="button"
                                className={`calendar-compact-day${isSelected ? ' is-selected' : ''}${isToday && !isSelected ? ' is-today' : ''}${isMuted ? ' is-muted' : ''}`}
                                onClick={() => setSelectedDate(date)}
                            >
                                <span className="calendar-compact-daynum">{date.getDate()}</span>
                                <span className="calendar-compact-bars">
                                    {events.slice(0, 3).map((event, index) => (
                                        <span
                                            key={index}
                                            className="calendar-compact-bar"
                                            style={{ backgroundColor: getEventColor(event) }}
                                        />
                                    ))}
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="calendar-compact-agenda">
                    <div className="calendar-compact-agenda-title">
                        {selectedDate.toLocaleDateString('en-US', { weekday: 'short' })} {selectedDate.getDate()}
                    </div>
                    {agendaEvents.length === 0 ? (
                        <div className="calendar-compact-empty">No events</div>
                    ) : (
                        agendaEvents.map((event) => (
                            <button
                                key={event.id}
                                type="button"
                                className="calendar-compact-event"
                                onClick={() => requestEdit(event)}
                            >
                                <span
                                    className="calendar-compact-event-dot"
                                    style={{ backgroundColor: getEventColor(event) }}
                                />
                                <span className="calendar-compact-event-body">
                                    <span className="calendar-compact-event-title">{event.title}</span>
                                    {!event.is_all_day && getEventTime(event) && (
                                        <span className="calendar-compact-event-time">{getEventTime(event)}</span>
                                    )}
                                </span>
                                <span className="calendar-compact-event-check" />
                            </button>
                        ))
                    )}
                </div>

                <button type="button" className="calendar-compact-add" onClick={() => openEventForm(null)}>
                    <span>Add event on {selectedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                    <span className="calendar-compact-add-icon"><Plus size={17} /></span>
                </button>
            </div>
        );
    }, [currentDate, gridDates, getEventsForDate, getEventColor, selectedDate, setSelectedDate, requestEdit, openEventForm]);

    const grid = useMemo(() => renderCalendarGrid(), [renderCalendarGrid]);
    const detail = useMemo(() => renderDetailPanel(), [renderDetailPanel]);

    const renderGoogleSyncModal = () => (
        <AnimatePresence>
            {showGoogleSync && (
                <motion.div
                    className="modal-scroll-lock"
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.5)',
                        display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000
                    }}
                    onClick={() => setShowGoogleSync(false)}
                >
                    <motion.div
                        initial={{ y: 50, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 50, opacity: 0 }}
                        onClick={e => e.stopPropagation()}
                        style={{
                            backgroundColor: 'var(--bg-card)', padding: '2rem', borderRadius: '1rem',
                            width: '100%', maxWidth: '600px', boxSizing: 'border-box', border: '1px solid var(--border-color)',
                            maxHeight: '90vh', display: 'flex', flexDirection: 'column'
                        }}
                    >
                        <h2 style={{ marginTop: 0, marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <Cloud color="#4285F4" /> Import Google Events
                            </div>
                            <button type="button" onClick={() => setShowGoogleSync(false)} aria-label="Close Google Calendar sync" style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}><X size={20} /></button>
                        </h2>

                        {googleStatus.email && (
                            <p style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                                Connected as: <strong>{googleStatus.email}</strong>
                            </p>
                        )}

                        {googleCalendars.length > 0 && (
                            <div style={{ width: '100%', boxSizing: 'border-box', marginBottom: '1rem' }}>
                                <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>Calendar</label>
                                <select
                                    value={selectedGoogleCalendar}
                                    onChange={(e) => {
                                        const id = e.target.value;
                                        setGoogleCalendarSelection(id);
                                        fetchGoogleEvents(id);
                                    }}
                                    style={{
                                        width: '100%',
                                        maxWidth: '100%',
                                        boxSizing: 'border-box',
                                        padding: '0.6rem 0.75rem',
                                        borderRadius: '0.5rem',
                                        border: '1px solid var(--border-color)',
                                        backgroundColor: 'var(--bg-primary)',
                                        color: 'var(--text-primary)',
                                        fontSize: '0.9rem'
                                    }}
                                >
                                    {googleCalendars.map((c) => (
                                        <option key={c.id} value={c.id}>{c.summary}{c.is_primary ? ' (Primary)' : ''}</option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
                            <button onClick={() => setSelectedGoogleEvents(new Set(selectableGoogleEventIds))} style={{ padding: '0.5rem', fontSize: '0.85rem', borderRadius: '0.25rem', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', cursor: 'pointer' }}>Select All</button>
                            <button onClick={() => setSelectedGoogleEvents(new Set())} style={{ padding: '0.5rem', fontSize: '0.85rem', borderRadius: '0.25rem', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', cursor: 'pointer' }}>Deselect All</button>
                        </div>

                        <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '0.5rem', marginBottom: '1rem' }}>
                            {googleEvents.length === 0 ? (
                                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                                    {syncing ? <>
                                        <RefreshCw size={18} className="spin" /> Loading events…
                                    </> : 'No events found to import.'}
                                </div>
                            ) : (
                                googleEvents.map(ev => (
                                    <GoogleEventRow
                                        key={ev.google_event_id}
                                        ev={ev}
                                        isImported={ev.already_imported}
                                        isSelected={selectedGoogleEvents.has(ev.google_event_id)}
                                        onToggle={toggleGoogleEventSelection}
                                        rruleLabel={getRruleLabel(ev.recurrence_rule)}
                                    />
                                ))
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: '1rem' }}>
                            <button onClick={handleDisconnectGoogle} style={{ padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-secondary)', color: 'var(--status-overdue)', border: '1px solid var(--border-color)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <LogOut size={16} /> Disconnect
                            </button>
                            <div style={{ flex: 1 }}></div>
                            <button onClick={() => setShowGoogleSync(false)} style={{ padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                                Cancel
                            </button>
                            <button onClick={importSelectedGoogleEvents} disabled={selectedGoogleEvents.size === 0 || syncing} style={{ padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)', border: 'none', cursor: selectedGoogleEvents.size === 0 ? 'not-allowed' : 'pointer', opacity: selectedGoogleEvents.size === 0 ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                {syncing ? <RefreshCcw size={16} className="spin" /> : <Cloud size={16} />}
                                Import ({selectedGoogleEvents.size})
                            </button>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );

    return (
        <div className="calendar-modal-root" style={{
            background: 'var(--bg-card)',
            borderRadius: '1rem',
            border: '1px solid var(--border-color)',
            padding: '1.5rem',
            color: 'var(--text-primary)',
            maxWidth: '1200px',
            width: '100%',
            boxSizing: 'border-box',
            margin: '0 auto',
            position: 'relative'
        }}>
            <style>{`
                .spin { animation: spin 1s linear infinite; }
                @keyframes spin { 100% { transform: rotate(360deg); } }
                @media (prefers-reduced-motion: reduce) {
                    .spin { animation: none; }
                }

                /* 7 columns on a phone leaves ~37px of usable cell width, which cannot
                   hold the 24px day pill plus the "Today" caption. Hide the caption as
                   soon as the cell stops being wide enough for it (measured against the
                   cell's own content box, so it also degrades correctly at any zoom). */
                .cell-today-label { flex-shrink: 1; min-width: 0; }
                @container (max-width: 63px) {
                    .cell-today-label { display: none; }
                }
                @media (max-width: 560px) {
                    .cell-today-label { display: none; }
                }

                /* Month-cell events. Wide screens keep the compact chips; phones get
                   full-width Samsung-Calendar-style bars with a single overflow line. */
                .calendar-event-bar {
                    display: block;
                    width: 100%;
                    box-sizing: border-box;
                    padding: 2px 4px;
                    border-radius: 4px;
                    font-size: 0.7rem;
                    line-height: 1.3;
                    font-weight: 600;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
                }
                .calendar-event-more {
                    font-size: 0.65rem;
                    color: var(--text-secondary);
                    padding-left: 2px;
                }
                .calendar-event-more-compact { display: none; }
                @media (max-width: 560px) {
                    .calendar-event-bar {
                        min-height: 18px;
                        padding: 3px 5px;
                        border-radius: 5px;
                        font-size: 0.72rem;
                        line-height: 1.25;
                    }
                    .calendar-event-bar:nth-child(n + 3) { display: none; }
                    .calendar-event-more-wide { display: none; }
                    .calendar-event-more-compact { display: block; }
                }
                /* Compact phone month view (Samsung Calendar style) */
                @media (max-width: 560px) {
                    .calendar-modal-root { padding: 0.75rem 0.85rem calc(var(--safe-bottom) + 1rem) !important; }
                    .calendar-modal-header { padding-top: 0 !important; padding-bottom: 0.75rem !important; gap: 0.5rem !important; }
                    .calendar-modal-header h2 { font-size: 1.05rem !important; min-width: 110px !important; }
                    .calendar-compact { display: flex; flex-direction: column; gap: 1rem; }
                    .calendar-compact-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); row-gap: 2px; }
                    .calendar-compact-weekday {
                        text-align: center; font-size: 0.62rem; font-weight: 600;
                        color: var(--text-secondary); padding-bottom: 4px;
                    }
                    .calendar-compact-day {
                        display: flex; flex-direction: column; align-items: center; gap: 3px;
                        min-height: 44px; padding: 2px 0; background: transparent; border: none;
                        cursor: pointer; font-family: var(--font-body);
                    }
                    .calendar-compact-day.is-muted { opacity: 0.4; }
                    .calendar-compact-daynum {
                        width: 22px; height: 22px; display: flex; align-items: center; justify-content: center;
                        border-radius: 999px; font-size: 0.75rem; color: var(--text-primary); box-sizing: border-box;
                    }
                    .calendar-compact-day.is-selected .calendar-compact-daynum {
                        background: var(--calendar-highlight); color: var(--on-calendar); font-weight: 700;
                    }
                    .calendar-compact-day.is-today .calendar-compact-daynum {
                        border: 1px solid var(--calendar-highlight); color: var(--calendar-highlight);
                    }
                    .calendar-compact-bars { display: flex; flex-direction: column; gap: 2px; width: 55%; }
                    .calendar-compact-bar { display: block; height: 2px; border-radius: 2px; }
                    .calendar-compact-agenda { display: flex; flex-direction: column; }
                    .calendar-compact-agenda-title {
                        font-size: 0.72rem; font-weight: 700; color: var(--text-secondary); padding: 0 4px 4px;
                    }
                    .calendar-compact-empty { padding: 1.25rem 4px; font-size: 0.8rem; color: var(--text-secondary); text-align: center; }
                    .calendar-compact-event {
                        display: flex; align-items: center; gap: 0.65rem; width: 100%;
                        padding: 0.65rem 4px; background: transparent; border: none;
                        border-bottom: 1px solid var(--border-color); text-align: left; cursor: pointer;
                        font-family: var(--font-body);
                    }
                    .calendar-compact-event-dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }
                    .calendar-compact-event-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
                    .calendar-compact-event-title {
                        font-size: 0.85rem; color: var(--text-primary);
                        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                    }
                    .calendar-compact-event-time { font-size: 0.7rem; color: var(--text-secondary); }
                    .calendar-compact-event-check {
                        width: 16px; height: 16px; border-radius: 999px;
                        border: 1.5px solid var(--border-color); flex-shrink: 0;
                    }
                    .calendar-compact-add {
                        display: flex; align-items: center; justify-content: space-between; width: 100%;
                        padding: 0.65rem 0.85rem; border-radius: 999px; border: 1px solid var(--border-color);
                        background: var(--bg-secondary); color: var(--text-secondary);
                        font-size: 0.8rem; font-family: var(--font-body); cursor: pointer;
                    }
                    .calendar-compact-add-icon { display: flex; color: var(--accent-color); }
                }
                .circle-checkbox {
                    -webkit-appearance: none; appearance: none;
                    width: 18px; height: 18px; border-radius: 50%;
                    border: 2px solid var(--text-secondary);
                    background: transparent; cursor: pointer;
                    position: relative; flex-shrink: 0; vertical-align: middle;
                }
                .circle-checkbox:hover { border-color: var(--accent-color); }
                .circle-checkbox:checked { border-color: var(--accent-color); }
                .circle-checkbox:checked::after {
                    content: ''; position: absolute; inset: 3px;
                    border-radius: 50%; background: var(--accent-color);
                }
            `}</style>
            {notice && (
                <div style={{
                    marginBottom: '1rem', padding: '0.6rem 1rem',
                    borderRadius: '0.5rem', fontSize: '0.9rem',
                    backgroundColor: 'rgba(var(--accent-rgb), 0.12)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)'
                }}>
                    {notice}
                </div>
            )}
            <div className="calendar-modal-header" style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                flexWrap: 'wrap', gap: '1rem',
                /* The modal body scrolls on narrow screens (grid + detail panel exceed the
                   viewport). Pin the month nav so it never scrolls out of reach, and use
                   padding instead of margin so the gap below it stays opaque while grid
                   rows slide underneath. */
                position: 'sticky', top: 0, zIndex: 5,
                background: 'var(--bg-card)',
                paddingTop: '0.25rem',
                paddingBottom: '1.5rem'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <button onClick={prevMonth} style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.5rem', cursor: 'pointer', color: 'var(--text-primary)', display: 'flex' }}>
                        <ChevronLeft size={20} />
                    </button>
                    <h2 style={{ margin: 0, minWidth: '150px', textAlign: 'center' }}>
                        {currentDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                    </h2>
                    <button onClick={nextMonth} style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.5rem', cursor: 'pointer', color: 'var(--text-primary)', display: 'flex' }}>
                        <ChevronRight size={20} />
                    </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => openEventForm(null)}
                        style={{
                            display: 'flex', alignItems: 'center', gap: '0.3rem',
                            padding: '0.5rem 0.8rem', borderRadius: '0.5rem',
                            backgroundColor: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)',
                            border: 'none', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600
                        }}
                    >
                        <Plus size={15} /> Add Event
                    </button>
                    <div style={{ display: 'flex', gap: '2px', padding: '2px', borderRadius: '0.5rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)' }}>
                        {[['month', 'Month', CalendarIcon], ['week', 'Week', CalendarRange], ['list', 'List', List]].map(([key, label, Icon]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setView(key)}
                                title={`${label} view`}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: '0.3rem',
                                    padding: '0.4rem 0.6rem', borderRadius: '0.4rem', border: 'none',
                                    background: view === key ? 'var(--accent-color)' : 'transparent',
                                    color: view === key ? 'var(--on-accent, #fff)' : 'var(--text-secondary)',
                                    cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600
                                }}
                            >
                                <Icon size={14} /> {label}
                            </button>
                        ))}
                    </div>
                    {loading && <RefreshCw size={18} className="spin" style={{ color: 'var(--text-secondary)', marginRight: '0.5rem' }} />}
                    <button
                        onClick={googleStatus.connected ? openGoogleSync : handleConnectGoogle}
                        disabled={syncing}
                        style={{
                            display: 'flex', alignItems: 'center', gap: '0.5rem',
                            padding: '0.5rem 1rem', borderRadius: '0.5rem',
                            backgroundColor: 'var(--bg-secondary)',
                            border: `1px solid ${googleStatus.connected ? 'var(--success-color)' : 'var(--border-color)'}`,
                            color: 'var(--text-primary)', cursor: 'pointer'
                        }}
                        title={googleStatus.connected ? "Sync Google Calendar" : "Connect Google Calendar"}
                    >
                        <Cloud size={18} color={googleStatus.connected ? "var(--success-color)" : "currentColor"} />
                        {googleStatus.connected ? 'Sync' : 'Connect'} Google
                    </button>
                </div>
            </div>

            {view === 'week' ? (
                <WeekView
                    currentDate={currentDate}
                    getEventsForDate={getEventsForDate}
                    getEventColor={getEventColor}
                    onEdit={requestEdit}
                    onDelete={deleteEvent}
                    onMove={moveEventTo}
                    startHour={resetOffsetHours}
                />
            ) : view === 'list' ? (
                <ListView
                    currentDate={currentDate}
                    getEventsForDate={getEventsForDate}
                    getEventColor={getEventColor}
                    onEdit={requestEdit}
                    onDelete={deleteEvent}
                />
            ) : isCompactView ? (
                renderCompactMonthView()
            ) : (
                <>
                    {grid}
                    {detail}
                </>
            )}

            <EventFormModal
                key={importQueue && importQueue.length > 0
                    ? `import-${importQueue.length}-${importQueue[0]._import?.google_event_id || 'x'}`
                    : (editingEvent ? `edit-${editingEvent.id}` : `new-${formatDateStr(selectedDate)}`)}
                open={showEventForm}
                initialData={formInitialData}
                formKey={importQueue && importQueue.length > 0
                    ? `import-${importQueue.length}`
                    : (editingEvent ? String(editingEvent.id) : `new-${formatDateStr(selectedDate)}`)}
                onClose={handleCloseEventForm}
                onStopImport={handleStopImport}
                importRemaining={importQueue ? Math.max(0, importQueue.length - 1) : 0}
                onSubmit={handleSaveEvent}
                onSaveAll={handleSaveAll}
                tagColors={tagColors}
                onTagColorChange={handleTagColorChange}
            />
            {renderGoogleSyncModal()}

            {pendingScope && (
                <ScopeDialog
                    action={pendingScope.action}
                    event={pendingScope.event}
                    date={pendingScope.date}
                    onConfirm={pendingScope.onConfirm}
                    onCancel={() => setPendingScope(null)}
                />
            )}

            {undoState && (
                <div style={{
                    position: 'fixed', bottom: '1.5rem', left: '50%', transform: 'translateX(-50%)',
                    zIndex: 1300, display: 'flex', alignItems: 'center', gap: '0.75rem',
                    padding: '0.65rem 1rem', borderRadius: '0.75rem', background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)', boxShadow: '0 4px 16px rgba(0,0,0,0.25)'
                }}>
                    <span style={{ fontSize: '0.85rem' }}>Deleted “{undoState.event?.title}”</span>
                    <button
                        onClick={undoDelete}
                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.65rem', borderRadius: '0.5rem', border: '1px solid var(--accent-color)', background: 'transparent', color: 'var(--accent-color)', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600 }}
                    >
                        <Undo2 size={14} /> Undo
                    </button>
                </div>
            )}
        </div>
    );
};

export default Calendar;
