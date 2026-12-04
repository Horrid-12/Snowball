/**
 * Safe recursive-descent expression parser for the basic and scientific
 * calculators. No eval / new Function, ever.
 *
 * Grammar (lowest to highest precedence):
 *   additive      := multiplicative (('+' | '-') multiplicative)*
 *   multiplicative:= unary (('*' | '/' | 'mod') unary | implicit-multiply)*
 *   unary         := ('+' | '-') unary | power
 *   power         := postfix ('^' unary)?          // right associative
 *   postfix       := primary ('!' | '%')*
 *   primary       := number | constant | function '(' args ')' | '(' additive ')'
 *
 * Percent handling follows desk-calculator convention: a postfix % divides by
 * 100, and in `a + b%` / `a - b%` the percentage is taken of `a`. So
 * 200 + 10% = 220 while 50% = 0.5.
 */
import {
    CalculatorError,
    divisionByZeroError,
    domainError,
    overflowError,
    syntaxError,
    undefinedError
} from './errors.js';

const CONSTANTS = Object.freeze({
    pi: Math.PI,
    e: Math.E,
    tau: Math.PI * 2,
    phi: (1 + Math.sqrt(5)) / 2
});

const NUMBER_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;
const IDENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*/;

const normalizeExpression = (input) =>
    String(input ?? '')
        .replace(/[×·]/g, '*')
        .replace(/[÷]/g, '/')
        .replace(/[−–—]/g, '-')
        .replace(/π/g, 'pi')
        .replace(/√/g, 'sqrt')
        .trim();

const tokenize = (input) => {
    const tokens = [];
    let index = 0;

    while (index < input.length) {
        const char = input[index];

        if (/\s/.test(char)) {
            index += 1;
            continue;
        }

        if (/\d/.test(char) || (char === '.' && /\d/.test(input[index + 1] || ''))) {
            const match = input.slice(index).match(NUMBER_PATTERN);
            if (!match) throw syntaxError('Invalid number.');
            tokens.push({ type: 'number', value: Number(match[0]) });
            index += match[0].length;
            continue;
        }

        if (/[A-Za-z_]/.test(char)) {
            const match = input.slice(index).match(IDENT_PATTERN);
            tokens.push({ type: 'ident', value: match[0].toLowerCase() });
            index += match[0].length;
            continue;
        }

        if ('+-*/^%!(),'.includes(char)) {
            tokens.push({
                type: char === '(' ? 'lparen' : char === ')' ? 'rparen' : char === ',' ? 'comma' : 'op',
                value: char
            });
            index += 1;
            continue;
        }

        throw syntaxError(`Unexpected character "${char}".`);
    }

    return tokens;
};

const plain = (value) => ({ value, percent: false });
const percentValue = (value) => ({ value, percent: true });

const checkFinite = (value) => {
    if (Number.isNaN(value)) throw undefinedError();
    if (!Number.isFinite(value)) throw overflowError();
    return value;
};

const factorial = (value) => {
    if (!Number.isInteger(value) || value < 0) {
        throw domainError('Factorial is only defined for non-negative integers.');
    }
    if (value > 170) throw overflowError('Factorial is too large to represent.');
    let result = 1;
    for (let i = 2; i <= value; i += 1) result *= i;
    return checkFinite(result);
};

const binomial = (n, r) => {
    if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0 || r > n) {
        throw domainError('Combinations require integers with 0 ≤ r ≤ n.');
    }
    const k = Math.min(r, n - r);
    let result = 1;
    for (let i = 1; i <= k; i += 1) {
        result = (result * (n - k + i)) / i;
    }
    return checkFinite(result);
};

const permutations = (n, r) => {
    if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0 || r > n) {
        throw domainError('Permutations require integers with 0 ≤ r ≤ n.');
    }
    let result = 1;
    for (let i = 0; i < r; i += 1) result *= n - i;
    return checkFinite(result);
};

const nthRoot = (value, degree) => {
    if (degree === 0) throw domainError('The root degree cannot be zero.');
    if (value < 0) {
        if (!Number.isInteger(degree) || degree % 2 === 0) {
            throw domainError('Even roots of negative numbers are not real.');
        }
        return -((-value) ** (1 / degree));
    }
    return value ** (1 / degree);
};

