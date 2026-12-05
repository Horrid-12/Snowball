import { DEFAULT_DASHBOARD_CARDS } from '../utils/dashboardCards.js';

export const ONBOARDING_VERSION = 1;

export const ONBOARDING_PHASES = [
    {
        id: 'profile',
        title: 'Profile & purpose',
        shortTitle: 'Profile',
        description: 'Tell Snowball what you use it for so the rest of setup can be tailored.',
        required: true
    },
    {
        id: 'workspace',
        title: 'Workspace',
        shortTitle: 'Workspace',
        description: 'Choose the dashboard modules you want and how tasks should start.',
        required: true
    },
    {
        id: 'study',
        title: 'Study setup',
        shortTitle: 'Study',
        description: 'Set your default focus length and the subjects you study.',
        recommended: true
    },
    {
        id: 'productivity',
        title: 'Productivity setup',
        shortTitle: 'Tasks',
        description: 'Set defaults for new tasks so capture stays quick.',
        recommended: true
    },
    {
        id: 'appearance',
        title: 'Appearance',
        shortTitle: 'Look',
        description: 'Pick a palette, structure, and intensity. Changes preview live.',
        recommended: true
    },
    {
        id: 'integrations',
        title: 'Integrations & notifications',
        shortTitle: 'Integrations',
        description: 'Optional connections and device features. Skip anything you do not need.',
        optional: true
    },
    {
        id: 'review',
        title: 'Review & launch',
        shortTitle: 'Review',
        description: 'Check your workspace, then launch it.',
        required: true,
        review: true
    }
];

export const ONBOARDING_PHASE_IDS = ONBOARDING_PHASES.map((phase) => phase.id);
export const CONFIG_PHASE_IDS = ONBOARDING_PHASES.filter((phase) => !phase.review).map((phase) => phase.id);

export const PURPOSE_OPTIONS = [
    {
        id: 'study',
        label: 'Studying & education',
        description: 'Subjects, focus sessions, deadlines, and study progress.'
    },
    {
        id: 'productivity',
        label: 'Personal productivity',
        description: 'Daily tasks, habits, notes, and focus.'
    },
    {
        id: 'projects',
        label: 'Task & project management',
        description: 'Projects, categories, priorities, and recurring work.'
    },
    {
        id: 'planning',
        label: 'Planning & scheduling',
        description: 'Calendar events, deadlines, and weekly planning.'
    },
    {
        id: 'general',
        label: 'General use',
        description: 'A bit of everything, with sensible defaults.'
    }
];

export const MODULE_OPTIONS = [
    {
        id: 'tasks',
        label: 'Task management',
        description: 'Dashboard task board, priorities, tags, and task composer.',
        cards: ['tasks']
    },
    {
        id: 'study',
        label: 'Study planner',
        description: 'Deep Work Timer, subject momentum, and study session history.',
        cards: ['timer']
    },
    {
        id: 'calendar',
        label: 'Calendar',
        description: 'Events, daily schedule summary, and Google Calendar sync.',
        cards: ['calendar']
    },
    {
        id: 'stats',
        label: 'Statistics & progress',
        description: 'Productivity score, activity heatmap, and trends.',
        cards: ['stats', 'heatmap']
    },
    {
        id: 'notes',
        label: 'Notes',
        description: 'Quick notes and rich note editor.',
        cards: ['notes']
    },
    {
        id: 'habits',
        label: 'Habits',
        description: 'Daily habit tracking and streaks.',
        cards: ['habits']
    },
    {
        id: 'media',
        label: 'Media hub',
        description: 'Spotify player and YouTube panel.',
        cards: ['spotify', 'youtube']
    }
];

export const PRIORITY_OPTIONS = [
    { id: 'Low', label: 'Low' },
    { id: 'Medium', label: 'Medium' },
    { id: 'High', label: 'High' }
];

export const RECURRENCE_OPTIONS = [
    { id: 'none', label: 'Does not repeat' },
    { id: 'daily', label: 'Daily' },
    { id: 'weekly', label: 'Weekly' },
    { id: 'monthly', label: 'Monthly' }
];

