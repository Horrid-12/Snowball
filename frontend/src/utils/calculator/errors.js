/**
 * Typed calculator failures. The UI needs to tell "you typed something invalid"
 * apart from "this expression is mathematically undefined", so every engine
 * raises a CalculatorError with a stable code instead of a bare Error.
 */
export class CalculatorError extends Error {
    constructor(code, message, meta = {}) {
        super(message);
        this.name = 'CalculatorError';
        this.code = code;
        this.meta = meta;
    }
}

export const isCalculatorError = (error) => error instanceof CalculatorError;

export const toCalculatorError = (error) => {
    if (error instanceof CalculatorError) return error;
    return new CalculatorError('unknown', error?.message || 'Calculation failed.');
};

export const syntaxError = (message = 'Invalid expression.') => new CalculatorError('syntax', message);
export const domainError = (message = 'The result is outside the real-number domain.') =>
    new CalculatorError('domain', message);
export const undefinedError = (message = 'The result is undefined.') => new CalculatorError('undefined', message);
export const overflowError = (message = 'The result is too large to represent.') =>
    new CalculatorError('overflow', message);
export const divisionByZeroError = () => new CalculatorError('division-by-zero', 'Division by zero.');
