import { useEffect, useMemo, useRef, useState } from 'react';
import { tryEvaluateExpression } from '../../utils/calculator/expressionParser.js';
import { formatNumber, toFraction } from '../../utils/calculator/format.js';
import CalculatorKeypad from './CalculatorKeypad.jsx';
import ExpressionDisplay from './ExpressionDisplay.jsx';
import ResultDisplay from './ResultDisplay.jsx';

const OPERATORS = new Set(['+', '-', '*', '/', '^', '%']);

const ScientificCalculator = ({
    onRecord,
    angleMode,
    setAngleMode,
    memory,
    setMemory,
    historyCommand,
    onHistoryCommandHandled
}) => {
    const [expression, setExpression] = useState('');
    const [error, setError] = useState(null);
    const [justEvaluated, setJustEvaluated] = useState(false);
    const [lastResult, setLastResult] = useState(null);
    const inputRef = useRef(null);

    useEffect(() => {
        if (historyCommand?.entry.mode !== 'scientific') return;
        const entry = historyCommand.entry;
        if (entry.meta?.angleMode) setAngleMode(entry.meta.angleMode);
        setExpression(
            historyCommand.action === 'result' && typeof entry.meta?.value === 'number'
                ? formatNumber(entry.meta.value, 15)
                : entry.expression
        );
        setError(null);
        setJustEvaluated(false);
        onHistoryCommandHandled?.();
    }, [historyCommand, onHistoryCommandHandled, setAngleMode]);

    const preview = useMemo(() => tryEvaluateExpression(expression, { angleMode }), [expression, angleMode]);

    const resultValue = preview.ok ? preview.value : null;
    const displayValue = expression.trim() === '' ? '0' : preview.ok ? formatNumber(preview.value) : '—';
    const fraction = resultValue === null ? null : toFraction(resultValue);

    const append = (token) => {
        setError(null);
        setExpression((previous) => {
            let base = previous;
            if (justEvaluated) {
                const continuesResult = OPERATORS.has(token) || token.startsWith('^') || token === '!' || token === '%';
                base = continuesResult && resultValue !== null ? formatNumber(resultValue, 15) : '';
            }
            if (token === 'Ans') return base + (lastResult === null ? '' : formatNumber(lastResult, 15));
            if (base === '0' && /^[0-9.]$/.test(token)) return token;
            return `${base}${token}`;
        });
        setJustEvaluated(false);
    };

    const clear = () => {
        setExpression('');
        setError(null);
        setJustEvaluated(false);
        inputRef.current?.focus();
    };

    const backspace = () => {
        setError(null);
        setJustEvaluated(false);
        setExpression((previous) => previous.slice(0, -1));
    };

    const toggleSign = () => {
        setError(null);
        setExpression((previous) => {
            const source = justEvaluated && resultValue !== null ? formatNumber(resultValue, 15) : previous;
            if (!source) return '-';
            if (source.startsWith('-(') && source.endsWith(')')) return source.slice(2, -1);
            if (source.startsWith('-')) return source.slice(1);
            return `-(${source})`;
        });
        setJustEvaluated(false);
    };

    const evaluate = () => {
        if (!expression.trim()) return;
        const outcome = tryEvaluateExpression(expression, { angleMode });
        if (!outcome.ok) {
            setError(outcome.error.message);
            setJustEvaluated(false);
            return;
        }
        setError(null);
        setLastResult(outcome.value);
        setJustEvaluated(true);
        onRecord?.({
            mode: 'scientific',
            expression,
            result: formatNumber(outcome.value),
            meta: { value: outcome.value, angleMode }
        });
    };

    const handleMemoryAdd = (sign) => {
        if (!preview.ok) return;
        setMemory((memory || 0) + sign * preview.value);
    };

    const buttons = [
        { key: 'sin', label: 'sin', variant: 'function', onClick: () => append('sin('), ariaLabel: 'Sine' },
        { key: 'cos', label: 'cos', variant: 'function', onClick: () => append('cos('), ariaLabel: 'Cosine' },
        { key: 'tan', label: 'tan', variant: 'function', onClick: () => append('tan('), ariaLabel: 'Tangent' },
        { key: 'asin', label: 'sin⁻¹', variant: 'function', onClick: () => append('asin('), ariaLabel: 'Inverse sine' },
        {
            key: 'acos',
            label: 'cos⁻¹',
            variant: 'function',
            onClick: () => append('acos('),
            ariaLabel: 'Inverse cosine'
        },
        {
            key: 'atan',
            label: 'tan⁻¹',
            variant: 'function',
            onClick: () => append('atan('),
            ariaLabel: 'Inverse tangent'
        },
        {
            key: 'sinh',
            label: 'sinh',
            variant: 'function',
            onClick: () => append('sinh('),
            ariaLabel: 'Hyperbolic sine'
        },
        {
            key: 'cosh',
            label: 'cosh',
            variant: 'function',
            onClick: () => append('cosh('),
            ariaLabel: 'Hyperbolic cosine'
        },
        {
            key: 'tanh',
            label: 'tanh',
            variant: 'function',
            onClick: () => append('tanh('),
            ariaLabel: 'Hyperbolic tangent'
        },
        {
            key: 'log',
            label: 'log',
            variant: 'function',
            onClick: () => append('log('),
            ariaLabel: 'Base 10 logarithm'
        },
        { key: 'ln', label: 'ln', variant: 'function', onClick: () => append('ln('), ariaLabel: 'Natural logarithm' },
        { key: 'sqrt', label: '√', variant: 'function', onClick: () => append('sqrt('), ariaLabel: 'Square root' },
        { key: 'square', label: 'x²', variant: 'function', onClick: () => append('^2'), ariaLabel: 'Square' },
        { key: 'power', label: 'xʸ', variant: 'function', onClick: () => append('^'), ariaLabel: 'Power' },
        {
            key: 'root',
            label: 'ⁿ√',
            variant: 'function',
            onClick: () => append('root('),
            ariaLabel: 'Nth root, for example root(27, 3)'
        },
        { key: 'factorial', label: 'n!', variant: 'function', onClick: () => append('!'), ariaLabel: 'Factorial' },
        { key: 'abs', label: '|x|', variant: 'function', onClick: () => append('abs('), ariaLabel: 'Absolute value' },
        { key: 'pi', label: 'π', variant: 'function', onClick: () => append('pi'), ariaLabel: 'Pi' },
        { key: 'e', label: 'e', variant: 'function', onClick: () => append('e'), ariaLabel: 'Euler number' },
        {
            key: 'exp',
            label: 'EXP',
            variant: 'function',
            onClick: () => append('e'),
            ariaLabel: 'Scientific notation exponent'
        },
        { key: 'ans', label: 'Ans', variant: 'function', onClick: () => append('Ans'), ariaLabel: 'Previous answer' },

        { key: 'mc', label: 'MC', variant: 'action', onClick: () => setMemory(0), disabled: !memory },
        {
            key: 'mr',
            label: 'MR',
            variant: 'action',
            onClick: () => memory && append(formatNumber(memory, 15)),
            disabled: !memory
        },
        { key: 'm+', label: 'M+', variant: 'action', onClick: () => handleMemoryAdd(1) },
        { key: 'm-', label: 'M−', variant: 'action', onClick: () => handleMemoryAdd(-1) },
        { key: 'clear', label: 'C', variant: 'danger', onClick: clear, ariaLabel: 'Clear' },
        { key: 'backspace', label: '⌫', variant: 'danger', onClick: backspace, ariaLabel: 'Backspace' },
        { key: 'lparen', label: '(', variant: 'operator', onClick: () => append('(') },
        { key: 'rparen', label: ')', variant: 'operator', onClick: () => append(')') },
        { key: 'percent', label: '%', variant: 'operator', onClick: () => append('%') },
        { key: 'sign', label: '±', variant: 'operator', onClick: toggleSign, ariaLabel: 'Toggle positive or negative' },

        { key: '7', label: '7', onClick: () => append('7') },
        { key: '8', label: '8', onClick: () => append('8') },
        { key: '9', label: '9', onClick: () => append('9') },
        { key: 'divide', label: '÷', variant: 'operator', onClick: () => append('/'), ariaLabel: 'Divide' },
        { key: 'multiply', label: '×', variant: 'operator', onClick: () => append('*'), ariaLabel: 'Multiply' },

        { key: '4', label: '4', onClick: () => append('4') },
        { key: '5', label: '5', onClick: () => append('5') },
        { key: '6', label: '6', onClick: () => append('6') },
        { key: 'minus', label: '−', variant: 'operator', onClick: () => append('-'), ariaLabel: 'Subtract' },
        { key: 'plus', label: '+', variant: 'operator', onClick: () => append('+'), ariaLabel: 'Add' },

        { key: '1', label: '1', onClick: () => append('1') },
        { key: '2', label: '2', onClick: () => append('2') },
        { key: '3', label: '3', onClick: () => append('3') },
        { key: '0', label: '0', onClick: () => append('0') },
        { key: 'decimal', label: '.', onClick: () => append('.') },

        { key: 'equals', label: '=', variant: 'equals', onClick: evaluate, span: 5, ariaLabel: 'Equals' }
    ];

    return (
        <section className="calc-mode-panel" aria-label="Scientific calculator">
            <div className="calc-mode-toolbar">
                <fieldset className="calc-segmented" aria-label="Angle unit">
                    {['DEG', 'RAD'].map((unit) => (
                        <button
                            key={unit}
                            type="button"
                            className={`calc-chip${angleMode === unit ? ' is-active' : ''}`}
                            onClick={() => setAngleMode(unit)}
                            aria-pressed={angleMode === unit}
                        >
                            {unit}
                        </button>
                    ))}
                </fieldset>
                <span className="calc-toolbar-note">
                    Trigonometry and inverse trigonometry use {angleMode === 'DEG' ? 'degrees' : 'radians'}.
                </span>
            </div>

            <ExpressionDisplay
                value={expression}
                onChange={(value) => {
                    setExpression(value);
                    setError(null);
                    setJustEvaluated(false);
                }}
                onSubmit={evaluate}
                onEscape={clear}
                inputRef={inputRef}
                placeholder="e.g. sin(30) + log(100) + 2^5"
                label="Scientific calculator expression"
            />

            <ResultDisplay
                value={displayValue}
                error={error}
                fraction={fraction ? `${fraction.numerator}/${fraction.denominator}` : null}
                badges={[angleMode, memory ? 'M' : null].filter(Boolean)}
                label="Scientific result"
                hint={
                    preview.ok && Math.abs(preview.value) >= 1e12
                        ? 'Scientific notation is used for very large results.'
                        : null
                }
            />

            <CalculatorKeypad
                buttons={buttons}
                label="Scientific calculator keypad"
                className="calc-keypad-scientific"
            />
        </section>
    );
};

export default ScientificCalculator;