export const TASK_SORT_OPTIONS = [
    { id: 'day', label: 'Day-wise', description: 'Group tasks by their scheduled day.' },
    { id: 'manual', label: 'Manual', description: 'Keep your own drag order.' }
];

export const SESSION_TARGET_OPTIONS = [15, 25, 45, 60, 90];

export const STUDENT_PURPOSES = ['study'];
export const PROJECT_PURPOSES = ['projects', 'productivity', 'planning'];

export const STORAGE_KEYS = {
    targetMinutes: 'snowball_study_timer_target_minutes',
    customSubjects: 'snowball_study_custom_subjects',
    ownedSubjects: 'snowball_onboarding_owned_subjects',
    taskSort: 'snowball_task_sort',
    defaultPriority: 'snowball_default_task_priority',
    defaultTags: 'snowball_default_task_tags',
    defaultRecurring: 'snowball_default_task_recurring'
};

const isHex = (value) => /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(value || '').trim());

const clampNumber = (value, min, max, fallback) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
};

const uniqueStrings = (values, { maxItems = 30, maxLength = 60 } = {}) => {
    if (!Array.isArray(values)) return [];
    const seen = new Set();
    const result = [];
    for (const value of values) {
        const text = String(value || '')
            .trim()
            .slice(0, maxLength);
        const key = text.toLowerCase();
        if (!text || seen.has(key)) continue;
        seen.add(key);
        result.push(text);
        if (result.length >= maxItems) break;
    }
    return result;
};

const safeObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

const normalizeDashboardCards = (value) => {
    const input = safeObject(value);
    const cards = {};
    for (const key of Object.keys(DEFAULT_DASHBOARD_CARDS)) {
        cards[key] = input[key] === undefined ? DEFAULT_DASHBOARD_CARDS[key] : Boolean(input[key]);
    }
    return cards;
};

/**
 * Subjects the Deep Work Timer stores itself (added via its own + button)
 * must survive onboarding edits, while subjects onboarding created and
 * later removed must disappear. Diffing the previously-owned list against
 * the current one identifies exactly the removals to prune everywhere.
 */
export const diffOwnedSubjects = (previousOwned = [], currentOwned = [], stored = []) => {
    const currentLower = new Set(currentOwned.map((subject) => String(subject).toLowerCase()));
    const removed = previousOwned.filter((subject) => !currentLower.has(String(subject).toLowerCase()));
    const removedLower = new Set(removed.map((subject) => String(subject).toLowerCase()));
    const subjects = uniqueStrings(
        [...stored.filter((subject) => !removedLower.has(String(subject).toLowerCase())), ...currentOwned],
        { maxItems: 40, maxLength: 60 }
    );
    return { subjects, removed };
};

export const modulesFromCards = (cards = {}) => {
    const normalized = normalizeDashboardCards(cards);
    const modules = {};
    for (const module of MODULE_OPTIONS) {
        modules[module.id] = module.cards.some((cardId) => normalized[cardId]);
    }
    return modules;
};

export const cardsFromModules = (modules = {}, previousCards = DEFAULT_DASHBOARD_CARDS) => {
    const cards = normalizeDashboardCards(previousCards);
    for (const module of MODULE_OPTIONS) {
        const enabled = Boolean(modules?.[module.id]);
        for (const cardId of module.cards) {
            cards[cardId] = enabled;
        }
    }
    return cards;
};

export const recommendedModulesForPurposes = (purposes = []) => {
    const selected = new Set(Array.isArray(purposes) ? purposes : []);
    const general = selected.size === 0 || selected.has('general');
    const modules = {
        tasks: general || selected.has('productivity') || selected.has('projects') || selected.has('study'),
        study: general || selected.has('study'),
        calendar: general || selected.has('planning') || selected.has('study'),
        stats: general || selected.has('study') || selected.has('productivity'),
        notes: general || selected.has('study') || selected.has('planning'),
        habits: general || selected.has('productivity'),
        media: general || selected.has('study') || selected.has('productivity')
    };
    return modules;
};

