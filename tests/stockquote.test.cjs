/* tests/stockquote.test.cjs — the six hand-worked cases from the Track B
 * brief, plus the edges around them. All figures synthetic.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const SQ = require('../js/stockquote.js');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, (msg || '') + ' ' + a + ' != ' + b);

test('1) usage 10/day, lead 2, safety 20, stock 35, pack 20, incoming 0', () => {
  const rop = SQ.reorderPoint(10, 2, 20);
  assert.strictEqual(rop, 40);
  assert.strictEqual(SQ.stockState(35, rop), 'low');
  assert.strictEqual(SQ.daysOfCover(35, 10), 3.5);
  // (7 + 2) x 10 - 35 = 55, rounded up to packs of 20 = 60
  assert.strictEqual(SQ.orderQty({ usage: 10, reviewDays: 7, leadDays: 2, stock: 35, incoming: 0, packSize: 20 }), 60);
});

test('2) usage 0, stock 100: cover Infinity, push, no crash', () => {
  const cover = SQ.daysOfCover(100, 0);
  assert.strictEqual(cover, Infinity);
  assert.strictEqual(SQ.isPush(100, cover), true);
  assert.strictEqual(SQ.orderQty({ usage: 0, leadDays: 2, stock: 100 }), 0);
  assert.strictEqual(SQ.stockState(100, SQ.reorderPoint(0, 2, 0)), 'healthy');
});

test('3) stock 0 is out', () => {
  assert.strictEqual(SQ.stockState(0, 40), 'out');
  assert.strictEqual(SQ.stockState(-3, 40), 'out');
  assert.strictEqual(SQ.daysOfCover(0, 10), 0);
});

test('4) case 1 with 30 incoming: 90 - 35 - 30 = 25, rounded up to 40', () => {
  assert.strictEqual(SQ.orderQty({ usage: 10, reviewDays: 7, leadDays: 2, stock: 35, incoming: 30, packSize: 20 }), 40);
  // incoming counts every purchase order not yet received
  const pos = [
    { sku: 'X', qty: 10, status: 'ordered' }, { sku: 'X', qty: 20, status: 'arrived' },
    { sku: 'X', qty: 99, status: 'received' }, { sku: 'Y', qty: 5, status: 'ordered' },
  ];
  assert.strictEqual(SQ.incomingFor('X', pos), 30);
});

test('5) quote: parts 10 x cost 100 at markup 1.25, 2 labour hours', () => {
  const rules = { markup_default: 1.25, min_margin: 0.15, tech_rate: 150, overhead_rate: 50, utilisation: 0.7 };
  const q = SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 10, unit_cost: 100 }], labourHours: 2, rules });
  near(q.partsPrice, 1250, 'parts price');
  near(q.labourRate, 285.71, 'labour rate');
  near(q.labourPrice, 571.43, 'labour price');
  near(q.totalCost, 1400, 'total cost');           // 1,000 + 2 x (150 + 50)
  near(q.floor, 1647.06, 'floor');                 // 1,400 / (1 - 0.15)
  near(q.totalPrice, 1821.43, 'total price');
  assert.strictEqual(q.passesFloor, true);
  near(q.margin, (1821.43 - 1400) / 1821.43, 'margin');
});

test('6) market_ref 130 -> ceiling 143; 150 a unit is over the ceiling', () => {
  near(SQ.ceilingPrice(130), 143);
  const q = SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 1, unit_cost: 100, unit_price: 150, market_ref: 130 }], rules: {} });
  assert.strictEqual(q.lines[0].overCeiling, true);
  assert.strictEqual(q.linesOverCeiling, 1);
  const ok = SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 1, unit_cost: 100, unit_price: 140, market_ref: 130 }], rules: {} });
  assert.strictEqual(ok.lines[0].overCeiling, false);
});

test('a missing cost is never guessed: floor and margin stay unknown', () => {
  const q = SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 2, unit_price: 50 }], rules: {} });
  assert.strictEqual(q.missingCost, true);
  assert.strictEqual(q.totalCost, null);
  assert.strictEqual(q.floor, null);
  assert.strictEqual(q.margin, null);
  assert.strictEqual(q.passesFloor, null);
});

test('usage and market reference use the last 90 days of the data, median of real prices', () => {
  const sales = [
    { sku: 'A', date: '2026-06-03', quantity: 90, amount: 900 },   // day 1 of the 90: 3 Jun (10/unit)
    { sku: 'A', date: '2026-06-02', quantity: 500, amount: 0 },    // 2 Jun: outside the window
    { sku: 'A', date: '2026-08-31', quantity: 90, amount: 1350 },  // 15/unit
    { sku: 'A', date: '2026-08-15', quantity: 10, amount: 0 },     // free line: counts for usage, not for price
    { sku: 'B', date: '2026-08-31', quantity: 9, amount: 90 },
  ];
  near(SQ.avgDailyUsage(sales, 'A', '2026-08-31'), 190 / 90);
  assert.strictEqual(SQ.marketRef(sales, 'A', '2026-08-31'), 12.5); // median of 10 and 15
  assert.strictEqual(SQ.marketRef(sales, 'C', '2026-08-31'), null);
});

test('stockRow: services and made-to-order groups; missing data listed, not guessed', () => {
  assert.strictEqual(SQ.isService('77-001'), true);
  assert.strictEqual(SQ.isService('88-101'), true);
  assert.strictEqual(SQ.isService('02-101'), false);
  const sales = [{ sku: '04-100', date: '2026-08-31', quantity: 900, amount: 9000 }]; // 10/day
  const special = SQ.stockRow({ sku: '04-100', extra: { stock_qty: 0, unit_cost: 5 }, sales, purchaseOrders: [], rules: { special_order_groups: ['04'] }, endDate: '2026-08-31' });
  assert.strictEqual(special.state, 'out');
  assert.strictEqual(special.lead, 35);
  assert.strictEqual(special.orderToday, false);
  const normal = SQ.stockRow({ sku: '04-100', extra: { stock_qty: 0, unit_cost: 5 }, sales, purchaseOrders: [], rules: {}, endDate: '2026-08-31' });
  assert.strictEqual(normal.orderToday, true);
  assert.strictEqual(normal.lead, 2);
  const blank = SQ.stockRow({ sku: '02-101', extra: undefined, sales, purchaseOrders: [], rules: {}, endDate: '2026-08-31' });
  assert.deepStrictEqual(blank.missing, ['cost', 'stock']);
  assert.strictEqual(blank.state, null);
  assert.strictEqual(blank.orderQty, null);
  assert.strictEqual(blank.sunkValue, null);
});

test('orders: urgency colours, balance due, steps', () => {
  const today = '2026-09-30';
  assert.strictEqual(SQ.orderUrgency({ status: 'ready', delivery_date: '2026-09-29' }, today), 'red');
  assert.strictEqual(SQ.orderUrgency({ status: 'delivered', delivery_date: '2026-09-29', payment: 'paid' }, today), 'normal');
  assert.strictEqual(SQ.orderUrgency({ status: 'received', delivery_date: today }, today), 'orange');
  assert.strictEqual(SQ.orderUrgency({ status: 'delivered', payment: 'deposit', payment_due: '2026-09-01' }, today), 'red');
  assert.strictEqual(SQ.balanceDue({ total: 1000, payment: 'deposit', deposit_amount: 300 }), 700);
  assert.strictEqual(SQ.balanceDue({ total: 1000, payment: 'paid' }), 0);
  assert.strictEqual(SQ.nextStep(SQ.ORDER_STEPS, 'shipping'), 'delivered');
  assert.strictEqual(SQ.nextStep(SQ.ORDER_STEPS, 'delivered'), null);
  assert.strictEqual(SQ.prevStep(SQ.PO_STEPS, 'ordered'), null);
  assert.strictEqual(SQ.poLate({ status: 'in_transit', ordered_at: '2026-09-20' }, today, 2), true);
  assert.strictEqual(SQ.poLate({ status: 'received', ordered_at: '2026-09-20' }, today, 2), false);
});

test('floor and margin share one base: 14.9% margin fails, 15.0% passes', () => {
  const rules = { markup_default: 1, min_margin: 0.15, tech_rate: 0, overhead_rate: 0, utilisation: 1 };
  // cost 850: price for margin m is 850 / (1 - m)
  const at = (m) => SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 1, unit_cost: 850, unit_price: 850 / (1 - m) }], rules });
  assert.strictEqual(at(0.149).passesFloor, false);
  assert.strictEqual(at(0.150).passesFloor, true);
  near(at(0.150).floor, 1000);                       // 850 / 0.85
  near(at(0.150).margin, 0.15);
});

test('quotations saved with the old formula keep it: floor = cost x (1 + min margin)', () => {
  const rules = { markup_default: 1.25, min_margin: 0.15, tech_rate: 150, overhead_rate: 50, utilisation: 0.7, floor_basis: 'cost_plus' };
  const q = SQ.priceQuote({ lines: [{ kind: 'item', sku: '02-101', qty: 10, unit_cost: 100 }], labourHours: 2, rules });
  near(q.floor, 1610);
  assert.strictEqual(q.rulesUsed.floor_basis, 'cost_plus');
  assert.strictEqual(SQ.floorPrice(100, 1), null); // margin of 100% has no finite floor
});

test('sales speed: groups ranked by bills in 90 days, cut into three equal parts', () => {
  // six groups with 6..1 bills in the window; one old bill and services ignored
  const sales = [];
  ['01', '02', '03', '04', '05', '06'].forEach((g, i) => {
    for (let b = 0; b < 6 - i; b++) sales.push({ sku: g + '-100', date: '2026-08-20', invoice: g + 'B' + b, quantity: 1, amount: 10 });
  });
  sales.push({ sku: '06-100', date: '2026-05-01', invoice: 'old', quantity: 1, amount: 10 });
  sales.push({ sku: '77-001', date: '2026-08-20', invoice: 'svc', quantity: 1, amount: 10 });
  const v = SQ.groupVelocity(sales, '2026-08-31');
  assert.deepStrictEqual(v.map((x) => x.group + ':' + x.bills + ':' + x.tier), ['01:6:fast', '02:5:fast', '03:4:mid', '04:3:mid', '05:2:slow', '06:1:slow']);
  assert.deepStrictEqual(v.map((x) => x.defaultMarkup), [1.2, 1.2, 1.25, 1.25, 1.35, 1.35]);
});

test('rule limits: impossible values block, unusual ones only warn', () => {
  assert.strictEqual(SQ.checkRule('utilisation', 0), 'impossible');
  assert.strictEqual(SQ.checkRule('utilisation', 1.01), 'impossible');
  assert.strictEqual(SQ.checkRule('utilisation', 1), 'advise');
  assert.strictEqual(SQ.checkRule('utilisation', 0.7), 'ok');
  assert.strictEqual(SQ.checkRule('min_margin', 1), 'impossible');
  assert.strictEqual(SQ.checkRule('min_margin', 0.5), 'advise');
  assert.strictEqual(SQ.checkRule('tech_rate', -1), 'impossible');
  assert.strictEqual(SQ.checkRule('review_days', 2.5), 'impossible');
  assert.strictEqual(SQ.checkRule('markup', 0.9), 'advise');
  assert.strictEqual(SQ.checkRule('markup', 0), 'impossible');
});

test('price history: this customer\'s last price and bills, market P25-P75 of 90 days', () => {
  const sales = [
    { sku: 'S', customer: 'C1', invoice: 'I1', date: '2026-07-01', quantity: 10, amount: 680 },  // 68
    { sku: 'S', customer: 'C1', invoice: 'I2', date: '2026-08-12', quantity: 10, amount: 700 },  // 70  <- latest
    { sku: 'S', customer: 'C1', invoice: 'I2', date: '2026-08-12', quantity: 5, amount: 0 },     // free line: ignored
    { sku: 'S', customer: 'C2', invoice: 'I3', date: '2026-08-20', quantity: 10, amount: 740 },  // 74
    { sku: 'S', customer: 'C2', invoice: 'I4', date: '2026-08-25', quantity: 10, amount: 720 },  // 72
    { sku: 'S', customer: 'C3', invoice: 'I5', date: '2026-01-01', quantity: 10, amount: 999 },  // outside 90 days
  ];
  const h = SQ.priceHistory(sales, { customerIds: ['C1'], sku: 'S', endDate: '2026-08-31' });
  assert.strictEqual(h.customer.price, 70);
  assert.strictEqual(h.customer.date, '2026-08-12');
  assert.strictEqual(h.customer.times, 2);
  // market prices 68, 70, 72, 74: P25 = 69.5, P75 = 72.5
  assert.strictEqual(h.market.p25, 69.5);
  assert.strictEqual(h.market.p75, 72.5);
  assert.strictEqual(SQ.priceHistory(sales, { customerIds: ['C9'], sku: 'S', endDate: '2026-08-31' }).customer, null);
});

test('cost rise: 1,821.43 quotation, goods cost 1,000 -> 1,200: floor 1,882.35, flagged', () => {
  const rules = { markup_default: 1.25, min_margin: 0.15, tech_rate: 150, overhead_rate: 50, utilisation: 0.7 };
  const lines = [{ kind: 'item', sku: 'X', qty: 10, unit_price: 125, unit_cost: 100 }];
  const c = SQ.costRiseCheck({ lines, labourHours: 2, rules, currentCost: () => 120 });
  near(c.before.totalPrice, 1821.43);
  near(c.before.totalCost, 1400);
  assert.strictEqual(c.before.passesFloor, true);
  near(c.now.totalCost, 1600);                // 1,200 + 400
  near(c.now.floor, 1882.35);                 // 1,600 / 0.85
  assert.strictEqual(c.now.passesFloor, false);
  assert.strictEqual(c.flagged, true);
  assert.deepStrictEqual(c.rose, [{ sku: 'X', was: 100, now: 120 }]);
  assert.strictEqual(lines[0].unit_cost, 100, 'the snapshot is not changed');
  // a small rise that still passes, and no rise, are not flagged
  assert.strictEqual(SQ.costRiseCheck({ lines, labourHours: 2, rules, currentCost: () => 105 }).flagged, false);
  assert.strictEqual(SQ.costRiseCheck({ lines, labourHours: 2, rules, currentCost: () => 100 }).flagged, false);
});
