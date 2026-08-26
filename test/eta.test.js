'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EtaEstimator } = require('../lib/eta');

const MIN = 60 * 1000;

test('gir ingenting for det finnes en trend', () => {
  const e = new EtaEstimator();
  assert.strictEqual(e.update(0, 0), null);
  assert.strictEqual(e.update(1, 1 * MIN), null);
});

test('regner ut gjenstaende tid av jevn framdrift', () => {
  const e = new EtaEstimator();
  // 1 prosentpoeng i minuttet: pa 10 % gjenstar det 90 minutter.
  let svar = null;
  for (let m = 0; m <= 10; m++) svar = e.update(m, m * MIN);
  assert.strictEqual(svar, 90);
});

test('tar ikke med tempoet fra forrige jobb', () => {
  const e = new EtaEstimator();
  for (let m = 0; m <= 10; m++) e.update(m, m * MIN);
  // Ny jobb: framdriften faller tilbake til null.
  assert.strictEqual(e.update(0, 11 * MIN), null);
});

test('stillstand gir ikke et anslag', () => {
  const e = new EtaEstimator();
  let svar = null;
  for (let m = 0; m <= 10; m++) svar = e.update(42, m * MIN);
  assert.strictEqual(svar, null);
});

test('glemmer malinger som er eldre enn vinduet', () => {
  const e = new EtaEstimator({ vindu: 5 * MIN });
  for (let m = 0; m <= 20; m++) e.update(m, m * MIN);
  assert.ok(e.punkter.length <= 6, `beholdt ${e.punkter.length} punkter`);
});

test('demper et enkelt sprang i framdriften', () => {
  const e = new EtaEstimator();
  let svar = null;
  for (let m = 0; m <= 9; m++) svar = e.update(m, m * MIN);
  // Skriveren hopper til 30 % i ett steg; anslaget skal folge trenden,
  // ikke tro at det gjenstar under to minutter.
  svar = e.update(30, 10 * MIN);
  assert.ok(svar > 10, `fikk ${svar}`);
});

test('avviser tull som ikke lar seg regne paa', () => {
  const e = new EtaEstimator();
  assert.strictEqual(e.update(NaN, 0), null);
  assert.strictEqual(e.update(undefined, MIN), null);
});