export const recommendedCardsForPurposes = (purposes = []) =>
    cardsFromModules(recommendedModulesForPurposes(purposes), DEFAULT_DASHBOARD_CARDS);

export const getPhase = (phaseId) => ONBOARDING_PHASES.find((phase) => phase.id === phaseId) || null;

export const getPhaseIndex = (phaseId) => {
    const index = ONBOARDING_PHASE_IDS.indexOf(phaseId);
    return Math.max(index, 0);
};

export const getNextPhaseId = (phaseId) => {
    const index = getPhaseIndex(phaseId);
    return ONBOARDING_PHASE_IDS[Math.min(index + 1, ONBOARDING_PHASE_IDS.length - 1)];
};

export const getPreviousPhaseId = (phaseId) => {
    const index = getPhaseIndex(phaseId);
    return ONBOARDING_PHASE_IDS[Math.max(index - 1, 0)];
};

export const canSkipPhase = (phaseId) => {
    const phase = getPhase(phaseId);
    return Boolean(phase && !phase.required && !phase.review);
};

export const createInitialOnboardingState = (now = new Date()) => {
    const timestamp = new Date(now).toISOString();
    return {
        version: ONBOARDING_VERSION,
        required: true,
        status: 'in_progress',
        startedAt: timestamp,
        updatedAt: timestamp,
        completedAt: null,
        pausedAt: null,
        currentPhase: 'profile',
        completedPhases: [],
        skippedPhases: [],
        purposes: [],
        profile: {
            displayName: '',
            profileIcon: 'snowball',
            timezoneOffsetMinutes: null
        },
        workspace: {
            modules: {
                tasks: true,
                study: true,
                calendar: true,
                stats: true,
                notes: true,
                habits: true,
                media: true
            },
            dashboardCards: { ...DEFAULT_DASHBOARD_CARDS },
            defaultTaskSort: 'day',
            subjects: [],
            categories: []
        },
        study: {
            targetMinutes: 25,
            subjects: []
        },
        productivity: {
            defaultPriority: 'Medium',
            defaultTags: [],
            defaultRecurring: 'none',
            taskSort: 'day'
        },
        appearance: {
            followSystem: false,
            theme: null,
            themeStyle: null,
            visualIntensity: null,
            customColors: null
        },
        integrations: {
            googleCalendar: { status: 'skipped' },
            notifications: {
                enabled: false,
                habitReminderTime: '08:00',
                googleCalendarAlerts: true
            },
            linkedProviders: []
        },
        review: {
            createStarterTask: false,
            starterTaskTitle: ''
        }
    };
};

const normalizeStatus = (status) => {
    if (status === 'completed' || status === 'paused') return status;
    return 'in_progress';
};

