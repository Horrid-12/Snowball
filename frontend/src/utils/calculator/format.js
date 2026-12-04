/**
 * Number formatting shared by every calculator mode.
 *
 * Results are rounded to a fixed number of significant digits so binary
 * floating-point residue never leaks into the display (0.1 + 0.2 -> 0.3),
 * while extreme magnitudes switch to scientific notation.
 */

const trimMantissa = (mantissa) => mantissa.replace(/\.?0+$/, '');

export const formatNumber = (value, significant = 12) => {
    if (typeof value !== 'number' || Number.isNaN(value)) return '—';
    if (!Number.isFinite(value)) return value > 0 ? '∞' : '−∞';
    if (value === 0) return '0';

    const digits = Math.max(1, Math.min(15, Math.trunc(significant) || 12));
    const magnitude = Math.abs(value);

    if (magnitude >= 1e12 || magnitude < 1e-9) {
        const [mantissa, exponent] = value.toExponential(digits - 1).split('e');
        return `${trimMantissa(mantissa)}e${Number(exponent)}`;
    }

    return String(Number(value.toPrecision(digits)));
};

/** Same rounding as formatNumber, with thousands separators in the integer part. */
export const formatGrouped = (value, significant = 12) => {
    const text = formatNumber(value, significant);
    if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
    const [integer, fraction] = text.split('.');
    const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return fraction ? `${grouped}.${fraction}` : grouped;
};

/**
 * Best rational approximation with a bounded denominator. Returns null when no
 * useful fraction exists (integers and values that need huge denominators).
 */
export const toFraction = (value, maxDenominator = 100000, tolerance = 1e-12) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Number.isInteger(value)) return null;
    const sign = value < 0 ? -1 : 1;
    let remainder = Math.abs(value);
    let numeratorPrev = 0;
    let numerator = 1;
    let denominatorPrev = 1;
    let denominator = 0;

    for (let i = 0; i < 64; i += 1) {
        const whole = Math.floor(remainder);
        const nextNumerator = whole * numerator + numeratorPrev;
        const nextDenominator = whole * denominator + denominatorPrev;
        if (nextDenominator > maxDenominator) break;

        numeratorPrev = numerator;
        numerator = nextNumerator;
        denominatorPrev = denominator;
        denominator = nextDenominator;

        if (Math.abs(sign * (numerator / denominator) - value) <= tolerance * Math.max(1, Math.abs(value))) {
            break;
        }

        const fraction = remainder - whole;
        if (fraction < 1e-15) break;
        remainder = 1 / fraction;
    }

    if (!denominator || numerator === 0) return null;
    if (Math.abs(sign * (numerator / denominator) - value) > tolerance * Math.max(1, Math.abs(value))) return null;
    return { numerator: sign * numerator, denominator };
};

export const formatFraction = (fraction) => {
    if (!fraction) return '';
    return `${fraction.numerator}/${fraction.denominator}`;
};

/** Trim trailing zeros from a decimal string produced by a conversion. */
export const trimTrailingZeros = (text) => {
    if (!text.includes('.')) return text;
    return text.replace(/\.?0+$/, '');
};
