export const PDF_VIEWER_MODE_STORAGE_KEY = 'snowball_pdf_reading_mode';

export const PDF_READING_MODES = [
    { id: 'original', label: 'Original', filter: 'none' },
    { id: 'dark', label: 'Dark', filter: 'invert(0.92) hue-rotate(180deg)' },
    { id: 'oled', label: 'OLED Black', filter: 'invert(1) hue-rotate(180deg) contrast(1.15)' },
    { id: 'high-contrast', label: 'High Contrast', filter: 'grayscale(1) invert(1) contrast(1.3)' }
];

export const PDF_ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export const PDF_MIN_SCALE = 0.25;
export const PDF_MAX_SCALE = 5;

export function normalizePdfReadingMode(mode) {
    return PDF_READING_MODES.some((entry) => entry.id === mode) ? mode : 'original';
}

export function getPdfReadingMode(mode) {
    return PDF_READING_MODES.find((entry) => entry.id === mode) || PDF_READING_MODES[0];
}

export function getPdfReadingModeFilter(mode) {
    return getPdfReadingMode(mode).filter;
}

export function readStoredPdfReadingMode(storage) {
    try {
        const store = storage ?? globalThis.localStorage;
        return normalizePdfReadingMode(store?.getItem(PDF_VIEWER_MODE_STORAGE_KEY));
    } catch {
        return 'original';
    }
}

export function persistPdfReadingMode(mode, storage) {
    try {
        const store = storage ?? globalThis.localStorage;
        store?.setItem(PDF_VIEWER_MODE_STORAGE_KEY, normalizePdfReadingMode(mode));
    } catch {
        // Persistence is best-effort when storage is unavailable.
    }
}

export function clampPdfScale(scale) {
    const value = Number(scale);
    if (!Number.isFinite(value) || value <= 0) return 1;
    return Math.min(PDF_MAX_SCALE, Math.max(PDF_MIN_SCALE, value));
}

export function computePdfFitScale({
    mode,
    containerWidth,
    containerHeight,
    pageWidth,
    pageHeight,
    padding = 24
}) {
    if (!pageWidth || !pageHeight || !containerWidth) return 1;
    const availableWidth = Math.max(40, containerWidth - padding * 2);
    const widthScale = availableWidth / pageWidth;
    if (mode === 'fit-page' && containerHeight) {
        const availableHeight = Math.max(40, containerHeight - padding * 2);
        return clampPdfScale(Math.min(widthScale, availableHeight / pageHeight));
    }
    return clampPdfScale(widthScale);
}