export const normalizeOnboardingState = (raw, now = new Date()) => {
    const base = createInitialOnboardingState(now);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    const state = {
        ...base,
        ...raw,
        version: ONBOARDING_VERSION,
        required: raw.required !== false,
        status: normalizeStatus(raw.status),
        startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : base.startedAt,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
        completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : null,
        pausedAt: typeof raw.pausedAt === 'string' ? raw.pausedAt : null,
        currentPhase: ONBOARDING_PHASE_IDS.includes(raw.currentPhase) ? raw.currentPhase : 'profile',
        completedPhases: uniqueStrings(raw.completedPhases, { maxItems: 20 }).filter((id) =>
            ONBOARDING_PHASE_IDS.includes(id)
        ),
        skippedPhases: uniqueStrings(raw.skippedPhases, { maxItems: 20 }).filter((id) =>
            ONBOARDING_PHASE_IDS.includes(id)
        ),
        purposes: uniqueStrings(raw.purposes, { maxItems: 10 }).filter((purpose) =>
            PURPOSE_OPTIONS.some((option) => option.id === purpose)
        )
    };

    if (state.status === 'completed' && !state.completedAt) state.completedAt = new Date(now).toISOString();

    const profile = safeObject(raw.profile);
    state.profile = {
        displayName: String(profile.displayName || '')
            .trim()
            .slice(0, 60),
        profileIcon:
            String(profile.profileIcon || 'snowball')
                .trim()
                .slice(0, 40) || 'snowball',
        timezoneOffsetMinutes:
            profile.timezoneOffsetMinutes === null ||
            profile.timezoneOffsetMinutes === undefined ||
            profile.timezoneOffsetMinutes === ''
                ? null
                : clampNumber(profile.timezoneOffsetMinutes, -840, 840, null)
    };

    const workspace = safeObject(raw.workspace);
    const modulesInput = safeObject(workspace.modules);
    const modules = {};
    for (const module of MODULE_OPTIONS) {
        modules[module.id] = modulesInput[module.id] === undefined ? true : Boolean(modulesInput[module.id]);
    }
    const dashboardCards = normalizeDashboardCards(workspace.dashboardCards);
    const productivity = safeObject(raw.productivity);
    const study = safeObject(raw.study);
    // Subjects, categories, and default task tags are one list in the UI:
    // every entry becomes a timer subject, reserves a tag colour, and
    // pre-fills new tasks. Merge all legacy fields so in-flight setups
    // unify on load instead of keeping three diverging lists.
    const unifiedTags = uniqueStrings(
        [
            ...uniqueStrings(workspace.subjects, { maxItems: 40, maxLength: 60 }),
            ...uniqueStrings(workspace.categories, { maxItems: 40, maxLength: 60 }),
            ...uniqueStrings(study.subjects, { maxItems: 40, maxLength: 60 }),
            ...uniqueStrings(productivity.defaultTags, { maxItems: 40, maxLength: 60 })
        ],
        { maxItems: 40, maxLength: 60 }
    );
    state.workspace = {
        modules,
        dashboardCards,
        defaultTaskSort: workspace.defaultTaskSort === 'manual' ? 'manual' : 'day',
        subjects: unifiedTags,
        categories: unifiedTags
    };

    state.study = {
        targetMinutes: clampNumber(study.targetMinutes, 5, 240, 25),
        subjects: unifiedTags
    };

    const priority = PRIORITY_OPTIONS.some((option) => option.id === productivity.defaultPriority)
        ? productivity.defaultPriority
        : 'Medium';
    const recurring = RECURRENCE_OPTIONS.some((option) => option.id === productivity.defaultRecurring)
        ? productivity.defaultRecurring
        : 'none';
    state.productivity = {
        defaultPriority: priority,
        // Pre-fill is exactly one tag whenever tags exist: the user's
        // selection if still in the unified list, otherwise the first tag.
        defaultTags: (() => {
            const selected = uniqueStrings(productivity.defaultTags, { maxItems: 40, maxLength: 60 }).filter((tag) =>
                unifiedTags.some((unified) => unified.toLowerCase() === tag.toLowerCase())
            );
            if (unifiedTags.length === 0) return [];
            return [selected[0] || unifiedTags[0]];
        })(),
        defaultRecurring: recurring,
        taskSort: productivity.taskSort === 'manual' ? 'manual' : 'day'
    };

    const appearance = safeObject(raw.appearance);
    const colors = safeObject(appearance.customColors);
    state.appearance = {
        followSystem: Boolean(appearance.followSystem),
        theme: typeof appearance.theme === 'string' ? appearance.theme.trim().slice(0, 40) : null,
        themeStyle: typeof appearance.themeStyle === 'string' ? appearance.themeStyle.trim().slice(0, 30) : null,
        visualIntensity:
            typeof appearance.visualIntensity === 'string' ? appearance.visualIntensity.trim().slice(0, 30) : null,
        customColors: Object.keys(colors).length
            ? Object.fromEntries(
                  Object.entries(colors)
                      .filter(([, value]) => isHex(value))
                      .map(([key, value]) => [key, String(value).trim()])
                      .slice(0, 12)
              )
            : null
    };

    const integrations = safeObject(raw.integrations);
    const googleCalendar = safeObject(integrations.googleCalendar);
    const notifications = safeObject(integrations.notifications);
    state.integrations = {
        googleCalendar: {
            status: googleCalendar.status === 'connected' ? 'connected' : 'skipped'
        },
        notifications: {
            enabled: Boolean(notifications.enabled),
            habitReminderTime: /^\d{2}:\d{2}$/.test(String(notifications.habitReminderTime || ''))
                ? notifications.habitReminderTime
                : '08:00',
            googleCalendarAlerts: notifications.googleCalendarAlerts !== false
        },
        linkedProviders: uniqueStrings(integrations.linkedProviders, { maxItems: 5, maxLength: 20 }).filter(
            (provider) => provider === 'google' || provider === 'github'
        )
    };

    const review = safeObject(raw.review);
    state.review = {
        createStarterTask: Boolean(review.createStarterTask),
        starterTaskTitle: String(review.starterTaskTitle || '')
            .trim()
            .slice(0, 120)
    };

    return state;
};

