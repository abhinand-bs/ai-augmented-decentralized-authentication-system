// Hand-calculated checks of the SUS scorer and the study statistics.   node --test bench/
// SCORER TEST DATA, NOT PARTICIPANT RESULTS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { susScore, describe, wilcoxonSignedRank, validateRow, analyse, CSV_COLUMNS } from './sus.mjs';
import { VECTORS, INVALID, WILCOXON } from './sus.vectors.mjs';


test('SUS scores match the hand calculations', () => {
  for (const v of VECTORS) assert.equal(susScore(v.answers), v.expected, v.byHand);
});

test('SUS rejects incomplete or out-of-range answers', () => {
  for (const v of INVALID) assert.throws(() => susScore(v.answers), undefined, v.why);
});

test('Wilcoxon signed-rank matches the hand calculations', () => {
  for (const w of WILCOXON) {
    const r = wilcoxonSignedRank(w.a, w.b);
    assert.equal(r.wPlus, w.wPlus, w.byHand);
    assert.equal(r.wMinus, w.wMinus, w.byHand);
    assert.equal(r.p, w.p, w.byHand);
  }
});

test('describe: mean, median, SD and t-based 95 % CI', () => {
  const d = describe([70, 80, 90]);
  assert.equal(d.mean, 80);
  assert.equal(d.median, 80);
  assert.equal(d.sd, 10);
  // t(0.975, 2) = 4.303; 4.303 * 10 / sqrt(3) = 24.8434
  assert.ok(Math.abs(d.ci95[0] - 55.1566) < 1e-3 && Math.abs(d.ci95[1] - 104.8434) < 1e-3);
  assert.equal(describe([10, 20, 30, 40]).median, 25);
});

const row = (over = {}) => ({
  ...Object.fromEntries(CSV_COLUMNS.map((c) => [c, /_done$/.test(c) ? '1' : /_seconds$/.test(c) ? '30' : /_(errors|assists)$/.test(c) ? '0' : /_sus\d+$/.test(c) ? '3' : ''])),
  participant_id: 'P01', order: 'BA-PW', session_date: '2026-12-01', ...over,
});

test('row validation catches bad values and names', () => {
  assert.deepEqual(validateRow(row()), []);
  assert.ok(validateRow(row({ participant_id: 'Alice' })).length === 1);
  assert.ok(validateRow(row({ ba_sus3: '6' })).some((p) => p.includes('ba_sus3')));
  assert.ok(validateRow(row({ order: 'BA' })).length === 1);
});

test('fewer than 10 valid participants gives a status and no score', () => {
  const r = analyse(Array.from({ length: 9 }, (_, i) => row({ participant_id: `P0${i + 1}` })));
  assert.equal(r.results, null);
  assert.match(r.status, /PENDING HUMAN DATA: 9 of at least 10/);
});

test('duplicate participant IDs are refused', () => {
  const r = analyse([row(), row()]);
  assert.equal(r.validParticipants, 1);
});
