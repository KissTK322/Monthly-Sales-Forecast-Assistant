/* tests/demo-data.test.cjs — sample data: same every time, every state
 * present, only sample customer names. Runs on the made-up catalogue (no
 * imported sales) and on a small synthetic "imported" catalogue.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const SQ = require('../js/stockquote.js');
const { buildDemo } = require('../js/demo-data.js');

const TODAY = '2026-09-30';

function importedCatalog() {
  // synthetic stand-in for imported sales: 16 SKUs over 5 groups, 120 days
  const skus = ['01-101', '01-102', '01-103', '02-201', '02-202', '02-203', '03-301', '03-302', '04-401', '08-801', '10-001', '10-002', '13-131', '13-132', '77-001', '99-101'];
  const sales = [];
  skus.forEach((sku, i) => {
    for (let d = 0; d < 120; d += 2) {
      const date = new Date(Date.UTC(2026, 7, 31 - d)).toISOString().slice(0, 10);
      sales.push({ sku, date, quantity: 5 + i, amount: (5 + i) * (50 + i * 7) });
    }
  });
  const months = ['2026-06', '2026-07', '2026-08'];
  return {
    products: skus.map((sku) => ({ sku, name: 'Product ' + sku, unit: 'เมตร' })), sales,
    people: [{ id: 'EXP-S-01', name: 'พนักงาน 01' }, { id: 'EXP-S-03', name: 'พนักงาน 03' }],
    end: '2026-08-31', completeThrough: '2026-08',
    groups: ['01', '02', '03'].map((g, i) => ({ group: g, label: g, unit: 'เมตร', actual: Object.fromEntries(months.map((m) => [m, 1000 + i * 100])) })),
  };
}

function checkCoverage(result, label) {
  const c = result.collections;
  const cat = result.catalog || importedCatalog();
  const rules = SQ.withRules(c.settings[0].values);
  // stock: every state, push, and missing data
  const rows = c.products_extra.filter((e) => !SQ.isService(e.sku)).map((e) => SQ.stockRow({ sku: e.sku, extra: e, sales: cat.sales, purchaseOrders: c.purchase_orders, rules, endDate: cat.end }));
  const states = new Set(rows.map((r) => r.state));
  for (const s of ['out', 'low', 'healthy']) assert.ok(states.has(s), label + ': stock state ' + s);
  assert.ok(rows.some((r) => r.push), label + ': push');
  assert.ok(rows.some((r) => r.orderToday), label + ': something to order today');
  assert.ok(rows.some((r) => r.missing.includes('cost')) && rows.some((r) => r.missing.includes('stock')), label + ': incomplete data');
  // orders: every step, overdue, due today, each payment state, several owners
  for (const step of SQ.ORDER_STEPS) assert.ok(c.orders.some((o) => o.status === step), label + ': order step ' + step);
  const urg = c.orders.map((o) => SQ.orderUrgency(o, TODAY));
  assert.ok(urg.includes('red') && urg.includes('orange'), label + ': red and orange orders');
  for (const p of SQ.PAYMENT_STATES) assert.ok(c.orders.some((o) => o.payment === p), label + ': payment ' + p);
  assert.ok(new Set(c.orders.map((o) => o.owner)).size >= 2, label + ': several owners');
  assert.ok(c.orders.every((o) => /^ลูกค้าตัวอย่าง \d\d$/.test(o.customer)), label + ': sample customer names only');
  // purchase orders: every step and one late
  for (const step of SQ.PO_STEPS) assert.ok(c.purchase_orders.some((p) => p.status === step), label + ': PO step ' + step);
  assert.ok(c.purchase_orders.some((p) => SQ.poLate(p, TODAY, p.lead_days)), label + ': late PO');
  // quotations: pass, below floor, over ceiling
  assert.ok(c.quotes.some((q) => q.totals.passesFloor === true && !q.totals.linesOverCeiling), label + ': passing quote');
  assert.ok(c.quotes.some((q) => q.totals.passesFloor === false), label + ': below-floor quote');
  assert.ok(c.quotes.some((q) => q.totals.linesOverCeiling > 0), label + ': over-ceiling quote');
  const old = c.quotes.find((q) => q.sample === 'old-formula');
  assert.ok(old && !old.rules_used.floor_basis && old.totals.passesFloor === true && old.totals.margin < 0.15, label + ': old-formula quote (13.5% margin passed then)');
  assert.ok(c.rule_changes.length >= 3, label + ': rule change history');
  const rise = c.quotes.find((q) => q.sample === 'cost-rise');
  const riseLines = c.quote_lines.filter((l) => l.quote_id === rise.id);
  const cost = (sku) => c.products_extra.find((e) => e.id === sku)?.unit_cost ?? null;
  assert.strictEqual(SQ.costRiseCheck({ lines: riseLines, labourHours: rise.labour_hours, rules: SQ.withRules(rise.rules_used), currentCost: cost }).flagged, true, label + ': cost-rise quotation is flagged');
  assert.ok(c.quotes.every((q) => /^DEMO-C-\d\d$/.test(q.customer_id)), label + ': quotations point at sample customers');
  const h = SQ.priceHistory(result.customerSales, { customerIds: [c.quotes[1].customer_id], sku: c.quote_lines.find((l) => l.quote_id === c.quotes[1].id).sku });
  assert.ok(h.customer && h.customer.times >= 3, label + ': a sample customer has price history');
  if (result.catalog) {
    const B = require('../js/basket.js');
    const unit = new Map(result.catalog.products.map((p) => [p.sku, p.unit]));
    assert.ok(B.reliable(B.buildPairs(result.catalog.sales, (s) => unit.get(s)).pairs).length >= 1, label + ': a reliable bought-together pair');
  }
  // history and forecast log
  for (const o of c.orders) assert.ok(c.status_events.some((e) => e.entity_id === o.id), label + ': timeline for ' + o.id);
  const P = require('../js/predictions.js');
  const compared = P.compareSnapshots(c.forecast_snapshots, (s) => (s.actual === undefined ? null : s.actual));
  assert.ok(new Set(compared.filter((r) => r.closed).map((r) => r.target_month)).size >= 3, label + ': 3 closed months');
  assert.ok(Object.values(P.missStreaks(compared)).length >= 1, label + ': a same-direction streak');
}

test('same input gives exactly the same sample data', () => {
  const a = buildDemo({ today: TODAY, SQ, catalog: null });
  const b = buildDemo({ today: TODAY, SQ, catalog: null });
  assert.deepStrictEqual(a, b);
  const c = buildDemo({ today: TODAY, SQ, catalog: importedCatalog() });
  const d = buildDemo({ today: TODAY, SQ, catalog: importedCatalog() });
  assert.deepStrictEqual(c, d);
});

test('no imported sales: made-up SKUs, every page has every state', () => {
  const r = buildDemo({ today: TODAY, SQ, catalog: null });
  assert.strictEqual(r.fake, true);
  assert.ok(r.catalog.products.length >= 14);
  checkCoverage(r, 'made-up');
});

test('with imported sales: real SKUs, made-up costs and records, every state', () => {
  const cat = importedCatalog();
  const r = buildDemo({ today: TODAY, SQ, catalog: cat });
  assert.strictEqual(r.catalog, null);
  const real = new Set(cat.products.map((p) => p.sku));
  assert.ok(r.collections.products_extra.every((e) => real.has(e.sku)), 'only imported SKUs');
  checkCoverage(r, 'imported');
});

test('too few imported SKUs: falls back to the made-up catalogue instead of failing', () => {
  const cat = importedCatalog();
  cat.sales = cat.sales.filter((s) => ['01-101', '02-201', '77-001'].includes(s.sku));
  const r = buildDemo({ today: TODAY, SQ, catalog: cat });
  assert.strictEqual(r.fake, true);
  checkCoverage(r, 'fallback');
});
