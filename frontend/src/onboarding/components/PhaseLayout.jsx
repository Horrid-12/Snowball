export default function PhaseLayout({ phase, eyebrow, title, description, children }) {
    return (
        <section className="onboarding-phase" aria-labelledby={`onboarding-phase-${phase.id}`}>
            <header className="onboarding-phase-head">
                <span className="onboarding-eyebrow">{eyebrow || phase.shortTitle}</span>
                <h2 id={`onboarding-phase-${phase.id}`}>{title || phase.title}</h2>
                <p>{description || phase.description}</p>
            </header>
            <div className="onboarding-phase-body">{children}</div>
        </section>
    );
}
