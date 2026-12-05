import { ArrowLeft, ArrowRight, Check, Cloud, CloudOff, LogOut, Snowflake } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SnowballMark } from '../components/Doodles.jsx';
import { loadTagColors, parseTags } from '../utils/tagColors.js';
import ProgressIndicator from './components/ProgressIndicator.jsx';
import {
    canSkipPhase,
    createInitialOnboardingState,
    getNextPhaseId,
    getPhase,
    getPreviousPhaseId,
    markPhaseCompleted,
    markPhaseSkipped,
    modulesFromCards,
    normalizeOnboardingState,
    ONBOARDING_PHASES,
    STORAGE_KEYS,
    shouldAutoOpenOnboarding,
    validateOnboardingState
} from './OnboardingConfig.js';
import AppearanceSetup from './phases/AppearanceSetup.jsx';
import IntegrationsSetup from './phases/IntegrationsSetup.jsx';
import ProductivitySetup from './phases/ProductivitySetup.jsx';
import ProfileSetup from './phases/ProfileSetup.jsx';
import ReviewSetup from './phases/ReviewSetup.jsx';
import StudySetup from './phases/StudySetup.jsx';
import WorkspaceSetup from './phases/WorkspaceSetup.jsx';
import { applyOnboardingPreferencesToDevice, persistOnboardingState } from './services/ConfigurationService.js';
import { resolveInitialProgress, writeLocalProgress } from './services/ProgressPersistence.js';
import './onboarding.css';

const PHASE_COMPONENTS = {
    profile: ProfileSetup,
    workspace: WorkspaceSetup,
    study: StudySetup,
    productivity: ProductivitySetup,
    appearance: AppearanceSetup,
    integrations: IntegrationsSetup,
    review: ReviewSetup
};

const createStarterTask = (state) => ({
    id: `temp-${Date.now()}`,
    title: state.review.starterTaskTitle.trim(),
    description: '',
    date: '',
    time: '',
    tasksAllocated: 1,
    tasksCompleted: 0,
    hoursAllocated: 1,
    priority: state.productivity.defaultPriority || 'Medium',
    tags: (state.productivity.defaultTags || []).join(', '),
    isPinned: false,
    isSticky: false,
    recurring: state.productivity.defaultRecurring || 'none',
    createdAt: new Date().toISOString()
});

