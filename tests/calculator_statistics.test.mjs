import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    combinations,
    computeStatistics,
    parseDataset,
    permutations,
    probability
} from '../frontend/src/utils/calculator/statistics.js';

test('dataset parsing accepts separators and reports invalid tokens', () => {
    assert.deepEqual(parseDataset('1, 2 3\n4;5'), { values: [1, 2, 3, 4, 5], invalid: [] });
    assert.deepEqual(parseDataset('[1, 2, nope]'), { values: [1, 2], invalid: ['nope'] });
    assert.deepEqual(parseDataset(''), { values: [], invalid: [] });
});

test('mean, median, mode, range, and sum', () => {
    const stats = computeStatistics([1, 2, 2, 3, 4]);
    assert.equal(stats.count, 5);
    assert.equal(stats.sum, 12);
    assert.equal(stats.mean, 2.4);
    assert.equal(stats.median, 2);
    assert.deepEqual(stats.mode, [2]);
    assert.equal(stats.range, 3);
    assert.equal(stats.min, 1);
    assert.equal(stats.max, 4);
});

test('median handles even counts and mode handles multimodal data', () => {
    const even = computeStatistics([1, 2, 3, 4]);
    assert.equal(even.median, 2.5);
    const multimodal = computeStatistics([1, 1, 2, 2, 3]);
    assert.deepEqual(multimodal.mode, [1, 2]);
    const noMode = computeStatistics([1, 2, 3]);
    assert.deepEqual(noMode.mode, []);
});

test('population and sample variance use different denominators', () => {
    const values = [2, 4, 4, 4, 5, 5, 7, 9];
    const population = computeStatistics(values, { sample: false });
    const sample = computeStatistics(values, { sample: true });
    assert.equal(population.variance, 4);
    assert.equal(population.standardDeviation, 2);
    assert.equal(sample.variance, 32 / 7);
    assert.ok(Math.abs(sample.standardDeviation - Math.sqrt(32 / 7)) < 1e-15);
    assert.equal(computeStatistics([5], { sample: true }).variance, null);
});

test('quartiles and empty datasets', () => {
    const stats = computeStatistics([1, 2, 3, 4, 5]);
    assert.equal(stats.q1, 1.5);
    assert.equal(stats.q3, 4.5);
    const empty = computeStatistics([]);
    assert.equal(empty.count, 0);
    assert.equal(empty.mean, null);
    assert.equal(empty.variance, null);
});

test('combinations and permutations validate their inputs', () => {
    assert.equal(combinations(10, 3), 120);
    assert.equal(combinations(5, 0), 1);
    assert.equal(combinations(5, 5), 1);
    assert.equal(permutations(10, 3), 720);
    assert.equal(permutations(5, 0), 1);
    assert.throws(() => combinations(3, 4), /r cannot be greater than n/);
    assert.throws(() => permutations(-1, 0), /non-negative integer/);
    assert.throws(() => combinations(5.5, 2), /non-negative integer/);
});

test('probability reduces fractions and computes the complement', () => {
    const result = probability(2, 8);
    assert.equal(result.probability, 0.25);
    assert.equal(result.percent, 25);
    assert.equal(result.complement, 0.75);
    assert.deepEqual(result.fraction, { numerator: 1, denominator: 4 });
    assert.throws(() => probability(1, 0), /greater than zero/);
    assert.throws(() => probability(5, 3), /between 0 and the total/);
    assert.throws(() => probability(-1, 3), /between 0 and the total/);
});