const snapTrig = (value) => {
    if (Math.abs(value) < 1e-12) return 0;
    if (Math.abs(value - 1) < 1e-12) return 1;
    if (Math.abs(value + 1) < 1e-12) return -1;
    if (Math.abs(value - 0.5) < 1e-12) return 0.5;
    if (Math.abs(value + 0.5) < 1e-12) return -0.5;
    return value;
};

const snapNearInteger = (value) => {
    const rounded = Math.round(value);
    return Math.abs(value - rounded) < 1e-12 ? rounded : value;
};

const createFunctionTable = (angleMode) => {
    const toRadians = (value) => (angleMode === 'DEG' ? (value * Math.PI) / 180 : value);
    const fromRadians = (value) => (angleMode === 'DEG' ? (value * 180) / Math.PI : value);

    return {
        sin: (x) => snapTrig(Math.sin(toRadians(x))),
        cos: (x) => snapTrig(Math.cos(toRadians(x))),
        tan: (x) => {
            const radians = toRadians(x);
            if (Math.abs(Math.cos(radians)) < 1e-12) throw undefinedError('Tangent is undefined at this angle.');
            return snapTrig(Math.tan(radians));
        },
        asin: (x) => {
            if (x < -1 || x > 1) throw domainError('asin is only defined for −1 ≤ x ≤ 1.');
            return snapNearInteger(fromRadians(Math.asin(x)));
        },
        acos: (x) => {
            if (x < -1 || x > 1) throw domainError('acos is only defined for −1 ≤ x ≤ 1.');
            return snapNearInteger(fromRadians(Math.acos(x)));
        },
        atan: (x) => snapNearInteger(fromRadians(Math.atan(x))),
        sinh: (x) => Math.sinh(x),
        cosh: (x) => Math.cosh(x),
        tanh: (x) => Math.tanh(x),
        asinh: (x) => Math.asinh(x),
        acosh: (x) => {
            if (x < 1) throw domainError('acosh is only defined for x ≥ 1.');
            return Math.acosh(x);
        },
        atanh: (x) => {
            if (x <= -1 || x >= 1) throw domainError('atanh is only defined for −1 < x < 1.');
            return Math.atanh(x);
        },
        log: (x, base = 10) => {
            if (x <= 0) throw domainError('Logarithms are only defined for positive numbers.');
            if (base <= 0 || base === 1) throw domainError('The logarithm base must be positive and not equal to 1.');
            return snapNearInteger(Math.log(x) / Math.log(base));
        },
        ln: (x) => {
            if (x <= 0) throw domainError('Natural logarithms are only defined for positive numbers.');
            return snapNearInteger(Math.log(x));
        },
        log2: (x) => {
            if (x <= 0) throw domainError('Logarithms are only defined for positive numbers.');
            return snapNearInteger(Math.log2(x));
        },
        sqrt: (x) => {
            if (x < 0) throw domainError('Square roots of negative numbers are not real.');
            return Math.sqrt(x);
        },
        cbrt: (x) => Math.cbrt(x),
        root: (x, degree) => nthRoot(x, degree),
        abs: (x) => Math.abs(x),
        exp: (x) => Math.exp(x),
        floor: (x) => Math.floor(x),
        ceil: (x) => Math.ceil(x),
        round: (x) => Math.round(x),
        trunc: (x) => Math.trunc(x),
        sign: (x) => Math.sign(x),
        fact: (x) => factorial(x),
        ncr: (n, r) => binomial(n, r),
        comb: (n, r) => binomial(n, r),
        npr: (n, r) => permutations(n, r),
        perm: (n, r) => permutations(n, r),
        min: (...args) => Math.min(...args),
        max: (...args) => Math.max(...args),
        pow: (x, y) => x ** y
    };
};

class Parser {
    constructor(tokens, angleMode) {
        this.tokens = tokens;
        this.index = 0;
        this.angleMode = angleMode;
        this.functions = createFunctionTable(angleMode);
    }

