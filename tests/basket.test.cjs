/* tests/basket.test.cjs — groups bought together, worked by hand. Synthetic. */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const B = require('../js/basket.js');

const unitOf = (sku) => (sku.startsWith('A') ? 'เมตร' : 'ตัว');

/* 10 bills, all with group A (10 metres each); 8 of them also have group B.
   B quantities: 50, 50, 60, 55, 45, 50, 70, 40 screws per 10 metres
   -> ratios 5, 5, 6, 5.5, 4.5, 5, 7, 4 -> sorted 4, 4.5, 5, 5, 5, 5.5, 6, 7
   -> median (5 + 5) / 2 = 5 screws a metre. B-1 is in 6 bills, B-2 in 2. */
function fixture() {
  const bQty = [50, 50, 60, 55, 45, 50, 70, 40];
  const sales = [];
  for (let i = 0; i < 10; i++) {
    sales.push({ invoice: 'INV' + i, sku: 'A-1', quantity: 10 });
    if (i < 8) sales.push({ invoice: 'INV' + i, sku: i < 6 ? 'B-1' : 'B-2', quantity: bQty[i] });
  }
  return sales;
}

test('share, ratio and suggested SKU worked by hand', () => {
  const model = B.buildPairs(fixture(), unitOf);
  const p = model.pairs.find((x) => x.base === 'A' && x.pair === 'B');
  assert.strictEqual(p.baseBills, 10);
  assert.strictEqual(p.bothBills, 8);
  assert.strictEqual(p.share, 0.8);
  assert.strictEqual(p.ratio, 5);
  assert.strictEqual(p.sku, 'B-1');
  assert.strictEqual(p.baseUnit, 'เมตร');
  assert.strictEqual(p.pairUnit, 'ตัว');
  // B -> A: every bill with B has A
  assert.strictEqual(model.pairs.find((x) => x.base === 'B' && x.pair === 'A').share, 1);
});

test('the real threshold (30 bills) hides a pair seen in only 10 bills', () => {
  const model = B.buildPairs(fixture(), unitOf);
  assert.strictEqual(B.reliable(model.pairs).length, 0);
  assert.strictEqual(B.suggest(model, [{ sku: 'A-1', qty: 20 }], { unitOf }).length, 0);
  // with a lower bar (for this small fixture only) it shows
  const s = B.suggest(model, [{ sku: 'A-1', qty: 20 }], { unitOf, minBills: 5 });
  assert.strictEqual(s.length, 1);
  assert.strictEqual(s[0].pair, 'B');
  assert.strictEqual(s[0].qty, 100); // 5 a metre x 20 metres
});

test('never suggests a group already on the quotation or dismissed on it, at most 3', () => {
  const model = B.buildPairs(fixture(), unitOf);
  assert.strictEqual(B.suggest(model, [{ sku: 'A-1', qty: 5 }, { sku: 'B-2', qty: 1 }], { unitOf, minBills: 5 }).length, 0);
  assert.strictEqual(B.suggest(model, [{ sku: 'A-1', qty: 5 }], { unitOf, minBills: 5, dismissed: ['B'] }).length, 0);
  const many = [];
  for (let i = 0; i < 40; i++) ['A-1', 'C-1', 'D-1', 'E-1', 'F-1'].forEach((sku) => many.push({ invoice: 'M' + i, sku, quantity: 1 }));
  assert.strictEqual(B.suggest(B.buildPairs(many, unitOf), [{ sku: 'A-1', qty: 1 }], { unitOf }).length, 3);
});

test('a share under 60% is not shown', () => {
  const sales = [];
  for (let i = 0; i < 40; i++) {
    sales.push({ invoice: 'X' + i, sku: 'A-1', quantity: 1 });
    if (i < 23) sales.push({ invoice: 'X' + i, sku: 'B-1', quantity: 1 }); // 57.5%
  }
  assert.strictEqual(B.reliable(B.buildPairs(sales, unitOf).pairs).filter((p) => p.base === 'A').length, 0);
});
