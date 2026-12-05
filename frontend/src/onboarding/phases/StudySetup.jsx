import { Calculator, Clock3, Sigma, Tags } from 'lucide-react';
import { getTagColor, loadTagColors, normalizeHexColor } from '../../utils/tagColors.js';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupCard from '../components/SetupCard.jsx';
import { SESSION_TARGET_OPTIONS } from '../OnboardingConfig.js';

const ACADEMIC_TOOLS = [
    { label: 'Scientific calculator', description: 'Trigonometry, logs, powers, constants, and memory.' },
    { label: 'Programmer calculator', description: 'Bases, bitwise operations, and two’s complement.' },
    { label: 'Statistics', description: 'Mean, median, spread, probability, and combinatorics.' },
    { label: 'Unit converter', description: 'Length, mass, temperature, data storage, and more.' }
];

export default function StudySetup({ state, update }) {
    const tagColors = loadTagColors();
    const setTarget = (minutes) => {
        const next = Math.max(5, Math.min(240, Math.round(Number(minutes) || 25)));
        update((current) => ({ ...current, study: { ...current.study, targetMinutes: next } }));
    };

    return (
        <PhaseLayout
            phase={{ id: 'study', shortTitle: 'Study', title: 'Study setup', description: '' }}
            eyebrow="Phase 3 · Recommended"
            title="Set your default study session"
            description="Snowball's Deep Work Timer is a session tracker, not a fake Pomodoro screen. This sets the target that the timer starts with; subjects come from your tag list."
        >
            <div className="onboarding-grid two">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Clock3 size={18} />
                        <div>
                            <h3>Default session target</h3>
                            <p>The timer still runs as an open stopwatch if you clear the target.</p>
                        </div>
                    </div>

                    <div className="setup-card-grid compact-grid">
                        {SESSION_TARGET_OPTIONS.map((minutes) => (
                            <SetupCard
                                key={minutes}
                                title={`${minutes} min`}
                                selected={state.study.targetMinutes === minutes}
                                onClick={() => setTarget(minutes)}
                                compact
                            />
                        ))}
                    </div>

                    <div className="onboarding-field">
                        <label htmlFor="onboarding-custom-target">Custom target (minutes)</label>
                        <input
                            id="onboarding-custom-target"
                            type="number"
                            min="5"
                            max="240"
                            value={state.study.targetMinutes}
                            onChange={(event) => setTarget(event.target.value)}
                        />
                        <p className="onboarding-hint">
                            Saved to the same preference the Deep Work Timer already reads.
                        </p>
                    </div>
                </section>

                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Tags size={18} />
                        <div>
                            <h3>Study subjects</h3>
                            <p>Subjects come from the unified tag list in the Workspace phase.</p>
                        </div>
                    </div>
                    {state.study.subjects.length > 0 ? (
                        <>
                            <div className="onboarding-chip-list" aria-label="Study subjects">
                                {state.study.subjects.map((tag) => {
                                    const tagColor = normalizeHexColor(getTagColor(tag, tagColors));
                                    return (
                                        <span
                                            key={tag}
                                            className="onboarding-chip"
                                            style={{
                                                background: `color-mix(in srgb, ${tagColor} 22%, transparent)`,
                                                borderColor: tagColor
                                            }}
                                        >
                                            <span
                                                className="onboarding-tag-dot"
                                                style={{ background: tagColor }}
                                                aria-hidden="true"
                                            />
                                            {tag}
                                        </span>
                                    );
                                })}
                            </div>
                            <p className="onboarding-hint">
                                These appear in the timer's subject picker, alongside tags from your tasks.
                            </p>
                        </>
                    ) : (
                        <p className="onboarding-hint">
                            No tags yet. Add subjects as tags in the Workspace phase, or create them later from the
                            timer.
                        </p>
                    )}
                    <p className="onboarding-hint">
                        Session history, subject momentum, and daily totals are tracked automatically when you use the
                        timer.
                    </p>
                </section>
            </div>

            <section className="onboarding-panel">
                <div className="onboarding-panel-title">
                    <Sigma size={18} />
                    <div>
                        <h3>Academic tools already in Snowball</h3>
                        <p>No setup required. Open the calculator from the header whenever you need it.</p>
                    </div>
                </div>
                <div className="onboarding-tool-grid">
                    {ACADEMIC_TOOLS.map((tool) => (
                        <div key={tool.label} className="onboarding-tool">
                            <Calculator size={16} />
                            <div>
                                <strong>{tool.label}</strong>
                                <span>{tool.description}</span>
                            </div>
                        </div>
                    ))}
                </div>
            </section>
        </PhaseLayout>
    );
}
