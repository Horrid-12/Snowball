import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    BIT_WIDTHS,
    bitGroups,
    describeProgrammerValue,
    evaluateProgrammerExpression,
    evaluateProgrammerSafe,
    formatBigIntBase,
    maskFor,
    toggleBit,
    toSigned,
    toUnsigned
} from '../frontend/src/utils/calculator/programmer.js';

test('base conversions produce the same value', () => {
    assert.equal(evaluateProgrammerExpression('255', { base: 10 }).toString(10), '255');
    assert.equal(evaluateProgrammerExpression('FF', { base: 16 }).toString(10), '255');
    assert.equal(evaluateProgrammerExpression('377', { base: 8 }).toString(10), '255');
    assert.equal(evaluateProgrammerExpression('11111111', { base: 2 }).toString(10), '255');
    assert.equal(evaluateProgrammerExpression('0xFF', { base: 10 }).toString(10), '255');
    assert.equal(evaluateProgrammerExpression('0b1010', { base: 10 }).toString(10), '10');
});

test('bitwise AND, OR, XOR, and NOT', () => {
    assert.equal(evaluateProgrammerExpression('0xF0 & 0x3C', { base: 16, bitWidth: 8 }), 0x30n);
    assert.equal(evaluateProgrammerExpression('0xF0 | 0x0F', { base: 16, bitWidth: 8 }), 0xffn);
    assert.equal(evaluateProgrammerExpression('0xAA ^ 0xFF', { base: 16, bitWidth: 8 }), 0x55n);
    assert.equal(evaluateProgrammerExpression('~0', { base: 10, bitWidth: 8 }), 0xffn);
    assert.equal(evaluateProgrammerExpression('NOT 0', { base: 10, bitWidth: 8 }), 0xffn);
});

test('left and right shifts respect width and signedness', () => {
    assert.equal(evaluateProgrammerExpression('1 << 4', { base: 10, bitWidth: 8 }), 16n);
    assert.equal(evaluateProgrammerExpression('0x80 >> 1', { base: 16, bitWidth: 8, signed: true }), 0xc0n);
    assert.equal(evaluateProgrammerExpression('0x80 >> 1', { base: 16, bitWidth: 8, signed: false }), 0x40n);
    assert.equal(evaluateProgrammerExpression('0x80 >>> 1', { base: 16, bitWidth: 8, signed: true }), 0x40n);
    assert.equal(evaluateProgrammerExpression('1 << 8', { base: 10, bitWidth: 8 }), 0n);
});

test('values wrap to the configured bit width', () => {
    assert.equal(evaluateProgrammerExpression('0xFF + 1', { base: 16, bitWidth: 8 }), 0n);
    assert.equal(evaluateProgrammerExpression('0xFFFF + 1', { base: 16, bitWidth: 16 }), 0n);
    assert.equal(evaluateProgrammerExpression('0xFFFFFFFF + 1', { base: 16, bitWidth: 32 }), 0n);
    assert.equal(evaluateProgrammerExpression('0xFFFFFFFFFFFFFFFF + 1', { base: 16, bitWidth: 64 }), 0n);
    assert.equal(maskFor(8), 0xffn);
    assert.equal(maskFor(64), 0xffffffffffffffffn);
});

test('two’s complement signed interpretation is correct', () => {
    assert.equal(toSigned(0xffn, 8), -1n);
    assert.equal(toSigned(0x80n, 8), -128n);
    assert.equal(toSigned(0x7fn, 8), 127n);
    assert.equal(toSigned(0xffffffffn, 32), -1n);
    assert.equal(toUnsigned(-1n, 8), 0xffn);
    const described = describeProgrammerValue(0xffn, { bitWidth: 8, signed: true });
    assert.equal(described.signedDecimal, '-1');
    assert.equal(described.decimal, '255');
    assert.equal(described.hex, 'FF');
    assert.equal(described.binary, '1111 1111');
});

test('bit toggling and bit groups use the selected width', () => {
    assert.equal(toggleBit(0n, 0, 8), 1n);
    assert.equal(toggleBit(0xffn, 0, 8), 0xfen);
    assert.equal(toggleBit(0n, 7, 8), 0x80n);
    const groups = bitGroups(0b1010n, 8);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].map((bit) => bit.bit).join(''), '0000');
    assert.equal(groups[1].map((bit) => bit.bit).join(''), '1010');
    assert.equal(groups[1][3].index, 0);
});

test('formatting is grouped per base', () => {
    assert.equal(formatBigIntBase(255n, 10), '255');
    assert.equal(formatBigIntBase(255n, 16), 'FF');
    assert.equal(formatBigIntBase(255n, 2), '1111 1111');
    assert.equal(formatBigIntBase(1234567n, 10), '1,234,567');
    assert.equal(formatBigIntBase(0xdeadbeefn, 16), 'DEAD BEEF');
});

test('invalid digits, division by zero, and syntax errors are reported', () => {
    assert.equal(evaluateProgrammerSafe('2A', { base: 10 }).error.code, 'invalid-digit');
    assert.equal(evaluateProgrammerSafe('1 / 0', { base: 10 }).error.code, 'division-by-zero');
    assert.equal(evaluateProgrammerSafe('1 +', { base: 10 }).error.code, 'syntax');
    assert.equal(evaluateProgrammerSafe('(', { base: 10 }).error.code, 'syntax');
});

test('supported widths are explicit', () => {
    assert.deepEqual(BIT_WIDTHS, [8, 16, 32, 64]);
});