    peek(offset = 0) {
        return this.tokens[this.index + offset];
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

    startsPrimary(token) {
        return token?.type === 'number' || token?.type === 'ident' || token?.type === 'lparen';
    }

    parse() {
        const result = this.parseAdditive();
        if (!this.atEnd()) throw syntaxError('Unexpected token after the expression.');
        return checkFinite(result.value);
    }

    parseAdditive() {
        let left = this.parseMultiplicative();
        let operator = this.matchOperator('+-');

        while (operator) {
            const right = this.parseMultiplicative();
            let nextValue;
            if (right.percent && !left.percent) {
                nextValue =
                    operator === '+' ? left.value + left.value * right.value : left.value - left.value * right.value;
            } else {
                nextValue = operator === '+' ? left.value + right.value : left.value - right.value;
            }
            left = plain(checkFinite(nextValue));
            operator = this.matchOperator('+-');
        }

        return left;
    }

    parseMultiplicative() {
        let left = this.parseUnary();
        let continueParsing = true;

        while (continueParsing) {
            const operator = this.matchOperator('*/');
            if (operator) {
                const right = this.parseUnary();
                if (operator === '/') {
                    if (right.value === 0) throw divisionByZeroError();
                    left = plain(checkFinite(left.value / right.value));
                } else {
                    left = plain(checkFinite(left.value * right.value));
                }
                continue;
            }

            const token = this.peek();
            if (token?.type === 'ident' && token.value === 'mod') {
                this.index += 1;
                const right = this.parseUnary();
                if (right.value === 0) throw divisionByZeroError();
                left = plain(checkFinite(left.value % right.value));
                continue;
            }

            if (this.startsPrimary(token)) {
                const right = this.parseUnary();
                left = plain(checkFinite(left.value * right.value));
                continue;
            }

            continueParsing = false;
        }

        return left;
    }

    parseUnary() {
        if (this.matchOperator('+')) return this.parseUnary();
        if (this.matchOperator('-')) {
            const value = this.parseUnary();
            return { value: -value.value, percent: value.percent };
        }
        return this.parsePower();
    }

    parsePower() {
        let base = this.parsePostfix();
        if (this.matchOperator('^')) {
            const exponent = this.parseUnary();
            if (base.value === 0 && exponent.value === 0) {
                throw undefinedError('0^0 is indeterminate.');
            }
            if (base.value === 0 && exponent.value < 0) throw divisionByZeroError();
            if (base.value < 0 && !Number.isInteger(exponent.value)) {
                throw domainError('A negative base with a fractional exponent is not real.');
            }
            base = plain(checkFinite(base.value ** exponent.value));
        }
        return base;
    }

    parsePostfix() {
        let value = this.parsePrimary();
        let operator = this.matchOperator('!%');

        while (operator) {
            if (operator === '!') {
                value = plain(factorial(value.value));
            } else {
                value = percentValue(value.value / 100);
            }
            operator = this.matchOperator('!%');
        }

        return value;
    }

    parsePrimary() {
        const token = this.consume();
        if (!token) throw syntaxError('The expression ends unexpectedly.');

        if (token.type === 'number') return plain(token.value);

        if (token.type === 'lparen') {
            const inner = this.parseAdditive();
            this.expect('rparen', 'Missing closing parenthesis.');
            return inner;
        }

        if (token.type === 'ident') {
            if (Object.hasOwn(CONSTANTS, token.value)) return plain(CONSTANTS[token.value]);

            const fn = this.functions[token.value];
            if (!fn) throw syntaxError(`Unknown function or constant "${token.value}".`);

            this.expect('lparen', `Add parentheses after ${token.value}, e.g. ${token.value}(30).`);
            const args = [];
            if (this.peek()?.type !== 'rparen') {
                args.push(this.parseAdditive().value);
                while (this.peek()?.type === 'comma') {
                    this.consume();
                    args.push(this.parseAdditive().value);
                }
            }
            this.expect('rparen', 'Missing closing parenthesis.');

            try {
                return plain(checkFinite(fn(...args)));
            } catch (error) {
                if (error instanceof CalculatorError) throw error;
                throw domainError(error?.message || 'Function is undefined for these arguments.');
            }
        }

        throw syntaxError('Expected a number, constant, function, or parenthesized expression.');
    }
}

/**
 * Evaluate a mathematical expression and return a finite JavaScript number.
 * Throws CalculatorError for invalid syntax, undefined domains, division by
 * zero, and overflow.
 */
export const evaluateExpression = (expression, { angleMode = 'DEG' } = {}) => {
    const normalized = normalizeExpression(expression);
    if (!normalized) throw syntaxError('Enter an expression.');

    const tokens = tokenize(normalized);
    const parser = new Parser(tokens, angleMode === 'RAD' ? 'RAD' : 'DEG');
    return parser.parse();
};

/** Non-throwing wrapper used by live previews. */
export const tryEvaluateExpression = (expression, options) => {
    try {
        return { ok: true, value: evaluateExpression(expression, options), error: null };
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
