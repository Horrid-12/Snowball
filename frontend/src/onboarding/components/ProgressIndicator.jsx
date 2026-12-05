import { Check, Minus } from 'lucide-react';
import { getPhaseIndex, ONBOARDING_PHASES, phaseStatus } from '../OnboardingConfig.js';

export default function ProgressIndicator({ state, onSelect }) {
    const currentIndex = getPhaseIndex(state.currentPhase);

    return (
        <nav className="onboarding-progress" aria-label="Setup progress">
            <div className="onboarding-progress-track" aria-hidden="true">
                <span style={{ width: `${(currentIndex / (ONBOARDING_PHASES.length - 1)) * 100}%` }} />
            </div>
            <ol>
                {ONBOARDING_PHASES.map((phase, index) => {
                    const status = phaseStatus(state, phase.id);
                    const reachable = index <= currentIndex || status === 'complete' || status === 'skipped';
                    return (
                        <li key={phase.id}>
                            <button
                                type="button"
                                className="onboarding-progress-step"
                                data-status={status}
                                onClick={() => reachable && onSelect?.(phase.id)}
                                disabled={!reachable}
                                aria-current={phase.id === state.currentPhase ? 'step' : undefined}
                                title={phase.title}
                            >
                                <span className="onboarding-progress-dot" aria-hidden="true">
                                    {status === 'complete' ? (
                                        <Check size={12} strokeWidth={3} />
                                    ) : status === 'skipped' ? (
                                        <Minus size={12} strokeWidth={3} />
                                    ) : (
                                        index + 1
                                    )}
                                </span>
                                <span className="onboarding-progress-label">{phase.shortTitle}</span>
                            </button>
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
}
