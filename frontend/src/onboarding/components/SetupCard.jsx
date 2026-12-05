import { Check } from 'lucide-react';

export default function SetupCard({
    title,
    description,
    badge,
    selected = false,
    onClick,
    disabled = false,
    compact = false,
    children
}) {
    const content = (
        <>
            <span className="setup-card-check" aria-hidden="true">
                {selected ? <Check size={13} strokeWidth={3} /> : null}
            </span>
            <span className="setup-card-copy">
                <span className="setup-card-title">{title}</span>
                {description ? <span className="setup-card-description">{description}</span> : null}
                {children}
            </span>
            {badge ? <span className="setup-card-badge">{badge}</span> : null}
        </>
    );

    if (onClick) {
        return (
            <button
                type="button"
                className={`setup-card${compact ? ' is-compact' : ''}`}
                data-selected={selected}
                aria-pressed={selected}
                onClick={onClick}
                disabled={disabled}
            >
                {content}
            </button>
        );
    }

    return (
        <div className={`setup-card${compact ? ' is-compact' : ''}`} data-selected={selected}>
            {content}
        </div>
    );
}
