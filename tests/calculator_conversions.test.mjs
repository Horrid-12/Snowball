import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatNumber } from '../frontend/src/utils/calculator/format.js';
import {
    CONVERSION_CATEGORIES,
    convertValue,
    describeTemperature,
    getCategory,
    getUnit,
    unitRatio
} from '../frontend/src/utils/calculator/unitConversions.js';

const close = (actual, expected, tolerance = 1e-9) => {
    assert.ok(
        Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
        `${actual} is not within ${tolerance} of ${expected}`
    );
};

test('length, mass, area, and volume conversions', () => {
    close(convertValue('length', 'm', 'ft', 1), 3.280839895013123);
    close(convertValue('length', 'mi', 'km', 1), 1.609344);
    close(convertValue('length', 'in', 'cm', 12), 30.48);
    close(convertValue('mass', 'kg', 'lb', 1), 2.2046226218487757);
    close(convertValue('mass', 't', 'kg', 1), 1000);
    close(convertValue('area', 'acre', 'm2', 1), 4046.8564224);
    close(convertValue('volume', 'l', 'ml', 1), 1000);
    close(convertValue('volume', 'gal', 'l', 1), 3.785411784);
});

test('temperature uses formulas, not simple factors', () => {
    close(convertValue('temperature', 'c', 'f', 0), 32);
    close(convertValue('temperature', 'c', 'f', 100), 212);
    close(convertValue('temperature', 'f', 'c', 32), 0);
    close(convertValue('temperature', 'c', 'k', 0), 273.15);
    close(convertValue('temperature', 'k', 'c', 273.15), 0);
    close(convertValue('temperature', 'k', 'f', 273.15), 32);
    close(convertValue('temperature', 'r', 'k', 491.67), 273.15);
    assert.equal(describeTemperature('temperature', 'c', 'f'), '°F = °C × 9/5 + 32');
    assert.equal(describeTemperature('length', 'm', 'ft'), null);
});

test('time, speed, pressure, energy, power, force, and density', () => {
    close(convertValue('time', 'h', 'min', 2), 120);
    close(convertValue('time', 'day', 's', 1), 86400);
    close(convertValue('speed', 'kmh', 'mps', 36), 10);
    close(convertValue('speed', 'mph', 'kmh', 60), 96.56064);
    close(convertValue('pressure', 'atm', 'pa', 1), 101325);
    close(convertValue('pressure', 'bar', 'psi', 1), 14.503773773020923);
    close(convertValue('energy', 'kcal', 'j', 1), 4184);
    close(convertValue('energy', 'kwh', 'j', 1), 3.6e6);
    close(convertValue('power', 'hp', 'w', 1), 745.6998715822702);
    close(convertValue('force', 'kgf', 'n', 1), 9.80665);
    close(convertValue('density', 'gcm3', 'kgm3', 1), 1000);
});

test('data storage distinguishes decimal and binary prefixes', () => {
    close(convertValue('data', 'kb', 'b', 1), 1000);
    close(convertValue('data', 'kib', 'b', 1), 1024);
    close(convertValue('data', 'mib', 'mb', 1), 1.048576);
    close(convertValue('data', 'bit', 'b', 8), 1);
    close(convertValue('data', 'gib', 'mib', 1), 1024);
});

test('angle conversions cover degrees, radians, gradians, turns, and arc units', () => {
    close(convertValue('angle', 'deg', 'rad', 180), Math.PI);
    close(convertValue('angle', 'rad', 'deg', Math.PI), 180);
    close(convertValue('angle', 'turn', 'deg', 1), 360);
    close(convertValue('angle', 'grad', 'deg', 400), 360);
    close(convertValue('angle', 'deg', 'arcmin', 1), 60);
    close(convertValue('angle', 'deg', 'arcsec', 1), 3600);
});

test('registry exposes every required category with usable units', () => {
    const ids = CONVERSION_CATEGORIES.map((category) => category.id);
    assert.deepEqual(ids, [
        'length',
        'mass',
        'temperature',
        'area',
        'volume',
        'time',
        'speed',
        'pressure',
        'energy',
        'power',
        'force',
        'density',
        'data',
        'angle'
    ]);
    for (const category of CONVERSION_CATEGORIES) {
        assert.ok(category.units.length >= 2, `${category.id} needs at least two units`);
        const first = category.units[0];
        assert.equal(convertValue(category.id, first.id, first.id, 7), 7);
    }
});

test('unit lookup and ratio helpers are stable', () => {
    const length = getCategory('length');
    assert.equal(getUnit(length, 'm').symbol, 'm');
    assert.equal(getUnit(length, 'missing').id, 'm');
    close(unitRatio('length', 'm', 'cm'), 100);
    assert.throws(() => convertValue('length', 'm', 'ft', Number.NaN), /finite number/);
});

test('converted values format without floating-point noise', () => {
    assert.equal(formatNumber(convertValue('length', 'in', 'cm', 1)), '2.54');
    assert.equal(formatNumber(convertValue('temperature', 'c', 'f', 37)), '98.6');
    assert.equal(formatNumber(convertValue('angle', 'deg', 'rad', 180)), '3.14159265359');
});
