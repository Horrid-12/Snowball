export default function ToggleRow({ label, description, checked, onChange, disabled = false }) {
    return (
        <label className="onboarding-toggle-row">
            <span>
                <strong>{label}</strong>
                {description ? <small>{description}</small> : null}
            </span>
            <input
                type="checkbox"
                role="switch"
                aria-checked={Boolean(checked)}
                checked={Boolean(checked)}
                onChange={(event) => onChange?.(event.target.checked)}
                disabled={disabled}
            />
        </label>
    );
}
