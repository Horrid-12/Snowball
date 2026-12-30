import {
    BarChart2,
    Calendar,
    Check,
    CheckSquare,
    Clock,
    FileText,
    Flame,
    LayoutDashboard,
    Music,
    Repeat,
    Settings,
    Tags,
    Video
} from 'lucide-react';
import ListEditor from '../components/ListEditor.jsx';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupCard from '../components/SetupCard.jsx';
import { DASHBOARD_CARD_CONFIG } from '../../utils/dashboardCards.js';
import {
    cardsFromModules,
    modulesFromCards,
    recommendedModulesForPurposes,
    STUDENT_PURPOSES,
    TASK_SORT_OPTIONS
} from '../OnboardingConfig.js';

const CARD_ICONS = {
    Clock,
    BarChart2,
    Calendar,
    CheckSquare,
    Flame,
    Music,
    Video,
    FileText,
    Repeat
};

export default function WorkspaceSetup({ state, update, errors, spotifyConnected = false, onEdit }) {
    const isStudent = state.purposes.some((purpose) => STUDENT_PURPOSES.includes(purpose));
    const tags = state.workspace.subjects;

    const setModules = (nextModules) => {
        update((current) => ({
            ...current,
            workspace: {
                ...current.workspace,
                modules: nextModules,
                dashboardCards: cardsFromModules(nextModules, current.workspace.dashboardCards)
            }
        }));
    };

    const toggleCard = (cardId, enabled) => {
        update((current) => {
            const nextCards = { ...current.workspace.dashboardCards, [cardId]: enabled };
            return {
                ...current,
                workspace: {
                    ...current.workspace,
                    dashboardCards: nextCards,
                    modules: modulesFromCards(nextCards)
                }
            };
        });
    };

    const applyRecommendations = () => {
        setModules(recommendedModulesForPurposes(state.purposes));
    };

    // One unified list: timer subjects, reserved tag colours, and the
    // pre-fill tags for new tasks all read from the same entries. Removing
    // a tag here drops it from the default selection too (normalize keeps
    // exactly one default whenever tags remain).
    const updateTags = (nextTags) => {
        update((current) => {
            const retainedDefaults = current.productivity.defaultTags.filter((tag) =>
                nextTags.some((next) => next.toLowerCase() === tag.toLowerCase())
            );
            return {
                ...current,
                workspace: { ...current.workspace, subjects: nextTags, categories: nextTags },
                study: { ...current.study, subjects: nextTags },
                productivity: { ...current.productivity, defaultTags: retainedDefaults }
            };
        });
    };

    return (
        <PhaseLayout
            phase={{ id: 'workspace', shortTitle: 'Workspace', title: 'Workspace', description: '' }}
            eyebrow="Phase 2 · Required"
            title="Build your dashboard"
            description="These switches control the real dashboard cards. A disabled card stops rendering; the feature remains available elsewhere in Snowball."
        >
            <div className="onboarding-panel">
                <div className="onboarding-panel-title with-action">
                    <LayoutDashboard size={18} />
                    <div>
                        <h3>Dashboard Cards</h3>
                        <p>
                            Customize which cards appear on your dashboard. When a card is hidden, all its underlying
                            data, habits, tasks, and history are safely preserved.
                        </p>
                    </div>
                    <button type="button" className="onboarding-small-button" onClick={applyRecommendations}>
                        <Check size={14} /> Use recommended
                    </button>
                </div>

                <div className="onboarding-dashboard-cards">
                    {/* Spotify stays out of first-run choices until an account is connected (Integrations phase). */}
                    {DASHBOARD_CARD_CONFIG.filter((card) => card.id !== 'spotify' || spotifyConnected).map((card) => {
                        const isEnabled = Boolean(state.workspace.dashboardCards[card.id]);
                        const isSpotify = card.id === 'spotify';
                        const CardIcon = CARD_ICONS[card.icon] || Settings;
                        return (
                            <div key={card.id} className="onboarding-toggle-row onboarding-dashboard-card">
                                <div className="onboarding-dashboard-card-main">
                                    <span
                                        className="onboarding-dashboard-card-icon"
                                        data-enabled={isEnabled}
                                        aria-hidden="true"
                                    >
                                        <CardIcon size={18} />
                                    </span>
                                    <div className="onboarding-dashboard-card-copy">
                                        <div className="onboarding-dashboard-card-title">
                                            <strong>{card.label}</strong>
                                            {isSpotify ? (
                                                <span
                                                    className="onboarding-card-badge"
                                                    data-connected={spotifyConnected}
                                                >
                                                    {spotifyConnected ? 'Connected' : 'Disconnected'}
                                                </span>
                                            ) : null}
                                        </div>
                                        <small>{card.description}</small>
                                        {isSpotify && !spotifyConnected ? (
                                            <small className="onboarding-dashboard-card-warning">
                                                Requires a connected Spotify account. Card stays hidden until connected.
                                            </small>
                                        ) : null}
                                    </div>
                                </div>
                                {isSpotify && !spotifyConnected ? (
                                    <button
                                        type="button"
                                        className="onboarding-small-button"
                                        onClick={() => onEdit?.('integrations')}
                                    >
                                        Connect
                                    </button>
                                ) : null}
                                <input
                                    type="checkbox"
                                    role="switch"
                                    aria-checked={isEnabled}
                                    aria-label={`Toggle ${card.label} visibility`}
                                    checked={isEnabled}
                                    onChange={(event) => toggleCard(card.id, event.target.checked)}
                                />
                            </div>
                        );
                    })}
                </div>

                {errors.workspace ? (
                    <p className="onboarding-error" role="alert">
                        {errors.workspace}
                    </p>
                ) : null}
            </div>

            <div className="onboarding-grid two">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Tags size={18} />
                        <div>
                            <h3>Task view starting point</h3>
                            <p>This is the real sort mode used by the task board.</p>
                        </div>
                    </div>
                    <div className="setup-card-stack">
                        {TASK_SORT_OPTIONS.map((option) => (
                            <SetupCard
                                key={option.id}
                                title={option.label}
                                description={option.description}
                                selected={state.workspace.defaultTaskSort === option.id}
                                onClick={() =>
                                    update((current) => ({
                                        ...current,
                                        workspace: { ...current.workspace, defaultTaskSort: option.id },
                                        productivity: { ...current.productivity, taskSort: option.id }
                                    }))
                                }
                                compact
                            />
                        ))}
                    </div>
                </section>

                <section className="onboarding-panel">
                    <ListEditor
                        label="Subjects"
                        hint="One list for everything: Deep Work Timer subjects, task-board subject colours, and subjects pre-filled on new tasks."
                        placeholder={isStudent ? 'e.g. Organic Chemistry' : 'e.g. College'}
                        addLabel="Add"
                        items={tags}
                        onChange={updateTags}
                        emptyCopy="No subjects yet. Add a few now, or create them later when you need them."
                    />
                </section>
            </div>
        </PhaseLayout>
    );
}
