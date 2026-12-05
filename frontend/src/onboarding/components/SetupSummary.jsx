export default function SetupSummary({ title, items, onEdit, emptyLabel = 'Using sensible defaults' }) {
    return (
        <section className="setup-summary">
            <div className="setup-summary-head">
                <h3>{title}</h3>
                {onEdit ? (
                    <button type="button" className="onboarding-link-button" onClick={onEdit}>
                        Edit
                    </button>
                ) : null}
            </div>
            {items.length > 0 ? (
                <ul>
                    {items.map((item) => (
                        <li key={`${title}-${String(item.label || '')}-${String(item.value || '')}`}>
                            <span>{item.label}</span>
                            <strong>{item.value}</strong>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="setup-summary-empty">{emptyLabel}</p>
            )}
        </section>
    );
}
