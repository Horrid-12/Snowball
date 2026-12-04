/**
 * Generic keypad renderer. Buttons keep focus in the expression field by
 * preventing the default mousedown focus shift, so physical typing and
 * on-screen tapping can be mixed freely.
 */
const CalculatorKeypad = ({ buttons, label = 'Calculator keypad', className = '' }) => (
    <fieldset className={`calc-keypad ${className}`.trim()} aria-label={label}>
        {buttons.map((button) => (
            <button
                key={button.key}
                type="button"
                className={`calc-key calc-key-${button.variant || 'number'}${button.active ? ' is-active' : ''}`}
                onClick={button.onClick}
                onMouseDown={(event) => event.preventDefault()}
                disabled={button.disabled}
                aria-label={button.ariaLabel || button.label}
                aria-pressed={button.active ? 'true' : undefined}
                title={button.title || undefined}
                style={button.span ? { gridColumn: `span ${button.span}` } : undefined}
            >
                {button.label}
            </button>
        ))}
    </fieldset>
);

export default CalculatorKeypad;
