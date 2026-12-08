import { Rocket } from 'lucide-react';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupSummary from '../components/SetupSummary.jsx';
import ToggleRow from '../components/ToggleRow.jsx';
import { getPhase, ONBOARDING_PHASES, summarizeWorkspace } from '../OnboardingConfig.js';

const THEME_LABELS = {
    dark: 'Dark',
    shack: 'Shack',
    riff: 'Paper',
    custom: 'Custom palette',
    dynamic: 'Dynamic'
};

export default function ReviewSetup({ state, update, errors, onEdit, onLaunch, launchState, launchError }) {
    const summary = summarizeWorkspace(state);
    const purposes = summary.purposes.length ? summary.purposes.join(', ') : 'Not selected';
    const notificationState = summary.notifications.enabled
        ? `Enabled · habit reminder ${summary.notifications.habitReminderTime}`
        : 'Not enabled';
    const appearanceMode = state.appearance.followSystem
        ? 'Follow system'
        : THEME_LABELS[state.appearance.theme || ''] || 'Current theme';

    const skipped = (state.skippedPhases || []).map((phaseId) => getPhase(phaseId)?.shortTitle).filter(Boolean);

    return (
        <PhaseLayout
            phase={{ id: 'review', shortTitle: 'Review', title: 'Review & launch', description: '' }}
            eyebrow="Final step"
            title="Your Snowball workspace"
            description="Check the settings below. Anything marked required must be valid before launch; everything else can stay on defaults."
        >
            <div className="setup-summary-grid">
                <SetupSummary
                    title="Profile & purpose"
                    onEdit={() => onEdit('profile')}
                    items={[
                        { label: 'Display name', value: state.profile.displayName || 'Username' },
                        { label: 'Profile icon', value: state.profile.profileIcon },
                        { label: 'Purpose', value: purposes }
                    ]}
                />
                <SetupSummary
                    title="Workspace"
                    onEdit={() => onEdit('workspace')}
                    items={[
                        { label: 'Modules', value: summary.modules.join(', ') || 'None' },
                        { label: 'Task view', value: summary.taskSort === 'manual' ? 'Manual order' : 'Day-wise' },
                        { label: 'Subjects', value: summary.tags.join(', ') || 'None' }
                    ]}
                />
                <SetupSummary
                    title="Study"
                    onEdit={() => onEdit('study')}
                    items={[{ label: 'Session target', value: `${summary.targetMinutes} min` }]}
                    emptyLabel="Using timer defaults"
                />
                <SetupSummary
                    title="Productivity"
                    onEdit={() => onEdit('productivity')}
                    items={[
                        { label: 'Default priority', value: summary.defaultPriority },
                        { label: 'Default recurrence', value: summary.defaultRecurring }
                    ]}
                />
                <SetupSummary
                    title="Appearance"
                    onEdit={() => onEdit('appearance')}
                    items={[
                        { label: 'Mode', value: appearanceMode },
                        {
                            label: 'Structure',
                            value: `${state.appearance.themeStyle || 'current'} · ${state.appearance.visualIntensity || 'balanced'}`
                        }
                    ]}
                />
                <SetupSummary
                    title="Integrations & notifications"
                    onEdit={() => onEdit('integrations')}
                    items={[
                        {
                            label: 'Google Calendar',
                            value: summary.googleCalendar === 'connected' ? 'Connected' : 'Skipped'
                        },
                        {
                            label: 'Linked logins',
                            value: summary.linkedProviders.length ? summary.linkedProviders.join(', ') : 'Password only'
                        },
                        { label: 'Notifications', value: notificationState }
                    ]}
                />
            </div>

            {skipped.length > 0 ? (
                <p className="onboarding-hint">
                    Skipped optional phases: {skipped.join(', ')}. You can revisit them from Settings at any time.
                </p>
            ) : null}

            {Object.keys(errors).length > 0 ? (
                <div className="onboarding-error" role="alert">
                    {Object.entries(errors).map(([phaseId, message]) => (
                        <p key={phaseId}>
                            <button type="button" className="onboarding-link-button" onClick={() => onEdit(phaseId)}>
                                {getPhase(phaseId)?.title || phaseId}
                            </button>
                            : {message}
                        </p>
                    ))}
                </div>
            ) : null}

            <section className="onboarding-panel launch-panel">
                <div>
                    <h3>Optional starter task</h3>
                    <p>
                        Snowball will not create sample tasks, projects, or study sessions unless you ask. Add one only
                        if it helps you start.
                    </p>
                </div>
                <ToggleRow
                    label="Create a task when I launch"
                    checked={state.review.createStarterTask}
                    onChange={(enabled) =>
                        update((current) => ({
                            ...current,
                            review: { ...current.review, createStarterTask: enabled }
                        }))
                    }
                />
                {state.review.createStarterTask ? (
                    <input
                        type="text"
                        value={state.review.starterTaskTitle}
                        maxLength={120}
                        placeholder="e.g. Review my first week plan"
                        onChange={(event) =>
                            update((current) => ({
                                ...current,
                                review: { ...current.review, starterTaskTitle: event.target.value }
                            }))
                        }
                    />
                ) : null}
            </section>

            <div className="launch-bar">
                <div>
                    <strong>Ready when you are</strong>
                    <p>
                        Launching saves the remaining configuration, marks setup complete, and opens your configured
                        dashboard.
                    </p>
                </div>
                <button
                    type="button"
                    className="riff-btn riff-btn-primary onboarding-launch"
                    onClick={onLaunch}
                    disabled={launchState === 'saving' || launchState === 'creating-task'}
                >
                    <Rocket size={17} />
                    {launchState === 'saving'
                        ? 'Saving…'
                        : launchState === 'creating-task'
                          ? 'Creating task…'
                          : 'Launch My Snowball Workspace'}
                </button>
            </div>

            {launchError ? (
                <p className="onboarding-error" role="alert">
                    {launchError}
                </p>
            ) : null}

            <p className="onboarding-hint">
                {ONBOARDING_PHASES.length} steps total. Required settings are validated before the workspace is marked
                complete.
            </p>
        </PhaseLayout>
    );
}
