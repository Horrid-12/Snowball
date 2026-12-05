import { Globe2, Sparkles, UserRound } from 'lucide-react';
import { PROFILE_ICON_PRESETS, ProfileIcon } from '../../utils/profileIcons.jsx';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupCard from '../components/SetupCard.jsx';
import { PURPOSE_OPTIONS } from '../OnboardingConfig.js';

const formatOffset = (minutes) => {
    if (!Number.isFinite(Number(minutes))) return 'Not set';
    const total = Number(minutes);
    const sign = total <= 0 ? '+' : '-';
    const absolute = Math.abs(total);
    const hours = Math.floor(absolute / 60);
    const rest = absolute % 60;
    return `UTC${sign}${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
};

export default function ProfileSetup({ state, update, errors }) {
    const deviceOffset = new Date().getTimezoneOffset();
    const selectedPurposes = new Set(state.purposes);

    const togglePurpose = (purposeId) => {
        const next = selectedPurposes.has(purposeId)
            ? state.purposes.filter((id) => id !== purposeId)
            : [...state.purposes, purposeId];
        update((current) => ({ ...current, purposes: next }));
    };

    return (
        <PhaseLayout
            phase={{ id: 'profile', shortTitle: 'Profile', title: 'Profile & purpose', description: '' }}
            eyebrow="Phase 1 · Required"
            title={
                state.profile.displayName.trim()
                    ? `Welcome to Snowball, ${state.profile.displayName.trim()}`
                    : 'Welcome to Snowball'
            }
            description="This is your workspace, not a generic tour. Tell Snowball how you work and the rest of setup will point at the features that matter to you."
        >
            <div className="onboarding-grid two">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <UserRound size={18} />
                        <div>
                            <h3>Workspace identity</h3>
                            <p>Your username stays your login. A display name only changes what Snowball calls you.</p>
                        </div>
                    </div>

                    <div className="onboarding-field">
                        <label htmlFor="onboarding-display-name">Display name</label>
                        <input
                            id="onboarding-display-name"
                            type="text"
                            value={state.profile.displayName}
                            maxLength={60}
                            placeholder="Optional — defaults to your username"
                            onChange={(event) =>
                                update((current) => ({
                                    ...current,
                                    profile: { ...current.profile, displayName: event.target.value }
                                }))
                            }
                        />
                        <p className="onboarding-hint">Leave blank to keep using your Snowball username.</p>
                    </div>

                    <div className="onboarding-field">
                        <span className="onboarding-field-label">Profile icon</span>
                        <p className="onboarding-hint">Used on your friend card and chat avatar.</p>
                        <div className="onboarding-icon-grid">
                            {PROFILE_ICON_PRESETS.map((preset) => {
                                const selected = state.profile.profileIcon === preset.id;
                                return (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        className="onboarding-icon-button"
                                        data-selected={selected}
                                        aria-pressed={selected}
                                        aria-label={preset.label}
                                        title={preset.label}
                                        onClick={() =>
                                            update((current) => ({
                                                ...current,
                                                profile: { ...current.profile, profileIcon: preset.id }
                                            }))
                                        }
                                    >
                                        <ProfileIcon
                                            iconId={preset.id}
                                            fallbackText={preset.label}
                                            size={34}
                                            iconSize={17}
                                            style={{ background: 'transparent' }}
                                        />
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="onboarding-field">
                        <span className="onboarding-field-label">Time zone</span>
                        <div className="onboarding-timezone">
                            <span>
                                <Globe2 size={16} />
                                {formatOffset(state.profile.timezoneOffsetMinutes ?? deviceOffset)}
                            </span>
                            <button
                                type="button"
                                className="onboarding-small-button"
                                onClick={() =>
                                    update((current) => ({
                                        ...current,
                                        profile: { ...current.profile, timezoneOffsetMinutes: deviceOffset }
                                    }))
                                }
                            >
                                Use this device
                            </button>
                        </div>
                        <p className="onboarding-hint">
                            Snowball uses this for your daily reset, calendar dates, and study history.
                        </p>
                    </div>
                </section>

                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Sparkles size={18} />
                        <div>
                            <h3>What will you use Snowball for?</h3>
                            <p>Pick everything that applies. This drives module recommendations, not restrictions.</p>
                        </div>
                    </div>

                    <div className="setup-card-stack">
                        {PURPOSE_OPTIONS.map((purpose) => (
                            <SetupCard
                                key={purpose.id}
                                title={purpose.label}
                                description={purpose.description}
                                selected={selectedPurposes.has(purpose.id)}
                                onClick={() => togglePurpose(purpose.id)}
                                compact
                            />
                        ))}
                    </div>

                    {errors.profile ? (
                        <p className="onboarding-error" role="alert">
                            {errors.profile}
                        </p>
                    ) : (
                        <p className="onboarding-hint">
                            Your choices are stored with your Snowball account and can be changed later.
                        </p>
                    )}
                </section>
            </div>
        </PhaseLayout>
    );
}
