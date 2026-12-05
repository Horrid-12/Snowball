import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { getTagColor, loadTagColors, normalizeHexColor } from '../../utils/tagColors.js';

export default function ListEditor({
    label,
    hint,
    placeholder,
    items = [],
    onChange,
    addLabel = 'Add',
    maxItems = 20,
    emptyCopy = 'Nothing added yet.'
}) {
    const [draft, setDraft] = useState('');
    const inputId = useId();
    const tagColors = loadTagColors();

    const add = () => {
        const value = draft.trim();
        if (!value) return;
        if (items.some((item) => item.toLowerCase() === value.toLowerCase())) {
            setDraft('');
            return;
        }
        onChange([...items, value].slice(0, maxItems));
        setDraft('');
    };

    return (
        <div className="onboarding-field">
            <label htmlFor={inputId}>{label}</label>
            {hint ? <p className="onboarding-hint">{hint}</p> : null}
            <div className="onboarding-inline-input">
                <input
                    id={inputId}
                    type="text"
                    value={draft}
                    placeholder={placeholder}
                    maxLength={60}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            add();
                        }
                    }}
                />
                <button type="button" className="onboarding-small-button" onClick={add} disabled={!draft.trim()}>
                    <Plus size={15} /> {addLabel}
                </button>
            </div>
            {items.length > 0 ? (
                <div className="onboarding-chip-list">
                    {items.map((item) => {
                        const tagColor = normalizeHexColor(getTagColor(item, tagColors));
                        return (
                            <span
                                key={item}
                                className="onboarding-chip"
                                style={{
                                    background: `color-mix(in srgb, ${tagColor} 22%, transparent)`,
                                    borderColor: tagColor
                                }}
                            >
                                <span
                                    className="onboarding-tag-dot"
                                    style={{ background: tagColor }}
                                    aria-hidden="true"
                                />
                                {item}
                                <button
                                    type="button"
                                    aria-label={`Remove ${item}`}
                                    onClick={() => onChange(items.filter((value) => value !== item))}
                                >
                                    <X size={12} />
                                </button>
                            </span>
                        );
                    })}
                </div>
            ) : (
                <p className="onboarding-empty-copy">{emptyCopy}</p>
            )}
        </div>
    );
}
