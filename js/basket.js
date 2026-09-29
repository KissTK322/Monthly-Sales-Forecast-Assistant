/* js/basket.js — "Did you forget something?": product groups bought together.
 *
 * Pure functions, no DOM. Worked out once per imported dataset and cached by
 * the caller (js/trackb.js), never on every render.
 *
 * For a starting group A and another group B:
 *   share = bills with both A and B ÷ bills with A
 *   ratio = median over those bills of (B quantity ÷ A quantity), each group
 *           counted in its own main unit
 *   sku   = the B product found in the most of those bills
 * Only pairs with >= 30 bills of A and share >= 60% are shown (reliable()).
 */
(function (root) {
  'use strict';

  const groupOf = (sku) => String(sku || '').split('-')[0];

  function median(values) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }

  /* sales: [{ invoice, sku, quantity }]; unitOf(sku) -> unit text.
     Returns { pairs: [...], mainUnit: { group: unit }, billsWith: { group: n } }. */
  function buildPairs(sales, unitOf) {
    const unitCount = new Map();
    for (const s of sales || []) {
      if (!s.invoice || !(s.quantity > 0)) continue;
      const g = groupOf(s.sku), u = unitOf ? unitOf(s.sku) : '';
      if (!unitCount.has(g)) unitCount.set(g, new Map());
      unitCount.get(g).set(u, (unitCount.get(g).get(u) || 0) + 1);
    }
    const mainUnit = {};
    for (const [g, m] of unitCount) mainUnit[g] = [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];

    /* bill -> group -> { qty in the group's main unit, skus } */
    const bills = new Map();
    for (const s of sales || []) {
      if (!s.invoice || !(s.quantity > 0)) continue;
      const g = groupOf(s.sku);
      if (!bills.has(s.invoice)) bills.set(s.invoice, new Map());
      const bill = bills.get(s.invoice);
      if (!bill.has(g)) bill.set(g, { qty: 0, skus: new Set() });
      const e = bill.get(g);
      if ((unitOf ? unitOf(s.sku) : '') === mainUnit[g]) e.qty += s.quantity;
      e.skus.add(s.sku);
    }
    const billsWith = {};
    for (const bill of bills.values()) for (const g of bill.keys()) billsWith[g] = (billsWith[g] || 0) + 1;

    const pairs = [];
    for (const a of Object.keys(billsWith)) {
      const co = new Map(); // b -> { n, ratios, skuBills }
      for (const bill of bills.values()) {
        if (!bill.has(a)) continue;
        const qa = bill.get(a).qty;
        for (const [b, e] of bill) {
          if (b === a) continue;
          if (!co.has(b)) co.set(b, { n: 0, ratios: [], skuBills: new Map() });
          const c = co.get(b);
          c.n++;
          if (qa > 0 && e.qty > 0) c.ratios.push(e.qty / qa);
          for (const sku of e.skus) c.skuBills.set(sku, (c.skuBills.get(sku) || 0) + 1);
        }
      }
      for (const [b, c] of co) {
        const sku = [...c.skuBills.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
        pairs.push({ base: a, pair: b, baseBills: billsWith[a], bothBills: c.n, share: c.n / billsWith[a], ratio: median(c.ratios), sku, baseUnit: mainUnit[a], pairUnit: mainUnit[b] });
      }
    }
    pairs.sort((x, y) => y.share - x.share || y.bothBills - x.bothBills || (x.base + x.pair).localeCompare(y.base + y.pair));
    return { pairs, mainUnit, billsWith };
  }

  function reliable(pairs, minBills = 30, minShare = 0.6) {
    return (pairs || []).filter((p) => p.baseBills >= minBills && p.share >= minShare);
  }

  /* Suggestions for a quotation. quoteLines: [{ sku, qty, unit }]. At most
     `limit`, never a group already in the quote or dismissed on it; each
     suggested group once, from the starting group with the highest share. */
  function suggest(model, quoteLines, { dismissed = [], limit = 3, minBills = 30, minShare = 0.6, unitOf } = {}) {
    const inQuote = new Set((quoteLines || []).map((l) => groupOf(l.sku)));
    const best = new Map();
    for (const p of reliable(model.pairs, minBills, minShare)) {
      if (!inQuote.has(p.base) || inQuote.has(p.pair) || dismissed.includes(p.pair)) continue;
      const cur = best.get(p.pair);
      if (!cur || p.share > cur.share) best.set(p.pair, p);
    }
    return [...best.values()].sort((a, b) => b.share - a.share).slice(0, limit).map((p) => {
      const baseQty = (quoteLines || []).filter((l) => groupOf(l.sku) === p.base && (unitOf ? unitOf(l.sku) : l.unit || '') === p.baseUnit).reduce((s, l) => s + (Number(l.qty) || 0), 0);
      const qty = p.ratio !== null && baseQty > 0 ? Math.max(1, Math.ceil(p.ratio * baseQty - 1e-9)) : 1;
      return { ...p, baseQty, qty };
    });
  }

  const Basket = { buildPairs, reliable, suggest, median, groupOf };
  root.Basket = Basket;
  if (typeof module !== 'undefined') module.exports = Basket;
})(typeof window === 'undefined' ? globalThis : window);
