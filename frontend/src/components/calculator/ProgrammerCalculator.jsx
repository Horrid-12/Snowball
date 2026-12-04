import { useEffect, useMemo, useRef, useState } from 'react';
import {
    BIT_WIDTHS,
    bitGroups,
    describeProgrammerValue,
    evaluateProgrammerSafe,
    formatBigIntBase,
    PROGRAMMER_BASES,
    toggleBit,
    toUnsigned
} from '../../utils/calculator/programmer.js';
import CalculatorKeypad from './CalculatorKeypad.jsx';
import ExpressionDisplay from './ExpressionDisplay.jsx';
import ResultDisplay from './ResultDisplay.jsx';

const BASE_LABELS = { 2: 'BIN', 8: 'OCT', 10: 'DEC', 16: 'HEX' };
const OPERATORS = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '~', '<<', '>>', '>>>']);

const ProgrammerCalculator = ({ onRecord, historyCommand, onHistoryCommandHandled }) => {
    const [base, setBase] = useState(10);
    const [bitWidth, setBitWidth] = useState(32);
    const [signed, setSigned] = useState(false);
    const [expression, setExpression] = useState('0');
    const [lastValue, setLastValue] = useState(0n);
    const [error, setError] = useState(null);
    const [justEvaluated, setJustEvaluated] = useState(false);
    const inputRef = useRef(null);

    const parsed = useMemo(
        () => evaluateProgrammerSafe(expression || '0', { base, bitWidth, signed }),
        [expression, base, bitWidth, signed]
    );

    const value = parsed.ok ? parsed.value : toUnsigned(lastValue, bitWidth);
    const described = describeProgrammerValue(value, { bitWidth, signed });

    useEffect(() => {
        if (historyCommand?.entry.mode !== 'programmer') return;
        const entry = historyCommand.entry;
        if (entry.meta?.base && PROGRAMMER_BASES.includes(entry.meta.base)) setBase(entry.meta.base);
        if (entry.meta?.bitWidth && BIT_WIDTHS.includes(entry.meta.bitWidth)) setBitWidth(entry.meta.bitWidth);
        if (typeof entry.meta?.signed === 'boolean') setSigned(entry.meta.signed);
        setExpression(
            historyCommand.action === 'result'
                ? String(entry.result).replace(/[^\dA-Fa-f]/g, '') || '0'
                : entry.expression
        );
        setJustEvaluated(false);
        setError(null);
        onHistoryCommandHandled?.();
    }, [historyCommand, onHistoryCommandHandled]);

    const append = (token) => {
        setError(null);
        setExpression((previous) => {
            let source = previous;
            if (justEvaluated) {
                if (OPERATORS.has(token) && token !== '~') {
                    source = formatBigIntBase(value, base, { group: false });
                } else if (token === '~') {
                    source = '';
                } else {
                    source = '';
                }
            }
            if (token === '~') return `${source}~`;
            if (source === '0' && /^[0-9A-Fa-f]$/.test(token)) return token;
            return `${source}${token}`;
        });
        setJustEvaluated(false);
    };

    const clear = () => {
        setExpression('');
        setError(null);
        setJustEvaluated(false);
        setLastValue(0n);
        inputRef.current?.focus();
    };

    const backspace = () => {
        setError(null);
        setJustEvaluated(false);
        setExpression((previous) => previous.slice(0, -1));
    };

    const evaluate = () => {
        const outcome = evaluateProgrammerSafe(expression || '0', { base, bitWidth, signed });
        if (!outcome.ok) {
            setError(outcome.error.message);
            setJustEvaluated(false);
            return;
        }
        setError(null);
        setLastValue(outcome.value);
        setJustEvaluated(true);
        onRecord?.({
            mode: 'programmer',
            expression,
            result: formatBigIntBase(outcome.value, base, { group: false }),
            meta: { base, bitWidth, signed }
        });
    };

    const handleBaseChange = (nextBase) => {
        setBase(nextBase);
        setError(null);
        setJustEvaluated(false);
        setExpression(formatBigIntBase(value, nextBase, { group: false }));
    };

    const handleWidthChange = (nextWidth) => {
        const nextValue = toUnsigned(value, nextWidth);
        setBitWidth(nextWidth);
        setLastValue(nextValue);
        setExpression(formatBigIntBase(nextValue, base, { group: false }));
        setError(null);
    };

    const handleToggleBit = (bitIndex) => {
        const nextValue = toggleBit(value, bitIndex, bitWidth);
        setLastValue(nextValue);
        setExpression(formatBigIntBase(nextValue, base, { group: false }));
        setError(null);
        setJustEvaluated(false);
    };

    const toggleSign = () => {
        const nextValue = toUnsigned(-value, bitWidth);
        setLastValue(nextValue);
        setExpression(formatBigIntBase(nextValue, base, { group: false }));
        setError(null);
        setJustEvaluated(false);
    };

    const digitButtons = Array.from({ length: 16 }, (_, digit) => {
        const label = digit.toString(16).toUpperCase();
        const disabled = digit >= base;
        return {
            key: `digit-${label}`,
            label,
            variant: disabled ? 'action' : 'number',
            onClick: () => append(label),
            disabled,
            ariaLabel: `Digit ${label} in base ${base}`
        };
    });

    const buttons = [
        { key: 'and', label: 'AND', variant: 'operator', onClick: () => append('&'), ariaLabel: 'Bitwise AND' },
        { key: 'or', label: 'OR', variant: 'operator', onClick: () => append('|'), ariaLabel: 'Bitwise OR' },
        { key: 'xor', label: 'XOR', variant: 'operator', onClick: () => append('^'), ariaLabel: 'Bitwise XOR' },
        { key: 'not', label: 'NOT', variant: 'operator', onClick: () => append('~'), ariaLabel: 'Bitwise NOT' },
        { key: 'shl', label: '<<', variant: 'operator', onClick: () => append('<<'), ariaLabel: 'Shift left' },
        { key: 'shr', label: '>>', variant: 'operator', onClick: () => append('>>'), ariaLabel: 'Shift right' },
        {
            key: 'ushr',
            label: '>>>',
            variant: 'operator',
            onClick: () => append('>>>'),
            ariaLabel: 'Unsigned shift right'
        },

        { key: 'lparen', label: '(', variant: 'function', onClick: () => append('(') },
        { key: 'rparen', label: ')', variant: 'function', onClick: () => append(')') },
        { key: 'mod', label: 'mod', variant: 'function', onClick: () => append('%'), ariaLabel: 'Remainder' },
        { key: 'clear', label: 'C', variant: 'danger', onClick: clear, ariaLabel: 'Clear' },
        { key: 'backspace', label: '⌫', variant: 'danger', onClick: backspace, ariaLabel: 'Backspace' },
        { key: 'sign', label: '±', variant: 'function', onClick: toggleSign, ariaLabel: 'Two’s complement negation' },

        ...digitButtons,

        { key: 'divide', label: '÷', variant: 'operator', onClick: () => append('/'), ariaLabel: 'Divide' },
        { key: 'multiply', label: '×', variant: 'operator', onClick: () => append('*'), ariaLabel: 'Multiply' },
        { key: 'minus', label: '−', variant: 'operator', onClick: () => append('-'), ariaLabel: 'Subtract' },
        { key: 'plus', label: '+', variant: 'operator', onClick: () => append('+'), ariaLabel: 'Add' },
        { key: 'equals', label: '=', variant: 'equals', onClick: evaluate, span: 2, ariaLabel: 'Equals' }
    ];

    return (
        <section className="calc-mode-panel" aria-label="Programmer calculator">
            <div className="calc-mode-toolbar calc-programmer-toolbar">
                <fieldset className="calc-segmented" aria-label="Number base">
                    {PROGRAMMER_BASES.map((baseOption) => (
                        <button
                            key={baseOption}
                            type="button"
                            className={`calc-chip${base === baseOption ? ' is-active' : ''}`}
                            onClick={() => handleBaseChange(baseOption)}
                            aria-pressed={base === baseOption}
                        >
                            {BASE_LABELS[baseOption]}
                        </button>
                    ))}
                </fieldset>

                <label className="calc-inline-field">
                    <span>Width</span>
                    <select value={bitWidth} onChange={(event) => handleWidthChange(Number(event.target.value))}>
                        {BIT_WIDTHS.map((width) => (
                            <option key={width} value={width}>
                                {width}-bit
                            </option>
                        ))}
                    </select>
                </label>

                <button
                    type="button"
                    className={`calc-chip${signed ? ' is-active' : ''}`}
                    onClick={() => setSigned((previous) => !previous)}
                    aria-pressed={signed}
                    title="Interpret the most significant bit as a sign bit"
                >
                    {signed ? 'Signed' : 'Unsigned'}
                </button>
            </div>

            <ExpressionDisplay
                value={expression}
                onChange={(next) => {
                    setExpression(next);
                    setError(null);
                    setJustEvaluated(false);
                }}
                onSubmit={evaluate}
                onEscape={clear}
                inputRef={inputRef}
                placeholder={`Enter a base-${base} integer expression…`}
                label="Programmer calculator expression"
            />

            <ResultDisplay
                value={`${described.decimal} (${BASE_LABELS[base]})`}
                error={error}
                badges={[`${bitWidth}-bit`, signed ? 'Signed' : 'Unsigned', BASE_LABELS[base]]}
                label="Programmer result"
                hint="Values wrap to the selected width. NOT and ± use two’s complement."
            >
                <div className="calc-programmer-bases">
                    <div>
                        <span>DEC</span>
                        <strong>{described.decimal}</strong>
                    </div>
                    <div>
                        <span>HEX</span>
                        <strong>{described.hex}</strong>
                    </div>
                    <div>
                        <span>OCT</span>
                        <strong>{described.octal}</strong>
                    </div>
                    <div>
                        <span>BIN</span>
                        <strong>{described.binary}</strong>
                    </div>
                    {signed && (
                        <div>
                            <span>Signed decimal</span>
                            <strong>{described.signedDecimal}</strong>
                        </div>
                    )}
                </div>

                <fieldset className="calc-bit-grid" aria-label="Toggle individual bits">
                    {bitGroups(value, bitWidth).map((group) => (
                        <div key={`group-${group[0]?.index ?? 0}`} className="calc-bit-group">
                            {group.map(({ bit, index }) => (
                                <button
                                    key={`bit-${index}`}
                                    type="button"
                                    className={`calc-bit${bit === '1' ? ' is-on' : ''}`}
                                    onClick={() => handleToggleBit(index)}
                                    aria-label={`Bit ${index} is ${bit}. Toggle it.`}
                                    aria-pressed={bit === '1'}
                                >
                                    {bit}
                                </button>
                            ))}
                        </div>
                    ))}
                </fieldset>
                <p className="calc-bit-hint">Click any bit to toggle it. MSB is on the left; bit 0 is on the right.</p>
            </ResultDisplay>

            <CalculatorKeypad
                buttons={buttons}
                label="Programmer calculator keypad"
                className="calc-keypad-programmer"
            />
        </section>
    );
};

export default ProgrammerCalculator;
