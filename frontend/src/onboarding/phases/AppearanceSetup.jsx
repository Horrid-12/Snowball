import { Check, Monitor, Palette, SlidersHorizontal, Upload } from 'lucide-react';
import { useState } from 'react';
import {
    DEFAULT_CUSTOM_COLORS,
    resolveThemeTokens,
    THEME_INTENSITIES,
    THEME_OPTIONS,
    THEME_STYLES
} from '../../utils/themeTokens.js';
import { getTagColor, loadTagColors, saveTagColors, syncTagColorsToServer } from '../../utils/tagColors.js';
import { applyThemesAndTagsBackup, readThemesAndTagsBackupText } from '../../utils/themesTagsBackup.js';
import PhaseLayout from '../components/PhaseLayout.jsx';
import SetupCard from '../components/SetupCard.jsx';
import ToggleRow from '../components/ToggleRow.jsx';

const CUSTOM_FIELDS = [
    { key: 'bg', label: 'Background' },
    { key: 'card', label: 'Card' },
    { key: 'text', label: 'Text' },
    { key: 'accent', label: 'Accent' },
    { key: 'notes', label: 'Notes' }
];

export default function AppearanceSetup({
    state,
    update,
    theme,
    setTheme,
    themeStyle,
    onThemeStyleChange,
    visualIntensity,
    onVisualIntensityChange,
    customColors,
    setCustomColors,
    themeTokens,
    onThemeColorChange,
    onResetThemeColor,
    followSystem,
    onFollowSystemChange,
    canUseDynamic,
    onDynamicStyleChange,
    onThemePresetChange,
    onImportThemeOverrides
}) {
    const [importBusy, setImportBusy] = useState(false);
    const [importMessage, setImportMessage] = useState('');
    const palette = { ...DEFAULT_CUSTOM_COLORS, ...(customColors || {}) };
    const visibleThemes = THEME_OPTIONS.filter((option) => option.id !== 'dynamic' || canUseDynamic);

    const patchAppearance = (patch) => {
        update((current) => ({
            ...current,
            appearance: { ...current.appearance, ...patch }
        }));
    };

    const chooseTheme = (nextTheme) => {
        onFollowSystemChange?.(false);
        setTheme(nextTheme);
        patchAppearance({ theme: nextTheme, followSystem: false });
    };

    const chooseStyle = (nextStyle) => {
        onThemeStyleChange?.(nextStyle);
        patchAppearance({ themeStyle: nextStyle });
    };

    const chooseIntensity = (nextIntensity) => {
        onVisualIntensityChange?.(nextIntensity);
        patchAppearance({ visualIntensity: nextIntensity });
    };

    const changeCustomColor = (key, value) => {
        const next = { ...palette, [key]: value };
        setCustomColors(next);
        patchAppearance({ customColors: next });
    };

    // Same backup format as Settings → Themes & Tags export. Applies live
    // through the shared util, then merges imported tag names into the
    // unified tag list so they also become subjects/colours/defaults.
    const importThemesAndTags = async () => {
        setImportBusy(true);
        setImportMessage('');
        try {
            const text = await readThemesAndTagsBackupText();
            if (!text) return;
            const data = JSON.parse(text);
            const applied = applyThemesAndTagsBackup(data, {
                setTheme,
                onThemeStyleChange,
                onVisualIntensityChange,
                onDynamicStyleChange,
                setCustomColors,
                onImportThemeOverrides,
                onThemePresetChange
            });

            const importedTags = (applied.tagNames || []).map((tag) => String(tag).trim()).filter(Boolean);
            if (importedTags.length > 0) {
                const colors = loadTagColors();
                let colorsChanged = false;
                for (const tag of importedTags) {
                    if (!colors[tag]) {
                        colors[tag] = getTagColor(tag, colors);
                        colorsChanged = true;
                    }
                }
                if (colorsChanged) {
                    saveTagColors(colors);
                    syncTagColorsToServer(colors);
                }
                window.dispatchEvent(new Event('snowball-tag-colors-changed'));
            }

            if (applied.theme) {
                onFollowSystemChange?.(false);
            }
            update((current) => {
                const mergedTags = [...current.workspace.subjects];
                const seenTags = new Set(mergedTags.map((tag) => tag.toLowerCase()));
                for (const tag of importedTags) {
                    if (!seenTags.has(tag.toLowerCase())) {
                        mergedTags.push(tag);
                        seenTags.add(tag.toLowerCase());
                    }
                }
                return {
                    ...current,
                    workspace: { ...current.workspace, subjects: mergedTags, categories: mergedTags },
                    study: { ...current.study, subjects: mergedTags },
                    appearance: {
                        ...current.appearance,
                        ...(applied.theme ? { theme: applied.theme, followSystem: false } : {}),
                        ...(applied.themeStyle ? { themeStyle: applied.themeStyle } : {}),
                        ...(applied.visualIntensity ? { visualIntensity: applied.visualIntensity } : {}),
                        ...(applied.customColors ? { customColors: applied.customColors } : {})
                    }
                };
            });
            setImportMessage(
                `Imported${applied.themePreset ? ' preset' : ''} theme${importedTags.length > 0 ? ` and ${importedTags.length} subject${importedTags.length === 1 ? '' : 's'}` : ''} from backup.`
            );
        } catch (error) {
            console.error('Failed to import themes and tags', error);
            setImportMessage('Invalid or unsupported backup file. Import failed.');
        } finally {
            setImportBusy(false);
        }
    };

    return (
        <PhaseLayout
            phase={{ id: 'appearance', shortTitle: 'Look', title: 'Appearance', description: '' }}
            eyebrow="Phase 5 · Recommended"
            title="Make Snowball yours"
            description="Every change below is applied to the real theme engine immediately. The whole setup screen changes with it, so the preview is not a mock-up."
        >
            <div className="onboarding-grid two appearance-grid">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Monitor size={18} />
                        <div>
                            <h3>Appearance mode</h3>
                            <p>Follow the operating system, or pin a palette.</p>
                        </div>
                    </div>

                    <ToggleRow
                        label="Follow system appearance"
                        description="Switches between the Paper and Dark palettes when your device changes appearance."
                        checked={Boolean(followSystem)}
                        onChange={(enabled) => {
                            onFollowSystemChange?.(enabled);
                            patchAppearance({ followSystem: enabled });
                        }}
                    />

                    <div className="setup-card-grid palette-grid">
                        {visibleThemes.map((option) => {
                            const tokens = resolveThemeTokens(option.id, { customColors: palette });
                            return (
                                <button
                                    key={option.id}
                                    type="button"
                                    className="palette-card"
                                    data-selected={theme === option.id}
                                    onClick={() => chooseTheme(option.id)}
                                    aria-pressed={theme === option.id}
                                >
                                    <span className="palette-swatch" aria-hidden="true">
                                        <span style={{ background: tokens.bg }} />
                                        <span style={{ background: tokens.card }} />
                                        <span style={{ background: tokens.accent }} />
                                        <span style={{ background: tokens.text }} />
                                    </span>
                                    <span className="palette-copy">
                                        <strong>{option.label}</strong>
                                        <small>{option.blurb}</small>
                                    </span>
                                    {theme === option.id ? <Check size={14} /> : null}
                                </button>
                            );
                        })}
                    </div>

                    {theme === 'custom' ? (
                        <div className="custom-color-grid">
                            {CUSTOM_FIELDS.map((field) => (
                                <label key={field.key} className="custom-color-field">
                                    <span>{field.label}</span>
                                    <input
                                        type="color"
                                        value={palette[field.key]}
                                        onChange={(event) => changeCustomColor(field.key, event.target.value)}
                                    />
                                    <code>{palette[field.key]}</code>
                                </label>
                            ))}
                        </div>
                    ) : (
                        <div className="onboarding-field">
                            <label htmlFor="onboarding-accent-override">Accent colour override</label>
                            <div className="onboarding-inline-input">
                                <input
                                    id="onboarding-accent-override"
                                    type="color"
                                    value={
                                        themeTokens?.accent && /^#[0-9a-fA-F]{6}$/.test(themeTokens.accent)
                                            ? themeTokens.accent
                                            : palette.accent
                                    }
                                    onChange={(event) => onThemeColorChange?.('accent', event.target.value)}
                                />
                                <button
                                    type="button"
                                    className="onboarding-small-button"
                                    onClick={() => onResetThemeColor?.('accent')}
                                >
                                    Reset accent
                                </button>
                            </div>
                            <p className="onboarding-hint">
                                Uses Snowball's existing per-theme colour override. Other component colours remain
                                available in Settings.
                            </p>
                        </div>
                    )}
                </section>

                <section className="onboarding-panel sticky-preview">
                    <div className="onboarding-panel-title">
                        <Palette size={18} />
                        <div>
                            <h3>Live preview</h3>
                            <p>This card and the setup shell use the active theme tokens.</p>
                        </div>
                    </div>

                    <div className="theme-preview-card">
                        <span className="theme-preview-kicker">Today</span>
                        <h4>Deep work</h4>
                        <p>2h 15m focused</p>
                        <div className="theme-preview-bars" aria-hidden="true">
                            <span style={{ height: '34%' }} />
                            <span style={{ height: '58%' }} />
                            <span style={{ height: '46%' }} />
                            <span style={{ height: '82%' }} />
                            <span style={{ height: '64%' }} />
                            <span style={{ height: '96%' }} />
                        </div>
                        <span className="theme-preview-button">Start session</span>
                    </div>

                    <div className="onboarding-panel-title spaced">
                        <SlidersHorizontal size={18} />
                        <div>
                            <h3>Structure</h3>
                            <p>Style and intensity are independent of the palette.</p>
                        </div>
                    </div>

                    <div className="setup-card-grid compact-grid">
                        {THEME_STYLES.map((style) => (
                            <SetupCard
                                key={style.id}
                                title={style.label}
                                selected={themeStyle === style.id}
                                onClick={() => chooseStyle(style.id)}
                                compact
                            />
                        ))}
                    </div>

                    <div className="setup-card-grid compact-grid">
                        {THEME_INTENSITIES.map((intensity) => (
                            <SetupCard
                                key={intensity.id}
                                title={intensity.label}
                                selected={visualIntensity === intensity.id}
                                onClick={() => chooseIntensity(intensity.id)}
                                compact
                            />
                        ))}
                    </div>
                </section>
            </div>

            <section className="onboarding-panel">
                <div className="onboarding-panel-title">
                    <Upload size={18} />
                    <div>
                        <h3>Import themes &amp; subjects</h3>
                        <p>
                            Bring a backup exported from Settings → Themes &amp; Subjects. Applies the theme, style,
                            colours, and subject colours live, and adds imported subject names to your unified subject
                            list.
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    className="riff-btn riff-btn-primary"
                    onClick={importThemesAndTags}
                    disabled={importBusy}
                >
                    <Upload size={15} /> {importBusy ? 'Importing…' : 'Import themes & subjects'}
                </button>
                {importMessage ? (
                    <p className="onboarding-hint" role="status">
                        {importMessage}
                    </p>
                ) : null}
                <p className="onboarding-hint">
                    Current subjects: {state.workspace.subjects.length} in your unified list
                    {state.workspace.subjects.length > 0 ? ` (${state.workspace.subjects.join(', ')})` : ''}.
                </p>
            </section>
        </PhaseLayout>
    );
}
