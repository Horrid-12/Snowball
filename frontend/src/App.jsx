import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';

import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { AnimatePresence, motion } from 'framer-motion';
import {
    BarChart3,
    Bell,
    Calculator,
    CalendarDays,
    ChevronDown,
    ChevronUp,
    History as HistoryIcon,
    Plus,
    RefreshCcw,
    Settings as SettingsIcon,
    Users,
    Wifi,
    WifiOff,
    X
} from 'lucide-react';
import appPackage from '../package.json';
import AuthModal from './components/AuthModal.jsx';
import BottomNav from './components/BottomNav.jsx';
import { DoodleLayer, SnowballMark, ViewStickers } from './components/Doodles.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import LoadingFallback, { DashboardSkeleton, TaskBoardSkeleton } from './components/Skeletons.jsx';
import { API_URL, isTauriDesktop } from './config.js';
import { useAppContext } from './context/AppContext.jsx';
import { useOnline } from './context/OnlineContext.jsx';
import { db, queueMutation } from './db/db';
import { desktopUpdateService } from './services/DesktopUpdateService.js';
import {
    createInitialOnboardingState,
    shouldAutoOpenOnboarding,
    shouldOfferResume
} from './onboarding/OnboardingConfig.js';
import { resolveInitialProgress } from './onboarding/services/ProgressPersistence.js';
import { persistOnboardingState } from './onboarding/services/ConfigurationService.js';
import { discordPresenceService } from './services/DiscordPresenceService.js';
import { googleCalendarWatch } from './services/GoogleCalendarWatchService.js';
import { islandActivityService } from './services/IslandActivityService.js';
import { notificationService } from './services/NotificationService.js';
import { syncService } from './services/SyncService.js';
import {
    apiFetch,
    clearSession,
    hasPersistedSession,
    initAuthFromStorage,
    persistSession,
    setAuthToken,
    setUserData
} from './utils/apiClient.js';
import { getStoredCardPreferences, isCardEffectivelyVisible, saveCardPreferences } from './utils/dashboardCards.js';
import { applyMonetTheme, generateMonetPalette, loadDynamicStyle, saveDynamicStyle } from './utils/MonetEngine.js';
import { applyUserProfileLocally, clearUserLocalStorageCaches, preloadAllUserData } from './utils/preloadUserData.js';
import { calculateProductivityScore, filterTasksForDate, formatLocalDate, getTodayDateString } from './utils/productivityScore.js';
import {
    checkSpotifyStatus,
    getCachedSpotifyStatus,
    notifySpotifyStatusChanged,
    setCachedSpotifyStatus
} from './utils/spotifyStatus.js';
import { invalidateMonetTagPaletteCache } from './utils/tagColors.js';
import { dispatchBackHandlers } from './utils/backNavigation.js';
import { stripUrlParams } from './utils/urlParams.js';
import {
    applyThemeTokens,
    DEFAULT_CUSTOM_COLORS,
    getThemeOverridesFor,
    loadThemeIntensity,
    loadThemeOverrides,
    loadThemeStyle,
    normalizeThemeId,
    resolveThemeTokens,
    saveThemeIntensity,
    saveThemeOverrides,
    saveThemeStyle,
    withThemeGroupReset,
    withThemeOverride,
    withThemeReset
} from './utils/themeTokens.js';

// Lazy-loaded components (split by tab/modal to reduce initial bundle, preloaded during sign-in loading animation)
const loadTaskBoard = () => import('./components/TaskBoard.jsx');
const loadMediaHub = () => import('./components/MediaHub.jsx');
const loadHabitTracker = () => import('./components/HabitTracker.jsx');
const loadActivityHeatmap = () => import('./components/ActivityHeatmap.jsx');
const loadDeepWorkTimer = () => import('./components/DeepWorkTimer.jsx');
const loadNotes = () => import('./components/Notes.jsx');
const loadSettingsModal = () => import('./components/SettingsModal.jsx');
const loadHistoryVault = () => import('./components/HistoryVault.jsx');
const loadTaskComposerPanel = () => import('./components/TaskComposerPanel.jsx');
const loadFriendsPanel = () => import('./components/FriendsPanel.jsx');
const loadCalendar = () => import('./components/Calendar.jsx');
const loadCalendarSummaryCard = () => import('./components/CalendarSummaryCard.jsx');
const loadCalculator = () => import('./components/calculator/CalculatorShell.jsx');
const loadOnboarding = () => import('./onboarding/OnboardingController.jsx');

const LAZY_CHUNK_LOADERS = [
    loadTaskBoard,
    loadMediaHub,
    loadHabitTracker,
    loadActivityHeatmap,
    loadDeepWorkTimer,
    loadNotes,
    loadSettingsModal,
    loadHistoryVault,
    loadTaskComposerPanel,
    loadFriendsPanel,
    loadCalendar,
    loadCalendarSummaryCard,
    loadCalculator,
    loadOnboarding
];

const TaskBoard = React.lazy(loadTaskBoard);
const MediaHub = React.lazy(loadMediaHub);
const HabitTracker = React.lazy(loadHabitTracker);
const ActivityHeatmap = React.lazy(loadActivityHeatmap);
const DeepWorkTimer = React.lazy(loadDeepWorkTimer);
const Notes = React.lazy(loadNotes);
const SettingsModal = React.lazy(loadSettingsModal);
const HistoryVault = React.lazy(loadHistoryVault);
const TaskComposerPanel = React.lazy(loadTaskComposerPanel);
const FriendsPanel = React.lazy(loadFriendsPanel);
const Calendar = React.lazy(loadCalendar);
const CalendarSummaryCard = React.lazy(loadCalendarSummaryCard);
const CalculatorShell = React.lazy(loadCalculator);
const OnboardingController = React.lazy(loadOnboarding);

const DynamicColorPlugin = registerPlugin('DynamicColor');

const GITHUB_LATEST_RELEASE_URL = 'https://api.github.com/repos/Horrid-12/Snowball/releases/latest';

const normalizeVersion = (value = '') =>
    String(value || '')
        .trim()
        .replace(/^v/i, '');

const compareVersions = (left = '', right = '') => {
    const leftParts = normalizeVersion(left)
        .split('.')
        .map((part) => Number.parseInt(part, 10) || 0);
    const rightParts = normalizeVersion(right)
        .split('.')
        .map((part) => Number.parseInt(part, 10) || 0);
    const length = Math.max(leftParts.length, rightParts.length);
    for (let index = 0; index < length; index += 1) {
        const delta = (leftParts[index] || 0) - (rightParts[index] || 0);
        if (delta !== 0) return delta;
    }
    return 0;
};

const fetchLatestRelease = async () => {
    const response = await fetch(GITHUB_LATEST_RELEASE_URL);
    if (!response.ok) throw new Error(`GitHub release check failed (${response.status})`);
    return response.json();
};

const hardRefreshWebApp = async () => {
    if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.update().catch(() => null)));
    }
    window.location.reload();
};

const NAV_OVERLAY_ROUTES = new Set(['settings', 'history', 'calendar', 'calculator', 'composer', 'friends-panel']);
const NAV_TAB_ROUTES = new Set(['timer', 'habits', 'heatmap', 'friends']);
const NAV_ROUTES = new Set(['dashboard', ...NAV_OVERLAY_ROUTES, ...NAV_TAB_ROUTES]);

const readRouteFromLocation = () => {
    const view = new URLSearchParams(window.location.search).get('view');
    return view && NAV_ROUTES.has(view) ? view : 'dashboard';
};

const buildRouteUrl = (routeKey) => {
    const params = new URLSearchParams(window.location.search);
    if (routeKey === 'dashboard') params.delete('view');
    else params.set('view', routeKey);
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
};

// import { Analytics } from '@vercel/analytics/react';

