import { Check, CheckSquare, Repeat2, Tags } from 'lucide-react';
import { getTagColor, loadTagColors, normalizeHexColor, parseTags } from '../../utils/tagColors.js';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupCard from '../components/SetupCard.jsx';
import { PRIORITY_OPTIONS, RECURRENCE_OPTIONS } from '../OnboardingConfig.js';

export default function ProductivitySetup({ state, update, tasks = [] }) {
    const tagColors = loadTagColors();
    const existingTaskTags = tasks.flatMap((task) =>
        Array.isArray(task?.tags) ? task.tags : parseTags(task?.tags || '')
    );
    // Candidates: unified Workspace tags + tags already on existing tasks.
    // Saved tag colours are deliberately NOT a source — a tag removed in
    // the Workspace phase keeps its colour entry, and must not reappear here.
    const seenTagKeys = new Set();
    const tagCandidates = [...state.workspace.subjects, ...existingTaskTags].filter((tag) => {
        const key = String(tag || '')
            .trim()
            .toLowerCase();
        if (!key || seenTagKeys.has(key)) return false;
        seenTagKeys.add(key);
        return true;
    });
    const selectedTags = state.productivity.defaultTags;

    // Single-select: exactly one pre-fill tag (normalize enforces this too).
    const selectDefaultTag = (tag) => {
        update((current) => {
            const inUnifiedList = current.workspace.subjects.some((value) => value.toLowerCase() === tag.toLowerCase());
            const nextUnified = inUnifiedList ? current.workspace.subjects : [...current.workspace.subjects, tag];
            return {
                ...current,
                workspace: {
                    ...current.workspace,
                    subjects: nextUnified,
                    categories: nextUnified
                },
                study: { ...current.study, subjects: nextUnified },
                productivity: {
                    ...current.productivity,
                    defaultTags: [tag]
                }
            };
        });
    };

    return (
        <PhaseLayout
            phase={{ id: 'productivity', shortTitle: 'Tasks', title: 'Productivity setup', description: '' }}
            eyebrow="Phase 4 · Recommended"
            title="Capture tasks faster"
            description="These defaults pre-fill new tasks. They do not change tasks you already have."
        >
            <div className="onboarding-grid two">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <CheckSquare size={18} />
                        <div>
                            <h3>Default priority</h3>
                            <p>Applied when the task composer opens.</p>
                        </div>
                    </div>
                    <div className="setup-card-grid compact-grid">
                        {PRIORITY_OPTIONS.map((option) => (
                            <SetupCard
                                key={option.id}
                                title={option.label}
                                selected={state.productivity.defaultPriority === option.id}
                                onClick={() =>
                                    update((current) => ({
                                        ...current,
                                        productivity: {
                                            ...current.productivity,
                                            defaultPriority: option.id
                                        }
                                    }))
                                }
                                compact
                            />
                        ))}
                    </div>

                    <div className="onboarding-panel-title spaced">
                        <Repeat2 size={18} />
                        <div>
                            <h3>Default recurrence</h3>
                            <p>Applied to new tasks only. Every task can still override it.</p>
                        </div>
                    </div>
                    <div className="setup-card-grid compact-grid">
                        {RECURRENCE_OPTIONS.map((option) => (
                            <SetupCard
                                key={option.id}
                                title={option.label}
                                selected={state.productivity.defaultRecurring === option.id}
                                onClick={() =>
                                    update((current) => ({
                                        ...current,
                                        productivity: {
                                            ...current.productivity,
                                            defaultRecurring: option.id
                                        }
                                    }))
                                }
                                compact
                            />
                        ))}
                    </div>
                </section>

                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Tags size={18} />
                        <div>
                            <h3>Default task subjects</h3>
                            <p>
                                Choose which subjects pre-fill new tasks. Existing tasks and their subjects are never
                                changed.
                            </p>
                        </div>
                    </div>
                    <p className="onboarding-hint">
                        Includes your Workspace subject list and subjects already used on your tasks. Selecting a
                        subject also adds it to that list (timer subject + colour).
                    </p>
                    {tagCandidates.length > 0 ? (
                        <fieldset className="onboarding-chip-list" aria-label="Default task subjects">
                            <legend className="onboarding-field-label">Default task subjects</legend>
                            {tagCandidates.map((tag) => {
                                const selected = selectedTags.some(
                                    (value) => value.toLowerCase() === tag.toLowerCase()
                                );
                                const tagColor = normalizeHexColor(getTagColor(tag, tagColors));
                                return (
                                    <button
                                        key={tag}
                                        type="button"
                                        className={`onboarding-tag-option${selected ? ' is-selected' : ''}`}
                                        aria-pressed={selected}
                                        onClick={() => selectDefaultTag(tag)}
                                        style={
                                            selected
                                                ? {
                                                      background: `color-mix(in srgb, ${tagColor} 22%, transparent)`,
                                                      borderColor: tagColor
                                                  }
                                                : undefined
                                        }
                                    >
                                        <span
                                            className="onboarding-tag-dot"
                                            style={{ background: tagColor }}
                                            aria-hidden="true"
                                        />
                                        {tag}
                                        {selected ? <Check size={12} /> : null}
                                    </button>
                                );
                            })}
                        </fieldset>
                    ) : (
                        <p className="onboarding-empty-copy">
                            No subjects yet. Add some in the Workspace phase, or create a task with subjects first.
                        </p>
                    )}
                    <p className="onboarding-hint">
                        {selectedTags.length > 0
                            ? `Pre-fill subjects: ${selectedTags.join(', ')}.`
                            : 'No subjects yet, so no pre-fill subject is set.'}{' '}
                        Default task view is set in the Workspace phase and uses the task board's existing sort control.
                    </p>
                </section>
            </div>
        </PhaseLayout>
    );
}
