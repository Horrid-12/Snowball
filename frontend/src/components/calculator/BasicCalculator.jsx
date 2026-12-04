import { useEffect, useMemo, useRef, useState } from 'react';
import { tryEvaluateExpression } from '../../utils/calculator/expressionParser.js';
import { formatNumber, toFraction } from '../../utils/calculator/format.js';
import CalculatorKeypad from './CalculatorKeypad.jsx';
import ExpressionDisplay from './ExpressionDisplay.jsx';
import ResultDisplay from './ResultDisplay.jsx';

const OPERATORS = new Set(['+', '-', '*', '/', '^', '%']);

const BasicCalculator = ({ onRecord, memory, setMemory, historyCommand, onHistoryCommandHandled }) => {
    const [expression, setExpression] = useState('');
    const [error, setError] = useState(null);
    const [justEvaluated, setJustEvaluated] = useState(false);
    const inputRef = useRef(null);

    useEffect(() => {
        if (historyCommand?.entry.mode !== 'basic') return;
        const entry = historyCommand.entry;
        setExpression(
            historyCommand.action === 'result' && typeof entry.meta?.value === 'number'
                ? formatNumber(entry.meta.value, 15)
                : entry.expression
        );
        setError(null);
        setJustEvaluated(false);
        onHistoryCommandHandled?.();
    }, [historyCommand, onHistoryCommandHandled]);

    const preview = useMemo(() => tryEvaluateExpression(expression, { angleMode: 'DEG' }), [expression]);

    const resultValue = preview.ok ? preview.value : null;
    const displayValue = expression.trim() === '' ? '0' : preview.ok ? formatNumber(preview.value) : '—';
    const fraction = resultValue === null ? null : toFraction(resultValue);

    const currentValue = () => {
        if (preview.ok) return preview.value;
        return null;
    };

    const resetForNewEntry = (token) => {
        if (OPERATORS.has(token)) {
            return resultValue === null ? '' : `${formatNumber(resultValue, 15)}${token}`;
        }
        return token === '±' ? '' : token;
    };

    const append = (token) => {
        setError(null);
        setExpression((previous) => {
            const base = justEvaluated ? resetForNewEntry(token) : previous;
            if (token === '±') return base;
            if (base === '0' && /^[0-9.]$/.test(token)) return token;
            return `${base}${token}`;
        });
        setJustEvaluated(false);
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

    const backspace = () => {
        setError(null);
        setJustEvaluated(false);
        setExpression((previous) => previous.slice(0, -1));
    };

    const clear = () => {
        setExpression('');
        setError(null);
        setJustEvaluated(false);
        inputRef.current?.focus();
    };

    const evaluate = () => {
        if (!expression.trim()) return;
        const outcome = tryEvaluateExpression(expression, { angleMode: 'DEG' });
        if (!outcome.ok) {
            setError(outcome.error.message);
            setJustEvaluated(false);
            return;
        }
        setError(null);
        setJustEvaluated(true);
        onRecord?.({
            mode: 'basic',
            expression,
            result: formatNumber(outcome.value),
            meta: { value: outcome.value }
        });
    };

    const memoryValue = () => {
        const value = currentValue();
        if (value === null) return null;
        return value;
    };

    const handleMemoryAdd = (sign) => {
        const value = memoryValue();
        if (value === null) return;
        setMemory((memory || 0) + sign * value);
    };

    const buttons = [
        { key: 'mc', label: 'MC', variant: 'function', onClick: () => setMemory(0), disabled: !memory },
        {
            key: 'mr',
            label: 'MR',
            variant: 'function',
            onClick: () => memory && append(formatNumber(memory, 15)),
            disabled: !memory
        },
        { key: 'm+', label: 'M+', variant: 'function', onClick: () => handleMemoryAdd(1) },
        { key: 'm-', label: 'M−', variant: 'function', onClick: () => handleMemoryAdd(-1) },

        { key: 'clear', label: 'C', variant: 'danger', onClick: clear, ariaLabel: 'Clear' },
        { key: 'lparen', label: '(', variant: 'function', onClick: () => append('(') },
        { key: 'rparen', label: ')', variant: 'function', onClick: () => append(')') },
        { key: 'backspace', label: '⌫', variant: 'danger', onClick: backspace, ariaLabel: 'Backspace' },

        { key: '7', label: '7', onClick: () => append('7') },
        { key: '8', label: '8', onClick: () => append('8') },
        { key: '9', label: '9', onClick: () => append('9') },
        { key: 'divide', label: '÷', variant: 'operator', onClick: () => append('/'), ariaLabel: 'Divide' },

        { key: '4', label: '4', onClick: () => append('4') },
        { key: '5', label: '5', onClick: () => append('5') },
        { key: '6', label: '6', onClick: () => append('6') },
        { key: 'multiply', label: '×', variant: 'operator', onClick: () => append('*'), ariaLabel: 'Multiply' },

        { key: '1', label: '1', onClick: () => append('1') },
        { key: '2', label: '2', onClick: () => append('2') },
        { key: '3', label: '3', onClick: () => append('3') },
        { key: 'minus', label: '−', variant: 'operator', onClick: () => append('-'), ariaLabel: 'Subtract' },

        { key: 'sign', label: '±', variant: 'function', onClick: toggleSign, ariaLabel: 'Toggle positive or negative' },
        { key: '0', label: '0', onClick: () => append('0') },
        { key: 'decimal', label: '.', onClick: () => append('.') },
        { key: 'plus', label: '+', variant: 'operator', onClick: () => append('+'), ariaLabel: 'Add' },

        { key: 'percent', label: '%', variant: 'function', onClick: () => append('%') },
        { key: 'equals', label: '=', variant: 'equals', onClick: evaluate, span: 3, ariaLabel: 'Equals' }
    ];

    return (
        <section className="calc-mode-panel" aria-label="Basic calculator">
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
                placeholder="e.g. 1250 + 18% − (40 × 2)"
                label="Basic calculator expression"
            />

            <ResultDisplay
                value={displayValue}
                error={error}
                fraction={fraction ? `${fraction.numerator}/${fraction.denominator}` : null}
                badges={[memory ? 'M' : null].filter(Boolean)}
                label="Basic result"
            />

            <CalculatorKeypad buttons={buttons} label="Basic calculator keypad" />
        </section>
    );
};

export default BasicCalculator;
