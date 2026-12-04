import { Check, Copy } from 'lucide-react';
import React from 'react';
import { copyText } from '../../utils/calculator/clipboard.js';

const ResultDisplay = ({
    value = '0',
    error = null,
    fraction = null,
    badges = [],
    onCopied,
    label = 'Result',
    hint = null,
    children = null
}) => {
    const [copied, setCopied] = React.useState(false);

    const handleCopy = async () => {
        const text = error ? '' : String(value);
        const success = await copyText(text);
        if (success) {
            setCopied(true);
            onCopied?.(text);
            window.setTimeout(() => setCopied(false), 1600);
        }
    };

    return (
        <div className="calc-result" aria-live="polite">
            <div className="calc-result-top">
                <span className="calc-result-label">{label}</span>
                <div className="calc-result-badges">
                    {badges.map((badge) => (
                        <span key={badge} className="calc-badge">
                            {badge}
                        </span>
                    ))}
                </div>
                <button
                    type="button"
                    className="calc-icon-button"
                    onClick={handleCopy}
                    disabled={Boolean(error)}
                    title="Copy result"
                    aria-label="Copy result"
                >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
            </div>

            {error ? (
                <p className="calc-result-error" role="alert">
                    {error}
                </p>
            ) : (
                <output className="calc-result-value" aria-label={label}>
                    {value}
                </output>
            )}

            {!error && fraction && <p className="calc-result-fraction">≈ {fraction}</p>}
            {!error && hint && <p className="calc-result-hint">{hint}</p>}
            {children}
        </div>
    );
};

export default ResultDisplay;
