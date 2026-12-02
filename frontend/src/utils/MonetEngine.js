import {
    argbFromHex,
    DynamicScheme,
    hexFromArgb,
    Hct,
    SchemeExpressive,
    SchemeTonalSpot,
    SchemeVibrant,
    TonalPalette,
    Variant
} from '@material/material-color-utilities';

/**
 * Android 13 dynamic color styles.
 *
 * TONAL_SPOT, VIBRANT, and EXPRESSIVE are the official Material Color
 * Utilities schemes. RAINBOW and FRUIT_SALAD are intentionally omitted:
 * Android documents them as unsuitable for wallpaper-derived color extraction.
 *
 * SPRITZ has no Scheme* class in @material/material-color-utilities 0.4.0, so it
 * is built from the same official DynamicScheme + TonalPalette primitives with
 * lower chroma. It is a close approximation, not a byte-for-byte copy of the
 * Android system implementation.
 */
export const DYNAMIC_STYLE_KEY = 'snowball_dynamic_color_style';
export const DEFAULT_DYNAMIC_STYLE = 'VIBRANT';

export const DYNAMIC_COLOR_STYLES = [
    {
        id: 'TONAL_SPOT',
        label: 'Tonal Spot',
        blurb: 'Mid-vibrancy palette with analogous accent colors. Android 12/13 default.'
    },
    {
        id: 'VIBRANT',
        label: 'Vibrant',
        blurb: 'High-vibrancy palette with subtle shifts between related colors.'
    },
    {
        id: 'EXPRESSIVE',
        label: 'Expressive',
        blurb: 'High-vibrancy palette with more varied, unexpected accent relationships.'
    },
    {
        id: 'SPRITZ',
        label: 'Spritz',
        blurb: 'Low-vibrancy palette with a soft wash between colors.'
    }
];

export const DYNAMIC_STYLE_IDS = DYNAMIC_COLOR_STYLES.map((style) => style.id);

export const normalizeDynamicStyle = (value, fallback = DEFAULT_DYNAMIC_STYLE) => {
    const id = String(value || '')
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, '_');
    return DYNAMIC_STYLE_IDS.includes(id) ? id : fallback;
};

export const loadDynamicStyle = () => {
    try {
        return normalizeDynamicStyle(localStorage.getItem(DYNAMIC_STYLE_KEY));
    } catch {
        return DEFAULT_DYNAMIC_STYLE;
    }
};

export const saveDynamicStyle = (style) => {
    try {
        localStorage.setItem(DYNAMIC_STYLE_KEY, normalizeDynamicStyle(style));
        return true;
    } catch {
        return false;
    }
};

const wrapHue = (hue) => ((hue % 360) + 360) % 360;

// DynamicScheme 2021 is the spec Android 13 shipped. The explicit palettes make
// Spritz a low-chroma version of the tonal-spot relationships.
const buildSpritzScheme = (sourceColorHct, isDark) =>
    new DynamicScheme({
        sourceColorHct,
        variant: Variant.TONAL_SPOT,
        contrastLevel: 0,
        isDark,
        primaryPalette: TonalPalette.fromHueAndChroma(sourceColorHct.hue, 18),
        secondaryPalette: TonalPalette.fromHueAndChroma(sourceColorHct.hue, 8),
        tertiaryPalette: TonalPalette.fromHueAndChroma(wrapHue(sourceColorHct.hue + 60), 16),
        neutralPalette: TonalPalette.fromHueAndChroma(sourceColorHct.hue, 2),
        neutralVariantPalette: TonalPalette.fromHueAndChroma(sourceColorHct.hue, 4)
    });

const buildScheme = (sourceColorHct, isDark, styleId) => {
    switch (normalizeDynamicStyle(styleId)) {
        case 'TONAL_SPOT':
            return new SchemeTonalSpot(sourceColorHct, isDark, 0);
        case 'EXPRESSIVE':
            return new SchemeExpressive(sourceColorHct, isDark, 0);
        case 'SPRITZ':
            return buildSpritzScheme(sourceColorHct, isDark);
        case 'VIBRANT':
        default:
            return new SchemeVibrant(sourceColorHct, isDark, 0);
    }
};

