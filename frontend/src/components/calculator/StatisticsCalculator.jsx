import { Check, Copy, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { copyText } from '../../utils/calculator/clipboard.js';
import { formatFraction, formatGrouped, formatNumber } from '../../utils/calculator/format.js';
import {
    combinations,
    computeStatistics,
    parseDataset,
    permutations,
    probability
} from '../../utils/calculator/statistics.js';

const StatCard = ({ label, value, note }) => (
    <div className="calc-stat-card">
        <span>{label}</span>
        <strong>{value}</strong>
        {note && <small>{note}</small>}
    </div>
);

const StatisticsCalculator = ({ onRecord, historyCommand, onHistoryCommandHandled }) => {
    const [dataset, setDataset] = useState('12, 15, 18, 22, 22, 25, 31, 34');
    const [sample, setSample] = useState(true);
    const [n, setN] = useState('10');
    const [r, setR] = useState('3');
    const [favorable, setFavorable] = useState('1');
    const [total, setTotal] = useState('6');
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        if (historyCommand?.entry.mode !== 'statistics') return;
        if (historyCommand.entry.meta?.dataset) setDataset(historyCommand.entry.meta.dataset);
        if (typeof historyCommand.entry.meta?.sample === 'boolean') setSample(historyCommand.entry.meta.sample);
        onHistoryCommandHandled?.();
    }, [historyCommand, onHistoryCommandHandled]);

    const parsed = useMemo(() => parseDataset(dataset), [dataset]);
    const stats = useMemo(() => computeStatistics(parsed.values, { sample }), [parsed.values, sample]);

    const combinatorics = useMemo(() => {
        try {
            const nValue = Number(n);
            const rValue = Number(r);
            return {
                n: combinations(nValue, rValue),
                p: permutations(nValue, rValue),
                error: null
            };
        } catch (error) {
            return { n: null, p: null, error: error.message };
        }
    }, [n, r]);

    const probabilityResult = useMemo(() => {
        try {
            return { value: probability(Number(favorable), Number(total)), error: null };
        } catch (error) {
            return { value: null, error: error.message };
        }
    }, [favorable, total]);

    const varianceLabel = sample ? 'Sample variance (n − 1)' : 'Population variance (n)';
    const deviationLabel = sample ? 'Sample std. deviation (n − 1)' : 'Population std. deviation (n)';
    const modeText = stats.mode.length ? stats.mode.map((value) => formatNumber(value)).join(', ') : 'None';

    const summary = [
        `n = ${stats.count}`,
        `mean = ${formatNumber(stats.mean)}`,
        `median = ${formatNumber(stats.median)}`,
        `mode = ${modeText}`,
        `range = ${formatNumber(stats.range)}`,
        `variance = ${formatNumber(stats.variance)}`,
        `std. dev. = ${formatNumber(stats.standardDeviation)}`
    ].join(', ');

    const handleCopySummary = async () => {
        await copyText(summary);
    };

    const handleSave = () => {
        onRecord?.({
            mode: 'statistics',
            expression: `Dataset [${parsed.values.join(', ')}] (${sample ? 'sample' : 'population'})`,
            result: summary,
            meta: { dataset, sample }
        });
        setSaved(true);
        window.setTimeout(() => setSaved(false), 1600);
    };

    return (
        <section className="calc-mode-panel calc-stats" aria-label="Statistics calculator">
            <div className="calc-panel-block">
                <div className="calc-panel-heading">
                    <div>
                        <h3>Data set</h3>
                        <p>Separate values with commas, spaces, or new lines.</p>
                    </div>
                    <fieldset className="calc-segmented" aria-label="Variance type">
                        <button
                            type="button"
                            className={`calc-chip${sample ? ' is-active' : ''}`}
                            onClick={() => setSample(true)}
                            aria-pressed={sample}
                        >
                            Sample
                        </button>
                        <button
                            type="button"
                            className={`calc-chip${!sample ? ' is-active' : ''}`}
                            onClick={() => setSample(false)}
                            aria-pressed={!sample}
                        >
                            Population
                        </button>
                    </fieldset>
                </div>

                <label className="calc-visually-hidden" htmlFor="calculator-dataset">
                    Data set
                </label>
                <textarea
                    id="calculator-dataset"
                    className="calc-dataset-input"
                    value={dataset}
                    onChange={(event) => setDataset(event.target.value)}
                    rows={3}
                    placeholder="e.g. 12, 15, 18, 22, 22, 25"
                />

                {parsed.invalid.length > 0 && (
                    <p className="calc-inline-error" role="alert">
                        Ignored invalid {parsed.invalid.length === 1 ? 'value' : 'values'}: {parsed.invalid.join(', ')}
                    </p>
                )}

                {stats.count === 0 ? (
                    <p className="calc-empty-note">Enter at least one number to see statistics.</p>
                ) : (
                    <>
                        <div className="calc-stat-grid">
                            <StatCard label="Count (n)" value={formatGrouped(stats.count)} />
                            <StatCard label="Mean (x̄)" value={formatNumber(stats.mean)} />
                            <StatCard label="Median" value={formatNumber(stats.median)} />
                            <StatCard
                                label="Mode"
                                value={modeText}
                                note={stats.mode.length > 1 ? 'Multimodal' : undefined}
                            />
                            <StatCard label="Range" value={formatNumber(stats.range)} note="max − min" />
                            <StatCard label="Sum" value={formatNumber(stats.sum)} />
                            <StatCard
                                label={varianceLabel}
                                value={stats.variance === null ? '—' : formatNumber(stats.variance)}
                                note={sample && stats.count < 2 ? 'Needs at least 2 values' : undefined}
                            />
                            <StatCard
                                label={deviationLabel}
                                value={stats.standardDeviation === null ? '—' : formatNumber(stats.standardDeviation)}
                                note={sample ? '√(Σ(x − x̄)² / (n − 1))' : '√(Σ(x − x̄)² / n)'}
                            />
                            <StatCard
                                label="Q1"
                                value={stats.q1 === null ? '—' : formatNumber(stats.q1)}
                                note="Lower quartile"
                            />
                            <StatCard
                                label="Q3"
                                value={stats.q3 === null ? '—' : formatNumber(stats.q3)}
                                note="Upper quartile"
                            />
                            <StatCard label="Minimum" value={formatNumber(stats.min)} />
                            <StatCard label="Maximum" value={formatNumber(stats.max)} />
                        </div>

                        <div className="calc-inline-actions">
                            <button type="button" className="calc-secondary-button" onClick={handleCopySummary}>
                                <Copy size={15} /> Copy summary
                            </button>
                            <button type="button" className="calc-secondary-button" onClick={handleSave}>
                                {saved ? <Check size={15} /> : <Save size={15} />} {saved ? 'Saved' : 'Save to history'}
                            </button>
                        </div>
                    </>
                )}
            </div>

            <div className="calc-two-column">
                <div className="calc-panel-block">
                    <div className="calc-panel-heading">
                        <div>
                            <h3>Combinatorics</h3>
                            <p>Order matters for permutations; it does not for combinations.</p>
                        </div>
                    </div>
                    <div className="calc-input-row">
                        <label>
                            <span>n</span>
                            <input
                                type="number"
                                min="0"
                                step="1"
                                value={n}
                                onChange={(event) => setN(event.target.value)}
                            />
                        </label>
                        <label>
                            <span>r</span>
                            <input
                                type="number"
                                min="0"
                                step="1"
                                value={r}
                                onChange={(event) => setR(event.target.value)}
                            />
                        </label>
                    </div>
                    {combinatorics.error ? (
                        <p className="calc-inline-error" role="alert">
                            {combinatorics.error}
                        </p>
                    ) : (
                        <div className="calc-stat-grid calc-stat-grid-compact">
                            <StatCard
                                label="Combinations nCr"
                                value={formatNumber(combinatorics.n)}
                                note="n! / (r!(n − r)!)"
                            />
                            <StatCard
                                label="Permutations nPr"
                                value={formatNumber(combinatorics.p)}
                                note="n! / (n − r)!"
                            />
                        </div>
                    )}
                </div>

                <div className="calc-panel-block">
                    <div className="calc-panel-heading">
                        <div>
                            <h3>Probability</h3>
                            <p>P(A) = favourable outcomes ÷ total outcomes.</p>
                        </div>
                    </div>
                    <div className="calc-input-row">
                        <label>
                            <span>Favourable</span>
                            <input
                                type="number"
                                min="0"
                                step="1"
                                value={favorable}
                                onChange={(event) => setFavorable(event.target.value)}
                            />
                        </label>
                        <label>
                            <span>Total</span>
                            <input
                                type="number"
                                min="1"
                                step="1"
                                value={total}
                                onChange={(event) => setTotal(event.target.value)}
                            />
                        </label>
                    </div>
                    {probabilityResult.error ? (
                        <p className="calc-inline-error" role="alert">
                            {probabilityResult.error}
                        </p>
                    ) : (
                        <div className="calc-stat-grid calc-stat-grid-compact">
                            <StatCard
                                label="P(A)"
                                value={formatNumber(probabilityResult.value.probability, 10)}
                                note={formatFraction(probabilityResult.value.fraction)}
                            />
                            <StatCard
                                label="P(A) as %"
                                value={`${formatNumber(probabilityResult.value.percent, 10)}%`}
                            />
                            <StatCard
                                label="P(not A)"
                                value={formatNumber(probabilityResult.value.complement, 10)}
                                note={`${formatNumber(probabilityResult.value.complementPercent, 10)}%`}
                            />
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
};

export default StatisticsCalculator;
