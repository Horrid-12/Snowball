import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateExpression, tryEvaluateExpression } from '../frontend/src/utils/calculator/expressionParser.js';
import { formatGrouped, formatNumber, toFraction } from '../frontend/src/utils/calculator/format.js';

const evaluate = (expression, options) => evaluateExpression(expression, options);
const errorCode = (expression, options) => {
    const result = tryEvaluateExpression(expression, options);
    assert.equal(result.ok, false, `${expression} should fail`);
    return result.error.code;
};

test('arithmetic follows operator precedence', () => {
    assert.equal(evaluate('2 + 3 * 4'), 14);
    assert.equal(evaluate('(2 + 3) * 4'), 20);
    assert.equal(evaluate('10 - 4 / 2'), 8);
    assert.equal(evaluate('2 + 3 * 4 - 6 / 2'), 11);
});

test('nested parentheses and implicit multiplication work', () => {
    assert.equal(evaluate('2 * (3 + (4 - 1))'), 12);
    assert.equal(evaluate('2(3 + 4)'), 14);
    assert.equal(evaluate('(1 + 2)(3 + 4)'), 21);
    assert.equal(evaluate('3pi'), 3 * Math.PI);
});

test('power is right associative and unary minus binds lower', () => {
    assert.equal(evaluate('2 ^ 3 ^ 2'), 512);
    assert.equal(evaluate('-2 ^ 2'), -4);
    assert.equal(evaluate('2 ^ -3'), 0.125);
});

test('percentages use desk-calculator semantics', () => {
    assert.equal(evaluate('50%'), 0.5);
    assert.equal(evaluate('200 + 10%'), 220);
    assert.equal(evaluate('200 - 10%'), 180);
    assert.equal(evaluate('200 * 10%'), 20);
});

test('factorials, roots, and constants', () => {
    assert.equal(evaluate('5!'), 120);
    assert.equal(evaluate('0!'), 1);
    assert.equal(evaluate('sqrt(81)'), 9);
    assert.equal(evaluate('root(27, 3)'), 3);
    assert.equal(evaluate('abs(-4.5)'), 4.5);
    assert.equal(evaluate('cbrt(-8)'), -2);
    assert.ok(Math.abs(evaluate('pi') - Math.PI) < 1e-15);
    assert.ok(Math.abs(evaluate('e') - Math.E) < 1e-15);
});

test('logarithms support base 10 and arbitrary bases', () => {
    assert.equal(evaluate('log(1000)'), 3);
    assert.equal(evaluate('log(8, 2)'), 3);
    assert.equal(evaluate('ln(e)'), 1);
    assert.equal(evaluate('log2(8)'), 3);
});

test('trigonometry respects DEG and RAD', () => {
    assert.equal(evaluate('sin(30)', { angleMode: 'DEG' }), 0.5);
    assert.equal(evaluate('cos(60)', { angleMode: 'DEG' }), 0.5);
    assert.ok(Math.abs(evaluate('sin(pi / 2)', { angleMode: 'RAD' }) - 1) < 1e-15);
    assert.ok(Math.abs(evaluate('cos(pi)', { angleMode: 'RAD' }) + 1) < 1e-15);
    assert.equal(evaluate('asin(0.5)', { angleMode: 'DEG' }), 30);
    assert.equal(evaluate('acos(0.5)', { angleMode: 'DEG' }), 60);
    assert.equal(evaluate('atan(1)', { angleMode: 'DEG' }), 45);
    assert.ok(Math.abs(evaluate('sin(90)', { angleMode: 'DEG' }) - 1) < 1e-12);
    assert.ok(Math.abs(evaluate('cos(180)', { angleMode: 'DEG' }) + 1) < 1e-12);
});

test('hyperbolic and inverse hyperbolic functions', () => {
    assert.equal(evaluate('sinh(0)'), 0);
    assert.equal(evaluate('cosh(0)'), 1);
    assert.equal(evaluate('tanh(0)'), 0);
    assert.equal(evaluate('asinh(0)'), 0);
    assert.equal(evaluate('acosh(1)'), 0);
    assert.equal(evaluate('atanh(0)'), 0);
});

test('scientific notation and combinatorics helpers', () => {
    assert.equal(evaluate('1e3'), 1000);
    assert.equal(evaluate('1.5e-3'), 0.0015);
    assert.equal(evaluate('nCr(5, 2)'), 10);
    assert.equal(evaluate('nPr(5, 2)'), 20);
});

test('invalid input is reported as a syntax error', () => {
    assert.equal(errorCode('2 +'), 'syntax');
    assert.equal(errorCode('(2 + 3'), 'syntax');
    assert.equal(errorCode('2 ** 3'), 'syntax');
    assert.equal(errorCode('foo(2)'), 'syntax');
    assert.equal(errorCode(''), 'syntax');
});

test('division by zero is distinct from other errors', () => {
    assert.equal(errorCode('1 / 0'), 'division-by-zero');
    assert.equal(errorCode('0 / 0'), 'division-by-zero');
    assert.equal(errorCode('5 mod 0'), 'division-by-zero');
});

test('domain and undefined results are reported clearly', () => {
    assert.equal(errorCode('sqrt(-1)'), 'domain');
    assert.equal(errorCode('log(0)'), 'domain');
    assert.equal(errorCode('log(-5)'), 'domain');
    assert.equal(errorCode('asin(2)'), 'domain');
    assert.equal(errorCode('(-8) ^ (1/3)'), 'domain');
    assert.equal(errorCode('0 ^ 0'), 'undefined');
    assert.equal(errorCode('tan(90)', { angleMode: 'DEG' }), 'undefined');
    assert.equal(errorCode('fact(2.5)'), 'domain');
});

test('overflow is reported instead of Infinity', () => {
    assert.equal(errorCode('171!'), 'overflow');
    assert.equal(errorCode('10 ^ 1000'), 'overflow');
});

test('formatting rounds floating point residue and groups integers', () => {
    assert.equal(formatNumber(0.1 + 0.2), '0.3');
    assert.equal(formatNumber(1.1 + 2.2), '3.3');
    assert.equal(formatNumber(1 / 3), '0.333333333333');
    assert.equal(formatNumber(0), '0');
    assert.equal(formatNumber(1e15), '1e15');
    assert.equal(formatGrouped(1234567), '1,234,567');
    assert.equal(formatGrouped(-9876.5), '-9,876.5');
});

test('fraction conversion finds useful approximations', () => {
    assert.deepEqual(toFraction(0.5), { numerator: 1, denominator: 2 });
    assert.deepEqual(toFraction(0.75), { numerator: 3, denominator: 4 });
    assert.equal(toFraction(3), null);
    assert.equal(toFraction(Math.PI, 10), null);
});
