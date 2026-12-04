/**
 * Statistics, combinatorics, and probability helpers.
 * Pure functions so the maths can be tested without React.
 */

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/** Parse a pasted/typed dataset separated by commas, spaces, semicolons, or newlines. */
export const parseDataset = (input) => {
    const tokens = String(input ?? '')
        .replace(/[[\]]/g, ' ')
        .split(/[\s,;]+/)
        .filter(Boolean);

    const values = [];
    const invalid = [];

    for (const token of tokens) {
        const value = Number(token);
        if (!Number.isFinite(value)) invalid.push(token);
        else values.push(value);
    }

    return { values, invalid };
};

const sortedValues = (values) => [...values].sort((a, b) => a - b);

const medianOfSorted = (sorted) => {
    if (!sorted.length) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

export const computeStatistics = (values, { sample = false } = {}) => {
    const clean = (values || []).filter(isFiniteNumber);
    if (!clean.length) {
        return {
            count: 0,
            sum: null,
            mean: null,
            median: null,
            mode: [],
            range: null,
            min: null,
            max: null,
            variance: null,
            standardDeviation: null,
            q1: null,
            q3: null
        };
    }

    const sorted = sortedValues(clean);
    const count = clean.length;
    const sum = clean.reduce((total, value) => total + value, 0);
    const mean = sum / count;

    const frequencies = new Map();
    for (const value of clean) {
        const key = String(value);
        frequencies.set(key, (frequencies.get(key) || 0) + 1);
    }
    const maxFrequency = Math.max(...frequencies.values());
    const mode =
        maxFrequency > 1
            ? [...frequencies.entries()]
                  .filter(([, frequency]) => frequency === maxFrequency)
                  .map(([value]) => Number(value))
                  .sort((a, b) => a - b)
            : [];

    const variance =
        count < (sample ? 2 : 1)
            ? null
            : clean.reduce((total, value) => total + (value - mean) ** 2, 0) / (sample ? count - 1 : count);

    const middle = Math.floor(count / 2);
    const lowerHalf = sorted.slice(0, middle);
    const upperHalf = count % 2 === 0 ? sorted.slice(middle) : sorted.slice(middle + 1);

    return {
        count,
        sum,
        mean,
        median: medianOfSorted(sorted),
        mode,
        range: sorted[count - 1] - sorted[0],
        min: sorted[0],
        max: sorted[count - 1],
        variance,
        standardDeviation: variance === null ? null : Math.sqrt(variance),
        q1: medianOfSorted(lowerHalf),
        q3: medianOfSorted(upperHalf)
    };
};

const requireInteger = (value, label) => {
    if (!Number.isInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer.`);
};

export const combinations = (n, r) => {
    requireInteger(n, 'n');
    requireInteger(r, 'r');
    if (r > n) throw new Error('r cannot be greater than n.');
    const k = Math.min(r, n - r);
    let result = 1;
    for (let index = 1; index <= k; index += 1) {
        result = (result * (n - k + index)) / index;
    }
    if (!Number.isFinite(result)) throw new Error('The result is too large to represent.');
    return result;
};

export const permutations = (n, r) => {
    requireInteger(n, 'n');
    requireInteger(r, 'r');
    if (r > n) throw new Error('r cannot be greater than n.');
    let result = 1;
    for (let index = 0; index < r; index += 1) result *= n - index;
    if (!Number.isFinite(result)) throw new Error('The result is too large to represent.');
    return result;
};

const gcd = (a, b) => {
    let left = Math.abs(a);
    let right = Math.abs(b);
    while (right) {
        [left, right] = [right, left % right];
    }
    return left || 1;
};

export const probability = (favorable, total) => {
    if (!Number.isFinite(favorable) || !Number.isFinite(total)) {
        throw new Error('Probability inputs must be numbers.');
    }
    if (total <= 0) throw new Error('Total outcomes must be greater than zero.');
    if (favorable < 0 || favorable > total) throw new Error('Favourable outcomes must be between 0 and the total.');

    const divisor = gcd(favorable, total);
    return {
        probability: favorable / total,
        percent: (favorable / total) * 100,
        complement: 1 - favorable / total,
        complementPercent: (1 - favorable / total) * 100,
        fraction: {
            numerator: favorable / divisor,
            denominator: total / divisor
        }
    };
};
