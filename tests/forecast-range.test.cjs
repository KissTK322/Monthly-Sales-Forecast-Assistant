/* tests/forecast-range.test.cjs — group forecast range from signed backtest
 * errors, and the forecast log (snapshot vs actual, same-direction misses).
 * All figures are synthetic and worked by hand in the comments.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const P = require('../js/predictions.js');

test('range worked by hand: base 100, errors +10% / -20% / +20%', () => {
  // (forecast - actual) / actual:
  //   110 vs 100 -> +0.10     80 vs 100 -> -0.20     120 vs 100 -> +0.20
  //   actual 0 -> skipped (no percentage error)
  // low  = 100 / (1 + 0.20) = 83.333...
  // high = 100 / (1 - 0.20) = 125
  const results = [
    { month: '2026-05', actual: 100, predicted: 110 },
    { month: '2026-06', actual: 100, predicted: 80 },
    { month: '2026-07', actual: 100, predicted: 120 },
    { month: '2026-08', actual: 0, predicted: 30 },
  ];
  const r = P.signedErrorRange(100, results);
  assert.strictEqual(r.n, 3);
  assert.strictEqual(r.maxError, 0.2);
  assert.strictEqual(r.minError, -0.2);
  assert.ok(Math.abs(r.low - 83.3333333) < 1e-6, 'low ' + r.low);
  assert.strictEqual(r.high, 125);
  assert.strictEqual(r.noUpperBound, false);
});

test('no usable backtest month gives no range, never a guess', () => {
  assert.deepStrictEqual(
    [P.signedErrorRange(100, []).low, P.signedErrorRange(100, []).high],
    [null, null]
  );
  assert.strictEqual(P.signedErrorRange(null, [{ actual: 10, predicted: 5 }]).low, null);
});

test('a forecast of 0 against real sales (-100%) has no upper bound', () => {
  const r = P.signedErrorRange(50, [{ month: '2026-07', actual: 40, predicted: 0 }, { month: '2026-08', actual: 50, predicted: 60 }]);
  assert.strictEqual(r.noUpperBound, true);
  assert.strictEqual(r.high, null);
  assert.ok(Math.abs(r.low - 50 / 1.2) < 1e-9);
});

test('snapshots compare with the closed month; open months stay pending', () => {
  const snaps = [
    { target_month: '2026-08', group: '02', low: 80, base: 100, high: 125 },
    { target_month: '2026-09', group: '02', low: 90, base: 110, high: 130 },
  ];
  const rows = P.compareSnapshots(snaps, (s) => (s.target_month === '2026-08' ? 125 : null));
  assert.strictEqual(rows[0].closed, true);
  assert.strictEqual(rows[0].error, (100 - 125) / 125); // -0.2: forecast too low
  assert.strictEqual(rows[0].inRange, true);
  assert.strictEqual(rows[1].closed, false);
  assert.strictEqual(rows[1].error, null);
});

test('three consecutive months missed the same way raise a flag; a break does not', () => {
  const mk = (month, group, base, actual) => ({ target_month: month, group, base, low: 0, high: 999, closed: true, actual, error: (base - actual) / actual });
  const rows = [
    mk('2026-06', 'A', 120, 100), mk('2026-07', 'A', 130, 100), mk('2026-08', 'A', 110, 100), // high x3
    mk('2026-06', 'B', 90, 100), mk('2026-07', 'B', 80, 100), mk('2026-08', 'B', 95, 100),    // low x3
    mk('2026-06', 'C', 120, 100), mk('2026-07', 'C', 90, 100), mk('2026-08', 'C', 110, 100),  // mixed
    mk('2026-05', 'D', 120, 100), mk('2026-07', 'D', 130, 100), mk('2026-08', 'D', 110, 100), // gap in June
  ];
  assert.deepStrictEqual(P.missStreaks(rows), { A: 'high', B: 'low' });
});