const ROLE_KEYS = [
    'primary',
    'primaryDim',
    'onPrimary',
    'primaryContainer',
    'onPrimaryContainer',
    'primaryFixed',
    'primaryFixedDim',
    'onPrimaryFixed',
    'onPrimaryFixedVariant',
    'inversePrimary',
    'secondary',
    'secondaryDim',
    'onSecondary',
    'secondaryContainer',
    'onSecondaryContainer',
    'secondaryFixed',
    'secondaryFixedDim',
    'onSecondaryFixed',
    'onSecondaryFixedVariant',
    'tertiary',
    'tertiaryDim',
    'onTertiary',
    'tertiaryContainer',
    'onTertiaryContainer',
    'tertiaryFixed',
    'tertiaryFixedDim',
    'onTertiaryFixed',
    'onTertiaryFixedVariant',
    'error',
    'errorDim',
    'onError',
    'errorContainer',
    'onErrorContainer',
    'background',
    'onBackground',
    'surface',
    'surfaceDim',
    'surfaceBright',
    'surfaceContainerLowest',
    'surfaceContainerLow',
    'surfaceContainer',
    'surfaceContainerHigh',
    'surfaceContainerHighest',
    'onSurface',
    'surfaceVariant',
    'onSurfaceVariant',
    'inverseSurface',
    'inverseOnSurface',
    'outline',
    'outlineVariant',
    'shadow',
    'scrim',
    'surfaceTint'
];

/**
 * Generates a Material 3 role map from a wallpaper seed.
 *
 * @param {string} seedColor Hex seed (usually Android's system accent)
 * @param {boolean} isDark Whether the target scheme is dark
 * @param {string} styleId TONAL_SPOT | VIBRANT | EXPRESSIVE | SPRITZ
 * @returns {Record<string, string> | null}
 */
export const generateMonetPalette = (seedColor, isDark = true, styleId = DEFAULT_DYNAMIC_STYLE) => {
    try {
        let seed = seedColor;
        if (!seed || typeof seed !== 'string' || !seed.startsWith('#')) {
            seed = '#3b82f6';
        }

        const hct = Hct.fromInt(argbFromHex(seed));
        const scheme = buildScheme(hct, isDark, styleId);
        const palette = {};

        ROLE_KEYS.forEach((key) => {
            const argb = scheme[key];
            if (typeof argb === 'number' && Number.isFinite(argb)) {
                palette[key] = hexFromArgb(argb);
            }
        });

        return palette;
    } catch (error) {
        console.warn('MonetEngine failed, using fallback.', error);
        return null;
    }
};

/**
 * Applies the generated palette to the root document.
 */
export const applyMonetTheme = (palette) => {
    if (!palette) return;
    const root = document.documentElement;
    try {
        Object.entries(palette).forEach(([key, value]) => {
            root.style.setProperty(`--m3-${key}`, value);
            if (value.startsWith('#')) {
                const r = parseInt(value.slice(1, 3), 16) || 0;
                const g = parseInt(value.slice(3, 5), 16) || 0;
                const b = parseInt(value.slice(5, 7), 16) || 0;
                root.style.setProperty(`--m3-${key}-rgb`, `${r}, ${g}, ${b}`);
            }
        });
    } catch (err) {
        console.error('Failed to apply monet theme vars', err);
    }
};

/**
 * Generates an array of harmonious tag colors derived from a Material You seed.
 *
 * The colors rotate the hue in evenly-spaced steps, skipping hues that are
 * too close to the seed (±20°) so tags never clash with the primary accent.
 * Chroma and tone stay within the Material 3 tonal family for a cohesive look.
 *
 * @param {string} seedColor  Hex seed (e.g. '#3b82f6')
 * @param {number} count      Number of colors to generate (default 10)
 * @param {boolean} isDark    Whether we're in dark mode
 * @returns {string[]}        Array of hex colors
 */
export const generateMonetTagPalette = (seedColor, count = 10, isDark = true) => {
    try {
        if (!seedColor || typeof seedColor !== 'string' || !seedColor.startsWith('#')) {
            seedColor = '#3b82f6';
        }

        const seedHct = Hct.fromInt(argbFromHex(seedColor));
        const seedHue = seedHct.hue;

        // Tone and chroma settings that look good on dark/light backgrounds
        // Use a "container-ish" tone so colors are vibrant but not blinding
        const tone = isDark ? 70 : 40;
        const chroma = Math.max(seedHct.chroma * 0.8, 32);

        // Minimum hue distance from seed to avoid clashing with the primary accent
        const HUE_EXCLUSION = 20;

        // Generate candidate hues by stepping around the wheel, skipping the seed zone
        const colors = [];
        // Start at an offset from the seed so the first tag color is clearly different
        const startOffset = 35;
        const step = 360 / (count + 2); // slightly more candidates than needed

        for (let i = 0; i < count + 4 && colors.length < count; i++) {
            const hue = (seedHue + startOffset + step * i) % 360;
            // Skip hues too close to the seed
            const dist = Math.min(Math.abs(hue - seedHue), 360 - Math.abs(hue - seedHue));
            if (dist < HUE_EXCLUSION) continue;

            const tagHct = Hct.from(hue, chroma, tone);
            colors.push(hexFromArgb(tagHct.toInt()));
        }

        return colors;
    } catch (error) {
        console.warn('generateMonetTagPalette failed, returning null.', error);
        return null;
    }
};