export const validateOnboardingState = (state) => {
    const errors = {};
    const normalized = normalizeOnboardingState(state);

    if (normalized.purposes.length === 0) {
        errors.profile = 'Choose at least one purpose so Snowball can tailor recommendations.';
    }

    const enabledModules = MODULE_OPTIONS.filter((module) => normalized.workspace.modules[module.id]);
    if (enabledModules.length === 0) {
        errors.workspace = 'Enable at least one workspace module.';
    }

    const hasVisibleCard = Object.values(normalized.workspace.dashboardCards).some(Boolean);
    if (!hasVisibleCard) {
        errors.workspace = errors.workspace || 'Enable at least one dashboard card.';
    }

    return {
        valid: Object.keys(errors).length === 0,
        errors
    };
};

export const isOnboardingComplete = (state) => Boolean(state && state.status === 'completed');

export const shouldAutoOpenOnboarding = (state) =>
    Boolean(state?.required && state.status !== 'completed' && state.status !== 'paused');

export const shouldOfferResume = (state) => Boolean(state?.required && state.status !== 'completed');

export const markPhaseCompleted = (state, phaseId) => {
    if (!ONBOARDING_PHASE_IDS.includes(phaseId)) return state;
    return {
        ...state,
        completedPhases: uniqueStrings([...(state.completedPhases || []), phaseId], { maxItems: 20 }),
        skippedPhases: (state.skippedPhases || []).filter((id) => id !== phaseId)
    };
};

export const markPhaseSkipped = (state, phaseId) => {
    if (!canSkipPhase(phaseId)) return state;
    return {
        ...state,
        skippedPhases: uniqueStrings([...(state.skippedPhases || []), phaseId], { maxItems: 20 })
    };
};

export const phaseStatus = (state, phaseId) => {
    if (!state) return 'pending';
    if ((state.completedPhases || []).includes(phaseId)) return 'complete';
    if ((state.skippedPhases || []).includes(phaseId)) return 'skipped';
    if (state.currentPhase === phaseId) return 'current';
    return 'pending';
};

export const summarizeWorkspace = (state) => {
    const normalized = normalizeOnboardingState(state);
    const enabled = MODULE_OPTIONS.filter((module) => normalized.workspace.modules[module.id]).map(
        (module) => module.label
    );
    return {
        purposes: normalized.purposes
            .map((id) => PURPOSE_OPTIONS.find((option) => option.id === id)?.label)
            .filter(Boolean),
        modules: enabled,
        targetMinutes: normalized.study.targetMinutes,
        tags: normalized.workspace.subjects,
        subjects: normalized.study.subjects,
        defaultPriority: normalized.productivity.defaultPriority,
        defaultTags: normalized.productivity.defaultTags,
        defaultRecurring: normalized.productivity.defaultRecurring,
        taskSort: normalized.workspace.defaultTaskSort,
        appearance: normalized.appearance,
        googleCalendar: normalized.integrations.googleCalendar.status,
        notifications: normalized.integrations.notifications,
        linkedProviders: normalized.integrations.linkedProviders
    };
};