export default function OnboardingController({
    user,
    onUpdateUser,
    onClose,
    onComplete,
    onTaskAdded,
    theme,
    setTheme,
    themeStyle,
    onThemeStyleChange,
    visualIntensity,
    onVisualIntensityChange,
    customColors,
    setCustomColors,
    themeTokens,
    onThemeColorChange,
    onResetThemeColor,
    followSystem,
    onFollowSystemChange,
    onDashboardCardsPreview,
    canUseDynamic = false,
    tasks = [],
    spotifyConnected = false,
    onDynamicStyleChange,
    onThemePresetChange,
    onImportThemeOverrides
}) {
    const userRef = useRef(user);
    userRef.current = user;
    const onUpdateUserRef = useRef(onUpdateUser);
    onUpdateUserRef.current = onUpdateUser;

    const [initialState] = useState(() => {
        const resolved = resolveInitialProgress(user) || createInitialOnboardingState();
        // Reopening a completed setup is a review: show the user's current look
        // rather than restoring the palette captured during first-time setup.
        const isReviewOnly = resolved.status === 'completed';
        const reviewCards =
            isReviewOnly && user?.appearance_settings?.dashboard_cards
                ? user.appearance_settings.dashboard_cards
                : null;
        // Existing accounts may have no onboarding object (or an empty tag
        // list) while real tags already exist on their tasks, in tag
        // colours, and in the timer. Seed the unified list from those
        // sources so Workspace/Study/Productivity show what is actually
        // there instead of claiming "no tags yet".
        const parseStoredList = (key) => {
            try {
                const parsed = JSON.parse(localStorage.getItem(key) || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch {
                return [];
            }
        };
        const existingDefaultTags = parseStoredList(STORAGE_KEYS.defaultTags);
        const storedTagList =
            resolved.workspace?.subjects?.length ||
            resolved.study?.subjects?.length ||
            resolved.workspace?.categories?.length
                ? null
                : (() => {
                      const seen = new Set();
                      const seeded = [];
                      const pushTag = (value) => {
                          const tag = String(value || '').trim();
                          const key = tag.toLowerCase();
                          if (tag && !seen.has(key)) {
                              seen.add(key);
                              seeded.push(tag);
                          }
                      };
                      (tasks || []).forEach((task) => {
                          (Array.isArray(task?.tags) ? task.tags : parseTags(task?.tags || '')).forEach(pushTag);
                      });
                      Object.keys(loadTagColors()).forEach(pushTag);
                      if (Array.isArray(user?.study_timer_state?.customSubjects)) {
                          user.study_timer_state.customSubjects.forEach(pushTag);
                      }
                      parseStoredList(STORAGE_KEYS.customSubjects).forEach(pushTag);
                      existingDefaultTags.forEach(pushTag);
                      return seeded;
                  })();
        const seededSubjects = storedTagList || resolved.workspace?.subjects || [];
        const normalized = normalizeOnboardingState({
            ...resolved,
            workspace: {
                ...(isReviewOnly && reviewCards
                    ? {
                          ...resolved.workspace,
                          dashboardCards: reviewCards,
                          modules: modulesFromCards(reviewCards)
                      }
                    : resolved.workspace),
                subjects: seededSubjects,
                categories: seededSubjects
            },
            study: {
                ...resolved.study,
                subjects: seededSubjects
            },
            productivity: {
                ...resolved.productivity,
                defaultTags: resolved.productivity?.defaultTags?.length
                    ? resolved.productivity.defaultTags
                    : existingDefaultTags
            },
            profile: {
                ...resolved.profile,
                // The profile row is the live source of truth for these two;
                // onboarding preferences only mirror them during setup.
                profileIcon: user?.profile_icon || resolved.profile.profileIcon,
                timezoneOffsetMinutes:
                    user?.timezone_offset_minutes !== null && user?.timezone_offset_minutes !== undefined
                        ? user.timezone_offset_minutes
                        : (resolved.profile.timezoneOffsetMinutes ??
                          (isReviewOnly ? null : new Date().getTimezoneOffset()))
            },
            appearance: isReviewOnly
                ? {
                      ...resolved.appearance,
                      theme: theme || null,
                      themeStyle: themeStyle || null,
                      visualIntensity: visualIntensity || null,
                      followSystem: Boolean(followSystem),
                      customColors: customColors || null
                  }
                : {
                      ...resolved.appearance,
                      theme: resolved.appearance.theme || theme || null,
                      themeStyle: resolved.appearance.themeStyle || themeStyle || null,
                      visualIntensity: resolved.appearance.visualIntensity || visualIntensity || null,
                      followSystem: resolved.appearance.theme
                          ? resolved.appearance.followSystem
                          : Boolean(followSystem),
                      customColors: resolved.appearance.customColors || customColors || null
                  }
        });
        return normalized;
    });

    const [state, setState] = useState(initialState);
    const stateRef = useRef(initialState);
    const [saveStatus, setSaveStatus] = useState('idle');
    const [saveError, setSaveError] = useState('');
    const [showValidation, setShowValidation] = useState(false);
    const [launchState, setLaunchState] = useState('idle');
    const [launchError, setLaunchError] = useState('');
    const appearanceRef = useRef(user?.appearance_settings || {});
    const chainRef = useRef(Promise.resolve());
    const debounceRef = useRef(null);

    const validation = validateOnboardingState(state);
    const phase = getPhase(state.currentPhase) || ONBOARDING_PHASES[0];
    const isReview = phase.id === 'review';

    const saveNow = useCallback((nextState) => {
        // A queued autosave must never overwrite a newer explicit action such
        // as Continue, Skip, or Save & exit.
        if (debounceRef.current) {
            window.clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }
        const payload = normalizeOnboardingState({
            ...nextState,
            updatedAt: new Date().toISOString()
        });
        if (userRef.current?.id) writeLocalProgress(userRef.current.id, payload);
        setSaveStatus('saving');

        const run = chainRef.current.then(async () => {
            const result = await persistOnboardingState({
                user: userRef.current,
                state: payload,
                appearanceBase: appearanceRef.current,
                onUpdateUser: onUpdateUserRef.current
            });

            if (result.ok) {
                appearanceRef.current = result.appearance || appearanceRef.current;
                setSaveStatus('saved');
                setSaveError('');
            } else {
                setSaveStatus('error');
                setSaveError(result.error || 'Could not save your setup.');
                // Keep the UI and paused/resume banner correct when the cloud
                // save fails; the local progress store remains authoritative
                // until the next successful save.
                if (userRef.current?.id) {
                    onUpdateUserRef.current?.({
                        appearance_settings: {
                            ...appearanceRef.current,
                            onboarding: payload,
                            dashboard_cards: payload.workspace?.dashboardCards
                        }
                    });
                }
            }

            return result;
        });

        chainRef.current = run.catch(() => null);
        return run;
    }, []);

    const scheduleSave = useCallback(
        (nextState) => {
            if (debounceRef.current) window.clearTimeout(debounceRef.current);
            debounceRef.current = window.setTimeout(() => {
                debounceRef.current = null;
                saveNow(nextState);
            }, 650);
        },
        [saveNow]
    );

    const update = useCallback(
        (updater) => {
            const current = stateRef.current;
            const proposed = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
            const next = normalizeOnboardingState({
                ...proposed,
                updatedAt: new Date().toISOString()
            });
            stateRef.current = next;
            setState(next);
            if (userRef.current?.id) writeLocalProgress(userRef.current.id, next);
            applyOnboardingPreferencesToDevice(next, { force: true });
            onDashboardCardsPreview?.(next.workspace.dashboardCards);
            scheduleSave(next);
            return next;
        },
        [onDashboardCardsPreview, scheduleSave]
    );

    const navigateTo = useCallback(
        async (phaseId) => {
            if (!ONBOARDING_PHASES.some((item) => item.id === phaseId)) return;
            const next = normalizeOnboardingState({
                ...stateRef.current,
                currentPhase: phaseId,
                updatedAt: new Date().toISOString()
            });
            stateRef.current = next;
            setState(next);
            setShowValidation(false);
            await saveNow(next);
        },
        [saveNow]
    );

    const goNext = useCallback(async () => {
        const current = stateRef.current;
        const currentValidation = validateOnboardingState(current);

        if (current.currentPhase === 'review') return;
        if (current.currentPhase === 'profile' && currentValidation.errors.profile) {
            setShowValidation(true);
            return;
        }
        if (current.currentPhase === 'workspace' && currentValidation.errors.workspace) {
            setShowValidation(true);
            return;
        }

        const nextPhase = getNextPhaseId(current.currentPhase);
        const completed = markPhaseCompleted(current, current.currentPhase);
        const next = normalizeOnboardingState({
            ...completed,
            currentPhase: nextPhase,
            updatedAt: new Date().toISOString()
        });
        stateRef.current = next;
        setState(next);
        setShowValidation(false);
        await saveNow(next);
    }, [saveNow]);

    const goBack = useCallback(async () => {
        const current = stateRef.current;
        const previousPhase = getPreviousPhaseId(current.currentPhase);
        if (previousPhase === current.currentPhase) return;
        const next = normalizeOnboardingState({
            ...current,
            currentPhase: previousPhase,
            updatedAt: new Date().toISOString()
        });
        stateRef.current = next;
        setState(next);
        setShowValidation(false);
        await saveNow(next);
    }, [saveNow]);

    const skipPhase = useCallback(async () => {
        const current = stateRef.current;
        if (!canSkipPhase(current.currentPhase)) return;
        const skipped = markPhaseSkipped(current, current.currentPhase);
        const nextPhase = getNextPhaseId(current.currentPhase);
        const next = normalizeOnboardingState({
            ...skipped,
            currentPhase: nextPhase,
            updatedAt: new Date().toISOString()
        });
        stateRef.current = next;
        setState(next);
        await saveNow(next);
    }, [saveNow]);

    const exitSetup = useCallback(async () => {
        if (debounceRef.current) {
            window.clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }
        const current = stateRef.current;
        const paused = normalizeOnboardingState(
            current.status === 'completed'
                ? { ...current, updatedAt: new Date().toISOString() }
                : {
                      ...current,
                      status: 'paused',
                      pausedAt: new Date().toISOString(),
                      updatedAt: new Date().toISOString()
                  }
        );
        stateRef.current = paused;
        setState(paused);
        // Reviewing a finished setup must not re-apply old preferences.
        if (paused.status !== 'completed') {
            applyOnboardingPreferencesToDevice(paused, { force: true });
        }
        const result = await saveNow(paused);
        if (!result.ok) setSaveError(result.error || 'Saved locally. Cloud sync will retry later.');
        onClose?.();
    }, [onClose, saveNow]);

    const launchWorkspace = useCallback(async () => {
        const current = stateRef.current;
        const currentValidation = validateOnboardingState(current);
        if (!currentValidation.valid) {
            setShowValidation(true);
            setLaunchError('Finish the required settings before launching.');
            return;
        }
        if (current.review.createStarterTask && !current.review.starterTaskTitle.trim()) {
            setLaunchError('Enter a starter task title or turn the option off.');
            return;
        }

        setLaunchError('');
        setLaunchState('saving');
        const completedState = normalizeOnboardingState({
            ...markPhaseCompleted(current, 'review'),
            status: 'completed',
            completedAt: new Date().toISOString(),
            pausedAt: null,
            currentPhase: 'review',
            updatedAt: new Date().toISOString()
        });

        const result = await saveNow(completedState);
        if (!result.ok) {
            setLaunchState('error');
            setLaunchError(result.error || 'Could not save your workspace. Nothing was marked complete.');
            return;
        }

        if (completedState.review.createStarterTask && onTaskAdded) {
            setLaunchState('creating-task');
            try {
                await onTaskAdded(createStarterTask(completedState));
            } catch (error) {
                console.error('Could not create starter task:', error);
            }
        }

        stateRef.current = completedState;
        setState(completedState);
        setLaunchState('done');
        onComplete?.(result.user, completedState);
    }, [onComplete, onTaskAdded, saveNow]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only theme restore
    useEffect(() => {
        // Active setup owns these feature keys. A completed setup reopened for
        // review must not overwrite preferences the user changed afterwards.
        if (stateRef.current.status !== 'completed') {
            applyOnboardingPreferencesToDevice(stateRef.current, { force: true });
            onDashboardCardsPreview?.(stateRef.current.workspace.dashboardCards);
        }

        if (!stateRef.current.appearance.theme && theme) {
            update((current) => ({
                ...current,
                appearance: {
                    ...current.appearance,
                    theme,
                    themeStyle,
                    visualIntensity,
                    followSystem: Boolean(followSystem),
                    customColors: customColors || current.appearance.customColors
                }
            }));
        } else if (stateRef.current.status !== 'completed' && stateRef.current.appearance.theme) {
            if (stateRef.current.appearance.theme !== theme) setTheme(stateRef.current.appearance.theme);
            if (stateRef.current.appearance.themeStyle && stateRef.current.appearance.themeStyle !== themeStyle) {
                onThemeStyleChange?.(stateRef.current.appearance.themeStyle);
            }
            if (
                stateRef.current.appearance.visualIntensity &&
                stateRef.current.appearance.visualIntensity !== visualIntensity
            ) {
                onVisualIntensityChange?.(stateRef.current.appearance.visualIntensity);
            }
            if (stateRef.current.appearance.followSystem !== Boolean(followSystem)) {
                onFollowSystemChange?.(stateRef.current.appearance.followSystem);
            }
        }
        // Run once for this onboarding session; later values come from the
        // phase callbacks so live theme changes are never reverted.
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const handleBeforeUnload = (event) => {
            if (stateRef.current.status === 'completed') return;
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
            if (debounceRef.current) {
                window.clearTimeout(debounceRef.current);
                debounceRef.current = null;
                saveNow(stateRef.current);
            }
        };
    }, [saveNow]);

    useEffect(() => {
        if (!launchError && !saveError) return;
        if (launchState === 'saving') setLaunchState('idle');
    }, [launchError, saveError, launchState]);

    const errors = isReview || showValidation ? validation.errors : {};

    const PhaseComponent = PHASE_COMPONENTS[phase.id] || ProfileSetup;
    const isFirst = ONBOARDING_PHASES[0].id === phase.id;
    const isLast = phase.id === 'review';
    const canContinue = !isLast && (phase.id !== 'profile' || state.purposes.length > 0);

    return (
        <div className="onboarding-overlay" role="dialog" aria-modal="true" aria-label="Snowball first-time setup">
            <div className="onboarding-shell">
                <header className="onboarding-topbar">
                    <div className="onboarding-brand">
                        <SnowballMark size={30} />
                        <div>
                            <strong>Snowball setup</strong>
                            <span>
                                {state.status === 'completed'
                                    ? 'Review your workspace'
                                    : shouldAutoOpenOnboarding(state)
                                      ? 'Guided workspace builder'
                                      : 'Resume your workspace setup'}
                            </span>
                        </div>
                    </div>

                    <div className="onboarding-topbar-actions">
                        <span className="onboarding-save-state" data-state={saveStatus} title={saveError || ''}>
                            {saveStatus === 'saving' ? (
                                <>
                                    <Cloud size={14} /> Saving…
                                </>
                            ) : saveStatus === 'error' ? (
                                <>
                                    <CloudOff size={14} /> Saved locally
                                </>
                            ) : saveStatus === 'saved' ? (
                                <>
                                    <Check size={14} /> Saved
                                </>
                            ) : (
                                <>
                                    <Snowflake size={14} /> Autosave on
                                </>
                            )}
                        </span>
                        <button type="button" className="onboarding-exit" onClick={exitSetup}>
                            <LogOut size={15} /> Save & exit
                        </button>
                    </div>
                </header>

                <ProgressIndicator state={state} onSelect={navigateTo} />

                <div className="onboarding-content" key={phase.id}>
                    <PhaseComponent
                        state={state}
                        update={update}
                        errors={errors}
                        theme={theme}
                        setTheme={setTheme}
                        themeStyle={themeStyle}
                        onThemeStyleChange={onThemeStyleChange}
                        visualIntensity={visualIntensity}
                        onVisualIntensityChange={onVisualIntensityChange}
                        customColors={customColors}
                        setCustomColors={setCustomColors}
                        themeTokens={themeTokens}
                        onThemeColorChange={onThemeColorChange}
                        onResetThemeColor={onResetThemeColor}
                        followSystem={followSystem}
                        onFollowSystemChange={onFollowSystemChange}
                        canUseDynamic={canUseDynamic}
                        tasks={tasks}
                        spotifyConnected={spotifyConnected}
                        onDynamicStyleChange={onDynamicStyleChange}
                        onThemePresetChange={onThemePresetChange}
                        onImportThemeOverrides={onImportThemeOverrides}
                        saveNow={() => saveNow(stateRef.current)}
                        onEdit={navigateTo}
                        onLaunch={launchWorkspace}
                        launchState={launchState}
                        launchError={launchError}
                    />
                </div>

                {saveError ? (
                    <div className="onboarding-save-error" role="status">
                        <CloudOff size={15} />
                        <span>{saveError}</span>
                        <button
                            type="button"
                            className="onboarding-link-button"
                            onClick={() => saveNow(stateRef.current)}
                        >
                            Retry save
                        </button>
                    </div>
                ) : null}

                <footer className="onboarding-footer">
                    <button
                        type="button"
                        className="onboarding-nav-button"
                        onClick={goBack}
                        disabled={isFirst || launchState === 'saving'}
                    >
                        <ArrowLeft size={16} /> Back
                    </button>

                    <div className="onboarding-footer-note">
                        {isLast
                            ? 'Launch validates required settings first.'
                            : phase.required
                              ? 'Required step'
                              : 'Optional step — skip if you prefer defaults.'}
                    </div>

                    <div className="onboarding-footer-actions">
                        {canSkipPhase(phase.id) ? (
                            <button
                                type="button"
                                className="onboarding-skip-button"
                                onClick={skipPhase}
                                disabled={launchState === 'saving'}
                            >
                                Skip
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="riff-btn riff-btn-primary onboarding-continue"
                            onClick={goNext}
                            disabled={!canContinue || launchState === 'saving'}
                        >
                            Continue <ArrowRight size={16} />
                        </button>
                    </div>
                </footer>
            </div>
        </div>
    );
}
