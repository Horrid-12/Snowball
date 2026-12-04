import { ArrowLeftRight, Check, Copy, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { copyText } from '../../utils/calculator/clipboard.js';
import { formatNumber } from '../../utils/calculator/format.js';
import {
    CONVERSION_CATEGORIES,
    convertValue,
    describeTemperature,
    getCategory,
    getUnit,
    unitRatio
} from '../../utils/calculator/unitConversions.js';

const UnitConverter = ({ onRecord, historyCommand, onHistoryCommandHandled }) => {
    const [categoryId, setCategoryId] = useState('length');
    const [fromId, setFromId] = useState('m');
    const [toId, setToId] = useState('ft');
    const [input, setInput] = useState('1');
    const [precision, setPrecision] = useState(10);
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        if (historyCommand?.entry.mode !== 'converter') return;
        const meta = historyCommand.entry.meta || {};
        if (meta.categoryId) {
            setCategoryId(meta.categoryId);
            setFromId(meta.fromId);
            setToId(meta.toId);
            setInput(String(meta.value ?? '1'));
        }
        onHistoryCommandHandled?.();
    }, [historyCommand, onHistoryCommandHandled]);

    const category = getCategory(categoryId);
    const fromUnit = getUnit(category, fromId);
    const toUnit = getUnit(category, toId);

    const conversion = useMemo(() => {
        const numeric = Number(input);
        if (input.trim() === '' || !Number.isFinite(numeric)) {
            return { value: null, error: 'Enter a finite number to convert.' };
        }
        try {
            return { value: convertValue(categoryId, fromUnit.id, toUnit.id, numeric), error: null };
        } catch (error) {
            return { value: null, error: error.message };
        }
    }, [input, categoryId, fromUnit.id, toUnit.id]);

    const ratio = useMemo(() => {
        try {
            return unitRatio(categoryId, fromUnit.id, toUnit.id);
        } catch {
            return null;
        }
    }, [categoryId, fromUnit.id, toUnit.id]);

    const temperatureFormula = describeTemperature(categoryId, fromUnit.id, toUnit.id);
    const formattedResult = conversion.error ? '' : formatNumber(conversion.value, precision);

    const handleCategoryChange = (nextCategoryId) => {
        const nextCategory = getCategory(nextCategoryId);
        setCategoryId(nextCategoryId);
        setFromId(nextCategory.units[0].id);
        setToId(nextCategory.units[1]?.id || nextCategory.units[0].id);
        setSaved(false);
    };

    const handleSwap = () => {
        setFromId(toUnit.id);
        setToId(fromUnit.id);
        if (!conversion.error) setInput(formatNumber(conversion.value, 12));
        setSaved(false);
    };

    const handleSave = () => {
        if (conversion.error) return;
        onRecord?.({
            mode: 'converter',
            expression: `${input} ${fromUnit.symbol} → ${toUnit.symbol}`,
            result: `${formattedResult} ${toUnit.symbol}`,
            meta: { categoryId, fromId: fromUnit.id, toId: toUnit.id, value: Number(input) }
        });
        setSaved(true);
        window.setTimeout(() => setSaved(false), 1600);
    };

    const handleCopy = async () => {
        if (!conversion.error) await copyText(`${formattedResult} ${toUnit.symbol}`);
    };

    return (
        <section className="calc-mode-panel calc-converter" aria-label="Unit converter">
            <div className="calc-category-strip" role="tablist" aria-label="Conversion category">
                {CONVERSION_CATEGORIES.map((categoryOption) => (
                    <button
                        key={categoryOption.id}
                        type="button"
                        role="tab"
                        aria-selected={categoryId === categoryOption.id}
                        className={`calc-chip${categoryId === categoryOption.id ? ' is-active' : ''}`}
                        onClick={() => handleCategoryChange(categoryOption.id)}
                    >
                        {categoryOption.label}
                    </button>
                ))}
            </div>

            <div className="calc-panel-block">
                <div className="calc-converter-grid">
                    <label className="calc-field">
                        <span>From</span>
                        <select value={fromUnit.id} onChange={(event) => setFromId(event.target.value)}>
                            {category.units.map((unit) => (
                                <option key={unit.id} value={unit.id}>
                                    {unit.label} ({unit.symbol})
                                </option>
                            ))}
                        </select>
                    </label>

                    <button
                        type="button"
                        className="calc-swap-button"
                        onClick={handleSwap}
                        title="Swap units"
                        aria-label="Swap units"
                    >
                        <ArrowLeftRight size={18} />
                    </button>

                    <label className="calc-field">
                        <span>To</span>
                        <select value={toUnit.id} onChange={(event) => setToId(event.target.value)}>
                            {category.units.map((unit) => (
                                <option key={unit.id} value={unit.id}>
                                    {unit.label} ({unit.symbol})
                                </option>
                            ))}
                        </select>
                    </label>
                </div>

                <div className="calc-converter-grid calc-converter-values">
                    <label className="calc-field">
                        <span>Value</span>
                        <input
                            type="text"
                            inputMode="decimal"
                            value={input}
                            onChange={(event) => {
                                setInput(event.target.value);
                                setSaved(false);
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    handleSave();
                                }
                            }}
                            placeholder="1"
                        />
                    </label>

                    <div className="calc-equals-mark" aria-hidden="true">
                        =
                    </div>

                    <div className="calc-field">
                        <span>Result</span>
                        <output className="calc-converter-result" aria-live="polite">
                            {conversion.error ? '—' : `${formattedResult} ${toUnit.symbol}`}
                        </output>
                    </div>
                </div>

                {conversion.error ? (
                    <p className="calc-inline-error" role="alert">
                        {conversion.error}
                    </p>
                ) : (
                    <p className="calc-conversion-hint">
                        {temperatureFormula || `1 ${fromUnit.symbol} = ${formatNumber(ratio, 10)} ${toUnit.symbol}`}
                    </p>
                )}

                <div className="calc-inline-actions">
                    <label className="calc-inline-field">
                        <span>Precision</span>
                        <select value={precision} onChange={(event) => setPrecision(Number(event.target.value))}>
                            {[4, 6, 8, 10, 12].map((digits) => (
                                <option key={digits} value={digits}>
                                    {digits} significant digits
                                </option>
                            ))}
                        </select>
                    </label>
                    <button
                        type="button"
                        className="calc-secondary-button"
                        onClick={handleCopy}
                        disabled={Boolean(conversion.error)}
                    >
                        <Copy size={15} /> Copy result
                    </button>
                    <button
                        type="button"
                        className="calc-secondary-button"
                        onClick={handleSave}
                        disabled={Boolean(conversion.error)}
                    >
                        {saved ? <Check size={15} /> : <Save size={15} />} {saved ? 'Saved' : 'Save to history'}
                    </button>
                </div>
            </div>
        </section>
    );
};

export default UnitConverter;
