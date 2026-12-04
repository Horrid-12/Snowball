import { BarChart3, Binary, Calculator, Ruler, Sigma } from 'lucide-react';

export const CALCULATOR_MODES = [
    { id: 'basic', label: 'Basic', icon: Calculator, description: 'Arithmetic, percentages, memory' },
    { id: 'scientific', label: 'Scientific', icon: Sigma, description: 'Trigonometry, logs, powers' },
    { id: 'programmer', label: 'Programmer', icon: Binary, description: 'Bases, bitwise, two’s complement' },
    { id: 'statistics', label: 'Statistics', icon: BarChart3, description: 'Data, probability, combinatorics' },
    { id: 'converter', label: 'Converter', icon: Ruler, description: 'Units, temperature, data storage' }
];

const CalculatorModeSelector = ({ activeMode, onChange }) => (
    <div className="calc-mode-selector" role="tablist" aria-label="Calculator modes">
        {CALCULATOR_MODES.map(({ id, label, icon: Icon, description }) => (
            <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeMode === id}
                className={`calc-mode-tab${activeMode === id ? ' is-active' : ''}`}
                onClick={() => onChange(id)}
                title={description}
            >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
            </button>
        ))}
    </div>
);

export default CalculatorModeSelector;
