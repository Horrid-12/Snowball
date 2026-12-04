import { History, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    clearHistoryForMode,
    createHistoryEntry,
    loadHistory,
    prependHistoryEntry
} from '../../utils/calculator/history.js';
import BasicCalculator from './BasicCalculator.jsx';
import CalculationHistory from './CalculationHistory.jsx';
import CalculatorModeSelector, { CALCULATOR_MODES } from './CalculatorModeSelector.jsx';
import ProgrammerCalculator from './ProgrammerCalculator.jsx';
import ScientificCalculator from './ScientificCalculator.jsx';
import StatisticsCalculator from './StatisticsCalculator.jsx';
import UnitConverter from './UnitConverter.jsx';
import './calculator.css';

const MEMORY_KEY = 'snowball_calculator_memory';
const ANGLE_KEY = 'snowball_calculator_angle';

const readStoredNumber = (key) => {
    try {
        const value = Number(window.localStorage.getItem(key));
        return Number.isFinite(value) ? value : 0;
    } catch {
        return 0;
    }
};

const readStoredAngle = () => {
    try {
        return window.localStorage.getItem(ANGLE_KEY) === 'RAD' ? 'RAD' : 'DEG';
    } catch {
        return 'DEG';
    }
};

const CalculatorShell = ({ onClose }) => {
    const [mode, setMode] = useState('basic');
    const [history, setHistory] = useState(() => loadHistory());
    const [memory, setMemory] = useState(() => readStoredNumber(MEMORY_KEY));
    const [angleMode, setAngleMode] = useState(() => readStoredAngle());
    const [showHistory, setShowHistory] = useState(false);
    const [historyCommand, setHistoryCommand] = useState(null);
    const dialogRef = useRef(null);

    useEffect(() => {
        try {
            window.localStorage.setItem(MEMORY_KEY, String(memory || 0));
        } catch {
            /* Storage unavailable. */
        }
    }, [memory]);

    useEffect(() => {
        try {
            window.localStorage.setItem(ANGLE_KEY, angleMode);
        } catch {
            /* Storage unavailable. */
        }
    }, [angleMode]);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            dialogRef.current?.querySelector('input')?.focus();
        }, 30);
        return () => window.clearTimeout(timer);
    }, []);

    const record = useCallback((entry) => {
        setHistory((previous) => prependHistoryEntry(previous, createHistoryEntry(entry)));
    }, []);

    const handleUseHistory = useCallback((entry, action) => {
        setMode(entry.mode);
        setHistoryCommand({ id: `${Date.now()}-${Math.random()}`, action, entry });
        setShowHistory(false);
    }, []);

    const handleHistoryCommandHandled = useCallback(() => {
        setHistoryCommand(null);
    }, []);

    const handleClearHistory = useCallback((targetMode) => {
        setHistory((previous) => clearHistoryForMode(previous, targetMode));
    }, []);

    const activeMode = CALCULATOR_MODES.find((item) => item.id === mode) || CALCULATOR_MODES[0];

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click-to-close is a pointer convenience; Escape and the Close button are the accessible controls.
        <div
            className="calculator-overlay"
            role="presentation"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                ref={dialogRef}
                className="calculator-dialog"
                role="dialog"
                aria-modal="true"
                aria-label="Snowball calculator"
            >
                <header className="calc-header">
                    <div className="calc-title">
                        <span className="calc-title-mark" aria-hidden="true">
                            ∑
                        </span>
                        <div>
                            <h2>Calculator</h2>
                            <p>{activeMode.description}</p>
                        </div>
                    </div>

                    <div className="calc-header-actions">
                        <button
                            type="button"
                            className={`calc-icon-button${showHistory ? ' is-active' : ''}`}
                            onClick={() => setShowHistory((previous) => !previous)}
                            title="Toggle history"
                            aria-label="Toggle calculation history"
                            aria-pressed={showHistory}
                        >
                            <History size={17} />
                            <span>History</span>
                        </button>
                        <button
                            type="button"
                            className="calc-icon-button"
                            onClick={onClose}
                            title="Close calculator"
                            aria-label="Close calculator"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </header>

                <CalculatorModeSelector activeMode={mode} onChange={setMode} />

                <div className={`calc-layout${showHistory ? ' is-history-open' : ''}`}>
                    <div className="calc-main" role="tabpanel" aria-label={`${activeMode.label} calculator`}>
                        {mode === 'basic' && (
                            <BasicCalculator
                                onRecord={record}
                                memory={memory}
                                setMemory={setMemory}
                                historyCommand={historyCommand}
                                onHistoryCommandHandled={handleHistoryCommandHandled}
                            />
                        )}
                        {mode === 'scientific' && (
                            <ScientificCalculator
                                onRecord={record}
                                angleMode={angleMode}
                                setAngleMode={setAngleMode}
                                memory={memory}
                                setMemory={setMemory}
                                historyCommand={historyCommand}
                                onHistoryCommandHandled={handleHistoryCommandHandled}
                            />
                        )}
                        {mode === 'programmer' && (
                            <ProgrammerCalculator
                                onRecord={record}
                                historyCommand={historyCommand}
                                onHistoryCommandHandled={handleHistoryCommandHandled}
                            />
                        )}
                        {mode === 'statistics' && (
                            <StatisticsCalculator
                                onRecord={record}
                                historyCommand={historyCommand}
                                onHistoryCommandHandled={handleHistoryCommandHandled}
                            />
                        )}
                        {mode === 'converter' && (
                            <UnitConverter
                                onRecord={record}
                                historyCommand={historyCommand}
                                onHistoryCommandHandled={handleHistoryCommandHandled}
                            />
                        )}
                    </div>

                    <CalculationHistory
                        entries={history}
                        activeMode={mode}
                        onUseExpression={(entry) => handleUseHistory(entry, 'expression')}
                        onUseResult={(entry) => handleUseHistory(entry, 'result')}
                        onClear={handleClearHistory}
                        onClose={() => setShowHistory(false)}
                    />
                </div>
            </div>
        </div>
    );
};

export default CalculatorShell;