function App() {
    const isOnline = useOnline();
    const {
        globalHabits,
        habitsLoading,
        fetchHabits,
        fetchStats,
        todayProductivity,
        setTodayProductivity,
        triggerHeatmapRefresh
    } = useAppContext();
    const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    const [user, setUser] = useState(null);
    const userRef = useRef(user);
    userRef.current = user;
    const [token, setToken] = useState(() => hasPersistedSession());
    const [authRestoreNonce, setAuthRestoreNonce] = useState(0);

    // biome-ignore lint/correctness/useExhaustiveDependencies: OAuth landing runs per token change; setters/handlers referenced are stable or defined later in this component
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const callback = params.get('auth');
        const code = params.get('auth_code');
        if (callback === 'success' && code) {
            params.delete('auth_code');
            const query = params.toString();
            window.history.replaceState(
                window.history.state,
                '',
                `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
            );
            apiFetch('/api/auth/providers/exchange', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code })
            })
                .then(async (response) => {
                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload.token) throw new Error(payload.error || 'Sign-in code expired');
                    setAuthToken(payload.token);
                    persistSession();
                    // Seed this session with the exchanging user so a stale
                    // cached profile from a previous account cannot win the
                    // race in the auth check below.
                    if (payload.user?.id) {
                        setUser(payload.user);
                        setUserData(payload.user);
                    }
                    console.info('[onboarding] OAuth exchange:', {
                        isNewUser: payload.isNewUser,
                        hasOnboarding: Boolean(payload.user?.appearance_settings?.onboarding),
                        createdAt: payload.user?.created_at || null
                    });
                    // Decide setup synchronously here instead of relying on
                    // effect ordering after the auth check loads the user.
                    // Older exchange responses carry no user object; fetch
                    // /me now (token already stored) so this path does not
                    // depend on backend shape or later effect runs.
                    let exchangeUser = payload.user?.id ? payload.user : null;
                    if (!exchangeUser) {
                        try {
                            const meResponse = await apiFetch('/api/auth/me');
                            if (meResponse.ok) {
                                const mePayload = await meResponse.json().catch(() => null);
                                if (mePayload?.id) exchangeUser = mePayload;
                            }
                        } catch {}
                    }
                    if (exchangeUser?.id) {
                        setUser(exchangeUser);
                        setUserData(exchangeUser);
                    }
                    // Fresh-signup detection, belt and braces: backend flag,
                    // or a created_at within the last day on either user
                    // shape. A missing backend field (older backend) counts
                    // as fresh; seeding below still only happens when the
                    // user has no onboarding object anywhere.
                    const isRecentTimestamp = (timestamp) => {
                        const parsed = Date.parse(timestamp || '');
                        return (
                            Number.isFinite(parsed) &&
                            Date.now() - parsed >= 0 &&
                            Date.now() - parsed < 24 * 60 * 60 * 1000
                        );
                    };
                    const oauthLooksNew =
                        payload.isNewUser !== false ||
                        isRecentTimestamp(exchangeUser?.created_at) ||
                        isRecentTimestamp(payload.user?.created_at);
                    try {
                        if (oauthLooksNew) {
                            sessionStorage.setItem('snowball_oauth_just_signed_up', '1');
                        } else {
                            sessionStorage.removeItem('snowball_oauth_just_signed_up');
                        }
                    } catch {}
                    console.info('[onboarding] OAuth exchange user:', {
                        isNewUser: payload.isNewUser,
                        oauthLooksNew,
                        userId: exchangeUser?.id || null,
                        createdAt: exchangeUser?.created_at || payload.user?.created_at || null,
                        hasOnboarding: Boolean(exchangeUser?.appearance_settings?.onboarding)
                    });
                    if (oauthLooksNew && exchangeUser?.id) {
                        const progress = resolveInitialProgress(exchangeUser);
                        console.info('[onboarding] OAuth setup decision:', {
                            progressStatus: progress?.status || null,
                            required: progress?.required || false
                        });
                        if (shouldAutoOpenOnboarding(progress)) {
                            autoOpenedOnboardingRef.current = true;
                            setShowOnboarding(true);
                        } else if (!progress) {
                            const onboarding = createInitialOnboardingState();
                            const appearanceBase =
                                exchangeUser.appearance_settings &&
                                typeof exchangeUser.appearance_settings === 'object' &&
                                !Array.isArray(exchangeUser.appearance_settings)
                                    ? exchangeUser.appearance_settings
                                    : {};
                            const seededUser = {
                                ...exchangeUser,
                                appearance_settings: { ...appearanceBase, onboarding }
                            };
                            setUser(seededUser);
                            setUserData(seededUser);
                            const seedResult = await persistOnboardingState({
                                user: seededUser,
                                state: onboarding,
                                appearanceBase,
                                onUpdateUser: handleUpdateUser
                            });
                            console.info('[onboarding] OAuth client seed:', {
                                ok: Boolean(seedResult?.ok),
                                error: seedResult?.error || null
                            });
                            autoOpenedOnboardingRef.current = false;
                            setShowOnboarding(true);
                        }
                    }
                    setToken(true);
                    const currentParams = new URLSearchParams(window.location.search);
                    currentParams.delete('auth');
                    const currentQuery = currentParams.toString();
                    window.history.replaceState(
                        window.history.state,
                        '',
                        `${window.location.pathname}${currentQuery ? `?${currentQuery}` : ''}${window.location.hash}`
                    );
                    // Let the session-restore effect run now that the fresh
                    // token/cookie is stored and the callback params are gone.
                    setAuthRestoreNonce((value) => value + 1);
                })
                .catch((error) => {
                    console.error('Provider sign-in could not be completed:', error.message);
                    setCheckingAuth(false);
                    params.set('auth', 'error');
                    window.history.replaceState(
                        window.history.state,
                        '',
                        `${window.location.pathname}?${params.toString()}${window.location.hash}`
                    );
                    window.dispatchEvent(
                        new CustomEvent('snowball-auth-callback-failed', {
                            detail: 'Provider sign-in failed. Please try again.'
                        })
                    );
                });
        } else if (
            ['linked', 'conflict', 'email_conflict', 'cancelled', 'invalid_state', 'error'].includes(callback) &&
            token
        ) {
            const messages = {
                linked: 'Provider linked successfully.',
                conflict: 'This provider is already linked to another Snowball account.',
                email_conflict: 'That email belongs to a different Snowball account. No accounts were merged.',
                cancelled: 'Provider authentication was cancelled.',
                invalid_state: 'This provider link expired or was already used. Please try again.',
                error: 'Provider linking failed. Please try again.'
            };
            try {
                sessionStorage.setItem('snowball_auth_callback_result', messages[callback]);
            } catch {}
            let returningToOnboarding = false;
            try {
                returningToOnboarding = sessionStorage.getItem('snowball_return_to_onboarding') === '1';
                sessionStorage.removeItem('snowball_return_to_onboarding');
            } catch {
                /* storage unavailable */
            }
            if (returningToOnboarding) setShowOnboarding(true);
            else setShowSettings(true);
        }
        if (params.has('auth') && callback !== 'success' && token) {
            params.delete('auth');
            const query = params.toString();
            window.history.replaceState(
                window.history.state,
                '',
                `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
            );
        }
    }, [token]);

    const [theme, setTheme] = useState(() => {
        const stored = localStorage.getItem('snowball_theme');
        if (stored) return normalizeThemeId(stored);
        if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
            return 'dynamic';
        }
        return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'riff';
    });
    const [followSystem, setFollowSystem] = useState(() => {
        try {
            return localStorage.getItem('snowball_follow_system') === 'true';
        } catch {
            return false;
        }
    });

    const [customColors, setCustomColors] = useState(() => {
        try {
            const saved = localStorage.getItem('snowball_custom_colors');
            return saved
                ? {
                      ...DEFAULT_CUSTOM_COLORS,
                      ...JSON.parse(saved)
                  }
                : DEFAULT_CUSTOM_COLORS;
        } catch (_e) {
            return DEFAULT_CUSTOM_COLORS;
        }
    });

    // Visual style is independent of the color palette (Classic vs Riff).
    // Kept in its own key so switching palettes never changes structure.
    const [themeStyle, setThemeStyle] = useState(() => loadThemeStyle());

    // Visual intensity only controls structure (border weight, shadow offset,
    // spacing, decoration opacity). It never carries color values, so it can
    // never overwrite a palette or a user's HEX overrides.
    const [visualIntensity, setVisualIntensity] = useState(() => loadThemeIntensity());

    // Android 13 dynamic color style. Stored separately from the wallpaper seed
    // so changing the style never changes the extracted accent.
    const [dynamicStyle, setDynamicStyle] = useState(() => loadDynamicStyle());

    // Per-component color overrides, bucketed by theme so switching themes never
    // destroys a user's custom palette (see utils/themeTokens.js).
    const [themeOverrides, setThemeOverrides] = useState(() => loadThemeOverrides());
    const [activeThemePreset, setActiveThemePreset] = useState(() => {
        try {
            return localStorage.getItem('snowball_theme_preset') || '';
        } catch {
            return '';
        }
    });

    // showSidebar is viewport-derived, not a user preference: nothing in the UI toggles
    // it (the SettingsModal props are unused leftovers), and it owns the desktop-only
    // right column holding Notes + HabitTracker. It must therefore be computed from the
    // current width rather than read back from storage — storage holds the residue of
    // whichever viewport last ran the app, and a narrow session leaves it false with no
    // resize ever firing to correct it, which hides Habits and collapses the grid to a
    // single stretched column on desktop.
    const [showSidebar, setShowSidebar] = useState(() => window.innerWidth > 768);

    const [dashboardCards, setDashboardCards] = useState(() => getStoredCardPreferences());
    const [spotifyConnected, setSpotifyConnected] = useState(() => getCachedSpotifyStatus());

    const initialRouteRef = useRef(readRouteFromLocation());
    const initialRoute = initialRouteRef.current;
    const lastRouteRef = useRef(initialRoute);
    const routeHistoryReadyRef = useRef(false);
    const [showSettings, setShowSettings] = useState(initialRoute === 'settings');
    const [showOnboarding, setShowOnboarding] = useState(false);
    const [resumeDismissed, setResumeDismissed] = useState(false);
    const autoOpenedOnboardingRef = useRef(false);
    const [showHistory, setShowHistory] = useState(initialRoute === 'history');
    const [showCalendar, setShowCalendar] = useState(initialRoute === 'calendar');
    const [showCalculator, setShowCalculator] = useState(initialRoute === 'calculator');
    const [showTaskComposer, setShowTaskComposer] = useState(initialRoute === 'composer');
    const [showFriends, setShowFriends] = useState(initialRoute === 'friends-panel');

    const [activeTab, setActiveTab] = useState(() => (NAV_TAB_ROUTES.has(initialRoute) ? initialRoute : 'dashboard')); // For mobile 📱
    const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
    const [isWindowMaximized, setIsWindowMaximized] = useState(false);
    const [isNotesEditorOpen, setIsNotesEditorOpen] = useState(false);
    const [activePresenceNoteTitle, setActivePresenceNoteTitle] = useState('Notes');
    const [isTasksExpanded, setIsTasksExpanded] = useState(() => {
        const stored = localStorage.getItem('snowball_tasks_expanded');
        return stored !== null ? JSON.parse(stored) : true;
    });

    const [zoomLevel, setZoomLevel] = useState(() => {
        const stored = localStorage.getItem('snowball_zoom_level');
        return stored ? parseFloat(stored) : 1.0;
    });

    useEffect(() => {
        localStorage.setItem('snowball_zoom_level', zoomLevel.toString());
        if (!isTauriDesktop) return undefined;
        let cancelled = false;
        import('@tauri-apps/api/webview')
            .then(({ getCurrentWebview }) => {
                if (!cancelled) return getCurrentWebview().setZoom(zoomLevel);
                return undefined;
            })
            .catch((err) => {
                console.warn('Failed to apply native window zoom', err);
            });
        return () => {
            cancelled = true;
        };
    }, [zoomLevel]);

    useEffect(() => {
        localStorage.setItem('snowball_tasks_expanded', JSON.stringify(isTasksExpanded));
    }, [isTasksExpanded]);

    useEffect(() => {
        if (!isTauriDesktop || isNativeAndroid) {
            return undefined;
        }

        let disposeWatcher = null;

        const setupWatcher = async () => {
            disposeWatcher = await discordPresenceService.watchWindowState((maximized) => {
                setIsWindowMaximized(maximized);
            });
        };

        setupWatcher().catch((error) => {
            console.warn('Failed to initialize Discord Rich Presence window watcher', error);
        });

        return () => {
            if (disposeWatcher) {
                disposeWatcher();
            }
            void discordPresenceService.clear();
        };
    }, [isNativeAndroid]);

    const [tasks, setTasks] = useState([]);
    const [tasksLoading, setTasksLoading] = useState(true);
    const [tasksError, setTasksError] = useState(null);
    // Always start in the checking state: startup probes /api/auth/me so a
    // valid HttpOnly cookie restores the session even without the local flag.
    const [checkingAuth, setCheckingAuth] = useState(true);
    const [preloadingData, setPreloadingData] = useState(false);
    const preloadingRef = useRef(false);
    const [profileSyncStatus, setProfileSyncStatus] = useState('unknown');
    const [profileSyncMessage, setProfileSyncMessage] = useState('');
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [pullDistance, setPullDistance] = useState(0);
    const [gcalAlerts, setGcalAlerts] = useState([]);
    const [gcalUnimported, setGcalUnimported] = useState(null);
    const [systemAccentColor, setSystemAccentColor] = useState(null);
    const [updatePrompt, setUpdatePrompt] = useState({
        available: false,
        platform: '',
        currentVersion: '',
        nextVersion: '',
        url: '',
        checking: false,
        installing: false,
        error: ''
    });

    const isTaskIncomplete = (task) => {
        const allocated = Number(task?.tasksAllocated ?? task?.tasks_allocated ?? 1);
        const completed = Number(task?.tasksCompleted ?? task?.tasks_completed ?? 0);

        if (typeof task?.isCompleted === 'boolean') {
            return !task.isCompleted;
        }

        if (typeof task?.is_completed === 'boolean') {
            return !task.is_completed;
        }

        return completed < Math.max(allocated, 1);
    };

    const todaysTasks = useMemo(() => filterTasksForDate(tasks), [tasks]);
    const productivityScoreData = useMemo(() => calculateProductivityScore(tasks, globalHabits), [tasks, globalHabits]);
    const {
        displayScore = 0,
        totals: productivityTotals = { tasksAllocated: 0, tasksCompleted: 0, hoursAllocated: 0, hoursTaken: 0 },
        bonusAdjustment = 0,
        overduePenalty = 0
    } = productivityScoreData || {};
    const isProductivityLoading =
        tasksLoading || (checkingAuth && tasks.length === 0) || (habitsLoading && (!tasks || tasks.length === 0));
    // A finalized day keeps its locked-in score as a floor: clearing tasks can
    // no longer drop it to zero, and work added later that day can raise it.
    const finalizedTodayScore =
        todayProductivity?.isFinal && todayProductivity?.date === getTodayDateString()
            ? Number(todayProductivity.score) || 0
            : 0;
    const effectiveDisplayScore = Math.max(displayScore, finalizedTodayScore);
    const remainingTasks = useMemo(() => tasks.filter(isTaskIncomplete).length, [tasks, isTaskIncomplete]);
    const todaysRemainingTasks = useMemo(
        () => todaysTasks.filter(isTaskIncomplete).length,
        [todaysTasks, isTaskIncomplete]
    );

    useEffect(() => {
        const handleNotesVisibility = (event) => {
            setIsNotesEditorOpen(Boolean(event.detail?.open));
            setActivePresenceNoteTitle(String(event.detail?.title || 'Notes').trim() || 'Notes');
        };

        window.addEventListener('snowball-notes-editor-visibility', handleNotesVisibility);
        return () => {
            window.removeEventListener('snowball-notes-editor-visibility', handleNotesVisibility);
        };
    }, []);

    useEffect(() => {
        let details = `${remainingTasks} task${remainingTasks === 1 ? '' : 's'} remaining`;
        let state = `Today ${todaysRemainingTasks} left • Score ${(effectiveDisplayScore ?? 0).toFixed(1)}`;

        if (isNotesEditorOpen) {
            details = 'Writing in Notes';
            state = activePresenceNoteTitle;
        }

        if (isTauriDesktop && !isNativeAndroid) {
            discordPresenceService
                .update({
                    details,
                    state
                })
                .catch((error) => {
                    console.warn('Failed to update Discord Rich Presence', error);
                });
        }

        if (!user?.id || !token || !isOnline) {
            return undefined;
        }

        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            apiFetch('/api/friends/presence', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    details,
                    state,
                    activityType: 'Snowball',
                    remainingTasks,
                    todayRemainingTasks: todaysRemainingTasks,
                    score: effectiveDisplayScore
                })
            }).catch((error) => {
                if (error.name !== 'AbortError') {
                    console.warn('Failed to update Snowball friend presence', error);
                }
            });
        }, 800);

        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [
        activePresenceNoteTitle,
        effectiveDisplayScore,
        globalHabits,
        isNativeAndroid,
        isNotesEditorOpen,
        isOnline,
        isWindowMaximized,
        remainingTasks,
        tasks,
        todaysRemainingTasks,
        token,
        user?.id
    ]);

    // Initial Auth Load — skip local cache on fresh login to avoid stale data flash
    const isNewLoginRef = useRef(false);
    useEffect(() => {
        if (!token) {
            setTasksLoading(false);
            isNewLoginRef.current = false;
            return;
        }

        if (isNewLoginRef.current) {
            isNewLoginRef.current = false;
            return;
        }

        const loadLocalTasks = async () => {
            try {
                const localTasks = await db.tasks.toArray();
                if (localTasks.length > 0) {
                    setTasks(localTasks);
                }
            } finally {
                setTasksLoading(false);
            }
        };
        loadLocalTasks();
    }, [token]);

    // The native accent is a SEED, not a final accent. The theme effect below
    // feeds it through the selected Material You scheme so components receive
    // the full role palette instead of one global accent color.
    // F11 Fullscreen Toggle
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'F11') {
                e.preventDefault(); // Stop any default Windows/Browser behavior

                if (!document.fullscreenElement) {
                    document.documentElement.requestFullscreen().catch((err) => {
                        console.error(`Error attempting to enable fullscreen: ${err.message}`);
                    });
                } else {
                    document.exitFullscreen();
                }
            }

            // Zoom handling (Ctrl/Cmd + +, Ctrl/Cmd + -, Ctrl/Cmd + 0)
            if ((e.ctrlKey || e.metaKey) && isTauriDesktop) {
                if (e.key === '=' || e.key === '+') {
                    e.preventDefault();
                    setZoomLevel((prev) => Math.min(prev + 0.1, 2.0));
                } else if (e.key === '-') {
                    e.preventDefault();
                    setZoomLevel((prev) => Math.max(prev - 0.1, 0.5));
                } else if (e.key === '0') {
                    e.preventDefault();
                    setZoomLevel(1.0);
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);

        // Cleanup listener when component unmounts
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // Escape closes the calendar (matches Settings/History/TaskComposer)
    useEffect(() => {
        if (!showCalendar) return;
        const handleEscape = (e) => {
            if (e.key === 'Escape') setShowCalendar(false);
        };
        window.addEventListener('keydown', handleEscape);
        return () => window.removeEventListener('keydown', handleEscape);
    }, [showCalendar]);

    // Scroll wheel zoom handling for Tauri
    useEffect(() => {
        if (!isTauriDesktop) return;

        const handleWheel = (e) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                // Sub-pixel scaling for buttery smooth trackpad pinch detection
                const zoomFactor = -e.deltaY * 0.005;
                setZoomLevel((prev) => {
                    const newZoom = prev + zoomFactor;
                    return Math.max(0.5, Math.min(newZoom, 2.0));
                });
            }
        };

        window.addEventListener('wheel', handleWheel, { passive: false });
        return () => window.removeEventListener('wheel', handleWheel);
    }, []);

    // Fetch Native System Color
    useEffect(() => {
        const fetchSystemColor = async () => {
            try {
                const { value } = await DynamicColorPlugin.getAccentColor();
                if (value) {
                    setSystemAccentColor(value);
                    console.log('Got native Material You seed:', value);
                }
            } catch (_e) {
                console.log('No native dynamic color available.');
            }
        };
        fetchSystemColor();

        // Also fetch whenever the app returns to the foreground
        let appStateListener;
        let appStateCancelled = false;
        if (Capacitor.isNativePlatform()) {
            CapacitorApp.addListener('appStateChange', ({ isActive }) => {
                if (isActive) {
                    fetchSystemColor();
                }
            }).then((listener) => {
                if (appStateCancelled) {
                    listener.remove();
                    return;
                }
                appStateListener = listener;
            });
        }

        return () => {
            appStateCancelled = true;
            if (appStateListener) {
                appStateListener.remove();
            }
        };
    }, []);

    // Notification tap: open the Deep Work Timer screen.
    useEffect(() => {
        let listener;
        let cancelled = false;
        islandActivityService
            .onOpen(() => {
                if (!cancelled) setActiveTab('timer');
            })
            .then((handle) => {
                if (cancelled) handle.remove();
                else listener = handle;
            })
            .catch(() => {});
        return () => {
            cancelled = true;
            if (listener) listener.remove();
        };
    }, []);

    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
    const isDarkMode = theme === 'dynamic' ? prefersDark : theme === 'dark' || theme === 'shack';
    const seedAccent = theme === 'custom' ? customColors.accent : systemAccentColor || user?.profile_color || '#0c51de';
    const dynamicPalette = useMemo(
        () => (theme === 'dynamic' ? generateMonetPalette(seedAccent, isDarkMode, dynamicStyle) : null),
        [theme, seedAccent, isDarkMode, dynamicStyle]
    );

    // Theme effect — resolves the full token map (base theme + per-component
    // overrides) and pushes it onto the root as CSS custom properties.
    useEffect(() => {
        try {
            // Invalidate cached monet tag palette so tags pick up the new seed
            invalidateMonetTagPaletteCache();

            // Palette, visual style, and intensity are orthogonal:
            // theme-<palette> sets colors, style-<classic|riff> sets the
            // structural language, intensity-<soft|balanced|bold> sets how
            // loud that language is.
            const bodyClass = [
                theme ? `theme-${theme}` : '',
                themeStyle ? `style-${themeStyle}` : '',
                visualIntensity ? `intensity-${visualIntensity}` : ''
            ]
                .filter(Boolean)
                .join(' ');
            document.body.className = bodyClass;
            document.documentElement.className = bodyClass;
            localStorage.setItem('snowball_theme', theme);
            saveThemeStyle(themeStyle);
            saveThemeIntensity(visualIntensity);
            saveDynamicStyle(dynamicStyle);

            if (theme === 'dynamic' && dynamicPalette) {
                applyMonetTheme(dynamicPalette);
            }

            const tokens = resolveThemeTokens(theme, {
                customColors,
                overrides: getThemeOverridesFor(themeOverrides, theme),
                monetPalette: dynamicPalette
            });

            applyThemeTokens(tokens, theme);
            localStorage.setItem('snowball_accent_color', tokens.accent);

            if (Capacitor.isNativePlatform()) {
                const bgHex = String(tokens?.bg || '').trim();
                let darkBg = isDarkMode;
                if (/^#[0-9a-fA-F]{6}$/.test(bgHex)) {
                    const r = parseInt(bgHex.slice(1, 3), 16) / 255;
                    const g = parseInt(bgHex.slice(3, 5), 16) / 255;
                    const b = parseInt(bgHex.slice(5, 7), 16) / 255;
                    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    darkBg = lum < 0.5;
                }
                Capacitor.Plugins?.SystemBars?.setStyle?.({
                    style: darkBg ? 'DARK' : 'LIGHT'
                }).catch?.(() => {});
            }

            // Keep the legacy custom-theme payload in sync for backups.
            if (theme === 'custom') {
                localStorage.setItem('snowball_custom_colors', JSON.stringify(customColors));
            }

            window.dispatchEvent(new Event('snowball-tag-colors-changed'));
        } catch (error) {
            console.error('Critical theme error caught:', error);
            // Fallback to basic CSS if possible
        }
    }, [theme, themeStyle, visualIntensity, customColors, dynamicPalette, dynamicStyle, user, themeOverrides]);

    // Persist per-component overrides whenever they change.
    useEffect(() => {
        saveThemeOverrides(themeOverrides);
    }, [themeOverrides]);

    // "Follow system appearance" swaps only the palette. Structure, intensity,
    // overrides, and custom colours are left untouched.
    useEffect(() => {
        try {
            localStorage.setItem('snowball_follow_system', followSystem ? 'true' : 'false');
        } catch {
            /* storage unavailable */
        }
        if (!followSystem || typeof window.matchMedia !== 'function') return undefined;

        const query = window.matchMedia('(prefers-color-scheme: dark)');
        const apply = () => setTheme(query.matches ? 'dark' : 'riff');
        apply();
        query.addEventListener?.('change', apply);
        return () => query.removeEventListener?.('change', apply);
    }, [followSystem]);

    // Sync dashboard card preferences from authenticated user
    useEffect(() => {
        if (user?.appearance_settings?.dashboard_cards) {
            setDashboardCards((prev) => ({
                ...prev,
                ...user.appearance_settings.dashboard_cards
            }));
        }
    }, [user?.appearance_settings?.dashboard_cards]);

    // Listen for cross-component dashboard card changes and Spotify status events
    useEffect(() => {
        const handleCardsChanged = (e) => {
            if (e.detail && typeof e.detail === 'object') {
                setDashboardCards(e.detail);
            }
        };
        const handleSpotifyStatusChanged = (e) => {
            if (typeof e.detail?.connected === 'boolean') {
                setSpotifyConnected(e.detail.connected);
            }
        };
        window.addEventListener('snowball-dashboard-cards-changed', handleCardsChanged);
        window.addEventListener('snowball-spotify-status-changed', handleSpotifyStatusChanged);
        return () => {
            window.removeEventListener('snowball-dashboard-cards-changed', handleCardsChanged);
            window.removeEventListener('snowball-spotify-status-changed', handleSpotifyStatusChanged);
        };
    }, []);

    // Check Spotify OAuth redirect params on mount and verify live status with backend
    useEffect(() => {
        if (typeof window !== 'undefined') {
            const params = new URLSearchParams(window.location.search);
            const spotifyStatusParam = params.get('spotify');
            if (spotifyStatusParam === 'connected') {
                setCachedSpotifyStatus(true);
                setSpotifyConnected(true);
                notifySpotifyStatusChanged(true);
                window.history.replaceState(
                    window.history.state,
                    document.title,
                    stripUrlParams(['spotify'])
                );
                // Return to onboarding so the Integrations phase can show the
                // connected state instead of landing on the dashboard.
                try {
                    if (sessionStorage.getItem('snowball_return_to_onboarding') === '1') {
                        sessionStorage.removeItem('snowball_return_to_onboarding');
                        setShowOnboarding(true);
                    }
                } catch {}
            } else if (spotifyStatusParam === 'error') {
                window.history.replaceState(
                    window.history.state,
                    document.title,
                    stripUrlParams(['spotify'])
                );
                try {
                    sessionStorage.removeItem('snowball_return_to_onboarding');
                } catch {}
            }
        }
        checkSpotifyStatus().then((result) => {
            if (result && !result.isTemporary) {
                setSpotifyConnected(result.connected);
            }
        });
    }, []);

    useEffect(() => {
        let lastMobile = window.innerWidth <= 768;

        const handleResize = () => {
            const mobile = window.innerWidth <= 768;
            setIsMobile(mobile);
            if (mobile !== lastMobile) {
                if (mobile) {
                    setShowSidebar(false);
                    setShowTaskComposer(false);
                } else {
                    setShowSidebar(true);
                }
                lastMobile = mobile;
            }
        };

        // Mount is handled by the useState initializer above; this only has to
        // cover live transitions across the breakpoint.
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Reset recurring task counters when the logical day changes. Lives at component
    // scope because the notification heartbeat effect also calls it - it used to be
    // declared inside the auth effect, so `heartbeat` threw ReferenceError.

    const isDifferentWeek = (dateStr1, dateStr2) => {
        const d1 = new Date(dateStr1);
        const d2 = new Date(dateStr2);
        d1.setHours(0, 0, 0, 0);
        d2.setHours(0, 0, 0, 0);
        const day1 = d1.getDay() || 7;
        d1.setDate(d1.getDate() - day1 + 1);
        const day2 = d2.getDay() || 7;
        d2.setDate(d2.getDate() - day2 + 1);
        return d1.getTime() !== d2.getTime();
    };

    const checkAndResetTasks = useCallback(async (userOffset) => {
        const now = new Date();
        const shifted = new Date(now.getTime() - userOffset * 60 * 60 * 1000);
        const logicalToday = formatLocalDate(shifted);
        const lastReset = localStorage.getItem('snowball_tasks_last_reset');

        if (lastReset && lastReset !== logicalToday) {
            console.log(`🌙 (Tasks) Day changed. Resetting recurring tasks locally...`);
            const allTasks = await db.tasks.toArray();
            const resetTasks = allTasks.map((t) => {
                const taskDateStr = (t.date || lastReset || logicalToday).split(' ')[0];
                const diffDays = Math.floor((new Date(logicalToday) - new Date(taskDateStr)) / (1000 * 60 * 60 * 24));

                let shouldReset = false;
                if (t.recurring === 'daily' && diffDays >= 1) shouldReset = true;
                else if (t.recurring === 'weekly' && isDifferentWeek(logicalToday, taskDateStr)) shouldReset = true;
                else if (t.recurring === 'monthly') {
                    const tDate = new Date(taskDateStr);
                    const todayDate = new Date(logicalToday);
                    if (todayDate.getMonth() !== tDate.getMonth() || todayDate.getFullYear() !== tDate.getFullYear()) {
                        shouldReset = true;
                    }
                } else if (t.recurring?.startsWith('custom:')) {
                    const n = parseInt(t.recurring.split(':')[1], 10) || 1;
                    if (diffDays >= n) shouldReset = true;
                }

                if (shouldReset) {
                    return {
                        ...t,
                        tasksCompleted: 0,
                        date: logicalToday + (t.date?.includes(' ') ? ` ${t.date.split(' ')[1]}` : '')
                    };
                }
                return t;
            });
            await db.tasks.bulkPut(resetTasks);
            setTasks(resetTasks);
            localStorage.setItem('snowball_tasks_last_reset', logicalToday);
        } else if (!lastReset) {
            localStorage.setItem('snowball_tasks_last_reset', logicalToday);
        }
    }, []);

    const runPreload = useCallback(
        async (authUser) => {
            preloadingRef.current = true;
            setPreloadingData(true);
            setTasksLoading(true);
            try {
                await preloadAllUserData({
                    authUser,
                    fetchHabits,
                    fetchStats,
                    onTasksLoaded: (loadedTasks) => {
                        setTasks(loadedTasks);
                        setTasksError(null);
                    },
                    onTasksError: setTasksError,
                    onSpotifyStatusLoaded: setSpotifyConnected,
                    checkAndResetTasks,
                    chunkLoaders: LAZY_CHUNK_LOADERS
                });
            } finally {
                preloadingRef.current = false;
                setTasksLoading(false);
                setPreloadingData(false);
                setCheckingAuth(false);
            }
        },
        [fetchHabits, fetchStats, checkAndResetTasks]
    );

    // Restore the session on app start. Always probes /api/auth/me (HttpOnly
    // cookie in browsers, persisted Bearer token in native builds) instead of
    // trusting the localStorage flag, so a valid cookie restores the session
    // even when local storage / IndexedDB were cleared. Re-runs after an OAuth
    // exchange via authRestoreNonce.
    // biome-ignore lint/correctness/useExhaustiveDependencies: startup/oauth restore only; handler deps are stable
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get('auth') === 'success' && params.get('auth_code')) {
            // The OAuth exchange effect owns bootstrap for this page load.
            return undefined;
        }

        let cancelled = false;
        const controller = new AbortController();
        const requestTimeout = setTimeout(() => controller.abort(), 20000);

        const doAuth = async () => {
            await initAuthFromStorage();

            let hadCachedProfile = false;
            // Proactively restore cached user profile so UI renders instantly
            try {
                const cachedProfile = await db.profile.get('me');
                if (cachedProfile && !userRef.current) {
                    hadCachedProfile = true;
                    setUser(cachedProfile);
                    setUserData(cachedProfile);
                    setCheckingAuth(false);
                }
            } catch {
                /* noop */
            }

            try {
                const res = await apiFetch('/api/auth/me', { signal: controller.signal });
                if (cancelled) return;
                if (res.status === 401 || res.status === 403) {
                    // No valid cookie or Bearer token. Clear local leftovers
                    // silently; there is nothing left to revoke server-side.
                    clearSession();
                    clearUserLocalStorageCaches();
                    await db.profile.delete('me').catch(() => {});
                    setToken(false);
                    setUser(null);
                    return;
                }
                if (!res.ok) {
                    const payload = await res.json().catch(() => null);
                    throw new Error(
                        payload?.error?.message ||
                            payload?.error ||
                            payload?.message ||
                            `Session check failed (${res.status})`
                    );
                }
                const data = await res.json();
                if (cancelled) return;
                if (data?.id) {
                    setToken(true);
                    persistSession();
                    const shouldPreloadDuringLoader = !hadCachedProfile && !userRef.current;
                    if (shouldPreloadDuringLoader) {
                        preloadingRef.current = true;
                        setPreloadingData(true);
                        setUser(data);
                        setUserData(data);
                        setProfileSyncStatus('ok');
                        setProfileSyncMessage('');
                        await runPreload(data);
                        return;
                    }

                    setUser(data);
                    setUserData(data);
                    setProfileSyncStatus('ok');
                    setProfileSyncMessage('');
                    await applyUserProfileLocally(data);

                    // Initial check for task reset
                    checkAndResetTasks(data.reset_offset_hours || 0);

                    // Notify contexts and widgets to fetch authenticated user data
                    window.dispatchEvent(new CustomEvent('snowball-refresh-required'));
                }
            } catch (err) {
                if (cancelled) return;
                console.warn('Session check encountered an error:', err);
                const errMsg = err.message || '';
                const isNotFound = errMsg.includes('User not found') || errMsg.includes('404');
                // Transient network/timeout/server errors must not destroy a
                // persisted session; fall back to the cached profile so the
                // next launch can restore it.
                const cached = !userRef.current ? await db.profile.get('me').catch(() => null) : null;
                if (cached) {
                    setUser(cached);
                    setUserData(cached);
                }
                if (!isNotFound) {
                    setProfileSyncStatus('error');
                    setProfileSyncMessage(errMsg || 'Session check failed');
                }
            } finally {
                clearTimeout(requestTimeout);
                if (!cancelled && !preloadingRef.current) {
                    setCheckingAuth(false);
                }
            }
        };
        doAuth();

        return () => {
            cancelled = true;
            controller.abort();
            clearTimeout(requestTimeout);
        };
    }, [authRestoreNonce]);

    const fetchTasksRef = useRef(null);

    const fetchTasksInternal = useCallback(async () => {
        if (!token || !user) return;
        try {
            const response = await apiFetch(`/api/tasks?_t=${Date.now()}`, { cache: 'no-store' });
            if (response.ok) {
                const data = await response.json();
                setTasks(data);
                await db.tasks.bulkPut(data);
                setTasksError(null);
            } else {
                setTasksError('Could not load tasks. Your saved tasks will appear when the server is reachable.');
            }
        } catch (error) {
            console.error('Refresh tasks failed:', error);
            setTasksError('Could not load tasks. Check your connection and try again.');
        } finally {
            setTasksLoading(false);
        }
    }, [token, user]);

    fetchTasksRef.current = fetchTasksInternal;

    const handleRefresh = useCallback(async () => {
        if (isRefreshing) return;
        setIsRefreshing(true);
        console.log('🔄 Refreshing data...');

        // Haptic feedback
        if (navigator.vibrate) navigator.vibrate(10);

        try {
            // Trigger all fetches
            await Promise.all([
                fetchTasksInternal(),
                // These come from context, we might need to expose them better or just rely on sync-complete
                // But for a manual refresh, we can trigger events
                window.dispatchEvent(new CustomEvent('snowball-refresh-required'))
            ]);

            // Artificial delay for premium feel
            await new Promise((r) => setTimeout(r, 600));
        } finally {
            setIsRefreshing(false);
        }
    }, [isRefreshing, isMobile, token, user]);

    const pullRafRef = useRef(null);

    // Pull-to-Refresh Logic safely implemented for Capacitor
    useEffect(() => {
        if (!isMobile) return;

        let startY = 0;
        let pDistance = 0;

        const handleTouchStart = (e) => {
            if (window.scrollY === 0) {
                startY = e.touches[0].clientY;
            }
        };

        const handleTouchMove = (e) => {
            if (startY > 0 && window.scrollY <= 0) {
                const distance = e.touches[0].clientY - startY;
                if (distance > 0 && distance < 150) {
                    pDistance = distance;
                    if (pullRafRef.current) return;
                    pullRafRef.current = requestAnimationFrame(() => {
                        setPullDistance(pDistance);
                        pullRafRef.current = null;
                    });
                }
            } else {
                pDistance = 0;
                if (pullRafRef.current) return;
                pullRafRef.current = requestAnimationFrame(() => {
                    setPullDistance(0);
                    pullRafRef.current = null;
                });
            }
        };

        const handleTouchEnd = () => {
            if (pDistance > 70) {
                handleRefresh();
            }
            startY = 0;
            pDistance = 0;
            if (pullRafRef.current) {
                cancelAnimationFrame(pullRafRef.current);
                pullRafRef.current = null;
            }
            setPullDistance(0);
        };

        window.addEventListener('touchstart', handleTouchStart, { passive: true });
        window.addEventListener('touchmove', handleTouchMove, { passive: true });
        window.addEventListener('touchend', handleTouchEnd);

        return () => {
            window.removeEventListener('touchstart', handleTouchStart);
            window.removeEventListener('touchmove', handleTouchMove);
            window.removeEventListener('touchend', handleTouchEnd);
        };
    }, [isMobile, handleRefresh]);

    // Fetch tasks on mount / auth change
    useEffect(() => {
        if (!token || !user) return;
        if (preloadingRef.current) return;
        fetchTasksInternal().finally(() => {
            setCheckingAuth(false);
        });
    }, [token, user, isOnline]);

    // Auto-refresh tasks when window regains focus (cross-device sync)
    useEffect(() => {
        if (!token || !user) return;

        let lastRefresh = 0;
        const MIN_INTERVAL = 5000; // 5s debounce

        const refreshOnFocus = () => {
            const now = Date.now();
            if (now - lastRefresh < MIN_INTERVAL) return;
            lastRefresh = now;
            fetchTasksRef.current?.();
        };

        const handleVisibilityChange = () => {
            if (!document.hidden) refreshOnFocus();
        };

        const handleSyncComplete = () => {
            refreshOnFocus();
        };

        window.addEventListener('focus', refreshOnFocus);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('snowball-sync-complete', handleSyncComplete);

        return () => {
            window.removeEventListener('focus', refreshOnFocus);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('snowball-sync-complete', handleSyncComplete);
        };
    }, [token, user]);

    useEffect(() => {
        if (!user) return;

        let appStateListener;
        let listenerCancelled = false;

        const syncNotifications = () => {
            notificationService.sync({ tasks, habits: globalHabits }).catch((err) => {
                console.error('Failed to sync notifications', err);
            });
        };

        const heartbeat = () => {
            syncNotifications();
            const currentUser = userRef.current;
            if (currentUser) {
                checkAndResetTasks(currentUser.reset_offset_hours || 0);
            }
        };

        syncNotifications();

        const handleSettingsChanged = () => {
            syncNotifications();
        };

        const handleVisibilityChange = () => {
            if (!document.hidden) {
                syncNotifications();
            }
        };

        const refreshInterval = setInterval(heartbeat, 60000);
        window.addEventListener('focus', syncNotifications);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        CapacitorApp.addListener('appStateChange', ({ isActive }) => {
            if (isActive) {
                syncNotifications();
            }
        })
            .then((listener) => {
                if (listenerCancelled) {
                    listener.remove();
                    return;
                }
                appStateListener = listener;
            })
            .catch(() => {});

        window.addEventListener('snowball-notification-settings-changed', handleSettingsChanged);
        return () => {
            listenerCancelled = true;
            window.removeEventListener('snowball-notification-settings-changed', handleSettingsChanged);
            window.removeEventListener('focus', syncNotifications);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            clearInterval(refreshInterval);
            if (appStateListener) {
                appStateListener.remove();
            }
        };
    }, [user, tasks, globalHabits]);

    // Opens the Calendar tab with the Google import modal already loading. The
    // flag survives the lazy mount so the modal opens even though Calendar is
    // rendered only after setShowCalendar(true).
    const openGcalImport = useCallback(() => {
        setGcalUnimported(null);
        try {
            sessionStorage.setItem('snowball_open_gcal_import', '1');
        } catch {
            /* storage unavailable — the modal can still be opened manually */
        }
        setShowCalendar(true);
        // If the Calendar overlay is already mounted the flag above is not
        // consumed again, so wake it directly as well.
        window.dispatchEvent(new Event('snowball-gcal-import-requested'));
    }, []);

    // Google Calendar new-event alerts. The watch service owns polling and
    // cursor bookkeeping; this only renders the in-app toasts it emits.
    useEffect(() => {
        if (!user) return undefined;

        const timers = new Set();

        const pushAlerts = (events) => {
            const incoming = (events || []).slice(0, 5).map((event, index) => ({
                key: `${event.id}-${Date.now()}-${index}`,
                event
            }));
            if (incoming.length === 0) return;

            setGcalAlerts((previous) => [...previous.slice(-3), ...incoming]);

            incoming.forEach(({ key }) => {
                const timer = setTimeout(() => {
                    setGcalAlerts((previous) => previous.filter((alert) => alert.key !== key));
                    timers.delete(timer);
                }, 12000);
                timers.add(timer);
            });
        };

        const handleNewEvents = (event) => pushAlerts(event?.detail);

        let unimportedTimer = null;
        const handleUnimported = (event) => {
            const detail = event?.detail;
            const count = Number(detail?.count) || 0;
            clearTimeout(unimportedTimer);
            unimportedTimer = null;
            if (count <= 0) {
                setGcalUnimported(null);
                return;
            }
            setGcalUnimported({ count, events: detail?.events || [], key: Date.now() });
            unimportedTimer = setTimeout(() => {
                setGcalUnimported(null);
                unimportedTimer = null;
            }, 20000);
        };

        window.addEventListener('snowball-gcal-new-events', handleNewEvents);
        window.addEventListener('snowball-gcal-unimported', handleUnimported);
        const stopWatching = googleCalendarWatch.start();

        return () => {
            window.removeEventListener('snowball-gcal-new-events', handleNewEvents);
            window.removeEventListener('snowball-gcal-unimported', handleUnimported);
            stopWatching?.();
            clearTimeout(unimportedTimer);
            for (const timer of timers) clearTimeout(timer);
            timers.clear();
            setGcalAlerts([]);
            setGcalUnimported(null);
        };
    }, [user]);

    useEffect(() => {
        if (isTauriDesktop) {
            const unsubscribe = desktopUpdateService.subscribe((state) => {
                setUpdatePrompt((prev) => ({
                    ...prev,
                    available: Boolean(state.available),
                    platform: 'tauri',
                    currentVersion: state.currentVersion || prev.currentVersion,
                    nextVersion: state.nextVersion || prev.nextVersion,
                    checking: state.checking,
                    installing: state.downloading,
                    error: state.error || ''
                }));
            });
            desktopUpdateService.checkForUpdates({ silent: true }).catch((err) => {
                console.error('Failed to check desktop updates', err);
            });
            return unsubscribe;
        }

        const checkReleaseUpdate = async () => {
            setUpdatePrompt((prev) => ({ ...prev, checking: true, error: '' }));
            try {
                const release = await fetchLatestRelease();
                const latestVersion = normalizeVersion(release.tag_name);
                if (!latestVersion) {
                    setUpdatePrompt((prev) => ({ ...prev, checking: false }));
                    return;
                }

                if (isNativeAndroid) {
                    const info = await CapacitorApp.getInfo();
                    const currentVersion = normalizeVersion(info.version);
                    const apkAsset = release.assets?.find((asset) => asset.name?.endsWith('.apk'));
                    setUpdatePrompt({
                        available: compareVersions(latestVersion, currentVersion) > 0,
                        platform: 'android',
                        currentVersion,
                        nextVersion: latestVersion,
                        url: apkAsset?.browser_download_url || release.html_url || '',
                        checking: false,
                        installing: false,
                        error: ''
                    });
                    return;
                }

                const currentVersion = normalizeVersion(appPackage.version);
                setUpdatePrompt({
                    available: compareVersions(latestVersion, currentVersion) > 0,
                    platform: 'web',
                    currentVersion,
                    nextVersion: latestVersion,
                    url: release.html_url || '',
                    checking: false,
                    installing: false,
                    error: ''
                });
            } catch (err) {
                setUpdatePrompt((prev) => ({
                    ...prev,
                    checking: false,
                    error: err instanceof Error ? err.message : 'Update check failed'
                }));
            }
        };

        checkReleaseUpdate();
    }, [isNativeAndroid]);

    const handleHeaderUpdate = useCallback(async () => {
        if (!updatePrompt.available || updatePrompt.installing) return;

        if (updatePrompt.platform === 'tauri') {
            setUpdatePrompt((prev) => ({ ...prev, installing: true }));
            await desktopUpdateService.installAvailableUpdate();
            setUpdatePrompt((prev) => ({ ...prev, installing: false }));
            return;
        }

        if (updatePrompt.platform === 'android') {
            if (updatePrompt.url) window.open(updatePrompt.url, '_system');
            return;
        }

        if (updatePrompt.platform === 'web') {
            setUpdatePrompt((prev) => ({ ...prev, installing: true }));
            await hardRefreshWebApp();
        }
    }, [updatePrompt.available, updatePrompt.installing, updatePrompt.platform, updatePrompt.url]);

    const clearLocalCache = useCallback(async () => {
        await Promise.all([
            db.tasks.clear(),
            db.habits.clear(),
            db.notes.clear(),
            db.heatmap.clear(),
            db.outbox.clear(),
            db.noteTombstones.clear(),
            db.noteSecrets.clear(),
            db.stats.clear(),
            db.profile.clear(),
            db.calendarEvents.clear()
        ]);
    }, []);

    const logout = useCallback(async () => {
        try {
            await apiFetch('/api/auth/logout', { method: 'POST' });
        } catch (_err) {}

        clearSession();
        clearUserLocalStorageCaches();
        await clearLocalCache();
        window.dispatchEvent(new Event('snowball-logout'));
        preloadingRef.current = false;
        setPreloadingData(false);
        setCheckingAuth(false);
        setSpotifyConnected(false);
        setShowSettings(false);
        setShowHistory(false);
        setShowCalendar(false);
        setShowCalculator(false);
        setShowTaskComposer(false);
        setShowFriends(false);
        setActiveTab('dashboard');
        setToken(false);
        setUser(null);
        setTasks([]);
        setTasksLoading(false);
    }, [clearLocalCache]);

    const handleLogin = useCallback(
        async (newUser, options = {}) => {
            let resolvedUser = newUser;

            // Registration seeds the onboarding object through the existing
            // /api/auth/me settings endpoint. OAuth accounts are seeded by the
            // backend before the callback returns.
            if (options?.isNewUser && !newUser?.appearance_settings?.onboarding) {
                const onboarding = createInitialOnboardingState();
                const appearanceBase =
                    newUser?.appearance_settings && typeof newUser.appearance_settings === 'object'
                        ? newUser.appearance_settings
                        : {};
                resolvedUser = {
                    ...newUser,
                    appearance_settings: { ...appearanceBase, onboarding }
                };
                const saved = await persistOnboardingState({
                    user: resolvedUser,
                    state: onboarding,
                    appearanceBase
                });
                if (saved.ok && saved.user) {
                    resolvedUser = { ...resolvedUser, ...saved.user };
                }
            }

            preloadingRef.current = true;
            isNewLoginRef.current = true;
            setPreloadingData(true);
            setTasksLoading(true);
            setProfileSyncStatus('ok');
            setProfileSyncMessage('');
            setUser(resolvedUser);
            setUserData(resolvedUser);
            setToken(true);
            syncService.triggerSync();
            await runPreload(resolvedUser);
        },
        [runPreload]
    );

    const handleUpdateUser = useCallback((updatedUser) => {
        setUser((prev) => {
            const merged = prev ? { ...prev, ...updatedUser } : updatedUser;
            setUserData(merged);
            db.profile.put({ id: 'me', ...merged }).catch((err) => {
                console.error('Failed to cache updated user profile', err);
            });
            return merged;
        });
        setProfileSyncStatus('ok');
    }, []);

    const handleThemeChange = useCallback((newTheme) => {
        setTheme(newTheme);
        setActiveThemePreset('');
        try {
            localStorage.removeItem('snowball_theme_preset');
        } catch {
            /* storage unavailable */
        }
    }, []);

    const handleFollowSystemChange = useCallback((enabled) => {
        setFollowSystem(Boolean(enabled));
        if (enabled && typeof window.matchMedia === 'function') {
            setTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'riff');
        }
    }, []);

    const handleThemeStyleChange = useCallback((newStyle) => {
        setThemeStyle(newStyle);
        setActiveThemePreset('');
        try {
            localStorage.removeItem('snowball_theme_preset');
        } catch {
            /* storage unavailable */
        }
    }, []);

    const handleDynamicStyleChange = useCallback((newStyle) => {
        setDynamicStyle(newStyle);
        setActiveThemePreset('');
        try {
            localStorage.removeItem('snowball_theme_preset');
        } catch {
            /* storage unavailable */
        }
    }, []);

    // Intensity is independent of style and palette, so it never clears the
    // active preset and never touches color overrides.
    const handleVisualIntensityChange = useCallback((intensity) => {
        setVisualIntensity(intensity);
    }, []);

    const handleThemeColorChange = useCallback(
        (key, value) => {
            setThemeOverrides((prev) => withThemeOverride(prev, theme, key, value));
        },
        [theme]
    );

    const handleResetThemeColor = useCallback(
        (key) => {
            setThemeOverrides((prev) => withThemeOverride(prev, theme, key, null));
        },
        [theme]
    );

    const handleResetThemeGroup = useCallback(
        (groupId) => {
            setThemeOverrides((prev) => withThemeGroupReset(prev, theme, groupId));
        },
        [theme]
    );

    const handleResetAllThemeColors = useCallback(() => {
        setThemeOverrides((prev) => withThemeReset(prev, theme));
    }, [theme]);

    const resolvedThemeTokens = useMemo(
        () =>
            resolveThemeTokens(theme, {
                customColors,
                overrides: getThemeOverridesFor(themeOverrides, theme),
                monetPalette: dynamicPalette
            }),
        [theme, customColors, themeOverrides, dynamicPalette]
    );

    const handleUpdateDashboardCards = useCallback(
        (nextCards) => {
            setDashboardCards(nextCards);
            saveCardPreferences(nextCards, user, handleUpdateUser);
        },
        [user, handleUpdateUser]
    );

    const onboardingProgress = useMemo(() => (user ? resolveInitialProgress(user) : null), [user]);

    // Auto-open only for a setup that is genuinely unfinished. Existing users
    // have no onboarding object, paused setups show the resume banner instead,
    // and completed setups never interrupt the app.
    useEffect(() => {
        if (!user || preloadingData) return;
        if (showOnboarding || onboardingProgress) {
            console.info('[onboarding] auto-open check:', {
                userId: user.id,
                progressStatus: onboardingProgress?.status || null,
                showOnboarding,
                autoOpened: autoOpenedOnboardingRef.current
            });
        }
        if (shouldAutoOpenOnboarding(onboardingProgress)) {
            if (!showOnboarding) {
                autoOpenedOnboardingRef.current = true;
                setShowOnboarding(true);
            }
            return;
        }
        // Another device may have completed setup while this session held a
        // stale cached profile. Only close the auto-opened setup, never a
        // review the user explicitly started from Settings.
        if (showOnboarding && autoOpenedOnboardingRef.current) {
            console.info('[onboarding] auto-open closing setup:', {
                userId: user.id,
                progressStatus: onboardingProgress?.status || null
            });
            autoOpenedOnboardingRef.current = false;
            setShowOnboarding(false);
        }
    }, [user, preloadingData, showOnboarding, onboardingProgress]);

    // Brand-new OAuth sign-up safety net. The backend seeds onboarding and
    // the auto-open effect above normally handles it. If that seed never
    // reaches this session (loaded user has no onboarding object anywhere),
    // create it here exactly like password registration, then open setup.
    // Returning accounts whose backend explicitly says isNewUser=false
    // never get the flag; paused/completed states are left to the
    // banner / Settings paths.
    useEffect(() => {
        if (!user || preloadingData) return;
        let flag = null;
        try {
            flag = sessionStorage.getItem('snowball_oauth_just_signed_up');
        } catch {
            return;
        }
        if (flag !== '1') return;
        try {
            sessionStorage.removeItem('snowball_oauth_just_signed_up');
        } catch {}
        // Already open (e.g. seeded directly in the OAuth exchange): the
        // flag above is consumed so it cannot fire on a later sign-in.
        if (showOnboarding) return;

        const userIdAtStart = user.id;
        (async () => {
            // `user` here can be a stale cached profile from a previous
            // account in this browser. Re-fetch the session user before
            // deciding/seeding so setup is created for the account that
            // actually just signed in via OAuth.
            let freshUser = user;
            try {
                const res = await apiFetch('/api/auth/me');
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    if (data?.id) freshUser = data;
                }
            } catch {
                /* fall back to the loaded user */
            }

            const progress = resolveInitialProgress(freshUser);
            console.info('[onboarding] safety net:', {
                freshUserId: freshUser.id,
                currentUserId: userRef.current?.id || null,
                progressStatus: progress?.status || null
            });
            if (shouldAutoOpenOnboarding(progress)) {
                if (userRef.current?.id === freshUser.id) {
                    autoOpenedOnboardingRef.current = true;
                    setShowOnboarding(true);
                }
                // Otherwise the auth check is about to load this user and
                // the main auto-open effect will open setup for it.
                return;
            }
            if (progress) return;

            const onboarding = createInitialOnboardingState();
            const appearanceBase =
                freshUser.appearance_settings &&
                typeof freshUser.appearance_settings === 'object' &&
                !Array.isArray(freshUser.appearance_settings)
                    ? freshUser.appearance_settings
                    : {};
            await persistOnboardingState({
                user: { ...freshUser, appearance_settings: { ...appearanceBase, onboarding } },
                state: onboarding,
                appearanceBase,
                onUpdateUser: handleUpdateUser
            });
            // The seed itself updates `user`, which re-runs this effect; only
            // suppress opening if the account changed underneath us.
            if (userRef.current?.id !== freshUser.id) return;
            // Not marked auto-opened: the seeding user update may land a
            // render later, and the auto-open effect must not close this
            // setup while it catches up.
            autoOpenedOnboardingRef.current = false;
            setShowOnboarding(true);
        })();
    }, [user, preloadingData, showOnboarding, handleUpdateUser]);

    useEffect(() => {
        if (!user?.id) return;
        setResumeDismissed(false);
    }, [user?.id]);

    const handleOnboardingCardsPreview = useCallback((nextCards) => {
        if (nextCards && typeof nextCards === 'object') setDashboardCards(nextCards);
    }, []);

    const handleOnboardingComplete = useCallback(
        (updatedUser, completedState) => {
            if (updatedUser) handleUpdateUser(updatedUser);
            if (completedState?.workspace?.dashboardCards) {
                setDashboardCards(completedState.workspace.dashboardCards);
            }
            autoOpenedOnboardingRef.current = false;
            setShowOnboarding(false);
        },
        [handleUpdateUser]
    );

    const openOnboardingFromSettings = useCallback(() => {
        autoOpenedOnboardingRef.current = false;
        setShowSettings(false);
        setShowOnboarding(true);
    }, []);

    const showHeatmap = isCardEffectivelyVisible('heatmap', dashboardCards, spotifyConnected);
    const showStats = isCardEffectivelyVisible('stats', dashboardCards, spotifyConnected);
    // Android phones have a dedicated Stats tab, so keep stats off the Home tab.
    // Other platforms (and wide Android viewports) show one combined page.
    const statsOnlyOnStatsTab = isNativeAndroid && isMobile;
    const showStatsInHeader = showStats && (!statsOnlyOnStatsTab || activeTab === 'heatmap');
    const displayName = user?.appearance_settings?.onboarding?.profile?.displayName || user?.username || '';

    const setShowHeatmap = useCallback(
        (updater) => {
            const nextValue = typeof updater === 'function' ? updater(showHeatmap) : Boolean(updater);
            handleUpdateDashboardCards({
                ...dashboardCards,
                heatmap: nextValue
            });
        },
        [showHeatmap, dashboardCards, handleUpdateDashboardCards]
    );

    const keyboardDismissedRef = useRef(false);

    const closeTransientUi = useCallback(() => {
        if (keyboardDismissedRef.current) {
            keyboardDismissedRef.current = false;
            return true;
        }
        if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
            document.activeElement.blur();
            keyboardDismissedRef.current = true;
            setTimeout(() => {
                keyboardDismissedRef.current = false;
            }, 400);
            return true;
        }
        if (showSettings) {
            if (dispatchBackHandlers(100)) return true;
            setShowSettings(false);
            return true;
        }
        if (showHistory) {
            setShowHistory(false);
            return true;
        }
        if (showTaskComposer) {
            setShowTaskComposer(false);
            return true;
        }
        if (showFriends) {
            setShowFriends(false);
            return true;
        }
        if (showCalendar) {
            setShowCalendar(false);
            return true;
        }
        if (showCalculator) {
            setShowCalculator(false);
            return true;
        }
        return dispatchBackHandlers();
    }, [showSettings, showHistory, showTaskComposer, showFriends, showCalendar, showCalculator]);

    const handleInAppBack = useCallback(() => {
        if (closeTransientUi()) {
            return true;
        }

        if (isMobile && activeTab !== 'dashboard') {
            setActiveTab('dashboard');
            return true;
        }

        return false;
    }, [closeTransientUi, isMobile, activeTab]);

    const routeKey = showSettings
        ? 'settings'
        : showHistory
          ? 'history'
          : showCalendar
            ? 'calendar'
            : showCalculator
              ? 'calculator'
              : showTaskComposer
                ? 'composer'
                : showFriends
                  ? 'friends-panel'
                  : isMobile
                    ? activeTab
                    : 'dashboard';

    useEffect(() => {
        if (!routeHistoryReadyRef.current) {
            routeHistoryReadyRef.current = true;
            const currentState = window.history.state || {};
            const preservePushed =
                Boolean(currentState.snowballPushed) && currentState.snowballRoute === routeKey;
            window.history.replaceState(
                { ...currentState, snowballRoute: routeKey, snowballPushed: preservePushed },
                '',
                buildRouteUrl(routeKey)
            );
            lastRouteRef.current = routeKey;
            return;
        }

        if (routeKey === lastRouteRef.current) return;
        const previousRoute = lastRouteRef.current;
        lastRouteRef.current = routeKey;
        const currentState = window.history.state || {};
        const currentPushed = Boolean(currentState.snowballPushed);
        const closingView =
            (previousRoute !== 'dashboard' && routeKey === 'dashboard') ||
            (NAV_OVERLAY_ROUTES.has(previousRoute) && !NAV_OVERLAY_ROUTES.has(routeKey));

        if (closingView) {
            if (currentPushed) {
                window.history.back();
            } else {
                window.history.replaceState(
                    { ...currentState, snowballRoute: routeKey, snowballPushed: false },
                    '',
                    buildRouteUrl(routeKey)
                );
            }
            return;
        }

        if (NAV_TAB_ROUTES.has(previousRoute) && NAV_TAB_ROUTES.has(routeKey)) {
            window.history.replaceState({ ...currentState, snowballRoute: routeKey }, '', buildRouteUrl(routeKey));
            return;
        }

        window.history.pushState(
            { ...currentState, snowballRoute: routeKey, snowballPushed: true },
            '',
            buildRouteUrl(routeKey)
        );
    }, [routeKey]);

    useEffect(() => {
        const handlePopState = (event) => {
            const historyRoute = event.state?.snowballRoute;
            const nextRoute = NAV_ROUTES.has(historyRoute) ? historyRoute : readRouteFromLocation();
            lastRouteRef.current = nextRoute;
            setShowSettings(nextRoute === 'settings');
            setShowHistory(nextRoute === 'history');
            setShowCalendar(nextRoute === 'calendar');
            setShowCalculator(nextRoute === 'calculator');
            setShowTaskComposer(nextRoute === 'composer');
            setShowFriends(nextRoute === 'friends-panel');
            if (NAV_TAB_ROUTES.has(nextRoute)) setActiveTab(nextRoute);
            else if (nextRoute === 'dashboard') setActiveTab('dashboard');
        };

        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, []);

    useEffect(() => {
        if (!isNativeAndroid) return;

        let backListener;
        let backCancelled = false;

        CapacitorApp.addListener('backButton', ({ canGoBack }) => {
            if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
                document.activeElement.blur();
                keyboardDismissedRef.current = true;
                setTimeout(() => {
                    keyboardDismissedRef.current = false;
                }, 400);
                return;
            }
            if (handleInAppBack()) {
                return;
            }

            if (canGoBack && window.history.length > 1) {
                window.history.back();
                return;
            }

            CapacitorApp.exitApp();
        }).then((listener) => {
            if (backCancelled) {
                listener.remove();
                return;
            }
            backListener = listener;
        });

        return () => {
            backCancelled = true;
            if (backListener) {
                backListener.remove();
            }
        };
    }, [isNativeAndroid, handleInAppBack]);

    const handleTaskAdded = useCallback(
        async (newTask) => {
            // 1. Optimistic UI update
            setTasks((prev) => [newTask, ...prev]);
            await db.tasks.add(newTask);

            if (isOnline) {
                try {
                    const response = await apiFetch('/api/tasks', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(newTask)
                    });
                    if (response.ok) {
                        const actualTask = await response.json();
                        // Replace temp task with actual task (real ID)
                        setTasks((prev) => prev.map((t) => (t.id === newTask.id ? actualTask : t)));
                        await db.tasks.delete(newTask.id);
                        await db.tasks.add(actualTask);
                    } else {
                        console.warn('Server rejected new task, queueing...', response.status);
                        await queueMutation('task_add', 'POST', `${API_URL}/api/tasks`, newTask);
                    }
                } catch (err) {
                    console.error('Failed to sync new task, queueing...', err);
                    await queueMutation('task_add', 'POST', `${API_URL}/api/tasks`, newTask);
                }
            } else {
                await queueMutation('task_add', 'POST', `${API_URL}/api/tasks`, newTask);
            }
        },
        [isOnline]
    );

    const handleTaskUpdate = useCallback(
        async (updatedTask) => {
            // 1. Optimistic UI update
            setTasks((prev) => prev.map((t) => (t.id === updatedTask.id ? updatedTask : t)));
            await db.tasks.put(updatedTask);

            if (isOnline) {
                try {
                    // If it's a temp ID, we shouldn't attempt PUT yet, it should wait for the POST to sync
                    if (!String(updatedTask.id).startsWith('temp-')) {
                        const response = await apiFetch(`/api/tasks/${updatedTask.id}`, {
                            method: 'PUT',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify(updatedTask)
                        });
                        if (!response.ok) {
                            console.warn('Server rejected task update, queueing...', response.status);
                            await queueMutation(
                                'task_update',
                                'PUT',
                                `${API_URL}/api/tasks/${updatedTask.id}`,
                                updatedTask
                            );
                        }
                    } else {
                        // If it's a temp ID, we shouldn't attempt PUT yet, it should wait for the POST to sync
                        await queueMutation(
                            'task_update',
                            'PUT',
                            `${API_URL}/api/tasks/${updatedTask.id}`,
                            updatedTask
                        );
                    }
                } catch (err) {
                    console.error('Failed to sync update, queueing...', err);
                    await queueMutation('task_update', 'PUT', `${API_URL}/api/tasks/${updatedTask.id}`, updatedTask);
                }
            } else {
                await queueMutation('task_update', 'PUT', `${API_URL}/api/tasks/${updatedTask.id}`, updatedTask);
            }
        },
        [isOnline]
    );

    const handleTaskDelete = useCallback(
        async (id) => {
            setTasks((prev) => prev.filter((t) => t.id !== id));
            await db.tasks.delete(id);

            if (isOnline && !String(id).startsWith('temp-')) {
                try {
                    const response = await apiFetch(`/api/tasks/${id}`, { method: 'DELETE' });
                    if (!response.ok) {
                        await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${id}`, null);
                    }
                } catch (_err) {
                    await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${id}`, null);
                }
            } else {
                await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${id}`, null);
            }
        },
        [isOnline]
    );

    const handleBulkTasksUpdate = useCallback(async (updatedTasks) => {
        setTasks((prev) => {
            const byId = new Map(prev.map((t) => [t.id, t]));
            updatedTasks.forEach((t) => {
                byId.set(t.id, t);
            });
            return [...byId.values()];
        });
        await db.tasks.bulkPut(updatedTasks);
    }, []);

    const handleTasksReorder = useCallback(
        async (reorderedTasks) => {
            setTasks(reorderedTasks);
            // Bulk update local DB
            await db.tasks.bulkPut(reorderedTasks);

            if (isOnline) {
                try {
                    const response = await apiFetch('/api/tasks/reorder/all', {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            tasks: reorderedTasks.map((t) => ({ id: t.id, position: t.position }))
                        })
                    });
                    if (!response.ok) {
                        await queueMutation('tasks_reorder', 'PUT', `${API_URL}/api/tasks/reorder/all`, {
                            tasks: reorderedTasks.map((t) => ({ id: t.id, position: t.position }))
                        });
                    }
                } catch (_err) {
                    await queueMutation('tasks_reorder', 'PUT', `${API_URL}/api/tasks/reorder/all`, {
                        tasks: reorderedTasks.map((t) => ({ id: t.id, position: t.position }))
                    });
                }
            } else {
                await queueMutation('tasks_reorder', 'PUT', `${API_URL}/api/tasks/reorder/all`, {
                    tasks: reorderedTasks.map((t) => ({ id: t.id, position: t.position }))
                });
            }
        },
        [isOnline]
    );

    const handleFinalizeProductivity = useCallback(async () => {
        const payload = { score: Number(effectiveDisplayScore) || 0 };

        const persistFinalizedScore = async (scoreValue) => {
            const date = getTodayDateString();
            const merged = {
                date,
                score: Math.max(finalizedTodayScore, Number(scoreValue) || 0),
                isFinal: true
            };
            setTodayProductivity(merged);
            await db.stats.put({ id: 'todayProductivity', data: merged });
            triggerHeatmapRefresh();
        };

        if (isOnline) {
            try {
                const response = await apiFetch('/api/activity/finalize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (response.ok) {
                    const snapshot = await response.json().catch(() => null);
                    await persistFinalizedScore(snapshot?.score ?? payload.score);
                    return;
                }
                console.warn('Failed to finalize productivity score, queueing...', response.status);
            } catch (err) {
                console.warn('Failed to finalize productivity score, queueing...', err);
            }
        }
        await queueMutation('productivity_finalize', 'POST', `${API_URL}/api/activity/finalize`, payload);
        await persistFinalizedScore(payload.score);
    }, [effectiveDisplayScore, finalizedTodayScore, isOnline, setTodayProductivity, triggerHeatmapRefresh]);

    const handleClearAll = useCallback(async () => {
        const toKeep = tasks.filter((t) => t.isSticky || (t.recurring && t.recurring !== 'none'));
        const toDelete = tasks.filter((t) => !t.isSticky && (!t.recurring || t.recurring === 'none'));

        setTasks(toKeep);
        await db.tasks.filter((t) => !t.isSticky && (!t.recurring || t.recurring === 'none')).delete();

        if (isOnline) {
            for (const task of toDelete) {
                try {
                    const response = await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
                    if (!response.ok) {
                        await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${task.id}`, null);
                    }
                } catch (err) {
                    console.error('Failed to delete task during clear all, queueing...', err);
                    await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${task.id}`, null);
                }
            }
        } else {
            for (const task of toDelete) {
                await queueMutation('task_delete', 'DELETE', `${API_URL}/api/tasks/${task.id}`, null);
            }
        }
    }, [isOnline, tasks]);

    const renderTasksSection = () => (
        <ErrorBoundary>
            <div>
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '1rem',
                        marginBottom: '1rem'
                    }}
                >
                    <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isTasksExpanded}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            cursor: 'pointer'
                        }}
                        onClick={() => setIsTasksExpanded(!isTasksExpanded)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setIsTasksExpanded(!isTasksExpanded);
                            }
                        }}
                    >
                        <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Your Tasks</h2>
                        {isTasksExpanded ? (
                            <ChevronUp size={20} style={{ color: 'var(--text-secondary)' }} />
                        ) : (
                            <ChevronDown size={20} style={{ color: 'var(--text-secondary)' }} />
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowTaskComposer((prev) => !prev)}
                        title={showTaskComposer ? 'Close task composer' : 'Open task composer'}
                        aria-label={showTaskComposer ? 'Close task composer' : 'Open task composer'}
                        aria-expanded={showTaskComposer}
                        style={{
                            width: isMobile ? '40px' : '42px',
                            height: isMobile ? '40px' : '42px',
                            borderRadius: '999px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: showTaskComposer
                                ? 'var(--accent-color)'
                                : isMobile
                                  ? 'var(--btn-primary-bg)'
                                  : 'var(--bg-card)',
                            border: isMobile
                                ? 'none'
                                : `1px solid ${showTaskComposer ? 'var(--accent-color)' : 'var(--border-color)'}`,
                            color: showTaskComposer
                                ? '#ffffff'
                                : isMobile
                                  ? 'var(--btn-primary-text)'
                                  : 'var(--accent-color)',
                            boxShadow: '0 8px 20px rgba(0, 0, 0, 0.12)',
                            cursor: 'pointer'
                        }}
                    >
                        <Plus size={20} />
                    </button>
                </div>
                {isTasksExpanded &&
                    (tasksLoading || (checkingAuth && tasks.length === 0) ? (
                        <TaskBoardSkeleton count={3} />
                    ) : (
                        <Suspense fallback={<LoadingFallback variant="taskboard" />}>
                            <TaskBoard
                                tasks={tasks}
                                onTaskUpdate={handleTaskUpdate}
                                onTaskDelete={handleTaskDelete}
                                onClearAll={handleClearAll}
                                onFinalizeProductivity={handleFinalizeProductivity}
                                onReorder={handleTasksReorder}
                                error={tasksError}
                                onRetry={fetchTasksInternal}
                                onCreateTask={() => setShowTaskComposer(true)}
                            />
                        </Suspense>
                    ))}
            </div>
        </ErrorBoundary>
    );

    return (
        <div
            className="app-container"
            style={{
                padding: isMobile
                    ? `calc(var(--safe-top) + 0.5rem) max(0.5rem, var(--safe-right)) calc(var(--safe-bottom) + 5.5rem) max(0.5rem, var(--safe-left))`
                    : '2rem',
                maxWidth: isMobile ? '100vw' : '1200px',
                margin: isMobile ? '0' : '0 auto',
                width: '100%',
                boxSizing: 'border-box',
                overflowX: 'hidden'
            }}
        >
            <DoodleLayer />
            {/* Pull-to-Refresh Indicator */}
            <AnimatePresence>
                {(pullDistance > 0 || isRefreshing) && (
                    <motion.div
                        initial={{ opacity: 0, y: -20 }}
                        animate={{
                            opacity: 1,
                            y: isRefreshing ? 20 : pullDistance - 20,
                            rotate: isRefreshing ? 360 : pullDistance * 2
                        }}
                        exit={{ opacity: 0, y: -20 }}
                        transition={
                            isRefreshing
                                ? {
                                      rotate: { repeat: Infinity, duration: 1, ease: 'linear' },
                                      y: { type: 'spring', stiffness: 300, damping: 30 }
                                  }
                                : { type: 'spring', stiffness: 500, damping: 30 }
                        }
                        style={{
                            position: 'fixed',
                            top: isMobile ? 'calc(var(--safe-top) + 0.75rem)' : '1rem',
                            left: '50%',
                            translateX: '-50%',
                            zIndex: 1000,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '40px',
                            height: '40px',
                            background: 'var(--bg-card)',
                            borderRadius: '50%',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                            border: '1px solid var(--border-color)',
                            color: 'var(--accent-color)'
                        }}
                    >
                        <RefreshCcw size={20} />
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Google Calendar new-event alerts */}
            <div
                style={{
                    position: 'fixed',
                    top: isMobile ? 'calc(var(--safe-top) + 3.75rem)' : '1.5rem',
                    right: isMobile ? 'max(0.75rem, var(--safe-right))' : '1.5rem',
                    left: isMobile ? 'max(0.75rem, var(--safe-left))' : 'auto',
                    zIndex: 1200,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem',
                    maxWidth: isMobile ? 'none' : '360px',
                    pointerEvents: 'none'
                }}
            >
                <AnimatePresence>
                    {gcalUnimported && (
                        <motion.div
                            key={`gcal-unimported-${gcalUnimported.key}`}
                            initial={{ opacity: 0, y: -12, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, x: 24 }}
                            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                            style={{
                                pointerEvents: 'auto',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-color)',
                                borderLeft: '3px solid #4285F4',
                                borderRadius: '0.85rem',
                                padding: '0.75rem 0.85rem',
                                boxShadow: '0 10px 30px rgba(0, 0, 0, 0.25)',
                                display: 'flex',
                                gap: '0.65rem',
                                alignItems: 'flex-start'
                            }}
                        >
                            <span
                                aria-hidden="true"
                                style={{
                                    color: '#4285F4',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                    marginTop: '2px'
                                }}
                            >
                                <CalendarDays size={16} />
                            </span>

                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div
                                    style={{
                                        fontSize: '0.65rem',
                                        fontWeight: '700',
                                        color: '#4285F4',
                                        marginBottom: '0.15rem'
                                    }}
                                >
                                    Google Calendar
                                </div>
                                <div
                                    style={{
                                        fontSize: '0.9rem',
                                        fontWeight: '600',
                                        color: 'var(--text-primary)'
                                    }}
                                >
                                    {gcalUnimported.count} upcoming event{gcalUnimported.count === 1 ? '' : 's'} not in
                                    Snowball
                                </div>
                                <div
                                    style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}
                                >
                                    Import them to see them on your calendar.
                                </div>
                                <button
                                    type="button"
                                    onClick={openGcalImport}
                                    style={{
                                        marginTop: '0.5rem',
                                        padding: '0.35rem 0.75rem',
                                        borderRadius: '0.5rem',
                                        background: 'var(--btn-primary-bg)',
                                        color: 'var(--btn-primary-text)',
                                        border: 'none',
                                        fontWeight: '600',
                                        fontSize: '0.78rem',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Import
                                </button>
                            </div>

                            <button
                                type="button"
                                aria-label="Dismiss import reminder"
                                onClick={() => setGcalUnimported(null)}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--text-secondary)',
                                    cursor: 'pointer',
                                    padding: '2px',
                                    lineHeight: 0,
                                    flexShrink: 0
                                }}
                            >
                                <X size={14} />
                            </button>
                        </motion.div>
                    )}

                    {gcalAlerts.map(({ key, event }) => {
                        const when = event.allDay
                            ? new Date(event.start).toLocaleDateString(undefined, {
                                  weekday: 'short',
                                  day: 'numeric',
                                  month: 'short'
                              })
                            : new Date(event.start).toLocaleString(undefined, {
                                  weekday: 'short',
                                  day: 'numeric',
                                  month: 'short',
                                  hour: 'numeric',
                                  minute: '2-digit'
                              });

                        return (
                            <motion.div
                                key={key}
                                initial={{ opacity: 0, y: -12, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, x: 24 }}
                                transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                                style={{
                                    pointerEvents: 'auto',
                                    background: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderLeft: '3px solid var(--accent-color)',
                                    borderRadius: '0.85rem',
                                    padding: '0.75rem 0.85rem',
                                    boxShadow: '0 10px 30px rgba(0, 0, 0, 0.25)',
                                    display: 'flex',
                                    gap: '0.65rem',
                                    alignItems: 'flex-start'
                                }}
                            >
                                <span
                                    aria-hidden="true"
                                    style={{
                                        color: 'var(--accent-color)',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        marginTop: '2px'
                                    }}
                                >
                                    <Bell size={16} />
                                </span>

                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div
                                        style={{
                                            fontSize: '0.65rem',
                                            fontWeight: '700',
                                            color: 'var(--accent-color)',
                                            marginBottom: '0.15rem'
                                        }}
                                    >
                                        New on Google Calendar
                                    </div>
                                    <div
                                        style={{
                                            fontSize: '0.9rem',
                                            fontWeight: '600',
                                            color: 'var(--text-primary)',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap'
                                        }}
                                    >
                                        {event.title}
                                    </div>
                                    <div
                                        style={{
                                            fontSize: '0.75rem',
                                            color: 'var(--text-secondary)',
                                            marginTop: '0.1rem'
                                        }}
                                    >
                                        {when}
                                        {event.calendarName ? ` · ${event.calendarName}` : ''}
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    aria-label="Dismiss calendar alert"
                                    onClick={() =>
                                        setGcalAlerts((previous) => previous.filter((alert) => alert.key !== key))
                                    }
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: 'var(--text-secondary)',
                                        cursor: 'pointer',
                                        padding: '2px',
                                        lineHeight: 0,
                                        flexShrink: 0
                                    }}
                                >
                                    <X size={14} />
                                </button>
                            </motion.div>
                        );
                    })}
                </AnimatePresence>
            </div>

            <header
                className="page-header"
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: isMobile ? '0.45rem' : '0.65rem',
                    marginBottom: 'var(--section-gap)',
                    padding: isMobile ? '0.5rem 0' : '0'
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        width: '100%',
                        gap: isMobile ? '0.4rem' : '1rem'
                    }}
                >
                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? '0.3rem' : '0.6rem' }}>
                            <SnowballMark size={isMobile ? 24 : 34} />
                            <h1
                                style={{
                                    fontSize: isMobile ? '1.4rem' : '2rem',
                                    fontWeight: '800',
                                    letterSpacing: '-1px',
                                    color: 'var(--text-primary)',
                                    margin: 0,
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                Snowball.
                            </h1>
                            {user && showStatsInHeader && (
                                <div
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: isMobile ? '0.2rem' : '0.4rem',
                                        padding: isMobile ? '0.14rem 0.4rem' : '0.25rem 0.65rem',
                                        borderRadius: '999px',
                                        background: 'color-mix(in srgb, var(--accent-color) 12%, var(--bg-card))',
                                        border: '1px solid color-mix(in srgb, var(--accent-color) 35%, var(--border-color))',
                                        marginLeft: isMobile ? '0.1rem' : '0.4rem',
                                        flexShrink: 0
                                    }}
                                    title={`Productivity Score: ${isProductivityLoading ? 'Loading' : effectiveDisplayScore.toFixed(1)}`}
                                >
                                    {!isMobile && (
                                        <span
                                            style={{
                                                fontSize: '0.68rem',
                                                fontWeight: '700',
                                                color: 'var(--text-secondary)'
                                            }}
                                        >
                                            Score
                                        </span>
                                    )}
                                    <span
                                        style={{
                                            fontSize: isMobile ? '0.88rem' : '1.15rem',
                                            fontWeight: '800',
                                            color: 'var(--accent-color)',
                                            lineHeight: 1
                                        }}
                                    >
                                        {isProductivityLoading ? '...' : effectiveDisplayScore.toFixed(1)}
                                    </span>
                                </div>
                            )}
                        </div>
                        {isMobile && user && (
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.35rem',
                                    marginTop: '0.15rem',
                                    minWidth: 0
                                }}
                            >
                                <span
                                    style={{
                                        fontSize: '0.7rem',
                                        color: 'var(--text-secondary)',
                                        fontWeight: '600',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    Hi, {displayName}
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                    {!isOnline ? (
                                        <>
                                            <WifiOff size={10} style={{ color: '#ef4444' }} />
                                            <span style={{ fontSize: '0.58rem', color: '#ef4444', fontWeight: '700' }}>
                                                Offline
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <Wifi size={10} style={{ color: 'var(--success-color)' }} />
                                            <span
                                                style={{
                                                    fontSize: '0.58rem',
                                                    color: 'var(--success-color)',
                                                    fontWeight: '700',
                                                    opacity: 0.8
                                                }}
                                            >
                                                Online
                                            </span>
                                        </>
                                    )}
                                </span>
                            </div>
                        )}
                        {updatePrompt.available && (
                            <button
                                type="button"
                                onClick={handleHeaderUpdate}
                                disabled={updatePrompt.installing}
                                style={{
                                    marginTop: '0.35rem',
                                    alignSelf: 'flex-start',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.35rem',
                                    padding: isMobile ? '0.35rem 0.55rem' : '0.4rem 0.7rem',
                                    borderRadius: '999px',
                                    border: '1px solid color-mix(in srgb, var(--accent-color) 45%, var(--border-color))',
                                    background: 'color-mix(in srgb, var(--accent-color) 14%, var(--bg-card))',
                                    color: 'var(--accent-color)',
                                    fontSize: isMobile ? '0.68rem' : '0.75rem',
                                    fontWeight: 800,
                                    cursor: updatePrompt.installing ? 'wait' : 'pointer',
                                    whiteSpace: 'nowrap'
                                }}
                                title={`Update available${updatePrompt.nextVersion ? `: ${updatePrompt.nextVersion}` : ''}`}
                            >
                                <RefreshCcw size={isMobile ? 12 : 14} />
                                {updatePrompt.installing
                                    ? 'Updating...'
                                    : updatePrompt.platform === 'web'
                                      ? 'Refresh update'
                                      : `Update${updatePrompt.nextVersion ? ` ${updatePrompt.nextVersion}` : ''}`}
                            </button>
                        )}
                    </div>

                    <div style={{ display: 'flex', gap: isMobile ? '0.5rem' : '1rem', alignItems: 'center' }}>
                        {!isMobile && user && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span
                                        style={{
                                            fontSize: '0.8rem',
                                            color: 'var(--text-secondary)',
                                            fontWeight: '600',
                                            opacity: 0.9,
                                            whiteSpace: 'nowrap'
                                        }}
                                    >
                                        Hi, {displayName}
                                    </span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        {!isOnline ? (
                                            <>
                                                <WifiOff size={10} style={{ color: '#ef4444' }} />
                                                <span
                                                    style={{ fontSize: '0.6rem', color: '#ef4444', fontWeight: '700' }}
                                                >
                                                    Offline
                                                </span>
                                            </>
                                        ) : (
                                            <>
                                                <Wifi size={10} style={{ color: 'var(--success-color)' }} />
                                                <span
                                                    style={{
                                                        fontSize: '0.6rem',
                                                        color: 'var(--success-color)',
                                                        fontWeight: '700',
                                                        opacity: 0.8
                                                    }}
                                                >
                                                    Online
                                                </span>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    <div
                        style={{
                            display: 'flex',
                            gap: isMobile ? '0.35rem' : '0.75rem',
                            alignItems: 'center',
                            flexShrink: 0
                        }}
                    >
                        {user && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setShowHeatmap(!showHeatmap)}
                                    className="header-icon-btn"
                                    title={showHeatmap ? 'Hide Heatmap' : 'Show Heatmap'}
                                    aria-label={showHeatmap ? 'Hide heatmap' : 'Show heatmap'}
                                    aria-pressed={showHeatmap}
                                    style={{
                                        display: isMobile ? 'none' : 'flex',
                                        color: showHeatmap ? 'var(--accent-color)' : 'var(--text-primary)'
                                    }}
                                >
                                    <BarChart3 size={18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowCalendar(true)}
                                    className="header-icon-btn"
                                    title="Calendar"
                                    aria-label="Open calendar"
                                    style={{
                                        color: 'var(--text-primary)',
                                        padding: isMobile ? '5px' : '0',
                                        display: 'flex',
                                        alignItems: 'center'
                                    }}
                                >
                                    <CalendarDays size={isMobile ? 20 : 18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowCalculator(true)}
                                    className="header-icon-btn"
                                    title="Calculator"
                                    aria-label="Open calculator"
                                    style={{
                                        color: 'var(--text-primary)',
                                        padding: isMobile ? '5px' : '0',
                                        display: 'flex',
                                        alignItems: 'center'
                                    }}
                                >
                                    <Calculator size={isMobile ? 20 : 18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowFriends((prev) => !prev)}
                                    className="header-icon-btn"
                                    title="Friends"
                                    aria-label={showFriends ? 'Close friends' : 'Open friends'}
                                    aria-pressed={showFriends}
                                    style={{
                                        color: showFriends ? 'var(--accent-color)' : 'var(--text-primary)',
                                        padding: isMobile ? '5px' : '0',
                                        display: isMobile ? 'none' : 'flex',
                                        alignItems: 'center'
                                    }}
                                >
                                    <Users size={18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowHistory(true)}
                                    className="header-icon-btn"
                                    title="History Vault"
                                    aria-label="Open history vault"
                                    style={{
                                        color: 'var(--text-primary)',
                                        padding: isMobile ? '5px' : '0',
                                        display: 'flex',
                                        alignItems: 'center'
                                    }}
                                >
                                    <HistoryIcon size={isMobile ? 20 : 18} />
                                </button>
                                <button
                                    type="button"
                                    className="settings-btn"
                                    onClick={() => setShowSettings(true)}
                                    aria-label="Open settings"
                                    style={{
                                        background: 'var(--bg-card)',
                                        border: '1px solid var(--border-color)',
                                        borderRadius: '50%',
                                        width: isMobile ? '36px' : '40px',
                                        height: isMobile ? '36px' : '40px',
                                        display: isMobile || isNativeAndroid ? 'none' : 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        color: 'var(--text-primary)',
                                        marginLeft: isMobile ? '2px' : '4px'
                                    }}
                                >
                                    <SettingsIcon size={20} />
                                </button>
                            </>
                        )}
                    </div>
                </div>

                {/* Secondary metrics row within the header */}
                {user && showStatsInHeader && (
                    <div
                        className="header-productivity-row"
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: isMobile ? 'space-between' : 'flex-start',
                            gap: isMobile ? '0.35rem' : '1.25rem',
                            padding: isMobile ? '0.35rem 0.65rem' : '0.45rem 0.85rem',
                            borderRadius: 'var(--radius, 0.75rem)',
                            background: 'var(--bg-secondary)',
                            border: '1px solid var(--border-color)',
                            fontSize: isMobile ? '0.72rem' : '0.8rem',
                            color: 'var(--text-secondary)',
                            width: isMobile ? '100%' : undefined,
                            alignSelf: isMobile ? 'stretch' : undefined,
                            maxWidth: '100%',
                            boxSizing: 'border-box',
                            overflowX: 'auto',
                            scrollbarWidth: 'none',
                            WebkitOverflowScrolling: 'touch'
                        }}
                    >
                        {isProductivityLoading ? (
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', opacity: 0.7 }}>
                                Loading productivity metrics...
                            </span>
                        ) : (
                            <>
                                <div
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    <span
                                        style={{
                                            fontWeight: '600',
                                            color: 'var(--text-secondary)',
                                            fontSize: isMobile ? '0.62rem' : '0.7rem'
                                        }}
                                    >
                                        Tasks
                                    </span>
                                    <strong style={{ color: 'var(--text-primary)', fontWeight: '700' }}>
                                        {productivityTotals.tasksCompleted} / {productivityTotals.tasksAllocated}
                                    </strong>
                                </div>

                                <div
                                    style={{
                                        width: '1px',
                                        height: '12px',
                                        background: 'var(--border-color)',
                                        flexShrink: 0
                                    }}
                                />

                                <div
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    <span
                                        style={{
                                            fontWeight: '600',
                                            color: 'var(--text-secondary)',
                                            fontSize: isMobile ? '0.62rem' : '0.7rem'
                                        }}
                                    >
                                        Hours
                                    </span>
                                    <strong style={{ color: 'var(--text-primary)', fontWeight: '700' }}>
                                        {productivityTotals.hoursTaken.toFixed(1)} /{' '}
                                        {productivityTotals.hoursAllocated.toFixed(1)}h
                                    </strong>
                                </div>

                                <div
                                    style={{
                                        width: '1px',
                                        height: '12px',
                                        background: 'var(--border-color)',
                                        flexShrink: 0
                                    }}
                                />

                                <div
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    <span
                                        style={{
                                            fontWeight: '600',
                                            color: 'var(--text-secondary)',
                                            fontSize: isMobile ? '0.62rem' : '0.7rem'
                                        }}
                                    >
                                        {isMobile ? 'Adj' : 'Adjustments'}
                                    </span>
                                    <span style={{ color: 'var(--success-color, #22c55e)', fontWeight: '700' }}>
                                        +{(bonusAdjustment * 100).toFixed(1)}
                                    </span>
                                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>/</span>
                                    <span style={{ color: '#ef4444', fontWeight: '700' }}>
                                        -{(overduePenalty * 100).toFixed(1)}
                                    </span>
                                </div>
                            </>
                        )}
                    </div>
                )}
            </header>

            {showCalendar && user && (
                <div
                    className="modal-scroll-lock"
                    style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.7)',
                        /* 1001: BottomNav also uses z-index 1000 and is rendered later in the
                           DOM, so it would otherwise paint on top of this modal. */
                        zIndex: 1001,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: isMobile
                            ? 'calc(var(--safe-top) + 0.75rem) max(0.5rem, var(--safe-right)) calc(var(--safe-bottom) + 0.75rem) max(0.5rem, var(--safe-left))'
                            : '2rem'
                    }}
                >
                    <div
                        style={{
                            width: '100%',
                            maxWidth: isMobile ? '100%' : '1080px',
                            maxHeight: isMobile ? '95vh' : '90vh',
                            display: 'flex',
                            flexDirection: 'column'
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.75rem' }}>
                            <button
                                type="button"
                                onClick={() => setShowCalendar(false)}
                                aria-label="Close calendar"
                                style={{
                                    background: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '50%',
                                    width: '36px',
                                    height: '36px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    color: 'var(--text-secondary)',
                                    boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                                }}
                            >
                                <svg
                                    width="18"
                                    height="18"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                            </button>
                        </div>
                        <Suspense fallback={<LoadingFallback variant="calendar-modal" height="400px" />}>
                            <div
                                style={{
                                    position: 'relative',
                                    isolation: 'isolate',
                                    overflowY: 'auto',
                                    overflowX: 'hidden',
                                    width: '100%',
                                    boxSizing: 'border-box',
                                    borderRadius: '1rem'
                                }}
                            >
                                <ViewStickers />
                                <Calendar resetOffsetHours={user?.reset_offset_hours ?? 0} />
                            </div>
                        </Suspense>
                    </div>
                </div>
            )}
            <main
                className="main-content"
                style={{
                    display: user ? 'grid' : 'block',
                    gridTemplateColumns:
                        user &&
                        ((showSidebar &&
                            (isCardEffectivelyVisible('notes', dashboardCards, spotifyConnected) ||
                                isCardEffectivelyVisible('habits', dashboardCards, spotifyConnected))) ||
                            showFriends) &&
                        !isMobile
                            ? 'minmax(0, 1fr) 300px'
                            : 'minmax(0, 1fr)',
                    gap: 'var(--section-gap)',
                    alignItems: 'start',
                    minHeight: '600px'
                }}
            >
                {user &&
                    !preloadingData &&
                    !showOnboarding &&
                    !resumeDismissed &&
                    shouldOfferResume(onboardingProgress) &&
                    onboardingProgress?.status === 'paused' && (
                        <div className="onboarding-resume-banner" role="status">
                            <span>
                                <strong>Workspace setup is paused.</strong> Pick up where you left off — your progress
                                is saved.
                            </span>
                            <button
                                type="button"
                                className="riff-btn riff-btn-primary"
                                onClick={() => {
                                    autoOpenedOnboardingRef.current = false;
                                    setShowOnboarding(true);
                                }}
                            >
                                Resume setup
                            </button>
                            <button
                                type="button"
                                className="onboarding-resume-dismiss"
                                aria-label="Dismiss setup reminder"
                                onClick={() => setResumeDismissed(true)}
                            >
                                <X size={16} />
                            </button>
                        </div>
                    )}
                {showTaskComposer && user && !preloadingData && (
                    <Suspense fallback={<LoadingFallback variant="composer-modal" height="260px" />}>
                        <TaskComposerPanel
                            onClose={() => {
                                if (
                                    document.activeElement &&
                                    ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)
                                ) {
                                    document.activeElement.blur();
                                    return;
                                }
                                setShowTaskComposer(false);
                            }}
                            onTaskAdded={handleTaskAdded}
                            isMobile={isMobile}
                        />
                    </Suspense>
                )}
                {showHistory && user && !preloadingData && (
                    <Suspense fallback={<LoadingFallback variant="history-modal" height="320px" />}>
                        <HistoryVault tasks={tasks} onClose={() => setShowHistory(false)} />
                    </Suspense>
                )}

                {showCalculator && user && !preloadingData && (
                    <Suspense fallback={<LoadingFallback variant="calculator-modal" height="480px" />}>
                        <CalculatorShell onClose={() => setShowCalculator(false)} />
                    </Suspense>
                )}

                {showOnboarding && user && !preloadingData && (
                    <Suspense fallback={<LoadingFallback variant="settings-modal" height="320px" />}>
                        <OnboardingController
                            user={user}
                            onUpdateUser={handleUpdateUser}
                            onClose={() => setShowOnboarding(false)}
                            onComplete={handleOnboardingComplete}
                            onTaskAdded={handleTaskAdded}
                            theme={theme}
                            setTheme={handleThemeChange}
                            themeStyle={themeStyle}
                            onThemeStyleChange={handleThemeStyleChange}
                            visualIntensity={visualIntensity}
                            onVisualIntensityChange={handleVisualIntensityChange}
                            customColors={customColors}
                            setCustomColors={setCustomColors}
                            themeTokens={resolvedThemeTokens}
                            onThemeColorChange={handleThemeColorChange}
                            onResetThemeColor={handleResetThemeColor}
                            followSystem={followSystem}
                            onFollowSystemChange={handleFollowSystemChange}
                            onDashboardCardsPreview={handleOnboardingCardsPreview}
                            canUseDynamic={isNativeAndroid}
                            tasks={tasks}
                            spotifyConnected={spotifyConnected}
                            onDynamicStyleChange={handleDynamicStyleChange}
                            onThemePresetChange={setActiveThemePreset}
                            onImportThemeOverrides={setThemeOverrides}
                        />
                    </Suspense>
                )}

                {showSettings && user && !preloadingData && (
                    <Suspense fallback={<LoadingFallback variant="settings-modal" height="320px" />}>
                        <SettingsModal
                            user={user}
                            onClose={() => setShowSettings(false)}
                            onUpdateUser={handleUpdateUser}
                            onTaskUpdate={handleTaskUpdate}
                            onBulkTasksUpdate={handleBulkTasksUpdate}
                            dashboardCards={dashboardCards}
                            onUpdateDashboardCards={handleUpdateDashboardCards}
                            spotifyConnected={spotifyConnected}
                            onSpotifyStatusChange={setSpotifyConnected}
                            theme={theme}
                            setTheme={handleThemeChange}
                            themeStyle={themeStyle}
                            onThemeStyleChange={handleThemeStyleChange}
                            visualIntensity={visualIntensity}
                            onVisualIntensityChange={handleVisualIntensityChange}
                            dynamicStyle={dynamicStyle}
                            onDynamicStyleChange={handleDynamicStyleChange}
                            dynamicSeed={seedAccent}
                            customColors={customColors}
                            setCustomColors={setCustomColors}
                            themeTokens={resolvedThemeTokens}
                            themeOverrides={getThemeOverridesFor(themeOverrides, theme)}
                            themeOverrideBuckets={themeOverrides}
                            onThemeColorChange={handleThemeColorChange}
                            onResetThemeColor={handleResetThemeColor}
                            onResetThemeGroup={handleResetThemeGroup}
                            onResetAllThemeColors={handleResetAllThemeColors}
                            activeThemePreset={activeThemePreset}
                            onImportThemeOverrides={setThemeOverrides}
                            onThemePresetChange={setActiveThemePreset}
                            profileSyncStatus={profileSyncStatus}
                            profileSyncMessage={profileSyncMessage}
                            setProfileSyncStatus={setProfileSyncStatus}
                            onLogout={logout}
                            onOpenOnboarding={openOnboardingFromSettings}
                        />
                    </Suspense>
                )}

                {!user ? (
                    checkingAuth ? (
                        <div
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 'var(--section-gap)',
                                width: '100%'
                            }}
                            aria-busy="true"
                            aria-label="Loading your workspace"
                        >
                            <DashboardSkeleton />
                            <TaskBoardSkeleton count={3} />
                        </div>
                    ) : (
                        <AuthModal onLogin={handleLogin} />
                    )
                ) : (
                    <>
                        {/* Tab-based Mobile View vs Full Desktop View */}
                        {isMobile ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--section-gap)' }}>
                                {activeTab === 'dashboard' && (
                                    <div
                                        style={{
                                            position: 'relative',
                                            isolation: 'isolate',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 'var(--section-gap)',
                                            width: '100%'
                                        }}
                                    >
                                        <ViewStickers />
                                        {(() => {
                                            const showTasks = isCardEffectivelyVisible(
                                                'tasks',
                                                dashboardCards,
                                                spotifyConnected
                                            );
                                            const showCalendarCard = isCardEffectivelyVisible(
                                                'calendar',
                                                dashboardCards,
                                                spotifyConnected
                                            );
                                            const showNotes = isCardEffectivelyVisible(
                                                'notes',
                                                dashboardCards,
                                                spotifyConnected
                                            );
                                            const showHeatmapCard =
                                                isCardEffectivelyVisible('heatmap', dashboardCards, spotifyConnected) &&
                                                !statsOnlyOnStatsTab;
                                            const showSpotify = isCardEffectivelyVisible(
                                                'spotify',
                                                dashboardCards,
                                                spotifyConnected
                                            );
                                            const showYoutube = isCardEffectivelyVisible(
                                                'youtube',
                                                dashboardCards,
                                                spotifyConnected
                                            );
                                            const showMediaHub = showSpotify || showYoutube;

                                            return (
                                                <>
                                                    {/* 2. Your Tasks */}
                                                    {showTasks && renderTasksSection()}

                                                    {/* 3. Schedule */}
                                                    {showCalendarCard && (
                                                        <ErrorBoundary>
                                                            <Suspense
                                                                fallback={
                                                                    <LoadingFallback variant="calendar-summary" />
                                                                }
                                                            >
                                                                <CalendarSummaryCard
                                                                    onOpenCalendar={() => setShowCalendar(true)}
                                                                />
                                                            </Suspense>
                                                        </ErrorBoundary>
                                                    )}

                                                    {/* 4. Notes / Project Ideas */}
                                                    {showNotes && (
                                                        <ErrorBoundary>
                                                            <Suspense fallback={<LoadingFallback variant="notes" />}>
                                                                <Notes />
                                                            </Suspense>
                                                        </ErrorBoundary>
                                                    )}

                                                    {/* 5. Remaining dashboard modules */}
                                                    {showHeatmapCard && (
                                                        <ErrorBoundary>
                                                            <Suspense
                                                                fallback={
                                                                    <LoadingFallback variant="heatmap" height="300px" />
                                                                }
                                                            >
                                                                <ActivityHeatmap
                                                                    tasks={tasks}
                                                                    resetOffsetHours={user?.reset_offset_hours ?? 0}
                                                                />
                                                            </Suspense>
                                                        </ErrorBoundary>
                                                    )}

                                                    {showMediaHub && (
                                                        <ErrorBoundary>
                                                            <Suspense fallback={<LoadingFallback variant="media" />}>
                                                                <MediaHub
                                                                    showSpotifyTab={showSpotify}
                                                                    showYoutubeTab={showYoutube}
                                                                />
                                                            </Suspense>
                                                        </ErrorBoundary>
                                                    )}
                                                </>
                                            );
                                        })()}
                                    </div>
                                )}

                                <div
                                    style={{
                                        position: 'relative',
                                        isolation: 'isolate',
                                        display: activeTab === 'timer' ? 'flex' : 'none',
                                        flexDirection: 'column',
                                        width: '100%'
                                    }}
                                >
                                    {activeTab === 'timer' && <ViewStickers />}
                                    <ErrorBoundary>
                                        <Suspense fallback={<LoadingFallback variant="timer" />}>
                                            {(activeTab === 'timer' || isNotesEditorOpen) && (
                                                <DeepWorkTimer
                                                    tasks={tasks}
                                                    resetOffsetHours={user?.reset_offset_hours ?? 0}
                                                />
                                            )}
                                        </Suspense>
                                    </ErrorBoundary>
                                </div>

                                {activeTab === 'habits' && (
                                    <div
                                        style={{
                                            position: 'relative',
                                            isolation: 'isolate',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            width: '100%'
                                        }}
                                    >
                                        <ViewStickers />
                                        <ErrorBoundary>
                                            <Suspense fallback={<LoadingFallback variant="habits" />}>
                                                <HabitTracker />
                                            </Suspense>
                                        </ErrorBoundary>
                                    </div>
                                )}

                                {activeTab === 'heatmap' && (
                                    <div
                                        style={{
                                            position: 'relative',
                                            isolation: 'isolate',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            width: '100%'
                                        }}
                                    >
                                        <ViewStickers />
                                        <ErrorBoundary>
                                            <Suspense fallback={<LoadingFallback variant="heatmap" height="300px" />}>
                                                <ActivityHeatmap
                                                    tasks={tasks}
                                                    resetOffsetHours={user?.reset_offset_hours ?? 0}
                                                />
                                            </Suspense>
                                        </ErrorBoundary>
                                    </div>
                                )}

                                {activeTab === 'friends' && (
                                    <div
                                        style={{
                                            position: 'relative',
                                            isolation: 'isolate',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            width: '100%'
                                        }}
                                    >
                                        <ViewStickers />
                                        <ErrorBoundary>
                                            <Suspense fallback={<LoadingFallback variant="friends" />}>
                                                <FriendsPanel />
                                            </Suspense>
                                        </ErrorBoundary>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <>
                                {/* Desktop Layout */}
                                {(() => {
                                    const showTimer = isCardEffectivelyVisible(
                                        'timer',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showStats = isCardEffectivelyVisible(
                                        'stats',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showCalendarCard = isCardEffectivelyVisible(
                                        'calendar',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showTasks = isCardEffectivelyVisible(
                                        'tasks',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showHeatmap = isCardEffectivelyVisible(
                                        'heatmap',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showSpotify = isCardEffectivelyVisible(
                                        'spotify',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showYoutube = isCardEffectivelyVisible(
                                        'youtube',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showMediaHub = showSpotify || showYoutube;
                                    const showNotes = isCardEffectivelyVisible(
                                        'notes',
                                        dashboardCards,
                                        spotifyConnected
                                    );
                                    const showHabits = isCardEffectivelyVisible(
                                        'habits',
                                        dashboardCards,
                                        spotifyConnected
                                    );

                                    const hasProductivityRow = showTimer || showCalendarCard;
                                    const hasRightSidebar = (showSidebar && (showNotes || showHabits)) || showFriends;

                                    return (
                                        <>
                                            <div
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: 'var(--section-gap)'
                                                }}
                                            >
                                                {/* 2. Your Tasks */}
                                                {showTasks && renderTasksSection()}

                                                {/* 3. Study Timer & 4. Schedule */}
                                                {hasProductivityRow && (
                                                    <div
                                                        style={{
                                                            display: 'grid',
                                                            gridTemplateColumns:
                                                                showTimer && showCalendarCard
                                                                    ? 'repeat(auto-fit, minmax(300px, 1fr))'
                                                                    : '1fr',
                                                            gap: 'var(--section-gap)',
                                                            alignItems: 'start'
                                                        }}
                                                    >
                                                        {showTimer && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={<LoadingFallback variant="timer" />}
                                                                >
                                                                    <DeepWorkTimer
                                                                        tasks={tasks}
                                                                        resetOffsetHours={user?.reset_offset_hours ?? 0}
                                                                    />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                        {showCalendarCard && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={
                                                                        <LoadingFallback variant="calendar-summary" />
                                                                    }
                                                                >
                                                                    <CalendarSummaryCard
                                                                        onOpenCalendar={() => setShowCalendar(true)}
                                                                    />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                    </div>
                                                )}

                                                {/* 5. Notes & 6. Habits if sidebar is hidden */}
                                                {!showSidebar && (
                                                    <>
                                                        {showNotes && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={<LoadingFallback variant="notes" />}
                                                                >
                                                                    <Notes />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                        {showHabits && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={<LoadingFallback variant="habits" />}
                                                                >
                                                                    <HabitTracker />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                    </>
                                                )}

                                                {showHeatmap && (
                                                    <ErrorBoundary>
                                                        <Suspense
                                                            fallback={
                                                                <LoadingFallback variant="heatmap" height="300px" />
                                                            }
                                                        >
                                                            <ActivityHeatmap
                                                                tasks={tasks}
                                                                resetOffsetHours={user?.reset_offset_hours ?? 0}
                                                            />
                                                        </Suspense>
                                                    </ErrorBoundary>
                                                )}

                                                {showMediaHub && (
                                                    <ErrorBoundary>
                                                        <Suspense fallback={<LoadingFallback variant="media" />}>
                                                            <MediaHub
                                                                showSpotifyTab={showSpotify}
                                                                showYoutubeTab={showYoutube}
                                                            />
                                                        </Suspense>
                                                    </ErrorBoundary>
                                                )}
                                            </div>

                                            <div
                                                style={{
                                                    display: hasRightSidebar ? 'flex' : 'none',
                                                    flexDirection: 'column',
                                                    gap: 'var(--stack-gap)'
                                                }}
                                            >
                                                {showFriends && (
                                                    <ErrorBoundary>
                                                        <Suspense
                                                            fallback={<LoadingFallback variant="friends-compact" />}
                                                        >
                                                            <FriendsPanel compact />
                                                        </Suspense>
                                                    </ErrorBoundary>
                                                )}
                                                {showSidebar && (
                                                    <>
                                                        {showNotes && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={<LoadingFallback variant="notes" />}
                                                                >
                                                                    <Notes />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                        {showHabits && (
                                                            <ErrorBoundary>
                                                                <Suspense
                                                                    fallback={<LoadingFallback variant="habits" />}
                                                                >
                                                                    <HabitTracker />
                                                                </Suspense>
                                                            </ErrorBoundary>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </>
                                    );
                                })()}
                            </>
                        )}
                    </>
                )}
            </main>
            {user && !preloadingData && (
                <BottomNav activeTab={activeTab} setActiveTab={setActiveTab} setShowSettings={setShowSettings} />
            )}
            {/* <Analytics /> */}
        </div>
    );
}

export default App;
