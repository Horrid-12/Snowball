/**
 * Arbitrary-precision integer engine for the programmer calculator.
 *
 * Values are held as unsigned BigInts masked to the configured bit width.
 * Signed/unsigned interpretation is a display concern handled by toSigned(),
 * which keeps two's-complement behaviour correct even at 64 bits where
 * JavaScript numbers cannot represent the full range.
 */
import { CalculatorError, divisionByZeroError, domainError, overflowError, syntaxError } from './errors.js';

export const BIT_WIDTHS = [8, 16, 32, 64];
export const PROGRAMMER_BASES = [2, 8, 10, 16];

const DIGITS = '0123456789abcdef';

export const maskFor = (bitWidth) => (1n << BigInt(bitWidth)) - 1n;

export const toUnsigned = (value, bitWidth) => value & maskFor(bitWidth);

export const toSigned = (value, bitWidth) => {
    const masked = toUnsigned(value, bitWidth);
    const signBit = 1n << BigInt(bitWidth - 1);
    return (masked & signBit) === 0n ? masked : masked - (1n << BigInt(bitWidth));
};

export const formatBigIntBase = (value, base, { group = true } = {}) => {
    const negative = value < 0n;
    const absolute = negative ? -value : value;
    let text = absolute.toString(base);
    if (group) {
        if (base === 2) {
            text = text.padStart(Math.ceil(text.length / 4) * 4, '0').replace(/(.{4})(?=.)/g, '$1 ');
        } else if (base === 16) {
            text = text.replace(/(.{4})(?=.)/g, '$1 ');
        } else if (base === 10) {
            text = text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        }
    }
    return `${negative ? '-' : ''}${text.toUpperCase()}`;
};

const normalizeOperators = (input) =>
    String(input ?? '')
        .replace(/\bAND\b/gi, '&')
        .replace(/\bOR\b/gi, '|')
        .replace(/\bXOR\b/gi, '^')
        .replace(/\bNOT\b/gi, '~')
        .replace(/[×·]/g, '*')
        .replace(/[÷]/g, '/')
        .replace(/[−–—]/g, '-')
        .trim();

const isBaseDigit = (char, base) => {
    const lower = char.toLowerCase();
    const index = DIGITS.indexOf(lower);
    return index >= 0 && index < base;
};

const parseLiteral = (text, base) => {
    const cleaned = text.replace(/_/g, '');
    try {
        if (/^0[bB]/.test(cleaned)) return BigInt(cleaned.replace(/^0[bB]/, '0b'));
        if (/^0[oO]/.test(cleaned)) return BigInt(cleaned.replace(/^0[oO]/, '0o'));
        if (/^0[xX]/.test(cleaned)) return BigInt(cleaned.replace(/^0[xX]/, '0x'));
        if (base === 10) return BigInt(cleaned);
        if (base === 16) return BigInt(`0x${cleaned}`);
        if (base === 8) return BigInt(`0o${cleaned}`);
        if (base === 2) return BigInt(`0b${cleaned}`);
        return BigInt(parseInt(cleaned, base));
    } catch {
        throw new CalculatorError('invalid-digit', `"${text}" is not a valid base-${base} number.`);
    }
};

const tokenize = (input, base) => {
    const tokens = [];
    let index = 0;

    while (index < input.length) {
        const char = input[index];

        if (/\s/.test(char)) {
            index += 1;
            continue;
        }

        if (char === '0' && /[bBoOxX]/.test(input[index + 1] || '')) {
            const match = input.slice(index).match(/^0[bBoOxX][0-9a-fA-F_]+/);
            if (!match) throw syntaxError('Invalid prefixed number.');
            tokens.push({ type: 'number', value: parseLiteral(match[0], base) });
            index += match[0].length;
            continue;
        }

        if (isBaseDigit(char, base)) {
            let end = index;
            while (end < input.length && (isBaseDigit(input[end], base) || input[end] === '_')) end += 1;
            const text = input.slice(index, end);
            tokens.push({ type: 'number', value: parseLiteral(text, base) });
            index = end;
            continue;
        }

        if (/[0-9a-fA-F]/.test(char)) {
            throw new CalculatorError('invalid-digit', `"${char}" is not a valid base-${base} digit.`);
        }

        if (input.startsWith('>>>', index) || input.startsWith('>>', index) || input.startsWith('<<', index)) {
            const operator = input.startsWith('>>>', index) ? '>>>' : input.startsWith('>>', index) ? '>>' : '<<';
            tokens.push({ type: 'op', value: operator });
            index += operator.length;
            continue;
        }

        if ('+-*/%&|^~()'.includes(char)) {
            tokens.push({ type: char === '(' ? 'lparen' : char === ')' ? 'rparen' : 'op', value: char });
            index += 1;
            continue;
        }

        throw syntaxError(`Unexpected character "${char}" for base ${base}.`);
    }

    return tokens;
};

class ProgrammerParser {
    constructor(tokens, { bitWidth, signed }) {
        this.tokens = tokens;
        this.index = 0;
        this.bitWidth = bitWidth;
        this.signed = signed;
        this.mask = maskFor(bitWidth);
    }

    peek() {
        return this.tokens[this.index];
    }

    atEnd() {
        return this.index >= this.tokens.length;
    }

    consume() {
        const token = this.tokens[this.index];
        this.index += 1;
        return token;
    }

    matchOperator(operators) {
        const token = this.peek();
        if (token?.type === 'op' && operators.includes(token.value)) {
            this.index += 1;
            return token.value;
        }
        return null;
    }

    expect(type, message) {
        const token = this.consume();
        if (token?.type !== type) throw syntaxError(message);
        return token;
    }

