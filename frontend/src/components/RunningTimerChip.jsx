import { Pause, Timer } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
    formatTimerClock,
    readRunningTimerSnapshot,
    TIMER_CONTROLS_EVENT,
    TIMER_STATE_EVENT
} from '../utils/runningTimer.js';

const MOBILE_QUERY = '(max-width: 768px)';

const getIsMobile = () => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(MOBILE_QUERY).matches;
};

const RunningTimerChip = () => {
    // Desktop-only surface: phones keep the topbar for tabs and close only.
    const [isMobile, setIsMobile] = useState(getIsMobile);
    const [sessions, setSessions] = useState(() => (getIsMobile() ? [] : readRunningTimerSnapshot()));

    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const media = window.matchMedia(MOBILE_QUERY);
        const onChange = (event) => setIsMobile(event.matches);
        media.addEventListener('change', onChange);
        return () => media.removeEventListener('change', onChange);
    }, []);

    useEffect(() => {
        if (isMobile) {
            setSessions([]);
            return undefined;
        }

        const refresh = () => setSessions(readRunningTimerSnapshot());
        refresh();

        const interval = window.setInterval(refresh, 1000);
        const handleStorage = (event) => {
            if (
                event.key === null ||
                event.key === 'snowball_study_timer_active' ||
                event.key === 'snowball_study_timer_controls'
            ) {
                refresh();
            }
        };

        window.addEventListener(TIMER_STATE_EVENT, refresh);
        window.addEventListener(TIMER_CONTROLS_EVENT, refresh);
        window.addEventListener('storage', handleStorage);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener(TIMER_STATE_EVENT, refresh);
            window.removeEventListener(TIMER_CONTROLS_EVENT, refresh);
            window.removeEventListener('storage', handleStorage);
        };
    }, [isMobile]);

    if (isMobile || sessions.length === 0) return null;

    const primary = sessions[0];
    const extra = sessions.length - 1;

    return (
        <div
            className="running-timer-chip"
            title={`${primary.subject}${primary.paused ? ' (paused)' : ''} · ${formatTimerClock(primary.elapsedMs)}${
                primary.remainingMs !== null ? ` · ${formatTimerClock(primary.remainingMs)} left` : ''
            }`}
        >
            {primary.paused ? <Pause size={14} aria-hidden="true" /> : <Timer size={14} aria-hidden="true" />}
            <span className="running-timer-chip-subject">{primary.subject}</span>
            {extra > 0 && <span className="running-timer-chip-count">+{extra}</span>}
            <span className="running-timer-chip-clock">{formatTimerClock(primary.elapsedMs)}</span>
        </div>
    );
};

export default RunningTimerChip;
