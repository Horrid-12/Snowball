import { useRef } from 'react';

/**
 * Accessible expression field. Physical keyboard input is native; Enter runs
 * the expression and Escape delegates to the shell (clear or close).
 */
const ExpressionDisplay = ({
    value,
    onChange,
    onSubmit,
    onEscape,
    placeholder = 'Type an expression…',
    label = 'Expression',
    inputRef,
    disabled = false
}) => {
    const fallbackRef = useRef(null);
    const ref = inputRef || fallbackRef;

    return (
        <div className="calc-expression">
            <label className="calc-visually-hidden" htmlFor="calculator-expression-input">
                {label}
            </label>
            <input
                id="calculator-expression-input"
                ref={ref}
                className="calc-expression-input"
                type="text"
                inputMode="text"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        onSubmit?.();
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        onEscape?.();
                    }
                }}
                placeholder={placeholder}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                disabled={disabled}
                aria-describedby="calculator-expression-hint"
            />
            <span id="calculator-expression-hint" className="calc-expression-hint">
                Enter = calculate · Esc = clear
            </span>
        </div>
    );
};

export default ExpressionDisplay;
