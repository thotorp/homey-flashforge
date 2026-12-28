'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EtaEstimator } = require('../lib/eta');

const MIN = 60 * 1000;

test('returns nothing before there is a trend', () => {
  const e = new EtaEstimator();
  assert.strictEqual(e.update(0, 0), null);
  assert.strictEqual(e.update(1, 1 * MIN), null);
});

test('computes remaining time from steady progress', () => {
  const e = new EtaEstimator();
  // 1 percentage point per minute: at 10 % there are 90 minutes left.
  let svar = null;
  for (let m = 0; m <= 10; m++) svar = e.update(m, m * MIN);
  assert.strictEqual(svar, 90);
});

test('does not carry over the pace from the previous job', () => {
  const e = new EtaEstimator();
  for (let m = 0; m <= 10; m++) e.update(m, m * MIN);
  // New job: the progress drops back to zero.
  assert.strictEqual(e.update(0, 11 * MIN), null);
});

test('standstill gives no estimate', () => {
  const e = new EtaEstimator();
  let svar = null;
  for (let m = 0; m <= 10; m++) svar = e.update(42, m * MIN);
  assert.strictEqual(svar, null);
});

test('forgets measurements older than the window', () => {
  const e = new EtaEstimator({ vindu: 5 * MIN });
  for (let m = 0; m <= 20; m++) e.update(m, m * MIN);
  assert.ok(e.punkter.length <= 6, `kept ${e.punkter.length} points`);
});

test('dampens a single jump in progress', () => {
  const e = new EtaEstimator();
  let svar = null;
  for (let m = 0; m <= 9; m++) svar = e.update(m, m * MIN);
  // The printer jumps to 30 % in one step; the estimate should follow the trend,
  // not believe that there are less than two minutes left.
  svar = e.update(30, 10 * MIN);
  assert.ok(svar > 10, `got ${svar}`);
});

test('rejects nonsense that cannot be computed', () => {
  const e = new EtaEstimator();
  assert.strictEqual(e.update(NaN, 0), null);
  assert.strictEqual(e.update(undefined, MIN), null);
});
