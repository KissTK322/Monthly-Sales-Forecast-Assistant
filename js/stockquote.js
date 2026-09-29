/* js/stockquote.js — Track B maths: stock cover, reorder, push, and quotation
 * pricing. Pure functions only: no DOM, no storage, no clock. Every formula
 * is written the way it is explained to the client, so it can be followed by
 * hand (tests/stockquote.test.cjs has the worked cases).
 *
 * A value that is not known is null, never a guess. Callers show what is
 * missing ("no cost yet, margin cannot be calculated") instead of a number.
 */
(function (root) {
  'use strict';

  /* ---------- rules (defaults editable on the Rules page) ---------- */

  /* Defaults: review 7 / safety 7 days / push 90 days come from the reviewed
     prototype; markup, labour, overhead, utilisation and minimum margin are
     the worked example agreed with the team. All pending client confirmation. */
  const DEFAULT_RULES = Object.freeze({
    markup_default: 1.25,
    markup_by_group: {},          // { '02': 1.3, ... } overrides markup_default
    min_margin: 0.15,             // share of the SELLING price
    /* 'margin': floor = cost / (1 - min_margin), so passing the floor means
       margin >= min_margin. 'cost_plus' is the formula used before 1.6.11
       (cost x (1 + min_margin)); quotations saved then keep it. */
    floor_basis: 'margin',
    tech_rate: 150,               // baht per hour
    overhead_rate: 50,            // baht per hour
    utilisation: 0.7,
    safety_days: 7,               // safety stock = safety_days x usage, unless set per SKU
    review_days: 7,
    push_days: 90,
    lead_days_normal: 2,
    lead_days_special: 35,
    special_order_groups: [],     // groups made or bought to order: never in the order list
    sales_see_cost: false,
  });
  const SERVICE_GROUPS = ['77', '88', '99'];

  function withRules(rules) {
    const r = { ...DEFAULT_RULES, ...(rules || {}) };
    r.markup_by_group = { ...(rules && rules.markup_by_group) };
    r.special_order_groups = [...((rules && rules.special_order_groups) || [])];
    return r;
  }
  const groupOf = (sku) => String(sku || '').split('-')[0];
  const isService = (sku) => SERVICE_GROUPS.includes(groupOf(sku));
  const isSpecialOrder = (sku, rules) => withRules(rules).special_order_groups.includes(groupOf(sku));
  const finiteOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

  /* ---------- dates ---------- */

  function shiftDate(iso, days) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(from, to) {
    return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
  }

  /* ---------- stock ---------- */

  /* Quantity sold in the 90 days ending on endDate (inclusive) / 90.
     endDate is the last date in the imported data, not today, so a month
     that simply has not been imported yet does not pull usage down. */
  function avgDailyUsage(sales, sku, endDate, days = 90) {
    if (!endDate) return 0;
    const from = shiftDate(endDate, -(days - 1));
    let qty = 0;
    for (const s of sales || []) if (s.sku === sku && s.date >= from && s.date <= endDate) qty += Number(s.quantity) || 0;
    return qty / days;
  }

  /* Days the stock lasts at the current usage. No usage: Infinity (it never
     runs out at this rate). No stock: 0. */
  function daysOfCover(stock, usage) {
    if (stock === null || stock === undefined) return null;
    if (stock <= 0) return 0;
    if (!(usage > 0)) return Infinity;
    return stock / usage;
  }

  function reorderPoint(usage, leadDays, safetyStock) {
    return usage * leadDays + safetyStock;
  }

  /* out: stock <= 0; low: at or below the reorder point; else healthy. */
  function stockState(stock, reorderPointValue) {
    if (stock === null || stock === undefined) return null;
    if (stock <= 0) return 'out';
    if (stock <= reorderPointValue) return 'low';
    return 'healthy';
  }

  function roundUpToPack(qty, packSize) {
    const pack = packSize > 0 ? packSize : 1;
    return qty <= 0 ? 0 : Math.ceil(qty / pack - 1e-9) * pack;
  }

  /* Enough to cover the review period plus the lead time, less what is on
     hand and already on its way, rounded up to whole packs. */
  function orderQty({ usage, reviewDays = DEFAULT_RULES.review_days, leadDays, stock, incoming = 0, packSize = 1 }) {
    const need = Math.max(0, (reviewDays + leadDays) * usage - stock - incoming);
    return roundUpToPack(need, packSize);
  }

  function isPush(stock, cover, pushDays = DEFAULT_RULES.push_days) {
    return stock > 0 && cover > pushDays;
  }

  /* Purchase-order steps; only 'received' has reached the stock count. */
  const PO_STEPS = ['ordered', 'in_transit', 'arrived', 'received'];
  function incomingFor(sku, purchaseOrders) {
    let qty = 0;
    for (const po of purchaseOrders || []) if (po.sku === sku && po.status !== 'received') qty += Number(po.qty) || 0;
    return qty;
  }
  /* Late: not received, and more than lead_days since it was ordered. */
  function poLate(po, today, leadDays) {
    if (!po || po.status === 'received' || !po.ordered_at || !(leadDays >= 0)) return false;
    return daysBetween(po.ordered_at.slice(0, 10), today) > leadDays;
  }

  /* One row per stocked SKU (service groups 77/88/99 are left out).
     extra: products_extra record or undefined. Missing cost or stock is
     listed in `missing`; a row with missing stock has no state. */
  function stockRow({ sku, extra, sales, purchaseOrders, rules, endDate }) {
    const r = withRules(rules);
    const e = extra || {};
    const usage = avgDailyUsage(sales, sku, endDate);
    const stock = finiteOrNull(e.stock_qty);
    const cost = finiteOrNull(e.unit_cost);
    const special = r.special_order_groups.includes(groupOf(sku));
    const lead = finiteOrNull(e.lead_days) ?? (special ? r.lead_days_special : r.lead_days_normal);
    const safety = finiteOrNull(e.safety_stock) ?? r.safety_days * usage;
    const pack = finiteOrNull(e.pack_size) || 1;
    const incoming = incomingFor(sku, purchaseOrders);
    const missing = [];
    if (cost === null) missing.push('cost');
    if (stock === null) missing.push('stock');
    const rop = reorderPoint(usage, lead, safety);
    const cover = daysOfCover(stock, usage);
    const state = stockState(stock, rop);
    const push = stock === null ? false : isPush(stock, cover, r.push_days);
    const qty = stock === null ? null : orderQty({ usage, reviewDays: r.review_days, leadDays: lead, stock, incoming, packSize: pack });
    return {
      sku, group: groupOf(sku), usage, stock, cost, lead, safety, pack, incoming, special,
      reorderPoint: rop, cover, state, push, orderQty: qty,
      /* Needs ordering today: out or low, not made to order, and still a
         positive quantity after what is already on its way. */
      orderToday: (state === 'out' || state === 'low') && !special && qty > 0,
      sunkValue: stock !== null && cost !== null ? stock * cost : null,
      missing,
    };
  }

  /* Risk order for the stock-health list: out, then least cover first. */
  function byRisk(a, b) {
    const rank = (x) => (x.state === 'out' ? 0 : x.state === 'low' ? 1 : 2);
    return rank(a) - rank(b) || (a.cover ?? Infinity) - (b.cover ?? Infinity) || a.sku.localeCompare(b.sku);
  }

  /* ---------- rules: sales speed, markup tiers, limits ---------- */

  /* Default markup by how fast a group sells (workshop p.31: never one
     multiplier for every group). */
  const TIER_MARKUP = Object.freeze({ fast: 1.2, mid: 1.25, slow: 1.35 });

  /* Sales speed of each product group: distinct bills that include the group
     in the 90 days ending on endDate, sorted high to low and cut into three
     equal parts (first third fast, second mid, last third slow). Service
     groups (77/88/99) are not priced by markup and are left out. */
  function groupVelocity(sales, endDate, days = 90) {
    if (!endDate) return [];
    const from = shiftDate(endDate, -(days - 1));
    const bills = new Map();
    for (const s of sales || []) {
      if (s.date < from || s.date > endDate || isService(s.sku)) continue;
      const g = groupOf(s.sku);
      if (!bills.has(g)) bills.set(g, new Set());
      bills.get(g).add(s.invoice || s.id || s.date + '|' + s.sku);
    }
    const list = [...bills.entries()].map(([group, set]) => ({ group, bills: set.size }))
      .sort((a, b) => b.bills - a.bills || a.group.localeCompare(b.group));
    const n = list.length;
    return list.map((x, i) => {
      const tier = i < n / 3 ? 'fast' : i < (2 * n) / 3 ? 'mid' : 'slow';
      return { ...x, rank: i + 1, tier, defaultMarkup: TIER_MARKUP[tier] };
    });
  }

  /* impossible: cannot be saved. advise: outside it, an orange warning only.
     Percent values are fractions (0.15 = 15%). */
  const RULE_LIMITS = Object.freeze({
    markup: { impossible: (v) => !(v > 0), advise: [1.1, 1.6] },
    min_margin: { impossible: (v) => !(v >= 0 && v < 1), advise: [0.1, 0.3] },
    tech_rate: { impossible: (v) => !(v >= 0), advise: [100, 400] },
    overhead_rate: { impossible: (v) => !(v >= 0), advise: [20, 200] },
    utilisation: { impossible: (v) => !(v > 0 && v <= 1), advise: [0.6, 0.85] },
    safety_days: { impossible: (v) => !(v >= 0 && v <= 365), advise: [3, 14] },
    review_days: { impossible: (v) => !(Number.isInteger(v) && v >= 1 && v <= 365), advise: [3, 14] },
    push_days: { impossible: (v) => !(Number.isInteger(v) && v >= 1 && v <= 3650), advise: [60, 180] },
    lead_days_normal: { impossible: (v) => !(Number.isInteger(v) && v >= 0 && v <= 365), advise: [1, 14] },
    lead_days_special: { impossible: (v) => !(Number.isInteger(v) && v >= 0 && v <= 365), advise: [14, 60] },
  });
  /* 'ok' | 'advise' (outside the recommended range) | 'impossible' */
  function checkRule(kind, value) {
    const lim = RULE_LIMITS[kind];
    if (!lim) return 'ok';
    if (value === null || value === undefined || !Number.isFinite(value) || lim.impossible(value)) return 'impossible';
    return value < lim.advise[0] || value > lim.advise[1] ? 'advise' : 'ok';
  }

  /* ---------- quotation pricing ---------- */

  function markupFor(sku, rules) {
    const r = withRules(rules);
    const g = groupOf(sku);
    return finiteOrNull(r.markup_by_group[g]) ?? r.markup_default;
  }
  function partPrice(unitCost, markup) { return unitCost * markup; }
  /* Price per labour hour: pay plus overhead, spread over the share of hours that are billable. */
  function labourRate({ techRate, overheadRate, utilisation }) { return (techRate + overheadRate) / utilisation; }
  /* What an hour costs the company (not the price). */
  function labourCostPerHour({ techRate, overheadRate }) { return techRate + overheadRate; }
  function floorPrice(totalCost, minMargin, basis = 'margin') {
    if (basis === 'cost_plus') return totalCost * (1 + minMargin);
    return minMargin >= 1 ? null : totalCost / (1 - minMargin);
  }
  function ceilingPrice(marketRef) { return marketRef === null || marketRef === undefined ? null : marketRef * 1.1; }
  function marginPct(price, cost) { return price > 0 && cost !== null && cost !== undefined ? (price - cost) / price : null; }

  function median(values) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  /* Median unit price actually sold (amount / quantity) in the last 90 days
     of data. null = no sale with a price: "no reference price". */
  function marketRef(sales, sku, endDate, days = 90) {
    if (!endDate) return null;
    const from = shiftDate(endDate, -(days - 1));
    return median((sales || [])
      .filter((s) => s.sku === sku && s.date >= from && s.date <= endDate && s.quantity > 0 && s.amount > 0)
      .map((s) => s.amount / s.quantity));
  }

  const round2 = (n) => (n === null ? null : Math.round(n * 100) / 100);

  /* lines: [{ kind: 'item' | 'service', sku, qty, unit_cost, unit_price?, market_ref }]
     plus labour hours. unit_price blank on an item = unit_cost x markup.
     Returns totals and warnings; nothing is guessed: a line without a cost
     makes the total cost, floor and margin unknown (null). */
  function priceQuote({ lines, labourHours = 0, rules }) {
    const r = withRules(rules);
    const rate = labourRate({ techRate: r.tech_rate, overheadRate: r.overhead_rate, utilisation: r.utilisation });
    const hourCost = labourCostPerHour({ techRate: r.tech_rate, overheadRate: r.overhead_rate });
    const out = (lines || []).map((l) => {
      const qty = Number(l.qty) || 0;
      const cost = finiteOrNull(l.unit_cost);
      const markup = l.kind === 'item' ? markupFor(l.sku, r) : null;
      const suggested = l.kind === 'item' && cost !== null ? partPrice(cost, markup) : null;
      const unitPrice = finiteOrNull(l.unit_price) ?? suggested;
      const ref = finiteOrNull(l.market_ref);
      const ceiling = ceilingPrice(ref);
      const lineCost = cost === null ? null : cost * qty;
      const linePrice = unitPrice === null ? null : unitPrice * qty;
      const floor = lineCost === null ? null : floorPrice(lineCost, r.min_margin, r.floor_basis);
      return {
        ...l, qty, unit_cost: cost, markup, suggested_price: suggested, unit_price: unitPrice,
        market_ref: ref, ceiling, line_cost: lineCost, line_price: linePrice, floor,
        margin: marginPct(linePrice, lineCost),
        belowFloor: floor !== null && linePrice !== null && linePrice < floor - 1e-9,
        overCeiling: ceiling !== null && unitPrice !== null && unitPrice > ceiling + 1e-9,
        missingCost: cost === null,
        missingPrice: unitPrice === null,
        noReference: l.kind === 'item' && ref === null,
      };
    });
    const hours = Number(labourHours) || 0;
    const labourPrice = hours * rate;
    const labourCost = hours * hourCost;
    const anyMissingCost = out.some((l) => l.missingCost);
    const anyMissingPrice = out.some((l) => l.missingPrice);
    const partsPrice = anyMissingPrice ? null : out.reduce((s, l) => s + l.line_price, 0);
    const partsCost = anyMissingCost ? null : out.reduce((s, l) => s + l.line_cost, 0);
    const totalPrice = partsPrice === null ? null : partsPrice + labourPrice;
    const totalCost = partsCost === null ? null : partsCost + labourCost;
    const floor = totalCost === null ? null : floorPrice(totalCost, r.min_margin, r.floor_basis);
    return {
      lines: out, labourHours: hours, labourRate: rate, labourPrice, labourCost,
      partsPrice, partsCost, totalPrice, totalCost, floor,
      margin: marginPct(totalPrice, totalCost),
      passesFloor: floor === null || totalPrice === null ? null : totalPrice >= floor - 1e-9,
      linesBelowFloor: out.filter((l) => l.belowFloor).length,
      linesOverCeiling: out.filter((l) => l.overCeiling).length,
      missingCost: anyMissingCost,
      missingPrice: anyMissingPrice,
      rulesUsed: {
        min_margin: r.min_margin, floor_basis: r.floor_basis, tech_rate: r.tech_rate, overhead_rate: r.overhead_rate, utilisation: r.utilisation,
        markup_default: r.markup_default, markup_by_group: r.markup_by_group,
      },
      round2,
    };
  }

  /* ---------- price history and cost rises ---------- */

  /* Linear-interpolated percentile of sorted numbers (p in 0..1). */
  function percentile(sorted, p) {
    if (!sorted.length) return null;
    const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  /* What a SKU really sold for (amount / quantity, priced lines only):
     - customer: this customer's latest price, its date and how many bills
     - market: P25-P75 of everyone's prices in the last 90 days of data */
  function priceHistory(sales, { customerIds = [], sku, endDate, days = 90 }) {
    const ids = new Set(customerIds);
    const mine = [], market = [];
    const from = endDate ? shiftDate(endDate, -(days - 1)) : null;
    for (const s of sales || []) {
      if (s.sku !== sku || !(s.quantity > 0) || !(s.amount > 0)) continue;
      const price = s.amount / s.quantity;
      if (ids.has(s.customer)) mine.push({ price, date: s.date, invoice: s.invoice });
      if (from && s.date >= from && s.date <= endDate) market.push(price);
    }
    mine.sort((a, b) => b.date.localeCompare(a.date) || String(b.invoice).localeCompare(String(a.invoice)));
    market.sort((a, b) => a - b);
    return {
      customer: mine.length ? { price: mine[0].price, date: mine[0].date, times: new Set(mine.map((m) => m.invoice || m.date)).size } : null,
      market: market.length ? { p25: percentile(market, 0.25), p75: percentile(market, 0.75), n: market.length } : null,
    };
  }
  /* A saved quotation re-checked against today's costs, prices unchanged.
     lines: its snapshot lines ({ kind, sku, qty, unit_price, unit_cost });
     currentCost(sku) -> number | null (null = keep the snapshot cost).
     flagged = some cost rose and the quotation is now below its floor.
     The snapshot itself is never changed. */
  function costRiseCheck({ lines, labourHours = 0, rules, currentCost }) {
    const snap = (lines || []).map((l) => ({ kind: l.kind, sku: l.sku, qty: l.qty, unit_price: l.unit_price, unit_cost: l.unit_cost, market_ref: l.market_ref }));
    const before = priceQuote({ lines: snap, labourHours, rules });
    const rose = [];
    const today = snap.map((l) => {
      const now = finiteOrNull(currentCost ? currentCost(l.sku) : null);
      if (now !== null && l.unit_cost !== null && l.unit_cost !== undefined && now > l.unit_cost + 1e-9) rose.push({ sku: l.sku, was: l.unit_cost, now });
      return { ...l, unit_cost: now === null ? l.unit_cost : now };
    });
    const now = priceQuote({ lines: today, labourHours, rules });
    return { before, now, rose, flagged: rose.length > 0 && now.passesFloor === false };
  }

  /* ---------- orders ---------- */

  const ORDER_STEPS = ['received', 'production', 'ready', 'shipping', 'delivered'];
  const PAYMENT_STATES = ['unpaid', 'deposit', 'paid'];
  /* red: past the delivery date (not delivered) or payment overdue;
     orange: due today; otherwise normal. */
  function orderUrgency(order, today) {
    const open = order.status !== 'delivered';
    const payDue = order.payment_due && order.payment !== 'paid' ? order.payment_due : null;
    if ((open && order.delivery_date && order.delivery_date < today) || (payDue && payDue < today)) return 'red';
    if ((open && order.delivery_date === today) || payDue === today) return 'orange';
    return 'normal';
  }
  function balanceDue(order) {
    const total = finiteOrNull(order.total);
    if (total === null) return null;
    if (order.payment === 'paid') return 0;
    return Math.max(0, total - (finiteOrNull(order.deposit_amount) || 0));
  }
  function nextStep(steps, current) {
    const i = steps.indexOf(current);
    return i >= 0 && i < steps.length - 1 ? steps[i + 1] : null;
  }
  function prevStep(steps, current) {
    const i = steps.indexOf(current);
    return i > 0 ? steps[i - 1] : null;
  }

  const StockQuote = {
    DEFAULT_RULES, SERVICE_GROUPS, TIER_MARKUP, RULE_LIMITS, groupVelocity, checkRule, PO_STEPS, ORDER_STEPS, PAYMENT_STATES,
    withRules, groupOf, isService, isSpecialOrder, shiftDate, daysBetween,
    avgDailyUsage, daysOfCover, reorderPoint, stockState, roundUpToPack, orderQty, isPush,
    incomingFor, poLate, stockRow, byRisk,
    markupFor, partPrice, labourRate, labourCostPerHour, floorPrice, ceilingPrice, marginPct, median, marketRef, priceQuote, round2,
    orderUrgency, balanceDue, nextStep, prevStep, percentile, priceHistory, costRiseCheck,
  };
  root.StockQuote = StockQuote;
  if (typeof module !== 'undefined') module.exports = StockQuote;
})(typeof window === 'undefined' ? globalThis : window);
