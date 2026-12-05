import { Capacitor } from '@capacitor/core';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { isTauriDesktop } from '../config.js';
import { normalizeDynamicStyle, saveDynamicStyle } from './MonetEngine.js';
import { setTagsFollowTheme } from './tagColors.js';
import {
    isHexColor,
    loadThemeOverrides,
    normalizeThemeId,
    normalizeThemeIntensity,
    normalizeThemeStyle,
    saveThemeIntensity,
    saveThemeOverrides,
    saveThemeStyle,
    THEME_TOKENS
} from './themeTokens.js';

const isNativeAndroidRuntime =
    typeof window !== 'undefined' &&
    window.Capacitor &&
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === 'android';

const parseStoredJson = (value, fallback = null) => {
    if (!value) return fallback;
    if (typeof value === 'object') return value;
    try {
        return JSON.parse(value);
    } catch (_error) {
        return fallback;
    }
};

const decodeBase64Utf8 = (value = '') => {
    try {
        return decodeURIComponent(escape(atob(value)));
    } catch (_error) {
        return atob(value);
    }
};

const readBackupTextFromBrowserPicker = () =>
    new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.onchange = async (event) => {
            const file = event.target.files?.[0];
            if (!file) {
                resolve(null);
                return;
            }
            try {
                resolve(await file.text());
            } catch (error) {
                reject(error);
            }
        };
        input.click();
    });

/**
 * Reads a Snowball themes+tags backup file using the platform-native picker
 * (Tauri dialog, Android file picker, File System Access, or a plain file
 * input). Resolves null when the user cancels.
 */
export const readThemesAndTagsBackupText = async () => {
    if (isTauriDesktop) {
        const selectedPath = await openDialog({
            multiple: false,
            filters: [{ name: 'JSON', extensions: ['json'] }]
        });
        if (!selectedPath || Array.isArray(selectedPath)) return null;
        return readTextFile(selectedPath);
    }

    if (isNativeAndroidRuntime) {
        const result = await FilePicker.pickFiles({
            types: ['application/json', 'text/plain'],
            multiple: false,
            readData: true
        });
        const file = result.files?.[0];
        if (!file?.data) return null;
        return decodeBase64Utf8(file.data);
    }

    if (typeof window !== 'undefined' && 'showOpenFilePicker' in window) {
        const [fileHandle] = await window.showOpenFilePicker({
            multiple: false,
            types: [
                {
                    description: 'Snowball theme backup',
                    accept: { 'application/json': ['.json'] }
                }
            ]
        });
        const file = await fileHandle.getFile();
        return file.text();
    }

    return readBackupTextFromBrowserPicker();
};

/**
 * Applies a themes+tags backup object through the same callbacks the
 * Settings screen uses, so the theme changes live without a reload.
 * Returns a summary of what was applied (nulls for untouched fields).
 */
export const applyThemesAndTagsBackup = (data, callbacks = {}) => {
    if (!data || typeof data !== 'object') {
        throw new Error('Invalid backup file.');
    }

    const {
        setTheme,
        onThemeStyleChange,
        onVisualIntensityChange,
        onDynamicStyleChange,
        setCustomColors,
        onImportThemeOverrides,
        onThemePresetChange,
        onTagsFollowThemeChange
    } = callbacks;

    const applied = {
        theme: null,
        themeStyle: null,
        visualIntensity: null,
        dynamicColorStyle: null,
        customColors: null,
        themePreset: null,
        tagNames: []
    };

    if (data.theme) {
        const restoredTheme = normalizeThemeId(data.theme, 'riff');
        localStorage.setItem('snowball_theme', restoredTheme);
        if (setTheme) setTheme(restoredTheme);
        applied.theme = restoredTheme;
    }

    if (data.themeStyle) {
        const restoredStyle = normalizeThemeStyle(data.themeStyle);
        saveThemeStyle(restoredStyle);
        if (onThemeStyleChange) onThemeStyleChange(restoredStyle);
        applied.themeStyle = restoredStyle;
    }

    if (data.visualIntensity) {
        const restoredIntensity = normalizeThemeIntensity(data.visualIntensity);
        saveThemeIntensity(restoredIntensity);
        if (onVisualIntensityChange) onVisualIntensityChange(restoredIntensity);
        applied.visualIntensity = restoredIntensity;
    }

    if (data.dynamicColorStyle) {
        const restoredDynamicStyle = normalizeDynamicStyle(data.dynamicColorStyle);
        saveDynamicStyle(restoredDynamicStyle);
        if (onDynamicStyleChange) onDynamicStyleChange(restoredDynamicStyle);
        applied.dynamicColorStyle = restoredDynamicStyle;
    }

    if (data.customColors) {
        const nextCustomColors =
            typeof data.customColors === 'string' ? parseStoredJson(data.customColors, null) : data.customColors;
        if (nextCustomColors) {
            localStorage.setItem('snowball_custom_colors', JSON.stringify(nextCustomColors));
            if (setCustomColors) setCustomColors(nextCustomColors);
            applied.customColors = nextCustomColors;
        }
    }

    if (data.themeOverrides) {
        const nextOverrides =
            typeof data.themeOverrides === 'string' ? parseStoredJson(data.themeOverrides, null) : data.themeOverrides;
        if (nextOverrides && typeof nextOverrides === 'object') {
            // Normalize + validate every value before it can reach the DOM.
            const normalizedBuckets = loadThemeOverrides();
            Object.keys(normalizedBuckets).forEach((themeId) => {
                if (themeId === '__v') return;
                const bucket = nextOverrides[themeId];
                normalizedBuckets[themeId] = {};
                if (bucket && typeof bucket === 'object') {
                    Object.entries(bucket).forEach(([key, value]) => {
                        const match = THEME_TOKENS.find((token) => token.key === key);
                        if (!match) return;
                        const normalized = typeof value === 'string' && isHexColor(value) ? value.toLowerCase() : null;
                        if (normalized) normalizedBuckets[themeId][key] = normalized;
                    });
                }
            });
            localStorage.setItem('snowball_theme_overrides', JSON.stringify(normalizedBuckets));
            saveThemeOverrides(normalizedBuckets);
            if (onImportThemeOverrides) onImportThemeOverrides(normalizedBuckets);
        }
    }

    if (typeof data.themePreset === 'string' && data.themePreset) {
        localStorage.setItem('snowball_theme_preset', data.themePreset);
        if (onThemePresetChange) onThemePresetChange(data.themePreset);
        applied.themePreset = data.themePreset;
    }

    if (data.tagColors) {
        const nextTagColors = typeof data.tagColors === 'string' ? parseStoredJson(data.tagColors, {}) : data.tagColors;
        const serializedTagColors = JSON.stringify(nextTagColors || {});
        localStorage.setItem('snowball_tag_colors', serializedTagColors);
        localStorage.setItem('snowball_tag_colors_v2', serializedTagColors);
        applied.tagNames = Object.keys(nextTagColors || {});
    }

    if (typeof data.tagsFollowTheme === 'boolean') {
        if (onTagsFollowThemeChange) onTagsFollowThemeChange(data.tagsFollowTheme);
        setTagsFollowTheme(data.tagsFollowTheme);
    }

    return applied;
};
