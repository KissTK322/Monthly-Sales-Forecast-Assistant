/* js/demo-data.js — sample Track B data for presentations.
 *
 * buildDemo() is deterministic: a fixed seed and today's date give the same
 * records every time, so a demo looks the same however often it is opened.
 * It only returns data; js/store.js keeps it in the memory-only demo
 * namespace (never saved, never in a backup, never sent to an adapter).
 *
 * With imported sales it uses the real SKUs and real selling prices; costs,
 * stock, orders, purchase orders and quotations are made up. Without
 * imported sales it makes up the SKUs and sales too. Customer names are
 * always "ลูกค้าตัวอย่าง NN", never real ones.
 */
(function (root) {
  'use strict';

  const SEED = 20260930;
  const METHOD_VERSION = 'group-rate-trend-v1';

  /* mulberry32: small, fast, deterministic. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  const pad2 = (n) => String(n).padStart(2, '0');

  /* ---------- a made-up catalogue when nothing is imported ---------- */

  const FAKE_ITEMS = [
    ['01-901', 'ลอนตัวอย่าง A (สังกะสี)', 'เมตร', 60, 78], ['01-902', 'ลอนตัวอย่าง B (สังกะสี)', 'เมตร', 45, 82],
    ['02-901', 'แผ่นสีตัวอย่าง C', 'เมตร', 55, 96], ['02-902', 'แผ่นสีตัวอย่าง D', 'เมตร', 38, 104],
    ['02-903', 'แผ่นสีตัวอย่าง E', 'เมตร', 20, 110], ['03-901', 'สีเคลือบตัวอย่าง F', 'เมตร', 30, 132],
    ['03-902', 'สีเคลือบตัวอย่าง G', 'เมตร', 12, 140], ['04-901', 'สีพิเศษตัวอย่าง H', 'เมตร', 6, 210],
    ['08-901', 'แผ่นฝ้าตัวอย่าง', 'แผ่น', 25, 65], ['10-901', 'สกรูตัวอย่าง 12x2', 'ตัว', 400, 1.8],
    ['10-902', 'สกรูตัวอย่าง 16', 'ตัว', 260, 2.4], ['13-901', 'รั้วตัวอย่าง I', 'เมตร', 15, 88],
    ['13-902', 'รั้วตัวอย่าง J', 'เมตร', 9, 92], ['03-903', 'สีเคลือบตัวอย่าง K', 'เมตร', 8, 150],
  ];
  const FAKE_SERVICES = [['77-901', 'ค่ารีดลอนตัวอย่าง', 'เมตร', 40, 6], ['99-901', 'ค่าขนส่งตัวอย่าง', 'เที่ยว', 1, 800]];

  const BILL_CLUSTER = { '01': 'a', '10': 'a', '77': 'a', '02': 'b', '99': 'b', '03': 'c', '08': 'c', '13': 'd', '04': 'e' };
  const sampleCustomers = () => Array.from({ length: 25 }, (_, i) => ({ id: 'DEMO-C-' + pad2(i + 1), name: 'ลูกค้าตัวอย่าง ' + pad2(i + 1) }));

  function fakeCatalog(today, random) {
    const end = shift(today, -1);
    const products = [], sales = [];
    for (const [sku, name, unit, perDay, price] of [...FAKE_ITEMS, ...FAKE_SERVICES]) {
      products.push({ sku, name, unit });
      for (let d = 1; d <= 150; d += 3) {
        const qty = round(perDay * 3 * (0.6 + random() * 0.8), unit === 'ตัว' ? 0 : 2);
        const unitPrice = price * (0.92 + random() * 0.16);
        /* Bills cluster groups bought together (roof sheets with screws, paint
           with transport...), so "did you forget something?" has pairs; each
           bill belongs to a sample customer. */
        const cluster = BILL_CLUSTER[sku.split('-')[0]] || 'z';
        const who = ((d + cluster.charCodeAt(0)) % 25) + 1;
        sales.push({ sku, date: shift(end, -(d - 1)), quantity: qty, amount: round(qty * unitPrice), invoice: 'DB-' + d + '-' + cluster, customer: 'DEMO-C-' + pad2(who) });
      }
    }
    const people = [1, 2, 3].map((n) => ({ id: 'DEMO-S-' + n, name: 'พนักงานตัวอย่าง ' + n }));
    const months = [3, 2, 1].map((k) => monthShift(today.slice(0, 7), -k));
    const groups = ['01', '02', '03', '10'].map((g, i) => ({
      group: g, label: g + ' · กลุ่มตัวอย่าง', unit: g === '10' ? 'ตัว' : 'เมตร',
      actual: Object.fromEntries(months.map((m, j) => [m, round((g === '10' ? 9000 : 1400 + i * 300) * (0.9 + j * 0.07))])),
    }));
    return { products, sales, people, end, groups, completeThrough: months[2], customers: sampleCustomers() };
  }

  /* ---------- dates ---------- */

  function shift(iso, days) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function monthShift(month, delta) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
  }
  const at = (iso, hour) => iso + 'T' + pad2(hour) + ':00:00.000Z';

  /* ---------- build ---------- */

  /* input: { today: 'YYYY-MM-DD', SQ: StockQuote,
              catalog: { products:[{sku,name,unit}], sales, people:[{id,name}],
                         end, groups:[{group,label,unit,actual:{month:qty}}], completeThrough } | null }
     Returns { collections, catalog, fake } — catalog is set only when made up. */
  /* Enough sold SKUs with a price to fill every page? */
  function usableItems(cat, SQ) {
    const skus = [...new Set((cat.sales || []).map((s) => s.sku))];
    return skus.filter((sku) => !SQ.isService(sku) && SQ.avgDailyUsage(cat.sales, sku, cat.end) > 0 && SQ.marketRef(cat.sales, sku, cat.end) !== null).length;
  }
  function buildDemo({ today, SQ, catalog }) {
    const random = rng(SEED);
    /* Too few imported SKUs (fewer than 8 sold with a price in the last 90
       days) cannot show every state, so the made-up catalogue is used. */
    const fake = !catalog || !catalog.sales || !catalog.sales.length || usableItems(catalog, SQ) < 8;
    const cat = fake ? fakeCatalog(today, random) : catalog;
    const end = cat.end;
    const rules = SQ.withRules({});
    const col = { products_extra: [], orders: [], purchase_orders: [], status_events: [], quotes: [], quote_lines: [], forecast_snapshots: [], settings: [], rule_changes: [] };
    const people = cat.people.length ? cat.people : [{ id: 'DEMO-S-1', name: 'พนักงานตัวอย่าง 1' }];
    const customer = (n) => 'ลูกค้าตัวอย่าง ' + pad2(n);
    let eventNo = 0;
    const event = (entity_type, entity_id, from, to, when, by, note) => col.status_events.push({ id: 'EV-D' + String(++eventNo).padStart(4, '0'), entity_type, entity_id, from, to, at: when, by, note: note || '', created_at: when, updated_at: when });

    /* SKUs: the best sellers that sold in the last 90 days, services apart. */
    const revenue = new Map();
    for (const s of cat.sales) revenue.set(s.sku, (revenue.get(s.sku) || 0) + (Number(s.amount) || 0));
    const bySales = [...revenue.keys()].sort((a, b) => revenue.get(b) - revenue.get(a) || a.localeCompare(b));
    const usage = (sku) => SQ.avgDailyUsage(cat.sales, sku, end);
    const ref = (sku) => SQ.marketRef(cat.sales, sku, end);
    const items = bySales.filter((sku) => !SQ.isService(sku) && usage(sku) > 0 && ref(sku) !== null).slice(0, 14);
    const services = bySales.filter((sku) => SQ.isService(sku) && ref(sku) !== null).slice(0, 2);


    /* Stock plan by position: every state on the stock page, and a few SKUs
       missing data so "Data not complete" has something to show. */
    const plan = ['out', 'low', 'low', 'healthy', 'push', 'healthy', 'push', 'low', 'nocost', 'nostock', 'healthy', 'out', 'healthy', 'healthy'].slice(0, items.length);
    /* Made to order: one group that has no out / low SKU, so the order list
       keeps its items and the Rules page shows a ticked group. */
    const orderGroups = new Set(items.filter((sku, i) => plan[i] === 'out' || plan[i] === 'low').map((sku) => SQ.groupOf(sku)));
    const specialIndex = items.map((sku, i) => i).reverse().find((i) => plan[i] === 'healthy' && !orderGroups.has(SQ.groupOf(items[i])));
    const specialGroup = specialIndex === undefined ? null : SQ.groupOf(items[specialIndex]);
    if (specialIndex !== undefined) plan[specialIndex] = 'special';
    col.settings.push({ id: 'rules', values: { special_order_groups: specialGroup ? [specialGroup] : [], min_margin: 0.15, utilisation: 0.7 }, created_at: at(today, 1), updated_at: at(today, 1) });
    /* Rule history so the change list has something to show. */
    [['min_margin', 'Lowest acceptable profit', 'กำไรขั้นต่ำที่ยอมรับได้', '12.0%', '15.0%', 20], ['utilisation', 'Share of hours that are billable', 'สัดส่วนเวลาที่ช่างทำงานได้เงินจริง', '80.0%', '70.0%', 12], ['safety_days', 'Stock kept against running out', 'สต็อกกันขาด', '5 days', '7 days', 5]]
      .forEach(([key, en, th, from, to, daysAgo], i) => col.rule_changes.push({ id: 'RC-D' + String(i + 1).padStart(3, '0'), key, label_en: en, label_th: th, old: from, new: to, at: at(shift(today, -daysAgo), 10 + i), by: i === 1 ? 'หัวหน้าฝ่ายขาย' : 'ผู้บริหาร', created_at: at(shift(today, -daysAgo), 10), updated_at: at(shift(today, -daysAgo), 10) }));

    items.forEach((sku, i) => {
      const u = usage(sku), kind = plan[i] || 'healthy', lead = rules.lead_days_normal, safety = rules.safety_days * u;
      const rop = u * lead + safety;
      const stock = kind === 'out' ? 0 : kind === 'low' ? rop * (0.35 + random() * 0.4) : kind === 'push' ? u * (130 + random() * 60) : kind === 'special' ? 0 : u * (20 + random() * 25);
      const cost = round(ref(sku) * (0.62 + random() * 0.16));
      const rec = { id: sku, sku, source: 'manual', meta: {}, created_at: at(shift(today, -3), 2), updated_at: at(shift(today, -3), 2) };
      if (kind !== 'nocost') { rec.unit_cost = cost; rec.meta.unit_cost = { source: 'manual', at: rec.updated_at }; }
      if (kind !== 'nostock') {
        rec.stock_qty = round(stock, u >= 50 ? 0 : 2); rec.stock_date = shift(today, -1);
        rec.meta.stock_qty = { source: i % 3 ? 'manual' : 'express', at: rec.updated_at };
      }
      rec.pack_size = [1, 10, 20, 50][i % 4];
      col.products_extra.push(rec);
    });
    services.forEach((sku) => col.products_extra.push({ id: sku, sku, unit_cost: round(ref(sku) * 0.55), source: 'manual', meta: { unit_cost: { source: 'manual', at: at(today, 2) } }, created_at: at(today, 2), updated_at: at(today, 2) }));

    /* Orders: at least one at every step, overdue delivery, due today, not
       paid, deposit with a balance, paid in full; owners spread out. */
    const steps = SQ.ORDER_STEPS;
    const orderPlan = [
      ['received', 0, 'unpaid', 'shop_truck'], ['received', 3, 'deposit', 'pickup'], ['received', 5, 'unpaid', 'courier'],
      ['production', -2, 'deposit', 'shop_truck'], ['production', 2, 'unpaid', 'shop_truck'],
      ['ready', 0, 'paid', 'pickup'], ['ready', 1, 'deposit', 'courier'],
      ['shipping', 0, 'deposit', 'shop_truck'], ['shipping', -1, 'unpaid', 'courier'],
      ['delivered', -4, 'deposit', 'shop_truck'], ['delivered', -6, 'paid', 'pickup'], ['delivered', -2, 'unpaid', 'shop_truck'],
    ];
    const methods = ['cash', 'transfer', 'cheque', 'credit'];
    const notes = { production: 'เริ่มรีดลอน', ready: 'ตรวจนับครบ', shipping: 'รถออกจากร้าน', delivered: 'ลูกค้าเซ็นรับแล้ว' };
    orderPlan.forEach(([status, deliveryIn, payment, method], i) => {
      const id = 'SO-D' + String(i + 1).padStart(3, '0');
      const owner = people[i % people.length];
      const total = round(8000 + Math.floor(random() * 40) * 1250, 2);
      const created = shift(today, -(6 + i));
      const o = {
        id, customer: customer(i + 1), owner: owner.id, status, delivery_date: shift(today, deliveryIn), delivery_method: method,
        payment, pay_method: payment === 'unpaid' ? '' : methods[i % methods.length], total,
        deposit_amount: payment === 'deposit' ? round(total * 0.3) : null,
        payment_due: payment === 'paid' ? '' : shift(today, i % 3 === 0 ? -(3 + i) : 7 + i),
        created_at: at(created, 3), updated_at: at(today, 3),
      };
      col.orders.push(o);
      const upTo = steps.indexOf(status);
      const actors = ['ผู้บริหาร', 'หัวหน้าฝ่ายขาย', owner.name];
      for (let s = 0; s <= upTo; s++) {
        const when = at(shift(created, s * 2), 2 + s);
        event('order', id, s ? steps[s - 1] : null, steps[s], when, actors[(i + s) % actors.length], s ? notes[steps[s]] : 'สร้างจากโทรศัพท์ลูกค้า');
      }
      if (payment === 'deposit') event('order', id, status, status, at(shift(created, 1), 9), 'หัวหน้าฝ่ายขาย', 'ลูกค้าโอนมัดจำ ' + round(total * 0.3).toLocaleString('en-US') + ' บาท');
    });

    /* Purchase orders: every step, one late against its lead time, one
       received (its quantity already counted in the stock above). */
    const poPlan = [['ordered', 1, 2], ['in_transit', 4, 7], ['in_transit', 10, 3], ['arrived', 2, 2], ['received', 12, 5]];
    const poSkus = items.filter((sku, i) => plan[i] !== 'special' && plan[i] !== 'nostock');
    poPlan.forEach(([status, daysAgo, lead], i) => {
      const sku = poSkus[(i * 2 + 1) % poSkus.length], id = 'PO-D' + String(i + 1).padStart(3, '0');
      const ordered = shift(today, -daysAgo), qty = round(Math.max(1, usage(sku) * 10), 0);
      const po = { id, sku, qty, status, ordered_at: ordered, lead_days: lead, supplier: 'ผู้ขายตัวอย่าง ' + (i + 1), created_at: at(ordered, 4), updated_at: at(today, 4) };
      if (status === 'received') { po.received_at = shift(today, -6); po.stock_added = true; }
      col.purchase_orders.push(po);
      const upTo = SQ.PO_STEPS.indexOf(status);
      for (let s = 0; s <= upTo; s++) event('purchase_order', id, s ? SQ.PO_STEPS[s - 1] : null, SQ.PO_STEPS[s], at(shift(ordered, s), 5 + s), s % 2 ? 'หัวหน้าฝ่ายขาย' : 'ผู้บริหาร', status === 'received' && s === upTo ? 'สต็อก +' + qty : '');
    });

    /* Quotations: one that passes, one below the floor, one over the ceiling. */
    const costOf = (sku) => col.products_extra.find((e) => e.id === sku)?.unit_cost ?? null;
    const priced = items.filter((sku) => costOf(sku) !== null);
    const quotePlan = [
      { lines: [[priced[0], 120, null], [priced[3], 60, null]].concat(services[0] ? [[services[0], 200, null, true]] : []), hours: 3, note: 'pass', status: 'accepted' },
      { lines: [[priced[1], 150, (sku) => costOf(sku) * 1.05]], hours: 0, note: 'below-floor', status: 'sent' },
      { lines: [[priced[2], 80, (sku) => ref(sku) * 1.3], [priced[4], 40, null]], hours: 1, note: 'over-ceiling', status: 'sent' },
      /* Saved before 1.6.11 with the old floor (cost x 1.15): a 13.5% margin
         "passed" then; the app must show it with the old formula, labelled. */
      { lines: [[priced[5], 100, (sku) => costOf(sku) / (1 - 0.135)]], hours: 0, note: 'old-formula', status: 'sent', legacy: true },
      /* Quoted when the goods cost 26% less: today's cost puts it below the floor. */
      { lines: [[priced[6], 60, null]], hours: 1, note: 'cost-rise', status: 'sent', costFactor: 1 / 1.35 },
    ];
    quotePlan.forEach((qp, i) => {
      const id = 'QT-D' + String(i + 1).padStart(3, '0'), owner = people[i % people.length], created = shift(today, -(2 + i * 3));
      const lines = qp.lines.map(([sku, qty, priceFn, service]) => ({ kind: service ? 'service' : 'item', sku, qty, unit_cost: costOf(sku) === null ? null : round(costOf(sku) * (qp.costFactor || 1)), market_ref: ref(sku), unit_price: priceFn ? round(priceFn(sku)) : service ? round(ref(sku)) : null }));
      const p = SQ.priceQuote({ lines, labourHours: qp.hours, rules: qp.legacy ? SQ.withRules({ floor_basis: 'cost_plus' }) : rules });
      const rulesUsed = { ...p.rulesUsed };
      if (qp.legacy) delete rulesUsed.floor_basis; // old snapshots had no formula marker
      const order = qp.status === 'accepted' ? col.orders[2] : null;
      col.quotes.push({
        id, customer: order ? order.customer : customer(20 + i), customer_id: 'DEMO-C-' + pad2(order ? Number(order.customer.slice(-2)) : 20 + i), owner: order ? order.owner : owner.id, status: qp.status, labour_hours: qp.hours, sample: qp.note,
        order_id: order ? order.id : undefined,
        rules_used: rulesUsed, totals: { partsPrice: p.partsPrice, labourPrice: p.labourPrice, labourRate: p.labourRate, totalPrice: p.totalPrice, totalCost: p.totalCost, floor: p.floor, margin: p.margin, passesFloor: p.passesFloor, linesBelowFloor: p.linesBelowFloor, linesOverCeiling: p.linesOverCeiling },
        created_at: at(created, 6), updated_at: at(created, 6),
      });
      p.lines.forEach((l, k) => col.quote_lines.push({
        id: id + '-L' + (k + 1), quote_id: id, pos: k + 1, kind: l.kind, sku: l.sku, name: nameOf(cat, l.sku), unit: unitOf(cat, l.sku),
        qty: l.qty, unit_price: l.unit_price, unit_price_override: lines[k].unit_price, unit_cost: l.unit_cost, market_ref: l.market_ref, markup: l.markup,
        line_price: l.line_price, line_cost: l.line_cost, floor: l.floor, ceiling: l.ceiling, below_floor: l.belowFloor, over_ceiling: l.overCeiling,
        created_at: at(created, 6), updated_at: at(created, 6),
      }));
      event('quote', id, null, 'sent', at(created, 6), owner.name);
      if (order) event('quote', id, 'sent', 'accepted', at(created, 9), 'ผู้บริหาร', order.id);
    });

    /* Forecast log: the last three closed months per group, compared with
       what sold; one group over-forecast three months running so the flag
       shows. Plus next month's forecasts, still waiting. */
    const errorPlan = [[0.12, 0.08, 0.15], [-0.05, 0.04, -0.02], [0.03, -0.06, 0.01], [-0.1, -0.02, 0.05], [0.06, -0.03, -0.04]];
    const groups = (cat.groups || []).slice(0, 5);
    const closed = [2, 1, 0].map((k) => monthShift(cat.completeThrough, -k));
    groups.forEach((g, gi) => {
      closed.forEach((month, mi) => {
        const actual = g.actual[month];
        if (!(actual > 0)) return;
        const base = round(actual * (1 + errorPlan[gi % errorPlan.length][mi]), 1);
        col.forecast_snapshots.push({ id: month + '|' + g.group, target_month: month, group: g.group, label: g.label, unit: g.unit, low: round(base / 1.18, 1), base, high: round(base / 0.86, 1), no_upper_bound: false, method_version: METHOD_VERSION, window: 3, data_through: monthShift(month, -1), actual, sample: true, created_at: at(month + '-01', 7), updated_at: at(month + '-01', 7) });
      });
      const next = monthShift(cat.completeThrough, 1), last = g.actual[closed[2]] || 0;
      if (last > 0) col.forecast_snapshots.push({ id: next + '|' + g.group, target_month: next, group: g.group, label: g.label, unit: g.unit, low: round(last * 0.85, 1), base: round(last, 1), high: round(last * 1.2, 1), no_upper_bound: false, method_version: METHOD_VERSION, window: 3, data_through: cat.completeThrough, sample: true, created_at: at(today, 7), updated_at: at(today, 7) });
    });

    /* Past bills of the sample customers for the SKUs on their quotations,
       so the price history under each price has something to show. */
    const customerSales = [];
    col.quotes.forEach((q, qi) => {
      for (const l of col.quote_lines.filter((x) => x.quote_id === q.id && x.kind === 'item')) {
        const base = ref(l.sku), times = 3 + (qi % 3);
        for (let k = 0; k < times; k++) {
          const qty = 20 + Math.round(random() * 60), price = base * (0.94 + random() * 0.08);
          customerSales.push({ sku: l.sku, customer: q.customer_id, invoice: 'DH-' + q.id + '-' + l.pos + '-' + k, date: shift(end, -(12 + k * 17 + qi)), quantity: qty, amount: round(qty * price) });
        }
      }
    });
    return { collections: col, catalog: fake ? cat : null, fake, customerSales, customers: sampleCustomers() };
  }
  /* Blank when the product is not in the made-up catalogue: the app then
     shows the imported product's own name. */
  function nameOf(cat, sku) { return (cat.products || []).find((p) => p.sku === sku)?.name || ''; }
  function unitOf(cat, sku) { return (cat.products || []).find((p) => p.sku === sku)?.unit || ''; }

  const DemoData = { SEED, buildDemo, rng };
  root.DemoData = DemoData;
  if (typeof module !== 'undefined') module.exports = DemoData;
})(typeof window === 'undefined' ? globalThis : window);