    normalize(value) {
        return value & this.mask;
    }

    parse() {
        const value = this.parseOr();
        if (!this.atEnd()) throw syntaxError('Unexpected token after the expression.');
        return this.normalize(value);
    }

    parseOr() {
        let left = this.parseXor();
        while (this.matchOperator('|')) {
            left = this.normalize(left | this.parseXor());
        }
        return left;
    }

    parseXor() {
        let left = this.parseAnd();
        while (this.matchOperator('^')) {
            left = this.normalize(left ^ this.parseAnd());
        }
        return left;
    }

    parseAnd() {
        let left = this.parseShift();
        while (this.matchOperator('&')) {
            left = this.normalize(left & this.parseShift());
        }
        return left;
    }

    parseShift() {
        let left = this.parseAdditive();
        let operator = this.matchOperator(['<<', '>>', '>>>']);

        while (operator) {
            const count = this.parseAdditive();
            if (count > BigInt(this.bitWidth * 4)) throw overflowError('Shift count is too large.');
            const shift = Number(count);

            if (shift >= this.bitWidth) {
                if (operator === '<<') {
                    left = 0n;
                } else if (operator === '>>' && this.signed && toSigned(left, this.bitWidth) < 0n) {
                    left = this.mask;
                } else {
                    left = 0n;
                }
            } else if (operator === '<<') {
                left = this.normalize(left << BigInt(shift));
            } else if (operator === '>>' && this.signed) {
                left = this.normalize(toSigned(left, this.bitWidth) >> BigInt(shift));
            } else {
                left = this.normalize(left >> BigInt(shift));
            }

            operator = this.matchOperator(['<<', '>>', '>>>']);
        }

        return left;
    }

    parseAdditive() {
        let left = this.parseMultiplicative();
        let operator = this.matchOperator('+-');

        while (operator) {
            const right = this.parseMultiplicative();
            left = this.normalize(operator === '+' ? left + right : left - right);
            operator = this.matchOperator('+-');
        }

        return left;
    }

    parseMultiplicative() {
        let left = this.parseUnary();
        let operator = this.matchOperator('*/%');

        while (operator) {
            const right = this.parseUnary();
            if (operator !== '*' && right === 0n) throw divisionByZeroError();
            if (operator === '*') left = this.normalize(left * right);
            else if (operator === '/') left = this.normalize(left / right);
            else left = this.normalize(left % right);
            operator = this.matchOperator('*/%');
        }

        return left;
    }

    parseUnary() {
        if (this.matchOperator('+')) return this.parseUnary();
        if (this.matchOperator('-')) return this.normalize(-this.parseUnary());
        if (this.matchOperator('~')) return this.normalize(~this.parseUnary());
        return this.parsePrimary();
    }

    parsePrimary() {
        const token = this.consume();
        if (!token) throw syntaxError('The expression ends unexpectedly.');
        if (token.type === 'number') return this.normalize(token.value);
        if (token.type === 'lparen') {
            const value = this.parseOr();
            this.expect('rparen', 'Missing closing parenthesis.');
            return value;
        }
        throw syntaxError('Expected a number or parenthesized expression.');
    }
}

export const evaluateProgrammerExpression = (expression, options = {}) => {
    const base = PROGRAMMER_BASES.includes(options.base) ? options.base : 10;
    const bitWidth = BIT_WIDTHS.includes(options.bitWidth) ? options.bitWidth : 32;
    const signed = Boolean(options.signed);

    const normalized = normalizeOperators(expression);
    if (!normalized) throw syntaxError('Enter an expression.');

    const tokens = tokenize(normalized, base);
    const parser = new ProgrammerParser(tokens, { bitWidth, signed });
    return parser.parse();
};

export const describeProgrammerValue = (value, { bitWidth = 32 } = {}) => {
    const unsigned = toUnsigned(value, bitWidth);
    return {
        unsigned,
        signedValue: toSigned(unsigned, bitWidth),
        decimal: formatBigIntBase(unsigned, 10),
        hex: formatBigIntBase(unsigned, 16),
        octal: formatBigIntBase(unsigned, 8),
        binary: formatBigIntBase(unsigned, 2),
        signedDecimal: formatBigIntBase(toSigned(unsigned, bitWidth), 10),
        hexRaw: unsigned
            .toString(16)
            .toUpperCase()
            .padStart(Math.ceil(bitWidth / 4), '0'),
        binaryRaw: unsigned.toString(2).padStart(bitWidth, '0')
    };
};

export const toggleBit = (value, bitIndex, bitWidth) => {
    if (bitIndex < 0 || bitIndex >= bitWidth) throw domainError('Bit index is outside the selected width.');
    return toUnsigned(value ^ (1n << BigInt(bitIndex)), bitWidth);
};

/** Binary digits from most significant to least significant, grouped by nibble. */
export const bitGroups = (value, bitWidth) => {
    const raw = toUnsigned(value, bitWidth).toString(2).padStart(bitWidth, '0');
    const groups = [];
    for (let index = 0; index < raw.length; index += 4) {
        groups.push(
            raw
                .slice(index, index + 4)
                .split('')
                .map((bit, offset) => ({
                    bit,
                    index: bitWidth - 1 - (index + offset)
                }))
        );
    }
    return groups;
};

export const evaluateProgrammerSafe = (expression, options) => {
    try {
        return { ok: true, value: evaluateProgrammerExpression(expression, options), error: null };
    } catch (error) {
        return {
            ok: false,
            value: null,
            error:
                error instanceof CalculatorError
                    ? error
                    : new CalculatorError('unknown', error?.message || 'Calculation failed.')
        };
    }
};
