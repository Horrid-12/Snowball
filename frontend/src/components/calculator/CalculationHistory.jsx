import { RotateCcw, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { clearHistoryForMode } from '../../utils/calculator/history.js';
import { nativeConfirm } from '../../utils/confirm.js';

const MODE_LABELS = {
    basic: 'Basic',
    scientific: 'Scientific',
    programmer: 'Programmer',
    statistics: 'Statistics',
    converter: 'Converter'
};

const formatTimestamp = (timestamp) => {
    try {
        return new Intl.DateTimeFormat(undefined, {
            hour: '2-digit',
            minute: '2-digit',
            month: 'short',
            day: 'numeric'
        }).format(new Date(timestamp));
    } catch {
        return '';
    }
};

const CalculationHistory = ({ entries, activeMode, onUseExpression, onUseResult, onClear, onClose }) => {
    const [scope, setScope] = useState('mode');
    const [query, setQuery] = useState('');

    const visibleEntries = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        return entries.filter((entry) => {
            if (scope === 'mode' && entry.mode !== activeMode) return false;
            if (!normalizedQuery) return true;
            return (
                entry.expression.toLowerCase().includes(normalizedQuery) ||
                entry.result.toLowerCase().includes(normalizedQuery) ||
                (MODE_LABELS[entry.mode] || entry.mode).toLowerCase().includes(normalizedQuery)
            );
        });
    }, [entries, activeMode, scope, query]);

    const handleClear = async () => {
        const target = scope === 'all' ? 'all modes' : `${MODE_LABELS[activeMode] || activeMode} history`;
        const confirmed = await nativeConfirm(`Clear ${target}? This cannot be undone.`, 'Clear calculator history');
        if (!confirmed) return;
        onClear(scope === 'all' ? 'all' : activeMode);
    };

    return (
        <aside className="calc-history" aria-label="Calculation history">
            <div className="calc-history-header">
                <div>
                    <h3>History</h3>
                    <p>{visibleEntries.length} saved</p>
                </div>
                <div className="calc-history-actions">
                    <button
                        type="button"
                        className="calc-icon-button"
                        onClick={handleClear}
                        title="Clear history"
                        aria-label="Clear history"
                        disabled={!entries.length}
                    >
                        <Trash2 size={15} />
                    </button>
                    {onClose && (
                        <button
                            type="button"
                            className="calc-icon-button"
                            onClick={onClose}
                            title="Close history"
                            aria-label="Close history"
                        >
                            <X size={15} />
                        </button>
                    )}
                </div>
            </div>

            <div className="calc-history-filters">
                <button
                    type="button"
                    className={`calc-chip${scope === 'mode' ? ' is-active' : ''}`}
                    onClick={() => setScope('mode')}
                >
                    This mode
                </button>
                <button
                    type="button"
                    className={`calc-chip${scope === 'all' ? ' is-active' : ''}`}
                    onClick={() => setScope('all')}
                >
                    All modes
                </button>
            </div>

            <label className="calc-visually-hidden" htmlFor="calculator-history-search">
                Search history
            </label>
            <input
                id="calculator-history-search"
                className="calc-history-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search history…"
            />

            <div className="calc-history-list">
                {!visibleEntries.length ? (
                    <p className="calc-history-empty">
                        No calculations yet. Results are saved automatically when you press =.
                    </p>
                ) : (
                    visibleEntries.map((entry) => (
                        <article key={entry.id} className="calc-history-entry">
                            <div className="calc-history-entry-top">
                                <span className="calc-badge">{MODE_LABELS[entry.mode] || entry.mode}</span>
                                <time dateTime={new Date(entry.timestamp).toISOString()}>
                                    {formatTimestamp(entry.timestamp)}
                                </time>
                            </div>
                            <p className="calc-history-expression" title={entry.expression}>
                                {entry.expression}
                            </p>
                            <p className="calc-history-result">= {entry.result}</p>
                            <div className="calc-history-entry-actions">
                                {['basic', 'scientific', 'programmer'].includes(entry.mode) && (
                                    <button
                                        type="button"
                                        className="calc-link-button"
                                        onClick={() => onUseResult(entry)}
                                        title="Insert this result into the expression"
                                    >
                                        Use result
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="calc-link-button"
                                    onClick={() => onUseExpression(entry)}
                                    title="Load the original expression"
                                >
                                    <RotateCcw size={13} /> Load
                                </button>
                            </div>
                        </article>
                    ))
                )}
            </div>
        </aside>
    );
};

export { clearHistoryForMode };
export default CalculationHistory;
