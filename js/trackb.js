/* js/trackb.js — Track B pages: cost & stock data entry, stock, orders and
 * incoming stock, quotations, "today", rules.
 *
 * How it fits the app:
 * - app.js calls TrackB.init(ctx) once, handing over its own helpers (text,
 *   numbers, panels, render) so these pages look and read like the rest.
 * - Pages are returned as HTML strings to app.js's own view dispatch; this
 *   file never writes #main itself, so #controls (moved into <main> by some
 *   Track A pages) is always handled by the dispatch that already knows it.
 * - Every record goes through window.Store; every formula is in
 *   js/stockquote.js. Nothing here guesses a missing number: it says what is
 *   missing instead.
 */
(function (root) {
  'use strict';

  let C = null; // context from app.js
  const SQ = () => root.StockQuote;
  const S = () => root.Store;

  /* ---------- tabs and permissions ---------- */

  const TAB_LABELS = {
    today: ['Today', 'วันนี้'],
    orders: ['Order tracking', 'ติดตามออเดอร์'],
    quotes: ['Quotations', 'ใบเสนอราคา'],
    stock: ['Stock', 'สต็อก'],
    costs: ['Cost & stock entry', 'กรอกต้นทุน/สต็อก'],
    rules: ['Pricing & stock rules', 'กฎการคำนวณ'],
  };
  /* Which Track B tabs each role sees, in nav order. Tech team: none. */
  const ROLE_TABS = {
    management: [],
    supervisor: [],
    sales: [],
  };
  function enable(id, roles) { for (const r of roles) if (!ROLE_TABS[r].includes(id)) ROLE_TABS[r].push(id); }

  const role = () => C.state.role;
  const isManagement = () => role() === 'management';
  const isSupervisor = () => role() === 'supervisor';
  const isSales = () => role() === 'sales';

  /* Saved rules (Stock → Rules) over the defaults in js/stockquote.js;
     each group's markup comes from its sales speed unless set. */
  function rules() { return resolveRules(savedRuleValues()); }
  /* Cost and margin figures: management always; the supervisor and
     salespeople only when the "sales team sees cost" rule is on. */
  function canSeeCost() { return isManagement() || rules().sales_see_cost; }
  function canEditCost() { return isManagement(); }
  function canEditStock() { return isManagement() || isSupervisor(); }

  /* ---------- small helpers ---------- */

  const ui = { costSearch: '', costPage: 0 };
  const t = (en, th) => C.t(en, th);
  const esc = (s) => C.esc(s);
  const todayIso = () => new Date().toLocaleDateString('en-CA');
  function nowLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString(C.state.lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function extraFor(sku) { return S().get('products_extra', sku); }
  function extrasMap() { return new Map(S().list('products_extra').map((e) => [e.sku || e.id, e])); }

  /* SKUs that really sold, with revenue and quantity, most revenue first. */
  function soldSkus() {
    const data = C.data();
    if (data.demo && !demoCatalog) return [];
    const agg = new Map();
    for (const s of salesRows()) {
      const a = agg.get(s.sku) || { sku: s.sku, revenue: 0, qty: 0 };
      a.revenue += Number(s.amount) || 0; a.qty += Number(s.quantity) || 0;
      agg.set(s.sku, a);
    }
    return [...agg.values()].sort((a, b) => b.revenue - a.revenue || a.sku.localeCompare(b.sku));
  }
  /* Sales lines and the last date in the data (90-day windows end there). */
  /* In sample-data mode without imported sales, the made-up catalogue from
     js/demo-data.js stands in for the sales lines and product names. */
  let demoCatalog = null;
  const demoProduct = (sku) => demoCatalog && demoCatalog.products.find((p) => p.sku === sku);
  function salesRows() { return demoCatalog ? demoCatalog.sales : C.data().sales; }
  function endDate() { return demoCatalog ? demoCatalog.end : C.lastSaleDate(); }
  function knownSku(sku) { return demoCatalog ? !!demoProduct(sku) : !!C.bySku(sku); }
  function productLabel(sku) {
    const d = demoProduct(sku);
    if (d) return d.name;
    const p = C.bySku(sku);
    return p ? C.productName(p) : sku;
  }
  function productUnit(sku) {
    const d = demoProduct(sku);
    if (d) return d.unit;
    const p = C.bySku(sku);
    return p ? C.productUnit(p) : '';
  }
  function personName(id) {
    const d = demoCatalog && (demoCatalog.people || []).find((p) => p.id === id);
    return d ? d.name : C.personName(id);
  }
  function people() {
    return demoCatalog ? demoCatalog.people || [] : C.activePeople().map((p) => ({ id: p.id, name: C.personName(p.id) }));
  }
  /* Sample customers and their past bills (price history), sample mode only. */
  let demoExtras = null;
  function customerRecords() {
    if (S().isDemo()) return demoExtras ? demoExtras.customers : [];
    return C.customerRecords ? C.customerRecords() : [];
  }
  /* Customer ids behind a name typed or picked on a quotation (a name can
     belong to more than one customer code). */
  function customerIdsFor(name) {
    const n = String(name || '').trim();
    return n ? customerRecords().filter((c) => c.name === n).map((c) => c.id) : [];
  }
  /* Sales lines for price history: the imported sales, plus the sample
     customers' past bills while sample data is shown. */
  function historyRows() {
    return S().isDemo() && demoExtras ? salesRows().concat(demoExtras.customerSales) : salesRows();
  }
  function customerNames() {
    if (S().isDemo()) return [...new Set(customerRecords().map((c) => c.name))].sort();
    return C.customerNames ? C.customerNames() : [];
  }

  /* A notice when there is nothing to work from, with the sample-data button. */
  function needsData(message) {
    return '<div class="tb-empty"><p>' + esc(message) + '</p>' + demoButton() + '</div>';
  }
  function demoButton() {
    if (S().isDemo()) return '';
    return '<button type="button" class="button secondary tb-demo-btn" data-tb="demo-enter">' + t('Show sample data', 'ข้อมูลตัวอย่าง') + '</button>';
  }
  /* A strip on every Track B page offering the sample data (not in sample mode). */
  function demoOffer() {
    if (S().isDemo()) return '';
    return '<p class="tb-demo-offer">' + t('Want to see how this page looks with data?', 'อยากเห็นหน้านี้ตอนมีข้อมูล?') + ' ' + demoButton() + '</p>';
  }
  /* The bar at the very top, visible on every page while sample data is shown. */
  function syncDemoBar() {
    const on = S().isDemo();
    document.documentElement.classList.toggle('tb-demo', on);
    let bar = document.getElementById('tb-demo-bar');
    if (!on) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'tb-demo-bar'; bar.className = 'demo-bar'; bar.setAttribute('role', 'status');
      document.body.prepend(bar);
    }
    bar.innerHTML = '<span><strong>' + t('Showing sample data', 'กำลังดูข้อมูลตัวอย่าง') + '</strong><span class="demo-bar-more"> · ' + t('your own records are untouched and come back when you leave', 'ข้อมูลจริงของคุณไม่ถูกแตะ และจะกลับมาเมื่อออก') + '</span></span><button type="button" class="button" data-tb="demo-exit">' + t('Leave sample data', 'ออกจากโหมดตัวอย่าง') + '</button>';
  }
  function resetUi() {
    Object.assign(ui, { costSearch: '', costPage: 0, ordersSearch: '', openCard: '', newForm: '', quoteOpen: '', draft: null, convertQuote: '', todayOpen: '', poPrefill: null, rulesDraft: null, rulesReview: false, ruleFocus: '' });
  }
  function enterDemo() {
    const data = C.data(), imported = !data.demo && data.sales.length;
    const catalog = imported ? {
      products: [], sales: data.sales, end: C.lastSaleDate(), completeThrough: data.completeThrough,
      /* The "unassigned" bucket is not a person: sample orders never go to it. */
      people: C.activePeople().filter((p) => p.staffId !== 'UNASSIGNED').map((p) => ({ id: p.id, name: C.personName(p.id) })),
      groups: C.demoGroups ? C.demoGroups() : [],
    } : null;
    let built;
    try { built = root.DemoData.buildDemo({ today: todayIso(), SQ: SQ(), catalog }); }
    catch (err) { return C.toast(t('Sample data could not be made: ', 'สร้างข้อมูลตัวอย่างไม่ได้: ') + err.message); }
    demoCatalog = built.catalog;
    demoExtras = { customerSales: built.customerSales || [], customers: built.customers || [] };
    resetUi();
    S().enterDemo(built.collections);
    C.render();
    window.scrollTo(0, 0);
  }
  function exitDemo() {
    S().exitDemo();
    demoCatalog = null;
    demoExtras = null;
    resetUi();
    C.render();
  }

  /* ---------- page: cost & stock entry ---------- */

  const COST_FIELDS = [
    { key: 'unit_cost', en: 'Unit cost (baht)', th: 'ต้นทุน/หน่วย (บาท)', type: 'number', step: '0.01', stock: false },
    { key: 'stock_qty', en: 'Stock on hand', th: 'สต็อกคงเหลือ', type: 'number', step: 'any', stock: true },
    { key: 'stock_date', en: 'Counted on', th: 'วันที่นับ', type: 'date', stock: true },
    { key: 'lead_days', en: 'Lead days', th: 'Lead time (วัน)', type: 'number', step: '1', stock: true },
    { key: 'pack_size', en: 'Pack size', th: 'ขนาดแพ็ก', type: 'number', step: 'any', stock: true },
    { key: 'safety_stock', en: 'Safety stock', th: 'สต็อกกันขาด', type: 'number', step: 'any', stock: true },
  ];
  const COST_PAGE_SIZE = 20;

  function sourceBadge(extra, key) {
    const meta = extra && extra.meta && extra.meta[key];
    if (!meta || extra[key] === null || extra[key] === undefined || extra[key] === '') return '';
    const label = meta.source === 'express' ? t('From file', 'จากไฟล์') : t('Entered', 'กรอกเอง');
    return '<small class="tb-src tb-src-' + esc(meta.source) + '">' + esc(label) + ' · ' + esc(nowLabel(meta.at)) + '</small>';
  }

  function costCounter(list, extras) {
    const withCost = list.filter((x) => { const e = extras.get(x.sku); return e && e.unit_cost !== null && e.unit_cost !== undefined && e.unit_cost !== ''; }).length;
    return '<p class="tb-counter" id="tb-cost-counter"><strong>' + C.num(withCost) + ' / ' + C.num(list.length) + '</strong> ' +
      t('SKUs have a cost', 'SKU กรอกต้นทุนแล้ว') + '</p>';
  }

  function costsView(embedded) {
    const list = soldSkus();
    const head = embedded ? '' : C.heading(t('Data entry', 'กรอกข้อมูล'), t('Cost and stock by SKU', 'ต้นทุนและสต็อกรายสินค้า'),
      t('Only SKUs that really sold are listed, best sellers first. Type in a cell and press Enter; nothing is sent anywhere.', 'แสดงเฉพาะ SKU ที่เคยขายจริง ขายดีขึ้นก่อน พิมพ์ในช่องแล้วกด Enter ข้อมูลอยู่ในเครื่องนี้เท่านั้น'));
    if (!list.length) return head + needsData(t('Import the Express sales files first: this page lists the SKUs that sold.', 'นำเข้าไฟล์ขายจาก Express ก่อน หน้านี้จะแสดง SKU ที่เคยขาย'));
    const extras = extrasMap();
    const q = ui.costSearch.trim().toLowerCase();
    const matches = q ? list.filter((x) => x.sku.toLowerCase().includes(q) || productLabel(x.sku).toLowerCase().includes(q)) : list;
    const pages = Math.max(1, Math.ceil(matches.length / COST_PAGE_SIZE));
    ui.costPage = Math.min(Math.max(0, ui.costPage), pages - 1);
    const pageRows = matches.slice(ui.costPage * COST_PAGE_SIZE, (ui.costPage + 1) * COST_PAGE_SIZE);
    const seeCost = canSeeCost();
    const fields = COST_FIELDS.filter((f) => f.key !== 'unit_cost' || seeCost);

    const rows = pageRows.map((x) => {
      const e = extras.get(x.sku) || {};
      const service = SQ().isService(x.sku);
      const cells = fields.map((f) => {
        const editable = f.key === 'unit_cost' ? canEditCost() : canEditStock();
        const disabled = !editable || (service && f.stock);
        const value = e[f.key] ?? '';
        return '<td class="tb-cell">' + (service && f.stock
          ? '<span class="muted tb-na">' + t('Service', 'ค่าบริการ') + '</span>'
          : '<input class="tb-input" data-tb-cell="' + esc(f.key) + '" data-sku="' + esc(x.sku) + '" type="' + f.type + '"' +
            (f.type === 'number' ? ' inputmode="decimal" min="0" step="' + f.step + '"' : '') + ' value="' + esc(value) + '"' +
            (disabled ? ' disabled' : '') + ' aria-label="' + esc(t(f.en, f.th) + ' · ' + x.sku) + '">' + sourceBadge(e, f.key)) + '</td>';
      }).join('');
      return '<tr><td class="tb-sku"><strong>' + esc(x.sku) + '</strong><small>' + esc(productLabel(x.sku)) + '</small><small class="muted">' +
        C.money(x.revenue) + '</small></td><td>' + esc(productUnit(x.sku)) + '</td>' + cells + '</tr>';
    });

    const fileBlock = isManagement()
      ? '<div class="file-actions"><label>' + t('Choose stock CSV', 'เลือกไฟล์ CSV สต็อก') + '<input id="stock-file" type="file" accept=".csv,text/csv"></label>' +
        '<button class="button secondary" data-action="stock-template">' + t('Download stock template', 'ดาวน์โหลดแบบฟอร์มสต็อก') + '</button></div>' +
        '<p class="note">' + t('Columns: sku, express_stock, physical_count, committed, incoming, incoming_due, stock_date, lead_days, pack_size, unit_cost. Values from the file replace values typed here.', 'คอลัมน์: sku, express_stock, physical_count, committed, incoming, incoming_due, stock_date, lead_days, pack_size, unit_cost ค่าจากไฟล์จะใช้แทนค่าที่กรอกเอง') + '</p>'
      : '<p class="note">' + t('A management user imports the stock file.', 'ผู้บริหารเป็นผู้นำเข้าไฟล์สต็อก') + '</p>';

    const pager = pages > 1
      ? '<div class="customer-pagination table-pager"><button class="button secondary" data-tb="cost-page" data-step="-1"' + (ui.costPage === 0 ? ' disabled' : '') + '>← ' + t('Previous', 'ก่อนหน้า') + '</button><span>' +
        t('Page', 'หน้า') + ' ' + C.num(ui.costPage + 1) + ' / ' + C.num(pages) + ' · ' + C.num(matches.length) + ' SKU</span><button class="button secondary" data-tb="cost-page" data-step="1"' +
        (ui.costPage >= pages - 1 ? ' disabled' : '') + '>' + t('Next', 'ถัดไป') + ' →</button></div>'
      : '';

    return head +
      (embedded ? '<p class="note">' + t('Only SKUs that really sold are listed, best sellers first. Type in a cell and press Enter.', 'แสดงเฉพาะ SKU ที่เคยขายจริง ขายดีขึ้นก่อน พิมพ์ในช่องแล้วกด Enter') + '</p>' : '') +
      C.panel(t('Import a stock file', 'นำเข้าไฟล์สต็อก'), fileBlock) +
      C.panel(t('Cost and stock', 'ต้นทุนและสต็อก'),
        costCounter(list, extras) +
        (seeCost ? '' : '<p class="note">' + t('Costs are shown to management only.', 'ต้นทุนแสดงเฉพาะผู้บริหาร') + '</p>') +
        '<label class="tb-search">' + t('Search SKU or name', 'ค้นหารหัสหรือชื่อสินค้า') + '<input id="tb-cost-search" type="search" value="' + esc(ui.costSearch) + '" autocomplete="off"></label>' +
        '<div class="table-wrap tb-grid-wrap"><table class="tb-grid"><thead><tr><th>' + t('Product', 'สินค้า') + '</th><th>' + t('Unit', 'หน่วย') + '</th>' +
        fields.map((f) => '<th>' + esc(t(f.en, f.th)) + '</th>').join('') + '</tr></thead><tbody>' +
        (rows.length ? rows.join('') : '<tr><td colspan="' + (fields.length + 2) + '" class="empty">' + t('No SKU matches the search.', 'ไม่พบ SKU ที่ตรงกับคำค้น') + '</td></tr>') +
        '</tbody></table></div>' + pager);
  }

  /* One cell typed in: validate, save, update that cell's badge and the
     counter without re-rendering the page (keeps the cursor where it is). */
  function saveCell(input) {
    const key = input.dataset.tbCell, sku = input.dataset.sku;
    const field = COST_FIELDS.find((f) => f.key === key);
    if (!field) return;
    if (key === 'unit_cost' ? !canEditCost() : !canEditStock()) return;
    const raw = input.value.trim();
    let value = null;
    if (raw !== '') {
      if (field.type === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return invalid(input, t('Use a date.', 'ใส่วันที่'));
        value = raw;
      } else {
        const n = Number(raw.replace(/,/g, ''));
        if (!Number.isFinite(n) || n < 0) return invalid(input, t('Enter a number of 0 or more.', 'ใส่ตัวเลขตั้งแต่ 0 ขึ้นไป'));
        if (key === 'lead_days' && (!Number.isInteger(n) || n > 365)) return invalid(input, t('Lead days: whole days, 0–365.', 'Lead time: จำนวนวันเต็ม 0–365'));
        if (key === 'pack_size' && n === 0) return invalid(input, t('Pack size must be more than 0.', 'ขนาดแพ็กต้องมากกว่า 0'));
        value = n;
      }
    }
    input.removeAttribute('aria-invalid');
    const prev = extraFor(sku) || { id: sku, sku, meta: {} };
    const at = new Date().toISOString();
    const next = { ...prev, id: sku, sku, [key]: value, source: 'manual', meta: { ...(prev.meta || {}), [key]: { source: 'manual', at } } };
    if (key === 'stock_qty' && value !== null && !next.stock_date) {
      next.stock_date = todayIso();
      next.meta.stock_date = { source: 'manual', at };
    }
    S().save('products_extra', next);
    const cell = input.closest('td');
    cell.querySelector('.tb-src')?.remove();
    input.insertAdjacentHTML('afterend', sourceBadge(next, key));
    const counter = document.getElementById('tb-cost-counter');
    if (counter) counter.outerHTML = costCounter(soldSkus(), extrasMap());
  }
  function invalid(input, message) {
    input.setAttribute('aria-invalid', 'true');
    C.toast(message);
  }

  /* Stock file rows (parsed by app.js's existing stock importer) into
     products_extra. Values from the file replace typed ones. */
  function applyStockFileRows(rows) {
    const at = new Date().toISOString();
    let saved = 0;
    for (const r of rows) {
      const prev = extraFor(r.sku) || { id: r.sku, sku: r.sku, meta: {} };
      const next = { ...prev, id: r.sku, sku: r.sku, source: 'express', meta: { ...(prev.meta || {}) } };
      for (const [key, value] of Object.entries(r.values)) {
        if (value === null || value === undefined || value === '') continue;
        next[key] = value;
        next.meta[key] = { source: 'express', at };
      }
      S().save('products_extra', next);
      saved++;
    }
    return saved;
  }

  /* ---------- page: order tracking + incoming stock ---------- */

  const ORDER_STEP_LABELS = {
    received: ['Order received', 'รับออเดอร์'],
    production: ['Production (roll / foam)', 'ผลิต (รีดลอน/ฉีดโฟม)'],
    ready: ['Ready to ship', 'พร้อมส่ง'],
    shipping: ['Out for delivery', 'กำลังส่ง'],
    delivered: ['Delivered', 'ส่งแล้ว'],
  };
  const PO_STEP_LABELS = {
    ordered: ['Ordered', 'สั่งแล้ว'],
    in_transit: ['In transit', 'กำลังขนส่ง'],
    arrived: ['Arrived, not counted', 'มาถึงแต่ยังไม่นับ'],
    received: ['Received into stock', 'รับเข้าสต็อกแล้ว'],
  };
  const PAYMENT_LABELS = { unpaid: ['Not paid', 'ยังไม่จ่าย'], deposit: ['Deposit paid', 'มัดจำแล้ว'], paid: ['Paid in full', 'จ่ายครบ'] };
  const PAY_METHOD_LABELS = { cash: ['Cash', 'เงินสด'], transfer: ['Transfer', 'โอน'], cheque: ['Cheque', 'เช็ค'], credit: ['Credit', 'เครดิต'] };
  const DELIVERY_LABELS = { shop_truck: ['Shop truck', 'รถร้าน'], pickup: ['Customer pickup', 'ลูกค้ารับเอง'], courier: ['External carrier', 'ขนส่งภายนอก'] };
  const lbl = (map, key) => (map[key] ? t(map[key][0], map[key][1]) : key || '—');

  const KINDS = {
    order: { collection: 'orders', steps: () => SQ().ORDER_STEPS, labels: ORDER_STEP_LABELS, entity: 'order' },
    po: { collection: 'purchase_orders', steps: () => SQ().PO_STEPS, labels: PO_STEP_LABELS, entity: 'purchase_order' },
  };
  Object.assign(ui, { ordersKind: 'order', ordersView: 'board', ordersSearch: '', openCard: '', newForm: '' });

  /* Who is acting, for the timeline: the signed-in role or salesperson. */
  function actor() {
    if (isSales()) return personName(C.state.identity);
    return isManagement() ? t('Management', 'ผู้บริหาร') : t('Sales supervisor', 'หัวหน้าฝ่ายขาย');
  }
  function canEditTracker(kind) {
    return isManagement() || isSupervisor();
  }
  function canMoveOrder(order) {
    return canEditTracker('order') || (isSales() && order.owner === C.state.identity);
  }
  function visibleOrders() {
    const all = S().list('orders');
    return isSales() ? all.filter((o) => o.owner === C.state.identity) : all;
  }
  function daysLabel(n) { return C.num(Math.abs(n)) + ' ' + t(Math.abs(n) === 1 ? 'day' : 'days', 'วัน'); }

  function urgencyNote(order, today) {
    const u = SQ().orderUrgency(order, today);
    if (u === 'normal') return { u, text: '' };
    const lateDelivery = order.status !== 'delivered' && order.delivery_date && order.delivery_date < today;
    const payLate = order.payment_due && order.payment !== 'paid' && order.payment_due < today;
    const parts = [];
    if (lateDelivery) parts.push(t('Delivery overdue ', 'เลยนัดส่ง ') + daysLabel(SQ().daysBetween(order.delivery_date, today)));
    if (payLate) parts.push(t('Payment overdue ', 'ค้างจ่ายเกินกำหนด ') + daysLabel(SQ().daysBetween(order.payment_due, today)));
    if (!parts.length) parts.push(t('Due today', 'ครบกำหนดวันนี้'));
    return { u, text: parts.join(' · ') };
  }
  function poLead(po) {
    const e = extraFor(po.sku) || {};
    return po.lead_days ?? e.lead_days ?? (SQ().isSpecialOrder(po.sku, rules()) ? rules().lead_days_special : rules().lead_days_normal);
  }
  function poExpected(po) { return po.ordered_at ? SQ().shiftDate(po.ordered_at.slice(0, 10), poLead(po)) : null; }

  function stepper(kind, current) {
    const steps = KINDS[kind].steps(), at = steps.indexOf(current);
    return '<ol class="tb-stepper" aria-label="' + esc(t('Progress', 'ความคืบหน้า')) + '">' + steps.map((s, i) =>
      '<li class="' + (i < at ? 'done' : i === at ? 'current' : '') + '"' + (i === at ? ' aria-current="step"' : '') + '><span class="tb-dot" aria-hidden="true">' + (i < at ? '✓' : '') + '</span><span class="tb-step-label">' + esc(lbl(KINDS[kind].labels, s)) + '</span></li>').join('') + '</ol>';
  }

  function paymentBadge(o) {
    const due = SQ().balanceDue(o);
    let text = lbl(PAYMENT_LABELS, o.payment || 'unpaid');
    if (o.payment === 'deposit') text += due === null ? t(' · total not entered, balance unknown', ' · ยังไม่ใส่ยอดรวม คำนวณยอดค้างไม่ได้') : t(' · balance ', ' · ค้าง ') + C.money(due);
    if (o.pay_method) text += ' · ' + lbl(PAY_METHOD_LABELS, o.pay_method);
    return '<span class="tb-badge tb-pay-' + esc(o.payment || 'unpaid') + '">' + esc(text) + '</span>';
  }
  function deliveryBadge(o) {
    return '<span class="tb-badge tb-ship">' + esc(lbl(DELIVERY_LABELS, o.delivery_method) + (o.delivery_date ? ' · ' + nowLabel(o.delivery_date) : '')) + '</span>';
  }

  function timelineHtml(kind, id) {
    const events = S().eventsFor(KINDS[kind].entity, id);
    if (!events.length) return '<p class="note">' + t('No history yet.', 'ยังไม่มีประวัติ') + '</p>';
    const labels = KINDS[kind].labels;
    return '<ol class="tb-timeline">' + events.slice().reverse().map((e) => {
      const when = new Date(e.at);
      const time = Number.isNaN(when.getTime()) ? e.at : when.toLocaleString(C.state.lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const move = e.from === e.to ? t('Note', 'หมายเหตุ') : (e.from ? lbl(labels, e.from) + ' → ' : t('Created: ', 'สร้าง: ')) + lbl(labels, e.to);
      return '<li><span class="tb-tl-time">' + esc(time) + '</span><span class="tb-tl-who">' + esc(e.by || '—') + '</span><span class="tb-tl-move">' + esc(move) + '</span>' + (e.note ? '<span class="tb-tl-note">' + esc(e.note) + '</span>' : '') + '</li>';
    }).join('') + '</ol>';
  }

  function orderCard(o, today) {
    const steps = SQ().ORDER_STEPS, next = SQ().nextStep(steps, o.status), prev = SQ().prevStep(steps, o.status);
    const { u, text } = urgencyNote(o, today), open = ui.openCard === 'order:' + o.id, mayMove = canMoveOrder(o);
    return '<article class="tb-card tb-urgent-' + u + (open ? ' open' : '') + '" data-tb="card-toggle" data-kind="order" data-id="' + esc(o.id) + '" tabindex="0" aria-expanded="' + open + '">' +
      '<div class="tb-card-head"><strong>' + esc(o.id) + '</strong><span class="tb-card-who">' + esc(o.customer || '—') + '</span>' +
      (o.owner ? '<small class="muted">' + esc(personName(o.owner)) + '</small>' : '') + '</div>' +
      (text ? '<p class="tb-urgency">' + esc(text) + '</p>' : '') +
      stepper('order', o.status) +
      '<div class="tb-badges">' + paymentBadge(o) + deliveryBadge(o) + (o.total !== null && o.total !== undefined && o.total !== '' ? '<span class="tb-badge">' + esc(C.money(Number(o.total))) + '</span>' : '') + '</div>' +
      (mayMove ? '<div class="tb-actions">' +
        (next ? '<button type="button" class="button tb-next" data-tb="step-next" data-kind="order" data-id="' + esc(o.id) + '">' + esc(t('Next: ', 'ขั้นต่อไป: ') + lbl(ORDER_STEP_LABELS, next)) + ' →</button>' : '<span class="tb-done">✓ ' + t('Complete', 'เสร็จสิ้น') + '</span>') +
        (prev ? '<button type="button" class="button secondary tb-back" data-tb="step-back" data-kind="order" data-id="' + esc(o.id) + '" aria-label="' + esc(t('Back to ', 'ย้อนไป ') + lbl(ORDER_STEP_LABELS, prev)) + '">↶ ' + t('Back', 'ย้อน') + '</button>' : '') + '</div>' : '') +
      (open ? '<div class="tb-card-more"><div class="tb-more-main">' + (canEditTracker('order') ? orderEditForm(o) : '') + noteForm('order', o.id, mayMove) + '</div><div class="tb-more-side"><h4>' + t('History', 'ประวัติ') + '</h4>' + timelineHtml('order', o.id) + '</div></div>' : '') +
      '</article>';
  }

  function poCard(p, today) {
    const steps = SQ().PO_STEPS, next = SQ().nextStep(steps, p.status), prev = SQ().prevStep(steps, p.status);
    const lead = poLead(p), late = SQ().poLate(p, today, lead), expected = poExpected(p), open = ui.openCard === 'po:' + p.id;
    const u = late ? 'red' : p.status !== 'received' && expected === today ? 'orange' : 'normal';
    return '<article class="tb-card tb-urgent-' + u + (open ? ' open' : '') + '" data-tb="card-toggle" data-kind="po" data-id="' + esc(p.id) + '" tabindex="0" aria-expanded="' + open + '">' +
      '<div class="tb-card-head"><strong>' + esc(p.id) + '</strong><span class="tb-card-who">' + esc(p.sku) + ' · ' + esc(productLabel(p.sku)) + '</span>' + (p.supplier ? '<small class="muted">' + esc(p.supplier) + '</small>' : '') + '</div>' +
      (late ? '<p class="tb-urgency">' + esc(t('Late: expected ', 'มาช้ากว่ากำหนด: ควรถึง ') + nowLabel(expected) + ' (' + t('lead ', 'lead ') + daysLabel(lead) + ')') + '</p>' : '') +
      stepper('po', p.status) +
      '<div class="tb-badges"><span class="tb-badge">' + esc(C.num(Number(p.qty) || 0, 2) + ' ' + productUnit(p.sku)) + '</span><span class="tb-badge tb-ship">' + esc(t('Ordered ', 'สั่ง ') + nowLabel(p.ordered_at) + (expected && p.status !== 'received' ? t(' · due ', ' · ควรถึง ') + nowLabel(expected) : '')) + '</span>' +
      (p.status === 'received' && p.stock_added === false ? '<span class="tb-badge tb-pay-unpaid">' + esc(t('Stock not updated: no stock count for this SKU', 'ยังไม่บวกสต็อก: SKU นี้ยังไม่มียอดนับ')) + '</span>' : '') + '</div>' +
      (canEditTracker('po') ? '<div class="tb-actions">' +
        (next ? '<button type="button" class="button tb-next" data-tb="step-next" data-kind="po" data-id="' + esc(p.id) + '">' + esc(t('Next: ', 'ขั้นต่อไป: ') + lbl(PO_STEP_LABELS, next)) + ' →</button>' : '<span class="tb-done">✓ ' + t('In stock', 'เข้าสต็อกแล้ว') + '</span>') +
        (prev ? '<button type="button" class="button secondary tb-back" data-tb="step-back" data-kind="po" data-id="' + esc(p.id) + '" aria-label="' + esc(t('Back to ', 'ย้อนไป ') + lbl(PO_STEP_LABELS, prev)) + '">↶ ' + t('Back', 'ย้อน') + '</button>' : '') + '</div>' : '') +
      (open ? '<div class="tb-card-more"><div class="tb-more-main">' + noteForm('po', p.id, canEditTracker('po')) + '</div><div class="tb-more-side"><h4>' + t('History', 'ประวัติ') + '</h4>' + timelineHtml('po', p.id) + '</div></div>' : '') +
      '</article>';
  }

  function options(map, selected, blank) {
    return (blank ? '<option value="">' + esc(blank) + '</option>' : '') + Object.keys(map).map((k) => '<option value="' + k + '"' + (k === selected ? ' selected' : '') + '>' + esc(lbl(map, k)) + '</option>').join('');
  }
  function ownerOptions(selected) {
    return '<option value="">' + esc(t('Not assigned', 'ยังไม่ระบุ')) + '</option>' + people().map((p) => '<option value="' + esc(p.id) + '"' + (p.id === selected ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('');
  }
  function noteForm(kind, id, allowed) {
    if (!allowed) return '';
    return '<form class="tb-note-form" data-tb-form="note" data-kind="' + kind + '" data-id="' + esc(id) + '"><label>' + t('Add a note', 'เพิ่มหมายเหตุ') + '<input name="note" maxlength="300" autocomplete="off"></label><button class="button secondary" type="submit">' + t('Save note', 'บันทึก') + '</button></form>';
  }
  function orderEditForm(o) {
    return '<form class="tb-form tb-edit" data-tb-form="order-edit" data-id="' + esc(o.id) + '">' +
      '<label>' + t('Payment', 'การจ่ายเงิน') + '<select name="payment">' + options(PAYMENT_LABELS, o.payment || 'unpaid') + '</select></label>' +
      '<label>' + t('Paid by', 'วิธีจ่าย') + '<select name="pay_method">' + options(PAY_METHOD_LABELS, o.pay_method || '', t('Not set', 'ยังไม่ระบุ')) + '</select></label>' +
      '<label>' + t('Order total (baht)', 'ยอดรวม (บาท)') + '<input name="total" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(o.total ?? '') + '"></label>' +
      '<label>' + t('Deposit (baht)', 'มัดจำ (บาท)') + '<input name="deposit_amount" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(o.deposit_amount ?? '') + '"></label>' +
      '<label>' + t('Payment due', 'กำหนดจ่าย') + '<input name="payment_due" type="date" value="' + esc(o.payment_due || '') + '"></label>' +
      '<label>' + t('Delivery date', 'วันนัดส่ง') + '<input name="delivery_date" type="date" value="' + esc(o.delivery_date || '') + '"></label>' +
      '<label>' + t('Delivery', 'วิธีส่ง') + '<select name="delivery_method">' + options(DELIVERY_LABELS, o.delivery_method) + '</select></label>' +
      '<label>' + t('Salesperson', 'พนักงานขาย') + '<select name="owner">' + ownerOptions(o.owner) + '</select></label>' +
      '<button class="button" type="submit">' + t('Save changes', 'บันทึกการแก้ไข') + '</button></form>';
  }
  function newOrderForm() {
    const names = customerNames();
    return C.panel(t('New order', 'สร้างออเดอร์ใหม่'), '<form class="tb-form" data-tb-form="order-new">' +
      '<label>' + t('Customer', 'ลูกค้า') + ' *<input name="customer" required list="tb-customers" autocomplete="off"></label><datalist id="tb-customers">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<label>' + t('Delivery date', 'วันนัดส่ง') + ' *<input name="delivery_date" type="date" required value="' + esc(todayIso()) + '"></label>' +
      '<label>' + t('Delivery', 'วิธีส่ง') + ' *<select name="delivery_method" required>' + options(DELIVERY_LABELS, 'shop_truck') + '</select></label>' +
      '<label>' + t('Salesperson', 'พนักงานขาย') + '<select name="owner">' + ownerOptions('') + '</select></label>' +
      '<label>' + t('Order total (baht, optional)', 'ยอดรวม (บาท ใส่ทีหลังได้)') + '<input name="total" type="number" min="0" step="0.01" inputmode="decimal"></label>' +
      '<div class="tb-form-actions"><button class="button" type="submit">' + t('Create order', 'สร้างออเดอร์') + '</button><button class="button secondary" type="button" data-tb="new-close">' + t('Cancel', 'ยกเลิก') + '</button></div></form>');
  }
  function newPoForm(prefill) {
    const skus = soldSkus().filter((x) => !SQ().isService(x.sku));
    return C.panel(t('New purchase order', 'สร้างใบสั่งซื้อ'), '<form class="tb-form" data-tb-form="po-new">' +
      '<label>' + t('SKU', 'รหัสสินค้า') + ' *<input name="sku" required list="tb-skus" autocomplete="off" value="' + esc(prefill?.sku || '') + '"></label><datalist id="tb-skus">' + skus.map((x) => '<option value="' + esc(x.sku) + '">' + esc(productLabel(x.sku)) + '</option>').join('') + '</datalist>' +
      '<label>' + t('Quantity', 'จำนวน') + ' *<input name="qty" type="number" min="0.01" step="any" inputmode="decimal" required value="' + esc(prefill?.qty ?? '') + '"></label>' +
      '<label>' + t('Ordered on', 'วันที่สั่ง') + '<input name="ordered_at" type="date" value="' + esc(todayIso()) + '"></label>' +
      '<label>' + t('Supplier (optional)', 'ผู้ขาย (ไม่บังคับ)') + '<input name="supplier" autocomplete="off"></label>' +
      '<div class="tb-form-actions"><button class="button" type="submit">' + t('Create purchase order', 'สร้างใบสั่งซื้อ') + '</button><button class="button secondary" type="button" data-tb="new-close">' + t('Cancel', 'ยกเลิก') + '</button></div></form>');
  }

  function trackerBoard(kind, items, today) {
    const steps = KINDS[kind].steps(), card = kind === 'order' ? orderCard : poCard;
    return '<div class="tb-board" role="region" aria-label="' + esc(t('Board, scroll sideways', 'กระดาน เลื่อนแนวนอนได้')) + '" tabindex="0">' + steps.map((s) => {
      const list = items.filter((x) => x.status === s);
      return '<section class="tb-col"><h3>' + esc(lbl(KINDS[kind].labels, s)) + ' <span class="tb-count">' + C.num(list.length) + '</span></h3>' +
        (list.length ? list.map((x) => card(x, today)).join('') : '<p class="tb-col-empty">' + t('Nothing here', 'ไม่มีรายการ') + '</p>') + '</section>';
    }).join('') + '</div>';
  }
  function urgencyRank(x, today, kind) {
    if (kind === 'order') { const u = SQ().orderUrgency(x, today); return u === 'red' ? 0 : u === 'orange' ? 1 : 2; }
    return SQ().poLate(x, today, poLead(x)) ? 0 : 2;
  }

  function ordersView() {
    const today = todayIso(), kind = isSales() ? 'order' : ui.ordersKind;
    const head = C.heading(t('Tracking', 'ติดตามงาน'), kind === 'order' ? t('Customer orders', 'ติดตามออเดอร์ลูกค้า') : t('Incoming stock', 'ติดตามของสั่งเข้า'),
      isSales() ? t('Your own orders. Tap "Next" to move an order along; tap a card for its history.', 'ออเดอร์ของคุณเอง กด "ขั้นต่อไป" เพื่อเลื่อนสถานะ แตะการ์ดเพื่อดูประวัติ')
        : t('Tap "Next" to move one step; going back asks first. Tap a card for its history.', 'กด "ขั้นต่อไป" เพื่อเลื่อนหนึ่งขั้น ย้อนกลับต้องยืนยันก่อน แตะการ์ดเพื่อดูประวัติ'));
    const all = kind === 'order' ? visibleOrders() : S().list('purchase_orders');
    const q = ui.ordersSearch.trim().toLowerCase();
    const items = q ? all.filter((x) => String(x.id).toLowerCase().includes(q) || String(kind === 'order' ? x.customer : x.sku + ' ' + productLabel(x.sku)).toLowerCase().includes(q)) : all;
    items.sort((a, b) => urgencyRank(a, today, kind) - urgencyRank(b, today, kind) || String(a.delivery_date || a.ordered_at || '').localeCompare(String(b.delivery_date || b.ordered_at || '')) || String(a.id).localeCompare(String(b.id)));

    const kindSwitch = isSales() ? '' : '<div class="tb-seg" role="group" aria-label="' + esc(t('What to track', 'ติดตามอะไร')) + '">' +
      '<button type="button" data-tb="orders-kind" data-kind="order" aria-pressed="' + (kind === 'order') + '">' + t('Customer orders', 'ออเดอร์ลูกค้า') + '</button>' +
      '<button type="button" data-tb="orders-kind" data-kind="po" aria-pressed="' + (kind === 'po') + '">' + t('Incoming stock', 'ของสั่งเข้า') + '</button></div>';
    const viewSwitch = '<div class="tb-seg" role="group" aria-label="' + esc(t('View', 'มุมมอง')) + '">' +
      '<button type="button" data-tb="orders-view" data-view="board" aria-pressed="' + (ui.ordersView === 'board') + '">' + t('Board', 'กระดาน') + '</button>' +
      '<button type="button" data-tb="orders-view" data-view="list" aria-pressed="' + (ui.ordersView === 'list') + '">' + t('List', 'รายการ') + '</button></div>';
    const newBtn = canEditTracker(kind) ? '<button type="button" class="button" data-tb="new-open" data-kind="' + kind + '">+ ' + (kind === 'order' ? t('New order', 'สร้างออเดอร์') : t('New purchase order', 'สร้างใบสั่งซื้อ')) + '</button>' : '';
    const search = '<label class="tb-search">' + (kind === 'order' ? t('Search customer or SO number', 'ค้นหาชื่อลูกค้าหรือเลข SO') : t('Search SKU or PO number', 'ค้นหารหัสสินค้าหรือเลข PO')) + '<input id="tb-orders-search" type="search" value="' + esc(ui.ordersSearch) + '" autocomplete="off"></label>';
    const toolbar = '<div class="tb-toolbar">' + kindSwitch + viewSwitch + newBtn + '</div>' + search;
    const form = ui.newForm === kind ? (kind === 'order' ? newOrderForm() : newPoForm(ui.poPrefill)) : '';

    const redCount = all.filter((x) => urgencyRank(x, today, kind) === 0 && x.status !== (kind === 'order' ? 'delivered' : 'received')).length;
    const legend = '<p class="tb-legend"><span class="tb-key tb-key-red"></span>' + (kind === 'order' ? t('Overdue delivery or payment', 'เลยนัดส่งหรือค้างจ่ายเกินกำหนด') : t('Late against lead time', 'มาช้ากว่า lead time')) + (redCount ? ' (' + C.num(redCount) + ')' : '') +
      (kind === 'order' ? '<span class="tb-key tb-key-orange"></span>' + t('Due today', 'ครบกำหนดวันนี้') : '') + '</p>';

    let body;
    if (!all.length) body = needsData(kind === 'order' ? (isSales() ? t('You have no orders yet.', 'ยังไม่มีออเดอร์ของคุณ') : t('No orders yet. Create one, or turn a quotation into an order.', 'ยังไม่มีออเดอร์ สร้างใหม่ หรือแปลงจากใบเสนอราคา')) : t('No purchase orders yet. Create one here or from Stock → Order today.', 'ยังไม่มีใบสั่งซื้อ สร้างที่นี่หรือจากหน้าสต็อก → ต้องสั่งวันนี้'));
    else if (!items.length) body = '<p class="empty">' + t('Nothing matches the search.', 'ไม่พบรายการที่ตรงกับคำค้น') + '</p>';
    else if (ui.ordersView === 'board') body = trackerBoard(kind, items, today);
    else body = '<div class="tb-list">' + items.map((x) => (kind === 'order' ? orderCard : poCard)(x, today)).join('') + '</div>';
    return head + toolbar + form + legend + body;
  }

  /* ---------- tracker actions ---------- */

  function moveStep(kind, id, direction) {
    const k = KINDS[kind], rec = S().get(k.collection, id);
    if (!rec) return;
    if (kind === 'order' ? !canMoveOrder(rec) : !canEditTracker('po')) return;
    const steps = k.steps(), target = direction > 0 ? SQ().nextStep(steps, rec.status) : SQ().prevStep(steps, rec.status);
    if (!target) return;
    if (direction < 0 && !root.confirm(t('Move ', 'ย้อน ') + id + t(' back to "', ' กลับไปเป็น "') + lbl(k.labels, target) + t('"?', '" ใช่หรือไม่?'))) return;
    const next = { ...rec, status: target };
    let note = direction < 0 ? t('Moved back', 'ย้อนสถานะ') : '';
    /* Purchase order into stock: add the quantity to the SKU's stock count;
       moving it back out takes the same quantity off again. */
    if (kind === 'po' && (target === 'received' || rec.status === 'received')) {
      const e = extraFor(rec.sku);
      const qty = Number(rec.qty) || 0;
      if (target === 'received') {
        if (e && e.stock_qty !== null && e.stock_qty !== undefined && e.stock_qty !== '') {
          const at = new Date().toISOString();
          S().save('products_extra', { ...e, stock_qty: Number(e.stock_qty) + qty, meta: { ...(e.meta || {}), stock_qty: { source: 'manual', at } } });
          next.stock_added = true; next.received_at = todayIso();
          note = t('Stock +', 'สต็อก +') + C.num(qty, 2);
          const lead = poLead(rec);
          if (SQ().poLate(rec, todayIso(), lead)) note += t(' · arrived late', ' · มาช้ากว่ากำหนด');
        } else {
          next.stock_added = false; next.received_at = todayIso();
          note = t('No stock count for this SKU yet: stock not changed', 'SKU นี้ยังไม่มียอดนับ: ยังไม่บวกสต็อก');
          C.toast(note);
        }
      } else if (rec.stock_added && e && e.stock_qty !== null && e.stock_qty !== undefined) {
        S().save('products_extra', { ...e, stock_qty: Number(e.stock_qty) - qty });
        next.stock_added = undefined; next.received_at = undefined;
        note = t('Moved back · stock −', 'ย้อนสถานะ · สต็อก −') + C.num(qty, 2);
      }
    }
    S().save(k.collection, next);
    S().addStatusEvent({ entity_type: k.entity, entity_id: id, from: rec.status, to: target, by: actor(), note });
    C.render();
    requestAnimationFrame(() => {
      const card = document.querySelector('.tb-card[data-kind="' + kind + '"][data-id="' + CSS.escape(id) + '"]');
      card?.querySelector('.tb-next,.tb-done')?.focus({ preventScroll: true });
      if (root.Motion && card) card.classList.add('tb-moved');
    });
  }

  function formValues(form) {
    const out = {};
    for (const el of form.elements) if (el.name) out[el.name] = el.value.trim();
    return out;
  }
  const numOrNull = (v) => (v === '' || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);

  function submitForm(form) {
    const kind = form.dataset.tbForm, v = formValues(form);
    if (kind === 'note') {
      const k = KINDS[form.dataset.kind], rec = S().get(k.collection, form.dataset.id);
      if (!rec || !v.note) return;
      if (form.dataset.kind === 'order' ? !canMoveOrder(rec) : !canEditTracker('po')) return;
      S().addStatusEvent({ entity_type: k.entity, entity_id: rec.id, from: rec.status, to: rec.status, by: actor(), note: v.note });
      C.render();
      return;
    }
    if (kind === 'order-new') {
      if (!canEditTracker('order')) return;
      if (!v.customer || !v.delivery_date || !v.delivery_method) return C.toast(t('Customer, delivery date and delivery method are needed.', 'ต้องมีลูกค้า วันนัดส่ง และวิธีส่ง'));
      const total = numOrNull(v.total);
      if (Number.isNaN(total)) return C.toast(t('The total must be a number.', 'ยอดรวมต้องเป็นตัวเลข'));
      const o = S().save('orders', { customer: v.customer, owner: v.owner || '', delivery_date: v.delivery_date, delivery_method: v.delivery_method, status: 'received', payment: 'unpaid', total });
      S().addStatusEvent({ entity_type: 'order', entity_id: o.id, from: null, to: 'received', by: actor() });
      ui.newForm = ''; ui.openCard = 'order:' + o.id;
      C.toast(t('Order created: ', 'สร้างออเดอร์แล้ว: ') + o.id);
      C.render();
      return;
    }
    if (kind === 'order-edit') {
      if (!canEditTracker('order')) return;
      const rec = S().get('orders', form.dataset.id);
      if (!rec) return;
      const total = numOrNull(v.total), deposit = numOrNull(v.deposit_amount);
      if (Number.isNaN(total) || Number.isNaN(deposit)) return C.toast(t('Amounts must be numbers of 0 or more.', 'ยอดเงินต้องเป็นตัวเลขตั้งแต่ 0'));
      const next = { ...rec, payment: v.payment, pay_method: v.pay_method, total, deposit_amount: deposit, payment_due: v.payment_due || '', delivery_date: v.delivery_date || rec.delivery_date, delivery_method: v.delivery_method, owner: v.owner };
      S().save('orders', next);
      if (rec.payment !== next.payment) S().addStatusEvent({ entity_type: 'order', entity_id: rec.id, from: rec.status, to: rec.status, by: actor(), note: t('Payment: ', 'การจ่ายเงิน: ') + lbl(PAYMENT_LABELS, rec.payment || 'unpaid') + ' → ' + lbl(PAYMENT_LABELS, next.payment) });
      C.toast(t('Saved.', 'บันทึกแล้ว'));
      C.render();
      return;
    }
    if (kind === 'quote-to-order') { quoteToOrder(form.dataset.id, v); return; }
    if (kind === 'po-new') {
      if (!canEditTracker('po')) return;
      const sku = v.sku.toUpperCase(), qty = Number(v.qty);
      if (!knownSku(sku)) return C.toast(t('Unknown SKU: ', 'ไม่พบรหัสสินค้า: ') + sku);
      if (!(qty > 0)) return C.toast(t('Quantity must be more than 0.', 'จำนวนต้องมากกว่า 0'));
      const po = createPurchaseOrder(sku, qty, v.ordered_at || todayIso(), v.supplier);
      ui.newForm = ''; ui.poPrefill = null; ui.openCard = 'po:' + po.id;
      C.toast(t('Purchase order created: ', 'สร้างใบสั่งซื้อแล้ว: ') + po.id);
      C.render();
    }
  }
  function createPurchaseOrder(sku, qty, orderedAt, supplier) {
    const lead = poLead({ sku });
    const po = S().save('purchase_orders', { sku, qty, status: 'ordered', ordered_at: orderedAt, lead_days: lead, supplier: supplier || '' });
    S().addStatusEvent({ entity_type: 'purchase_order', entity_id: po.id, from: null, to: 'ordered', by: actor() });
    return po;
  }

  /* ---------- page: stock (health / order today / push to sell) ---------- */

  Object.assign(ui, { stockTab: 'health' });
  const STATE_LABELS = { out: ['Out of stock', 'หมด'], low: ['Low', 'ใกล้หมด'], healthy: ['Healthy', 'ปกติ'] };

  function coverLabel(cover) {
    if (cover === null || cover === undefined) return '—';
    if (cover === Infinity) return t('No sales in 90 days', 'ไม่มีขายใน 90 วัน');
    return C.num(cover, cover < 10 ? 1 : 0) + ' ' + t('days', 'วัน');
  }
  function statePill(row) {
    if (!row.state) return '';
    const tone = row.state === 'out' ? 'bad' : row.state === 'low' ? 'warn' : 'good';
    return '<span class="pill ' + tone + '">' + esc(lbl(STATE_LABELS, row.state)) + '</span>';
  }

  function stockRows(r = rules()) {
    const sales = salesRows(), end = endDate(), pos = S().list('purchase_orders'), extras = extrasMap();
    return soldSkus().filter((x) => !SQ().isService(x.sku)).map((x) => ({
      ...SQ().stockRow({ sku: x.sku, extra: extras.get(x.sku), sales, purchaseOrders: pos, rules: r, endDate: end }),
      revenue: x.revenue,
    }));
  }

  /* Stock page tabs: three views of the stock, then the two places where
     the numbers behind them are kept (cost & stock entry, rules). */
  function stockTabBar(counts, extraTabs) {
    const views = [['health', t('Stock health', 'สุขภาพสต็อก'), counts.health], ['order', t('Order today', 'ต้องสั่งวันนี้'), counts.order], ['push', t('Push to sell', 'ควรเร่งขาย'), counts.push]];
    const btn = (id, label, n) => '<button type="button" role="tab" data-tb="stock-tab" data-tab-id="' + id + '" aria-selected="' + (ui.stockTab === id) + '" aria-pressed="' + (ui.stockTab === id) + '">' + esc(label) + (n === undefined ? '' : ' <span class="tb-count">' + C.num(n) + '</span>') + '</button>';
    return '<div class="tb-seg tb-seg-wide" role="tablist" aria-label="' + esc(t('Stock views', 'มุมมองสต็อก')) + '">' + views.map(([id, label, n]) => btn(id, label, n)).join('') +
      '<span class="tb-seg-sep" aria-hidden="true"></span>' + extraTabs.map(([id, label]) => btn(id, label)).join('') + '</div>';
  }
  function stockView() {
    const head = C.heading(t('Stock', 'สต็อก'), t('What to reorder and what to push', 'อะไรต้องสั่ง อะไรควรเร่งขาย'),
      t('Usage = quantity sold in the last 90 days of data ÷ 90. Reorder point = usage × lead days + safety stock. Services (groups 77/88/99) are not stock.', 'อัตราใช้ = จำนวนที่ขายใน 90 วันล่าสุดของข้อมูล ÷ 90 จุดสั่งซื้อ = อัตราใช้ × lead time + สต็อกกันขาด ค่าบริการ (กลุ่ม 77/88/99) ไม่นับเป็นสต็อก'));
    const extraTabs = [['data', t('Cost & stock entry', 'กรอกต้นทุน/สต็อก')], ['rules', t('Rules', 'กฎการคำนวณ')]];
    const all = stockRows();
    if (ui.stockTab === 'data' || ui.stockTab === 'rules') {
      const counts = { health: all.filter((x) => x.stock !== null).length, order: all.filter((x) => x.orderToday).length, push: all.filter((x) => x.stock !== null && x.push).length };
      return head + stockTabBar(counts, extraTabs) + (ui.stockTab === 'data' ? costsView(true) : rulesView());
    }
    if (!all.length) return head + stockTabBar({ health: 0, order: 0, push: 0 }, extraTabs) + needsData(t('Import the Express sales files first: stock is worked out for SKUs that sold.', 'นำเข้าไฟล์ขายจาก Express ก่อน ระบบคำนวณสต็อกจาก SKU ที่เคยขาย'));
    const seeCost = canSeeCost();
    const withStock = all.filter((x) => x.stock !== null);
    const health = [...withStock].sort(SQ().byRisk);
    const order = withStock.filter((x) => x.orderToday).sort((a, b) => (a.cover ?? Infinity) - (b.cover ?? Infinity) || a.sku.localeCompare(b.sku));
    const push = withStock.filter((x) => x.push).sort((a, b) => (b.sunkValue ?? -1) - (a.sunkValue ?? -1) || (b.cover === Infinity) - (a.cover === Infinity) || b.cover - a.cover);
    const incomplete = all.filter((x) => x.missing.length);
    const tabs = [['health', t('Stock health', 'สุขภาพสต็อก'), health.length], ['order', t('Order today', 'ต้องสั่งวันนี้'), order.length], ['push', t('Push to sell', 'ควรเร่งขาย'), push.length]];
    const tabBar = stockTabBar({ health: health.length, order: order.length, push: push.length }, extraTabs);

    const unit = (sku) => esc(productUnit(sku));
    const skuCell = (x) => '<td class="tb-sku"><strong>' + esc(x.sku) + '</strong><small>' + esc(productLabel(x.sku)) + '</small>' + (x.special ? '<small class="pill">' + t('Made to order', 'สั่งตามออเดอร์') + '</small>' : '') + '</td>';
    let body = '';
    if (ui.stockTab === 'health') {
      body = health.length ? C.table([t('Product', 'สินค้า'), t('State', 'สถานะ'), t('Stock', 'สต็อก'), t('Usage / day', 'ใช้ต่อวัน'), t('Days of cover', 'พอใช้อีก'), t('Reorder point', 'จุดสั่งซื้อ'), t('On its way', 'กำลังมา')],
        health.map((x) => '<tr class="tb-row-' + (x.state || '') + '">' + skuCell(x) + '<td>' + statePill(x) + (x.push ? ' <span class="pill">' + t('Push', 'เร่งขาย') + '</span>' : '') + '</td><td>' + C.num(x.stock, 2) + ' ' + unit(x.sku) + '</td><td>' + C.num(x.usage, 2) + '</td><td>' + esc(coverLabel(x.cover)) + '</td><td>' + C.num(x.reorderPoint, 1) + '</td><td>' + (x.incoming ? C.num(x.incoming, 2) : '—') + '</td></tr>'))
        : '<p class="empty">' + t('No SKU has a stock count yet.', 'ยังไม่มี SKU ที่มียอดนับสต็อก') + '</p>';
    } else if (ui.stockTab === 'order') {
      const mayOrder = isManagement() || isSupervisor();
      body = order.length ? '<div class="tb-order-list">' + order.map((x) => '<article class="tb-order-item tb-urgent-' + (x.state === 'out' ? 'red' : 'orange') + '"><div><strong>' + esc(x.sku) + '</strong> ' + esc(productLabel(x.sku)) + '<p class="muted">' +
        esc(t('Stock ', 'สต็อก ') + C.num(x.stock, 2) + ' ' + productUnit(x.sku) + ' · ' + t('lasts ', 'เหลือใช้ ') + coverLabel(x.cover) + ' · ' + t('lead ', 'lead ') + C.num(x.lead) + t(' days', ' วัน') + (x.incoming ? ' · ' + t('on its way ', 'กำลังมา ') + C.num(x.incoming, 2) : '')) + '</p></div>' +
        '<div class="tb-order-qty"><span>' + t('Order', 'สั่ง') + '</span><strong>' + C.num(x.orderQty, 2) + '</strong><small>' + unit(x.sku) + (x.pack > 1 ? ' · ' + t('packs of ', 'แพ็กละ ') + C.num(x.pack, 2) : '') + '</small></div>' +
        (mayOrder ? '<button type="button" class="button tb-next" data-tb="po-from-stock" data-sku="' + esc(x.sku) + '" data-qty="' + x.orderQty + '">' + t('Create purchase order', 'สร้างใบสั่งซื้อ') + '</button>' : '') + '</article>').join('') + '</div>'
        : '<p class="empty">' + t('Nothing needs ordering today.', 'วันนี้ไม่มีสินค้าที่ต้องสั่ง') + '</p>';
      body += '<p class="note">' + t('Order quantity = (review days + lead days) × usage − stock − on its way, rounded up to whole packs. Services (groups 77/88/99) are never listed.', 'จำนวนสั่ง = (รอบทบทวน + lead time) × อัตราใช้ − สต็อก − ของที่กำลังมา ปัดขึ้นตามขนาดแพ็ก ค่าบริการ (กลุ่ม 77/88/99) ไม่ขึ้นในรายการ') + '</p>';
    } else {
      body = push.length ? C.table([t('Product', 'สินค้า'), t('Stock', 'สต็อก'), t('Days of cover', 'พอใช้อีก')].concat(seeCost ? [t('Unit cost', 'ต้นทุน/หน่วย'), t('Money tied up', 'มูลค่าที่จม')] : []),
        push.map((x) => '<tr>' + skuCell(x) + '<td>' + C.num(x.stock, 2) + ' ' + unit(x.sku) + '</td><td>' + esc(coverLabel(x.cover)) + '</td>' +
          (seeCost ? '<td>' + (x.cost === null ? '<span class="muted">' + t('No cost yet', 'ยังไม่มีต้นทุน') + '</span>' : C.money(x.cost)) + '</td><td>' + (x.sunkValue === null ? '<span class="muted">' + t('Unknown until a cost is entered', 'ยังไม่ทราบจนกว่าจะกรอกต้นทุน') + '</span>' : '<strong>' + C.money(x.sunkValue) + '</strong>') + '</td>' : '') + '</tr>'))
        : '<p class="empty">' + t('No SKU has more than ', 'ไม่มี SKU ที่มีสต็อกเกิน ') + C.num(rules().push_days) + t(' days of stock.', ' วัน') + '</p>';
      body += '<p class="note">' + t('Push to sell = more than ', 'ควรเร่งขาย = สต็อกพอใช้เกิน ') + C.num(rules().push_days) + t(' days of cover with stock on hand, largest money tied up first (cost × quantity).', ' วันและยังมีของ เรียงตามมูลค่าที่จม (ต้นทุน × จำนวน) มากก่อน') + '</p>';
    }

    const gaps = incomplete.length ? C.panel(t('Data not complete', 'ข้อมูลยังไม่ครบ') + ' (' + C.num(incomplete.length) + ')',
      '<p class="note">' + t('These SKUs are missing a cost or a stock count, so they are left out where that number is needed. Nothing is guessed.', 'SKU เหล่านี้ยังไม่มีต้นทุนหรือยอดสต็อก จึงไม่ถูกนำไปคำนวณในส่วนที่ต้องใช้ตัวเลขนั้น ระบบไม่เดาตัวเลขให้') + '</p>' +
      '<ul class="tb-gap-list">' + incomplete.slice(0, 12).map((x) => '<li><strong>' + esc(x.sku) + '</strong> ' + esc(productLabel(x.sku)) + ' — <span class="muted">' + esc(x.missing.map((m) => m === 'cost' ? t('no cost', 'ยังไม่มีต้นทุน') : t('no stock count', 'ยังไม่มียอดสต็อก')).join(', ')) + '</span></li>').join('') + '</ul>' +
      (incomplete.length > 12 ? '<p class="note">' + t('and ', 'และอีก ') + C.num(incomplete.length - 12) + t(' more', ' รายการ') + '</p>' : '') +
      ((isManagement() || isSupervisor()) ? '<button type="button" class="button" data-tb="stock-tab" data-tab-id="data">' + t('Go to cost & stock entry', 'ไปกรอกต้นทุน/สต็อก') + ' →</button>' : '')) : '';

    return head + tabBar + C.panel(tabs.find(([id]) => id === ui.stockTab)[1], body) + gaps;
  }

  /* ---------- page: quotations ---------- */

  Object.assign(ui, { quoteOpen: '', draft: null, quoteSearch: '', convertQuote: '' });

  function canEditQuotes() { return isManagement() || isSupervisor(); }
  function visibleQuotes() {
    const all = S().list('quotes');
    return isSales() ? all.filter((q) => q.owner === C.state.identity) : all;
  }
  function quoteLines(quoteId) {
    return S().list('quote_lines', (l) => l.quote_id === quoteId).sort((a, b) => (a.pos || 0) - (b.pos || 0));
  }

  /* A draft carries everything priceQuote needs. A new draft uses today's
     rules; a saved quote is reopened with the rules stored on it, so its
     figures never move if the defaults change in a later version. */
  function newDraft() {
    return { id: '', customer: '', owner: isSales() ? C.state.identity : '', labour_hours: 0, lines: [], rules: null, dismissed: [] };
  }
  function draftFromQuote(q) {
    return {
      id: q.id, customer: q.customer || '', customer_id: q.customer_id || '', owner: q.owner || '', labour_hours: q.labour_hours || 0, status: q.status, dismissed: [...(q.dismissed_suggestions || [])],
      lines: quoteLines(q.id).map((l) => ({ kind: l.kind, sku: l.sku, qty: l.qty, unit_price: l.unit_price_override ?? null, unit_cost: l.unit_cost, market_ref: l.market_ref, name: l.name, unit: l.unit })),
      /* Saved before 1.6.11 = no floor_basis in the snapshot = the old
         cost-plus floor. Never re-priced with the new formula silently. */
      rules: q.rules_used ? { floor_basis: 'cost_plus', ...q.rules_used } : null,
    };
  }
  const isLegacyFormula = (r) => !!r && r.floor_basis === 'cost_plus';
  function legacyBadge() {
    return '<span class="pill warn tb-legacy" title="' + esc(t('Floor = cost × (1 + minimum margin), the formula used before 1.6.11', 'Floor = ต้นทุน × (1 + กำไรขั้นต่ำ) ซึ่งเป็นสูตรก่อนเวอร์ชัน 1.6.11')) + '">' + t('Worked out with the old formula', 'คำนวณด้วยสูตรเดิม') + '</span>';
  }
  function floorLabel(r) {
    const mm = C.pct(r.min_margin);
    return r.floor_basis === 'cost_plus'
      ? t('Floor (cost × (1 + ', 'Floor (ต้นทุน × (1 + ') + mm + ')) · ' + t('old formula', 'สูตรเดิม')
      : t('Floor (cost ÷ (1 − ', 'Floor (ต้นทุน ÷ (1 − ') + mm + t(')): minimum profit ', ')) · กำไรขั้นต่ำ ') + mm + t(' of the selling price', ' ของราคาขาย');
  }
  function draftRules(d) { return d.rules ? SQ().withRules(d.rules) : rules(); }
  function priceDraft(d) {
    return SQ().priceQuote({ lines: d.lines.map((l) => ({ ...l })), labourHours: d.labour_hours, rules: draftRules(d) });
  }
  /* Current cost and market reference for a SKU (used when a line is added). */
  function lineFacts(sku) {
    const e = extraFor(sku) || {};
    return {
      unit_cost: e.unit_cost === null || e.unit_cost === undefined || e.unit_cost === '' ? null : Number(e.unit_cost),
      market_ref: SQ().marketRef(salesRows(), sku, endDate()),
      name: productLabel(sku), unit: productUnit(sku),
    };
  }

  function warnText(l, seeCost) {
    const w = [];
    if (l.missingCost) w.push(t('No cost yet: floor and margin cannot be worked out', 'ยังไม่มีต้นทุน คำนวณ floor และ margin ไม่ได้'));
    if (l.missingPrice) w.push(t('No price: enter a unit price', 'ยังไม่มีราคา กรุณาใส่ราคาต่อหน่วย'));
    if (l.belowFloor) w.push(seeCost ? t('Below floor ', 'ต่ำกว่า floor ') + C.money(l.floor) : t('Below floor', 'ต่ำกว่า floor'));
    if (l.overCeiling) w.push(t('Over ceiling ', 'เกินเพดาน ') + C.money(l.ceiling) + t(' a unit (market ', ' ต่อหน่วย (ราคาตลาด ') + C.money(l.market_ref) + ' × 1.1)');
    if (l.noReference) w.push(t('No reference price', 'ไม่มีราคาอ้างอิง'));
    return w;
  }
  function lineComputed(l, seeCost) {
    const warn = warnText(l, seeCost);
    return {
      total: l.line_price === null ? '—' : C.money(l.line_price),
      margin: !seeCost ? '' : l.margin === null ? '—' : C.pct(l.margin),
      warn: (warn.length ? '<ul class="tb-warn">' + warn.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '<span class="tb-ok">✓ ' + t('OK', 'ผ่าน') + '</span>') + whyCeiling(l),
      tone: l.belowFloor || l.overCeiling ? 'bad' : l.missingCost || l.missingPrice ? 'warn' : '',
    };
  }
  function totalsHtml(p, seeCost) {
    const rowsHtml = [
      [t('Parts and services', 'ค่าสินค้าและบริการ'), p.partsPrice === null ? '—' : C.money(p.partsPrice)],
      [t('Labour', 'ค่าแรง') + ' (' + C.num(p.labourHours, 2) + t(' h × ', ' ชม. × ') + C.money(p.labourRate) + ')', C.money(p.labourPrice) + whyLabour(p, seeCost)],
      [t('Quote total', 'ราคารวม'), p.totalPrice === null ? '—' : '<strong>' + C.money(p.totalPrice) + '</strong>'],
    ];
    if (seeCost) rowsHtml.push(
      [t('Total cost', 'ต้นทุนรวม'), p.totalCost === null ? t('Unknown: a line has no cost', 'ยังไม่ทราบ มีบรรทัดที่ไม่มีต้นทุน') : C.money(p.totalCost)],
      [floorLabel(p.rulesUsed), (p.floor === null ? '—' : C.money(p.floor)) + whyFloor(p, true)],
      [t('Margin', 'Margin'), (p.margin === null ? '—' : C.pct(p.margin)) + whyMargin(p)]);
    const verdict = p.passesFloor === null
      ? '<p class="tb-verdict warn">' + esc(p.missingCost ? t('No cost yet: margin and floor cannot be checked', 'ยังไม่มีต้นทุน คำนวณ margin และ floor ไม่ได้') : t('Add a price to every line', 'ใส่ราคาให้ครบทุกบรรทัด')) + '</p>'
      : p.passesFloor ? '<p class="tb-verdict good">✓ ' + t('Passes the floor', 'ผ่าน floor') + '</p>' : '<p class="tb-verdict bad">✗ ' + t('Below the floor', 'ต่ำกว่า floor') + '</p>';
    const ceilingNote = p.linesOverCeiling ? '<p class="tb-verdict bad">' + C.num(p.linesOverCeiling) + t(' line(s) over the ceiling', ' บรรทัดเกินเพดานราคา') + '</p>' : '';
    const lineFloor = p.linesBelowFloor ? '<p class="tb-verdict bad">' + C.num(p.linesBelowFloor) + t(' line(s) below their floor', ' บรรทัดต่ำกว่า floor ของบรรทัด') + '</p>' : '';
    return '<dl class="tb-totals">' + rowsHtml.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>' + verdict + (seeCost ? '' : whyFloor(p, false)) + lineFloor + ceilingNote;
  }

  /* ---------- "did you forget something?" ---------- */

  /* Groups bought together, from the sales lines: built once per dataset
     (the cache is keyed on the sales array), never on every render. */
  let basketCache = null;
  function basketModel() {
    const sales = salesRows();
    if (!basketCache || basketCache.sales !== sales || basketCache.length !== sales.length) {
      basketCache = { sales, length: sales.length, value: root.Basket.buildPairs(sales, productUnit) };
    }
    return basketCache.value;
  }
  function suggestionsHtml(d) {
    if (!root.Basket || !d.lines.length) return '';
    const list = root.Basket.suggest(basketModel(), d.lines, { dismissed: d.dismissed || [], unitOf: productUnit });
    if (!list.length) return '';
    const g = (x) => C.groupLabel(x);
    return '<section class="tb-suggest" aria-label="' + esc(t('Did you forget something?', 'ลืมอะไรหรือเปล่า?')) + '"><h3>' + t('Did you forget something?', 'ลืมอะไรหรือเปล่า?') + '</h3><ul>' + list.map((x) =>
      '<li><p>' + esc(C.num(x.share * 100, 0) + t('% of bills with ', '% ของบิลที่มี ') + g(x.base) + t(' also have ', ' มี ') + g(x.pair) + t(' (', ' ด้วย (') + C.num(x.bothBills) + '/' + C.num(x.baseBills) + t(' bills)', ' บิล)') +
        (x.ratio !== null ? t(', on average ', ' เฉลี่ย ') + C.num(x.ratio, x.ratio < 10 ? 1 : 0) + ' ' + x.pairUnit + t(' per ', ' ต่อ') + x.baseUnit : '') + ' — ' + t('add ', 'เพิ่ม ') + x.sku + ' ' + productLabel(x.sku) + ' ' + C.num(x.qty) + ' ' + productUnit(x.sku) + '?') + '</p>' +
        '<div class="tb-suggest-actions"><button type="button" class="button" data-tb="sug-add" data-sku="' + esc(x.sku) + '" data-qty="' + x.qty + '">' + t('Add', 'เพิ่ม') + '</button><button type="button" class="button secondary" data-tb="sug-skip" data-group="' + esc(x.pair) + '">' + t('Not needed', 'ไม่ต้อง') + '</button></div></li>').join('') + '</ul></section>';
  }

  /* ---------- price history under each price ---------- */

  /* Worked out per customer and SKU once per dataset (cache keyed on the
     sales lines), so typing a price only redoes the % difference. */
  let historyCache = { rows: null, map: new Map() };
  function lineHistory(ids, sku) {
    const rows = historyRows();
    if (historyCache.rows !== rows) historyCache = { rows, map: new Map() };
    const key = ids.join(',') + '|' + sku;
    if (!historyCache.map.has(key)) historyCache.map.set(key, SQ().priceHistory(rows, { customerIds: ids, sku, endDate: endDate() }));
    return historyCache.map.get(key);
  }
  function historyHtml(d, l) {
    if (l.kind !== 'item' && l.kind !== 'service') return '';
    const ids = d.customer_id ? [d.customer_id] : customerIdsFor(d.customer);
    const h = lineHistory(ids, l.sku);
    const bits = [];
    if (!d.customer.trim()) bits.push('<span class="muted">' + esc(t('Pick the customer to see what they paid before.', 'เลือกลูกค้าเพื่อดูราคาที่เคยขาย')) + '</span>');
    else if (!ids.length) bits.push('<span class="muted">' + esc(t('New customer: no past prices.', 'ลูกค้าใหม่ ยังไม่มีประวัติราคา')) + '</span>');
    else if (!h.customer) bits.push('<span class="muted">' + esc(t('This customer has not bought this SKU before.', 'ลูกค้าคนนี้ยังไม่เคยซื้อ SKU นี้')) + '</span>');
    else {
      bits.push(esc(t('This customer: ', 'ลูกค้าคนนี้: ') + C.num(h.customer.price, 2) + t(' baht on ', ' บ. เมื่อ ') + nowLabel(h.customer.date) + t(' (bought ', ' (ซื้อมาแล้ว ') + C.num(h.customer.times) + t(' times)', ' ครั้ง)')));
      if (l.unit_price !== null && h.customer.price > 0) {
        const diff = (l.unit_price - h.customer.price) / h.customer.price;
        if (Math.abs(diff) > 0.05) bits.push('<span class="tb-hist-diff">' + esc(t('Differs from what this customer paid ', 'ต่างจากที่เคยให้ลูกค้านี้ ') + (diff > 0 ? '+' : '') + C.num(diff * 100, 0) + '%') + '</span>');
      }
    }
    if (h.market) bits.push(esc(t('All customers, 90 days: mostly ', 'ลูกค้าทั้งหมด 90 วัน: ส่วนใหญ่ ') + C.num(h.market.p25, 2) + '–' + C.num(h.market.p75, 2) + t(' baht', ' บ.')));
    return bits.map((b) => '<small>' + b + '</small>').join('');
  }

  /* ---------- cost rises on open quotations ---------- */

  /* A saved, not-yet-ordered quotation checked against today's costs. The
     snapshot on the quotation is never overwritten. */
  function quoteCostCheck(q) {
    if (!q || q.status === 'accepted') return null;
    const lines = quoteLines(q.id);
    const r = q.rules_used ? SQ().withRules({ floor_basis: 'cost_plus', ...q.rules_used }) : rules();
    return SQ().costRiseCheck({ lines, labourHours: q.labour_hours || 0, rules: r, currentCost: (sku) => { const e = extraFor(sku); return e ? e.unit_cost : null; } });
  }
  function costRiseQuotes() {
    return visibleQuotes().map((q) => ({ q, c: quoteCostCheck(q) })).filter((x) => x.c && x.c.flagged);
  }
  function costRiseBadge() {
    return '<span class="pill bad">' + esc(t('Cost went up: now below the floor', 'ต้นทุนขึ้น — ใบนี้ต่ำกว่า floor แล้ว')) + '</span>';
  }
  function costComparePanel(q) {
    const c = quoteCostCheck(q);
    if (!c || !c.rose.length) return '';
    const seeCost = canSeeCost(), m = (n) => (seeCost ? (n === null ? '—' : C.money(n)) : t('(hidden)', '(ซ่อน)'));
    const verdict = (p) => (p.passesFloor === null ? '—' : p.passesFloor ? '✓ ' + t('passes', 'ผ่าน') : '✗ ' + t('below the floor', 'ต่ำกว่า floor'));
    const rows = [[t('Total cost', 'ต้นทุนรวม'), m(c.before.totalCost), m(c.now.totalCost)], ['Floor', m(c.before.floor), m(c.now.floor)]]
      .concat(seeCost ? [[t('Margin', 'Margin'), c.before.margin === null ? '—' : C.pct(c.before.margin), c.now.margin === null ? '—' : C.pct(c.now.margin)]] : [], [[t('Quoted price', 'ราคาที่เสนอ'), C.money(c.before.totalPrice), C.money(c.now.totalPrice)], [t('Result', 'ผล'), verdict(c.before), verdict(c.now)]]);
    return '<section class="tb-cost-rise' + (c.flagged ? ' bad' : '') + '"><h3>' + (c.flagged ? costRiseBadge() : esc(t('Costs went up since this quotation', 'ต้นทุนขึ้นหลังออกใบนี้'))) + '</h3>' +
      '<table class="tb-compare"><thead><tr><th></th><th>' + t('When quoted', 'ตอนทำใบ') + '</th><th>' + t('Costs today', 'ต้นทุนวันนี้') + '</th></tr></thead><tbody>' + rows.map((r) => '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>').join('') + '</tbody></table>' +
      (seeCost ? '<p class="note">' + esc(c.rose.map((x) => x.sku + ' ' + C.money(x.was) + ' → ' + C.money(x.now)).join(' · ')) + '</p>' : '') +
      '<p class="note">' + t('The quotation itself keeps the prices and costs saved on it.', 'ตัวใบยังเก็บราคาและต้นทุน ณ วันที่ทำใบไว้ตามเดิม') + '</p></section>';
  }

  function quoteEditor(d, readOnly) {
    const seeCost = canSeeCost(), p = priceDraft(d);
    const names = customerNames();
    const skus = soldSkus();
    const lineRows = p.lines.map((l, i) => {
      const c = lineComputed(l, seeCost);
      return '<tr class="tb-qline' + (c.tone ? ' tb-qline-' + c.tone : '') + '"><td class="tb-sku"><strong>' + esc(l.sku) + '</strong><small>' + esc(d.lines[i].name || productLabel(l.sku)) + '</small>' + (l.kind === 'service' ? '<small class="pill">' + t('Service', 'ค่าบริการ') + '</small>' : '') + '</td>' +
        '<td data-label="' + esc(t('Qty', 'จำนวน')) + '"><input class="tb-input" data-tb-q="qty" data-i="' + i + '" type="number" min="0" step="any" inputmode="decimal" value="' + esc(l.qty) + '"' + (readOnly ? ' disabled' : '') + ' aria-label="' + esc(t('Quantity', 'จำนวน') + ' ' + l.sku) + '"><small class="muted">' + esc(d.lines[i].unit || productUnit(l.sku)) + '</small></td>' +
        '<td class="tb-qprice" data-label="' + esc(t('Unit price', 'ราคา/หน่วย')) + '"><input class="tb-input" data-tb-q="unit_price" data-i="' + i + '" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(d.lines[i].unit_price ?? '') + '" placeholder="' + esc(l.suggested_price === null ? '' : C.round2(l.suggested_price)) + '"' + (readOnly ? ' disabled' : '') + ' aria-label="' + esc(t('Unit price', 'ราคาต่อหน่วย') + ' ' + l.sku) + '">' +
        (l.suggested_price !== null && seeCost ? '<small class="muted">' + esc(t('Suggested ', 'ราคาแนะนำ ') + C.money(l.suggested_price) + ' (' + t('cost ', 'ต้นทุน ') + C.money(l.unit_cost) + ' × ' + C.num(l.markup, 2) + ')') + '</small>' : '') + '<div class="tb-hist" id="tb-ql-hist-' + i + '">' + historyHtml(d, l) + '</div></td>' +
        (seeCost ? '<td data-label="' + esc(t('Unit cost', 'ต้นทุน/หน่วย')) + '">' + (l.unit_cost === null ? '<span class="muted">' + t('No cost', 'ยังไม่มีต้นทุน') + '</span>' : C.money(l.unit_cost)) + '</td>' : '') +
        '<td data-label="' + esc(t('Line total', 'รวมบรรทัด')) + '" id="tb-ql-total-' + i + '">' + c.total + '</td>' + (seeCost ? '<td data-label="' + esc(t('Margin', 'Margin')) + '" id="tb-ql-margin-' + i + '">' + c.margin + '</td>' : '') +
        '<td class="tb-qcheck" data-label="' + esc(t('Checks', 'ตรวจสอบ')) + '" id="tb-ql-warn-' + i + '">' + c.warn + '</td>' +
        (readOnly ? '' : '<td><button type="button" class="button secondary tb-icon" data-tb="q-remove" data-i="' + i + '" aria-label="' + esc(t('Remove line ', 'ลบบรรทัด ') + l.sku) + '">✕</button></td>') + '</tr>';
    });
    const headers = [t('Product', 'สินค้า'), t('Qty', 'จำนวน'), t('Unit price', 'ราคา/หน่วย')].concat(seeCost ? [t('Unit cost', 'ต้นทุน/หน่วย')] : [], [t('Line total', 'รวมบรรทัด')], seeCost ? [t('Margin', 'Margin')] : [], [t('Checks', 'ตรวจสอบ')], readOnly ? [] : ['']);
    const addRow = readOnly ? '' : '<div class="tb-qadd"><label>' + t('Add SKU or service (77/88/99)', 'เพิ่มสินค้าหรือค่าบริการ (77/88/99)') + '<input id="tb-q-sku" list="tb-q-skus" autocomplete="off" placeholder="' + esc(t('Type code or name', 'พิมพ์รหัสหรือชื่อ')) + '"></label><datalist id="tb-q-skus">' + skus.map((x) => '<option value="' + esc(x.sku) + '">' + esc(productLabel(x.sku)) + '</option>').join('') + '</datalist>' +
      '<label>' + t('Qty', 'จำนวน') + '<input id="tb-q-qty" type="number" min="0" step="any" inputmode="decimal" value="1"></label><button type="button" class="button" data-tb="q-add">+ ' + t('Add line', 'เพิ่มบรรทัด') + '</button></div>';
    const header = '<div class="tb-form tb-qhead"><label>' + t('Customer', 'ลูกค้า') + ' *<input data-tb-q="customer" list="tb-customers-q" value="' + esc(d.customer) + '"' + (readOnly ? ' disabled' : '') + ' autocomplete="off"></label><datalist id="tb-customers-q">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<label>' + t('Salesperson', 'พนักงานขาย') + '<select data-tb-q="owner"' + (readOnly || isSales() ? ' disabled' : '') + '>' + ownerOptions(d.owner) + '</select></label>' +
      '<label>' + t('Labour hours', 'ชั่วโมงแรงงาน') + '<input data-tb-q="labour_hours" type="number" min="0" step="0.25" inputmode="decimal" value="' + esc(d.labour_hours) + '"' + (readOnly ? ' disabled' : '') + '></label></div>';
    const ruleNote = '<p class="note">' + (d.rules ? t('Figures use the rules saved on this quote.', 'ตัวเลขใช้กฎที่บันทึกไว้กับใบนี้') : t('Figures use the current rules; they are stored on the quote when you save it.', 'ตัวเลขใช้กฎปัจจุบัน และจะถูกเก็บไว้กับใบเมื่อบันทึก')) + ' ' +
      (isLegacyFormula(d.rules) ? legacyBadge() + ' ' : '') + t('Minimum profit ', 'กำไรขั้นต่ำ ') + C.pct(draftRules(d).min_margin) + t(' of the selling price', ' ของราคาขาย') + ' · ' + t('ceiling = market price × 1.1', 'เพดาน = ราคาตลาด × 1.1') + '</p>';
    return header + addRow + (readOnly ? '' : suggestionsHtml(d)) +
      '<div class="table-wrap tb-grid-wrap"><table class="tb-grid tb-qtable"><thead><tr>' + headers.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
      (lineRows.length ? lineRows.join('') : '<tr><td colspan="' + headers.length + '" class="empty">' + t('No lines yet. Add a SKU above.', 'ยังไม่มีบรรทัด เพิ่ม SKU ด้านบน') + '</td></tr>') + '</tbody></table></div>' +
      '<div id="tb-quote-totals" class="tb-quote-totals">' + totalsHtml(p, seeCost) + '</div>' + ruleNote;
  }

  function quoteExportMenu(q) {
    return '<details class="export-menu tb-no-print"><summary><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 19h14"/></svg>' + t('Export', 'ส่งออก') + '</summary><div class="export-popover"><div class="export-choices">' +
      (q ? '<button type="button" class="export-choice" data-tb="q-csv" data-id="' + esc(q.id) + '"><strong>CSV · ' + esc(q.id) + '</strong><span>' + t('This quotation, line by line', 'ใบนี้ แยกรายบรรทัด') + '</span></button>' : '') +
      '<button type="button" class="export-choice" data-tb="q-csv-all"><strong>CSV · ' + t('All quotations', 'ใบเสนอราคาทั้งหมด') + '</strong><span>' + t('One row per quotation', 'หนึ่งแถวต่อหนึ่งใบ') + '</span></button>' +
      (q ? '<button type="button" class="export-choice" data-tb="q-print"><strong>' + t('Print A4', 'พิมพ์ A4') + '</strong><span>' + t('Or save as PDF from the print dialog', 'หรือบันทึกเป็น PDF จากหน้าต่างพิมพ์') + '</span></button>' : '') +
      '</div></div></details>';
  }

  function quotesView() {
    const head = C.heading(t('Quotations', 'ใบเสนอราคา'), ui.quoteOpen ? (ui.quoteOpen === 'new' ? t('New quotation', 'ใบเสนอราคาใหม่') : ui.quoteOpen) : t('Price with cost, floor and ceiling', 'ตั้งราคาพร้อมต้นทุน floor และเพดาน'),
      isSales() ? t('Your own quotations.', 'ใบเสนอราคาของคุณเอง') : t('Totals, cost and margin update as you type. Saved quotations keep the prices, costs and rules used on the day.', 'ยอดรวม ต้นทุน และ margin อัปเดตทันทีที่พิมพ์ ใบที่บันทึกแล้วเก็บราคา ต้นทุน และกฎ ณ วันที่ออกใบ'));
    if (ui.quoteOpen) {
      const saved = ui.quoteOpen !== 'new' ? S().get('quotes', ui.quoteOpen) : null;
      if (ui.quoteOpen !== 'new' && !saved) { ui.quoteOpen = ''; ui.draft = null; return quotesView(); }
      if (saved && isSales() && saved.owner !== C.state.identity) { ui.quoteOpen = ''; return quotesView(); }
      if (!ui.draft) ui.draft = saved ? draftFromQuote(saved) : newDraft();
      const readOnly = !canEditQuotes() || (saved && saved.status === 'accepted');
      const actions = '<div class="tb-toolbar tb-no-print"><button type="button" class="button secondary" data-tb="q-close">← ' + t('All quotations', 'ใบเสนอราคาทั้งหมด') + '</button>' +
        (readOnly ? '' : '<button type="button" class="button" data-tb="q-save">' + t('Save quotation', 'บันทึกใบเสนอราคา') + '</button>') +
        (saved && saved.status !== 'accepted' && canEditQuotes() ? '<button type="button" class="button tb-accept" data-tb="q-accept" data-id="' + esc(saved.id) + '">' + t('Customer agreed → create order', 'ลูกค้าตกลง → สร้างออเดอร์') + '</button>' : '') +
        (saved && saved.order_id ? '<span class="pill good">' + t('Order ', 'ออเดอร์ ') + esc(saved.order_id) + '</span>' : '') +
        quoteExportMenu(saved) + '</div>';
      const convert = ui.convertQuote && saved && ui.convertQuote === saved.id ? C.panel(t('Create the order', 'สร้างออเดอร์'), '<form class="tb-form" data-tb-form="quote-to-order" data-id="' + esc(saved.id) + '">' +
        '<label>' + t('Delivery date', 'วันนัดส่ง') + ' *<input name="delivery_date" type="date" required value="' + esc(todayIso()) + '"></label>' +
        '<label>' + t('Delivery', 'วิธีส่ง') + ' *<select name="delivery_method" required>' + options(DELIVERY_LABELS, 'shop_truck') + '</select></label>' +
        '<div class="tb-form-actions"><button class="button" type="submit">' + t('Create order', 'สร้างออเดอร์') + '</button><button class="button secondary" type="button" data-tb="q-accept-cancel">' + t('Cancel', 'ยกเลิก') + '</button></div></form>') : '';
      const printHead = '<div class="tb-print-only"><h2>' + t('Quotation', 'ใบเสนอราคา') + ' ' + esc(saved ? saved.id : '') + '</h2><p>' + esc(t('Customer: ', 'ลูกค้า: ') + (ui.draft.customer || '—') + ' · ' + t('Date: ', 'วันที่: ') + nowLabel(saved ? saved.created_at : new Date().toISOString())) + '</p></div>';
      return head + actions + convert + (saved ? costComparePanel(saved) : '') + '<section class="panel tb-quote tb-print-area">' + printHead + quoteEditor(ui.draft, readOnly) + '</section>';
    }
    const list = visibleQuotes().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const q = ui.quoteSearch.trim().toLowerCase();
    const shown = q ? list.filter((x) => String(x.id).toLowerCase().includes(q) || String(x.customer || '').toLowerCase().includes(q)) : list;
    const toolbar = '<div class="tb-toolbar">' + (canEditQuotes() ? '<button type="button" class="button" data-tb="q-new">+ ' + t('New quotation', 'สร้างใบเสนอราคา') + '</button>' : '') + (list.length ? quoteExportMenu(null) : '') + (isSales() ? '' : '<button type="button" class="button secondary" data-tb="open-rule" data-card="markup">' + t('Pricing rules', 'กฎราคา') + '</button>') + '</div>' +
      (list.length ? '<label class="tb-search">' + t('Search customer or QT number', 'ค้นหาชื่อลูกค้าหรือเลข QT') + '<input id="tb-quote-search" type="search" value="' + esc(ui.quoteSearch) + '" autocomplete="off"></label>' : '');
    if (!list.length) return head + toolbar + needsData(isSales() ? t('You have no quotations yet.', 'ยังไม่มีใบเสนอราคาของคุณ') : t('No quotations yet.', 'ยังไม่มีใบเสนอราคา'));
    const seeCost = canSeeCost();
    const risen = new Set(costRiseQuotes().map((x) => x.q.id));
    const statusLabel = (x) => (risen.has(x.id) ? costRiseBadge() + ' ' : '') + (x.rules_used && !x.rules_used.floor_basis ? legacyBadge() + ' ' : '') + (x.status === 'accepted' ? '<span class="pill good">' + t('Accepted', 'ลูกค้าตกลง') + (x.order_id ? ' · ' + esc(x.order_id) : '') + '</span>' : '<span class="pill">' + t('Sent', 'เสนอแล้ว') + '</span>');
    const rows = shown.map((x) => {
      const s = x.totals || {};
      const floorCell = s.passesFloor === null || s.passesFloor === undefined ? '<span class="pill warn">' + t('No cost', 'ไม่มีต้นทุน') + '</span>' : s.passesFloor ? '<span class="pill good">✓ ' + t('Passes', 'ผ่าน') + '</span>' : '<span class="pill bad">✗ ' + t('Below floor', 'ต่ำกว่า floor') + '</span>';
      return '<tr><td><button type="button" class="row-action" data-tb="q-open" data-id="' + esc(x.id) + '">' + esc(x.id) + '</button><small>' + esc(nowLabel(x.created_at)) + '</small></td><td>' + esc(x.customer || '—') + '<small>' + esc(x.owner ? personName(x.owner) : '') + '</small></td><td>' + (s.totalPrice === null || s.totalPrice === undefined ? '—' : C.money(s.totalPrice)) + '</td>' +
        (seeCost ? '<td>' + (s.margin === null || s.margin === undefined ? '—' : C.pct(s.margin)) + '</td>' : '') + '<td>' + floorCell + (s.linesOverCeiling ? ' <span class="pill bad">' + C.num(s.linesOverCeiling) + t(' over ceiling', ' เกินเพดาน') + '</span>' : '') + '</td><td>' + statusLabel(x) + '</td></tr>';
    });
    return head + toolbar + C.panel(t('Quotation history', 'ใบเสนอราคาย้อนหลัง'), C.table([t('Quotation', 'เลขที่'), t('Customer', 'ลูกค้า'), t('Total', 'ราคารวม')].concat(seeCost ? [t('Margin', 'Margin')] : [], [t('Floor / ceiling', 'Floor / เพดาน'), t('Status', 'สถานะ')]), rows));
  }

  /* Live update while typing: recompute, then rewrite only the computed cells
     and the totals, so the field being typed in keeps focus. */
  function quoteLive() {
    const d = ui.draft;
    if (!d) return;
    const seeCost = canSeeCost(), p = priceDraft(d);
    p.lines.forEach((l, i) => {
      const c = lineComputed(l, seeCost);
      const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
      set('tb-ql-total-' + i, c.total); set('tb-ql-margin-' + i, c.margin); set('tb-ql-warn-' + i, c.warn); set('tb-ql-hist-' + i, historyHtml(d, l));
      const row = document.getElementById('tb-ql-total-' + i)?.closest('tr');
      if (row) { row.classList.toggle('tb-qline-bad', c.tone === 'bad'); row.classList.toggle('tb-qline-warn', c.tone === 'warn'); }
    });
    const box = document.getElementById('tb-quote-totals');
    if (box) box.innerHTML = totalsHtml(p, seeCost);
  }

  function saveQuote() {
    const d = ui.draft;
    if (!d || !canEditQuotes()) return;
    if (!d.customer.trim()) return C.toast(t('Enter the customer.', 'ใส่ชื่อลูกค้า'));
    if (!d.lines.length) return C.toast(t('Add at least one line.', 'เพิ่มอย่างน้อย 1 บรรทัด'));
    const r = draftRules(d), p = priceDraft(d);
    const existing = d.id ? S().get('quotes', d.id) : null;
    const quote = S().save('quotes', {
      ...(existing || {}), id: d.id || undefined, customer: d.customer.trim(), customer_id: d.customer_id || customerIdsFor(d.customer)[0] || '', owner: d.owner || '', status: existing?.status || 'sent', labour_hours: d.labour_hours, dismissed_suggestions: [...(d.dismissed || [])],
      rules_used: { ...p.rulesUsed, markup_by_group: { ...r.markup_by_group } },
      totals: { partsPrice: p.partsPrice, labourPrice: p.labourPrice, labourRate: p.labourRate, totalPrice: p.totalPrice, totalCost: p.totalCost, floor: p.floor, margin: p.margin, passesFloor: p.passesFloor, linesBelowFloor: p.linesBelowFloor, linesOverCeiling: p.linesOverCeiling },
    });
    for (const old of quoteLines(quote.id)) S().remove('quote_lines', old.id);
    p.lines.forEach((l, i) => S().save('quote_lines', {
      id: quote.id + '-L' + (i + 1), quote_id: quote.id, pos: i + 1, kind: l.kind, sku: l.sku, name: d.lines[i].name || productLabel(l.sku), unit: d.lines[i].unit || productUnit(l.sku),
      qty: l.qty, unit_price: l.unit_price, unit_price_override: d.lines[i].unit_price ?? null, unit_cost: l.unit_cost, market_ref: l.market_ref, markup: l.markup,
      line_price: l.line_price, line_cost: l.line_cost, floor: l.floor, ceiling: l.ceiling, below_floor: l.belowFloor, over_ceiling: l.overCeiling,
    }));
    if (!existing) S().addStatusEvent({ entity_type: 'quote', entity_id: quote.id, from: null, to: 'sent', by: actor() });
    ui.quoteOpen = quote.id; ui.draft = draftFromQuote(S().get('quotes', quote.id));
    C.toast(t('Quotation saved: ', 'บันทึกใบเสนอราคาแล้ว: ') + quote.id);
    C.render();
  }

  function quoteToOrder(quoteId, v) {
    const q = S().get('quotes', quoteId);
    if (!q || !canEditQuotes() || q.status === 'accepted') return;
    if (!v.delivery_date || !v.delivery_method) return C.toast(t('Delivery date and method are needed.', 'ต้องมีวันนัดส่งและวิธีส่ง'));
    const o = S().save('orders', { customer: q.customer, owner: q.owner || '', delivery_date: v.delivery_date, delivery_method: v.delivery_method, status: 'received', payment: 'unpaid', total: q.totals?.totalPrice === null || q.totals?.totalPrice === undefined ? null : Math.round(q.totals.totalPrice * 100) / 100, quote_id: q.id });
    S().addStatusEvent({ entity_type: 'order', entity_id: o.id, from: null, to: 'received', by: actor(), note: t('From quotation ', 'จากใบเสนอราคา ') + q.id });
    S().save('quotes', { ...q, status: 'accepted', order_id: o.id });
    S().addStatusEvent({ entity_type: 'quote', entity_id: q.id, from: q.status, to: 'accepted', by: actor(), note: o.id });
    ui.convertQuote = ''; ui.draft = null;
    C.toast(t('Order created: ', 'สร้างออเดอร์แล้ว: ') + o.id);
    C.render();
  }

  /* Stored times are UTC; a date for people is the local calendar day. */
  function localDay(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA'); }
  const r2 = (n) => (n === null || n === undefined || n === '' ? n : Math.round(Number(n) * 100) / 100);
  function csvCell(v) { const s = String(v ?? ''); return '"' + (/^[=+@\-\t\r]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'; }
  /* CSV in the language on screen, laid out like the quotation itself:
     who and when, one row per line with a plain "check" column, then the
     totals. Money is rounded to satang. Costs only when the viewer may see them. */
  const statusText = (q) => (q.status === 'accepted' ? t('Customer agreed', 'ลูกค้าตกลง') : t('Sent', 'เสนอแล้ว'));
  const floorText = (v) => (v === null || v === undefined ? t('No cost yet', 'ยังไม่มีต้นทุน') : v ? t('Passes the floor', 'ผ่าน floor') : t('Below the floor', 'ต่ำกว่า floor'));
  const pctText = (v) => (v === null || v === undefined ? '' : (Math.round(v * 1000) / 10) + '%');
  function lineCheck(l) {
    const out = [];
    if (l.unit_cost === null || l.unit_cost === undefined) out.push(t('No cost', 'ไม่มีต้นทุน'));
    if (l.below_floor) out.push(t('Below the floor', 'ต่ำกว่า floor'));
    if (l.over_ceiling) out.push(t('Over the ceiling', 'เกินเพดานราคา'));
    return out.length ? out.join(' / ') : t('OK', 'ผ่าน');
  }
  function quoteCsv(ids) {
    const seeCost = canSeeCost(), rows = [];
    for (const id of ids) {
      const q = S().get('quotes', id);
      if (!q) continue;
      const tot = q.totals || {};
      rows.push([t('Quotation', 'ใบเสนอราคา'), q.id], [t('Date', 'วันที่'), localDay(q.created_at)], [t('Customer', 'ลูกค้า'), q.customer], [t('Salesperson', 'พนักงานขาย'), q.owner ? personName(q.owner) : '—'], [t('Status', 'สถานะ'), statusText(q)], []);
      rows.push([t('No.', 'ลำดับ'), t('SKU', 'รหัสสินค้า'), t('Item', 'รายการ'), t('Qty', 'จำนวน'), t('Unit', 'หน่วย'), t('Unit price (THB)', 'ราคา/หน่วย (บาท)'), t('Amount (THB)', 'รวม (บาท)')]
        .concat(seeCost ? [t('Unit cost (THB)', 'ต้นทุน/หน่วย (บาท)'), t('Cost (THB)', 'ต้นทุนรวม (บาท)')] : [], [t('Check', 'ตรวจสอบ')]));
      for (const l of quoteLines(id)) rows.push([l.pos, l.sku, l.name || productLabel(l.sku), l.qty, l.unit || productUnit(l.sku), r2(l.unit_price), r2(l.line_price)].concat(seeCost ? [r2(l.unit_cost), r2(l.line_cost)] : [], [lineCheck(l)]));
      if (q.labour_hours) rows.push(['', '', t('Labour', 'ค่าแรง'), q.labour_hours, t('hours', 'ชั่วโมง'), r2(tot.labourRate), r2(tot.labourPrice)].concat(seeCost ? ['', ''] : [], ['']));
      rows.push([], [t('Total price (THB)', 'ราคารวม (บาท)'), r2(tot.totalPrice)]);
      if (seeCost) rows.push([t('Total cost (THB)', 'ต้นทุนรวม (บาท)'), r2(tot.totalCost)], [t('Floor (THB)', 'Floor (บาท)'), r2(tot.floor)], [t('Margin', 'Margin'), pctText(tot.margin)]);
      rows.push([t('Result', 'ผลตรวจ'), floorText(tot.passesFloor) + (tot.linesOverCeiling ? ' · ' + tot.linesOverCeiling + t(' line(s) over the ceiling', ' บรรทัดเกินเพดาน') : '')]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function quoteSummaryCsv() {
    const seeCost = canSeeCost();
    const rows = [[t('Quotation', 'เลขที่'), t('Date', 'วันที่'), t('Customer', 'ลูกค้า'), t('Salesperson', 'พนักงานขาย'), t('Status', 'สถานะ'), t('Total (THB)', 'ราคารวม (บาท)')]
      .concat(seeCost ? [t('Cost (THB)', 'ต้นทุนรวม (บาท)'), t('Floor (THB)', 'Floor (บาท)'), t('Margin', 'Margin')] : [], [t('Floor check', 'ผลตรวจ floor'), t('Lines over ceiling', 'บรรทัดเกินเพดาน'), t('Order', 'ออเดอร์')])];
    for (const q of visibleQuotes().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) {
      const x = q.totals || {};
      rows.push([q.id, localDay(q.created_at), q.customer, q.owner ? personName(q.owner) : '', statusText(q), r2(x.totalPrice)]
        .concat(seeCost ? [r2(x.totalCost), r2(x.floor), pctText(x.margin)] : [], [floorText(x.passesFloor), x.linesOverCeiling || 0, q.order_id || '']));
    }
    return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  /* ---------- page: today ---------- */

  Object.assign(ui, { todayOpen: '' });

  function todayItems() {
    const today = todayIso(), orders = visibleOrders();
    const overduePay = orders.filter((o) => o.payment !== 'paid' && o.payment_due && o.payment_due < today)
      .sort((a, b) => a.payment_due.localeCompare(b.payment_due));
    const shipToday = orders.filter((o) => o.status !== 'delivered' && o.delivery_date && o.delivery_date <= today)
      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date));
    const staff = isManagement() || isSupervisor();
    const latePos = staff ? S().list('purchase_orders').filter((p) => SQ().poLate(p, today, poLead(p))).sort((a, b) => String(a.ordered_at).localeCompare(String(b.ordered_at))) : [];
    const toOrder = staff ? stockRows().filter((x) => x.orderToday).sort((a, b) => (a.cover ?? Infinity) - (b.cover ?? Infinity)) : [];
    const costRise = costRiseQuotes();
    return { today, overduePay, shipToday, latePos, toOrder, staff, costRise };
  }

  function todayView() {
    const d = todayItems();
    const head = C.heading(nowLabel(new Date().toISOString()), t('What needs doing today', 'วันนี้ต้องทำอะไร'),
      isSales() ? t('Your own orders only.', 'เฉพาะออเดอร์ของคุณ') : t('Tap a card to see the list.', 'แตะการ์ดเพื่อดูรายการ'));
    const cards = [
      ['pay', t('Payment overdue', 'ค้างจ่ายเกินกำหนด'), d.overduePay.length, 'red', t('orders', 'ออเดอร์')],
      ['ship', t('To deliver today', 'ต้องส่งวันนี้'), d.shipToday.length, d.shipToday.some((o) => o.delivery_date < d.today) ? 'red' : 'orange', t('orders (incl. overdue)', 'ออเดอร์ (รวมที่เลยนัด)')],
    ];
    if (d.staff) cards.push(
      ['late', t('Incoming stock late', 'ของสั่งเข้าที่มาช้า'), d.latePos.length, 'red', t('purchase orders', 'ใบสั่งซื้อ')],
      ['order', t('Order today', 'ของที่ต้องสั่งวันนี้'), d.toOrder.length, 'orange', t('SKUs', 'SKU')]);
    cards.push(['cost', t('Quotations losing money: costs went up', 'ใบเสนอราคาที่ขาดทุนเพราะต้นทุนขึ้น'), d.costRise.length, 'red', t('quotations', 'ใบ')]);
    const grid = '<div class="tb-today-grid">' + cards.map(([key, label, n, tone, unitWord]) =>
      '<button type="button" class="tb-today-card' + (n ? ' tb-tone-' + tone : ' tb-tone-calm') + '" data-tb="today-open" data-key="' + key + '" aria-expanded="' + (ui.todayOpen === key) + '">' +
      '<span class="tb-today-label">' + esc(label) + '</span><strong>' + C.num(n) + '</strong><small>' + esc(n ? unitWord : t('Nothing to do', 'ไม่มีรายการ')) + '</small></button>').join('') + '</div>';

    let list = '';
    const open = (kind, id) => '<button type="button" class="row-action" data-tb="open-card" data-kind="' + kind + '" data-id="' + esc(id) + '">' + esc(id) + ' →</button>';
    if (ui.todayOpen === 'pay') list = listPanel(t('Payment overdue', 'ค้างจ่ายเกินกำหนด'), d.overduePay.map((o) => [open('order', o.id), esc(o.customer || '—'), esc(t('due ', 'กำหนด ') + nowLabel(o.payment_due) + ' · ' + t('late ', 'เลย ') + daysLabel(SQ().daysBetween(o.payment_due, d.today))), esc(SQ().balanceDue(o) === null ? t('Balance unknown (no total)', 'ไม่ทราบยอดค้าง (ยังไม่ใส่ยอดรวม)') : t('Balance ', 'ค้าง ') + C.money(SQ().balanceDue(o)))]));
    if (ui.todayOpen === 'ship') list = listPanel(t('To deliver today', 'ต้องส่งวันนี้'), d.shipToday.map((o) => [open('order', o.id), esc(o.customer || '—'), esc(lbl(ORDER_STEP_LABELS, o.status) + ' · ' + lbl(DELIVERY_LABELS, o.delivery_method)), o.delivery_date < d.today ? '<span class="pill bad">' + esc(t('Overdue ', 'เลยนัด ') + daysLabel(SQ().daysBetween(o.delivery_date, d.today))) + '</span>' : '<span class="pill warn">' + t('Today', 'วันนี้') + '</span>']));
    if (ui.todayOpen === 'late') list = listPanel(t('Incoming stock late', 'ของสั่งเข้าที่มาช้า'), d.latePos.map((p) => [open('po', p.id), esc(p.sku + ' · ' + productLabel(p.sku)), esc(lbl(PO_STEP_LABELS, p.status)), esc(t('expected ', 'ควรถึง ') + nowLabel(poExpected(p)))]));
    if (ui.todayOpen === 'cost') list = listPanel(t('Quotations losing money: costs went up', 'ใบเสนอราคาที่ขาดทุนเพราะต้นทุนขึ้น'), d.costRise.map(({ q, c }) => ['<button type="button" class="row-action" data-tb="q-open-today" data-id="' + esc(q.id) + '">' + esc(q.id) + ' →</button>', esc(q.customer || '—'), esc(t('quoted ', 'เสนอ ') + C.money(c.now.totalPrice)), canSeeCost() ? esc(t('floor now ', 'floor วันนี้ ') + C.money(c.now.floor)) : '<span class="pill bad">' + t('Below the floor', 'ต่ำกว่า floor') + '</span>']));
    if (ui.todayOpen === 'order') list = listPanel(t('Order today', 'ของที่ต้องสั่งวันนี้'), d.toOrder.map((x) => ['<strong>' + esc(x.sku) + '</strong>', esc(productLabel(x.sku)), esc(t('lasts ', 'เหลือใช้ ') + coverLabel(x.cover)), esc(t('order ', 'สั่ง ') + C.num(x.orderQty, 2) + ' ' + productUnit(x.sku))]),
      '<button type="button" class="button" data-tb="goto-stock-order">' + t('Open Stock → Order today', 'ไปหน้าสต็อก → ต้องสั่งวันนี้') + ' →</button>');
    return head + grid + list;
  }
  function listPanel(title, rows, footer) {
    return C.panel(title, rows.length ? '<ul class="tb-today-list">' + rows.map((cells) => '<li>' + cells.map((c) => '<span>' + c + '</span>').join('') + '</li>').join('') + '</ul>' + (footer || '') : '<p class="empty">' + t('Nothing here today.', 'วันนี้ไม่มีรายการ') + '</p>');
  }

  /* ---------- page: rules (stock page tab) ---------- */

  /* Every value is one card: plain name + technical name, what it does and
     what happens if it is set too high or low, a worked example that changes
     as you type, the recommended range, and a reset for that card.
     Values are kept as stored (fractions for percentages). */
  Object.assign(ui, { rulesDraft: null, rulesReview: false, ruleFocus: '' });

  const RULE_CARDS = [
    { id: 'markup', title: ['Selling-price multiplier', 'ตัวคูณราคาขาย'], tech: 'markup', fields: [],
      explain: ['Cost × markup = suggested selling price, set per product group by how fast it sells. Too low and the price barely covers cost; too high and customers go elsewhere.', 'ต้นทุน × markup = ราคาขายที่แนะนำ ตั้งแยกตามกลุ่มสินค้าตามความเร็วการขาย ตั้งต่ำไปราคาแทบไม่พอต้นทุน ตั้งสูงไปลูกค้าอาจไปซื้อที่อื่น'] },
    { id: 'min_margin', title: ['Lowest acceptable profit', 'กำไรขั้นต่ำที่ยอมรับได้'], tech: 'min margin', fields: [{ key: 'min_margin', kind: 'min_margin', pct: true, step: '0.5' }],
      explain: ['A quotation whose profit is below this share of the selling price is flagged "below the floor". Too low lets thin deals through; too high flags most quotations.', 'ใบเสนอราคาที่กำไรต่ำกว่าสัดส่วนนี้ของราคาขายจะขึ้นว่า "ต่ำกว่า floor" ตั้งต่ำไปดีลกำไรบางจะหลุดผ่าน ตั้งสูงไปเกือบทุกใบจะไม่ผ่าน'] },
    { id: 'tech_rate', title: ['Technician pay per hour', 'ค่าจ้างช่างต่อชั่วโมง'], tech: 'technician rate', fields: [{ key: 'tech_rate', kind: 'tech_rate', step: '1', unit: 'baht' }],
      explain: ['What one technician hour costs the company in pay. It is part of the labour cost and the labour price.', 'ค่าจ้างช่าง 1 ชั่วโมงที่บริษัทจ่ายจริง ใช้คิดทั้งต้นทุนค่าแรงและราคาค่าแรงที่คิดลูกค้า'] },
    { id: 'overhead_rate', title: ['Running cost per hour', 'ค่าใช้จ่ายแฝงต่อชั่วโมง'], tech: 'overhead', fields: [{ key: 'overhead_rate', kind: 'overhead_rate', step: '1', unit: 'baht' }],
      explain: ['Machines, power and tools spread over each working hour. Left out, labour looks cheaper than it is.', 'ค่าเครื่องจักร ไฟ และเครื่องมือ เฉลี่ยต่อชั่วโมงทำงาน ถ้าไม่ใส่ ค่าแรงจะดูถูกกว่าความจริง'] },
    { id: 'utilisation', title: ['Share of hours that are billable', 'สัดส่วนเวลาที่ช่างทำงานได้เงินจริง'], tech: 'utilisation', fields: [{ key: 'utilisation', kind: 'utilisation', pct: true, step: '1' }],
      explain: ['Technicians do not spend every hour on work that can be billed. At 100% the labour charged to customers will not cover their pay.', 'ช่างไม่ได้ทำงานที่คิดเงินได้ทุกชั่วโมง ถ้าตั้ง 100% ค่าแรงที่คิดลูกค้าจะไม่พอจ่ายช่าง'] },
    { id: 'safety_days', title: ['Stock kept against running out', 'สต็อกกันขาด'], tech: 'safety stock', fields: [{ key: 'safety_days', kind: 'safety_days', step: '1', unit: 'days' }],
      explain: ['Extra days of usage kept on hand for late deliveries or a busy week. Too few and you run out; too many and money sits on the shelf.', 'สต็อกเผื่อไว้เป็นจำนวนวันของอัตราใช้ กันของมาช้าหรือยอดขายพุ่ง ตั้งน้อยไปของขาด ตั้งมากไปเงินจมกับของในโกดัง'] },
    { id: 'review_days', title: ['Stock check cycle', 'รอบเช็กสต็อก'], tech: 'review days', fields: [{ key: 'review_days', kind: 'review_days', step: '1', unit: 'days' }],
      explain: ['How often stock is checked and ordered. An order covers this many days plus the lead time. Longer cycles mean bigger orders.', 'เช็กสต็อกและสั่งของทุกกี่วัน ของที่สั่งแต่ละครั้งต้องพอใช้ตามรอบนี้บวก lead time รอบยาวขึ้นแปลว่าสั่งครั้งละมากขึ้น'] },
    { id: 'push_days', title: ['Slow-moving stock threshold', 'เกณฑ์ของค้างนาน'], tech: 'push threshold', fields: [{ key: 'push_days', kind: 'push_days', step: '1', unit: 'days' }],
      explain: ['Stock that would last longer than this is listed under "push to sell". Too low lists normal stock; too high hides money tied up.', 'สต็อกที่พอใช้นานเกินจำนวนวันนี้จะขึ้นในรายการ "ควรเร่งขาย" ตั้งต่ำไปของปกติก็ขึ้น ตั้งสูงไปจะไม่เห็นเงินที่จมอยู่'] },
    { id: 'lead', title: ['Waiting time for deliveries', 'ระยะรอของ'], tech: 'lead time', fields: [{ key: 'lead_days_normal', kind: 'lead_days_normal', step: '1', unit: 'days', label: ['Normal', 'ปกติ'] }, { key: 'lead_days_special', kind: 'lead_days_special', step: '1', unit: 'days', label: ['Special order', 'สั่งพิเศษ'] }],
      explain: ['Days from ordering until the goods arrive, used when a SKU has no lead time of its own. Too short and orders are placed too late.', 'จำนวนวันตั้งแต่สั่งจนของมาถึง ใช้เมื่อ SKU ไม่มี lead time ของตัวเอง ตั้งสั้นไปจะสั่งช้าเกินไป'] },
    { id: 'sales_see_cost', title: ['Sales team sees cost', 'ฝ่ายขายเห็นต้นทุน'], tech: 'cost visibility', fields: [],
      explain: ['Off: the supervisor and salespeople see only pass / fail against the floor, with no cost or margin figures.', 'ปิด: หัวหน้าฝ่ายขายและพนักงานขายเห็นแค่ ผ่าน/ไม่ผ่าน floor ไม่เห็นตัวเลขต้นทุนและ margin'] },
  ];
  const ruleCard = (id) => RULE_CARDS.find((c) => c.id === id);

  /* Sales speed per group, worked out once per dataset (not per render). */
  let velocityCache = null;
  function velocity() {
    const sales = salesRows(), end = endDate();
    if (!velocityCache || velocityCache.sales !== sales || velocityCache.end !== end || velocityCache.length !== sales.length) {
      velocityCache = { sales, end, length: sales.length, value: SQ().groupVelocity(sales, end) };
    }
    return velocityCache.value;
  }
  function savedRuleValues() { return (S().get('settings', 'rules') || {}).values || {}; }
  /* Stored values + defaults; a group's markup = its own, else its speed tier's. */
  function resolveRules(values) {
    const v = values || {}, byGroup = {};
    for (const x of velocity()) byGroup[x.group] = x.defaultMarkup;
    return SQ().withRules({ ...v, markup_by_group: { ...byGroup, ...(v.markup_by_group || {}) } });
  }
  /* The draft is a copy of the saved rules; it starts again whenever the
     saved rules differ from the ones it was copied from (another save, or
     sample data switched on / off), so stale edits never leak into it. */
  function draftValues() {
    const base = JSON.stringify(savedRuleValues());
    if (!ui.rulesDraft || ui.rulesDraftBase !== base) { ui.rulesDraft = JSON.parse(base); ui.rulesDraftBase = base; ui.rulesReview = false; }
    return ui.rulesDraft;
  }

  const TIER_LABELS = { fast: ['Fast', 'ขายเร็ว'], mid: ['Medium', 'ขายกลาง'], slow: ['Slow', 'ขายช้า'] };
  const fmtRule = (field, v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : field.pct ? C.num(v * 100, 1) + '%' : C.num(v, field.unit === 'baht' ? 2 : v % 1 ? 2 : 0) + (field.unit === 'days' ? t(' days', ' วัน') : field.unit === 'baht' ? t(' baht', ' บาท') : ''));
  const adviseText = (field) => { const a = SQ().RULE_LIMITS[field.kind].advise; return field.pct ? C.num(a[0] * 100, 0) + '–' + C.num(a[1] * 100, 0) + '%' : C.num(a[0], a[0] % 1 ? 2 : 0) + '–' + C.num(a[1], a[1] % 1 ? 2 : 0) + (field.unit === 'days' ? t(' days', ' วัน') : field.unit === 'baht' ? t(' baht', ' บาท') : ''); };

  /* A real SKU for the stock examples: the best seller with usage. */
  function exampleSku() {
    const row = soldSkus().find((x) => !SQ().isService(x.sku) && SQ().avgDailyUsage(salesRows(), x.sku, endDate()) > 0);
    return row ? { sku: row.sku, usage: SQ().avgDailyUsage(salesRows(), row.sku, endDate()), unit: productUnit(row.sku) } : { sku: '', usage: 10, unit: '' };
  }
  /* Worked example for a card, from the draft values. */
  function ruleExample(id, r) {
    const m = (n) => C.money(n);
    if (id === 'min_margin') {
      const floor = SQ().floorPrice(1000, r.min_margin);
      return floor === null ? t('Cannot be worked out at 100% or more.', 'คำนวณไม่ได้เมื่อ 100% ขึ้นไป') : t('Total cost ', 'ต้นทุนรวม ') + m(1000) + ' ÷ (1 − ' + C.pct(r.min_margin) + ') = floor ' + m(floor) + t(' · selling below this earns less than ', ' · ขายต่ำกว่านี้ได้กำไรไม่ถึง ') + C.pct(r.min_margin);
    }
    if (id === 'tech_rate' || id === 'overhead_rate' || id === 'utilisation') {
      const rate = r.utilisation > 0 ? SQ().labourRate({ techRate: r.tech_rate, overheadRate: r.overhead_rate, utilisation: r.utilisation }) : null;
      return '(' + m(r.tech_rate) + ' + ' + m(r.overhead_rate) + ') ÷ ' + C.pct(r.utilisation) + ' = ' + (rate === null ? '—' : t('charged ', 'คิดลูกค้า ') + m(rate) + t(' an hour', ' ต่อชั่วโมง')) + t(' · real cost ', ' · ต้นทุนจริง ') + m(r.tech_rate + r.overhead_rate) + t(' an hour', ' ต่อชั่วโมง');
    }
    const ex = exampleSku(), u = ex.usage, unit = ex.unit ? ' ' + ex.unit : '', name = ex.sku ? ex.sku + ' ' : '';
    if (id === 'safety_days') return name + t('uses ', 'ใช้วันละ ') + C.num(u, 1) + unit + t(' a day × ', ' × ') + C.num(r.safety_days, 1) + t(' days = keep ', ' วัน = กันไว้ ') + C.num(u * r.safety_days, 0) + unit;
    if (id === 'review_days') return '(' + C.num(r.review_days) + ' + lead ' + C.num(r.lead_days_normal) + t(') days × ', ') วัน × ใช้วันละ ') + C.num(u, 1) + ' = ' + t('order enough for ', 'สั่งให้พอ ') + C.num((r.review_days + r.lead_days_normal) * u, 0) + unit + t(' (before stock on hand)', ' (ก่อนหักสต็อกที่มี)');
    if (id === 'push_days') { const stock = u * 120; return t('Stock ', 'สต็อก ') + C.num(stock, 0) + unit + ' ÷ ' + C.num(u, 1) + t(' a day = ', ' ต่อวัน = พอใช้ ') + C.num(120) + t(' days', ' วัน') + (120 > r.push_days ? t(' > ', ' > ') + C.num(r.push_days) + t(' → push to sell', ' → ควรเร่งขาย') : t(' ≤ ', ' ≤ ') + C.num(r.push_days) + t(' → normal', ' → ปกติ')); }
    if (id === 'lead') return C.num(u, 1) + unit + t(' a day × ', ' ต่อวัน × ') + C.num(r.lead_days_normal) + t(' days + safety ', ' วัน + กันขาด ') + C.num(u * r.safety_days, 0) + ' = ' + t('reorder at ', 'จุดสั่งซื้อ ') + C.num(u * r.lead_days_normal + u * r.safety_days, 0) + unit;
    if (id === 'sales_see_cost') return r.sales_see_cost ? t('On: the supervisor and salespeople see cost and margin.', 'เปิด: หัวหน้าฝ่ายขายและพนักงานขายเห็นต้นทุนและ margin') : t('Off: they see "passes / below the floor" only.', 'ปิด: เห็นแค่ "ผ่าน / ต่ำกว่า floor"');
    return '';
  }
  function markupExample(x) { return C.money(100) + ' × ' + C.num(x, 2) + ' = ' + t('sell ', 'ขาย ') + C.money(100 * x) + ' (' + t('profit ', 'กำไร ') + (x > 0 ? C.pct(1 - 1 / x) : '—') + t(' of the price)', ' ของราคาขาย)'); }
  function fieldStatus(field, v) {
    const s = SQ().checkRule(field.kind, v);
    if (s === 'impossible') return '<span class="tb-rule-bad">' + esc(t('Not possible: this value cannot be saved.', 'ค่านี้เป็นไปไม่ได้ บันทึกไม่ได้')) + '</span>';
    if (s === 'advise') return '<span class="tb-rule-warn">' + esc(t('Outside the recommended ', 'นอกช่วงที่แนะนำ ') + adviseText(field)) + '</span>';
    return '';
  }

  function ruleCardHtml(card, r, editable) {
    const dis = editable ? '' : ' disabled';
    let body = '';
    if (card.id === 'markup') {
      const rows = velocity().map((x) => {
        const v = r.markup_by_group[x.group];
        const own = (draftValues().markup_by_group || {})[x.group];
        return '<tr><td>' + esc(C.groupLabel(x.group)) + '</td><td><span class="pill ' + (x.tier === 'fast' ? 'good' : x.tier === 'slow' ? 'warn' : '') + '">' + esc(lbl(TIER_LABELS, x.tier)) + '</span><small>' + C.num(x.bills) + t(' bills in 90 days', ' บิลใน 90 วัน') + '</small></td>' +
          '<td><input class="tb-input" data-tb-rule="markup" data-group="' + esc(x.group) + '" type="number" step="0.01" inputmode="decimal" value="' + esc(own ?? '') + '" placeholder="' + esc(x.defaultMarkup) + '"' + dis + ' aria-label="' + esc('markup ' + x.group) + '"></td>' +
          '<td id="tb-mk-ex-' + esc(x.group) + '">' + esc(markupExample(v)) + '<br>' + fieldStatus({ kind: 'markup' }, v) + '</td></tr>';
      });
      body = '<p class="tb-rule-how">' + esc(t('Speed: groups sorted by the number of bills in the last 90 days of data, cut into three equal parts (fast, medium, slow). Defaults: fast 1.20, medium 1.25, slow 1.35. Blank = the default for its speed.', 'ความเร็ว: เรียงกลุ่มตามจำนวนบิลที่ขายใน 90 วันล่าสุดของข้อมูล แล้วแบ่งเป็น 3 ส่วนเท่าๆ กัน (เร็ว กลาง ช้า) ค่าเริ่มต้น: เร็ว 1.20 กลาง 1.25 ช้า 1.35 เว้นว่าง = ใช้ค่าตามความเร็ว')) + '</p>' +
        (rows.length ? C.table([t('Product group', 'กลุ่มสินค้า'), t('Sales speed', 'ความเร็วการขาย'), 'markup', t('Example (cost 100)', 'ตัวอย่าง (ต้นทุน 100)')], rows) : '<p class="empty">' + t('No sales to rank the groups yet.', 'ยังไม่มีข้อมูลขายให้จัดลำดับกลุ่ม') + '</p>') +
        '<p class="tb-rule-range">' + esc(t('Recommended ', 'ช่วงที่แนะนำ ') + '1.10–1.60 · ' + t('below 1.00 sells under cost', 'ต่ำกว่า 1.00 คือขายต่ำกว่าทุน')) + '</p>';
    } else if (card.id === 'sales_see_cost') {
      body = '<label class="tb-switch"><input type="checkbox" data-tb-rule="sales_see_cost" role="switch"' + (r.sales_see_cost ? ' checked' : '') + dis + '><span>' + esc(t('Sales team sees cost and margin', 'ฝ่ายขายเห็นต้นทุนและ margin')) + '</span></label>';
    } else {
      body = '<div class="tb-rule-fields">' + card.fields.map((f) => {
        const v = r[f.key];
        return '<label>' + esc(f.label ? t(...f.label) : t('Value', 'ค่า')) + '<span class="tb-rule-input"><input class="tb-input" data-tb-rule="' + f.key + '" type="number" inputmode="decimal" step="' + f.step + '" value="' + esc(f.pct ? Math.round(v * 10000) / 100 : v) + '"' + dis + '><span>' + esc(f.pct ? '%' : f.unit === 'days' ? t('days', 'วัน') : f.unit === 'baht' ? t('baht', 'บาท') : '') + '</span></span>' +
          '<small class="tb-rule-status" id="tb-rs-' + f.key + '">' + fieldStatus(f, v) + '</small></label>';
      }).join('') + '</div>' +
        '<p class="tb-rule-range">' + esc(card.fields.map((f) => (f.label ? t(...f.label) + ' ' : '') + t('recommended ', 'ช่วงที่แนะนำ ') + adviseText(f)).join(' · ')) + '</p>';
    }
    const example = card.id === 'markup' ? '' : '<p class="tb-rule-example" id="tb-rex-' + card.id + '"><span>' + t('Example', 'ตัวอย่าง') + '</span> ' + esc(ruleExample(card.id, r)) + '</p>';
    return '<article class="tb-rule-card' + (ui.ruleFocus === card.id ? ' focus' : '') + '" id="tb-rule-' + card.id + '"><div class="tb-rule-head"><h3>' + esc(t(...card.title)) + ' <small>(' + esc(card.tech) + ')</small></h3>' +
      (editable ? '<button type="button" class="button secondary tb-rule-reset" data-tb="rule-reset" data-card="' + card.id + '">' + t('Reset to default', 'คืนค่าเริ่มต้น') + '</button>' : '') + '</div>' +
      '<p class="tb-rule-explain">' + esc(t(...card.explain)) + '</p>' + body + example + '</article>';
  }

  /* What changes between the saved rules and the draft, for the review and the history. */
  function ruleChanges(before, after) {
    const out = [];
    for (const card of RULE_CARDS) for (const f of card.fields) {
      if (before[f.key] !== after[f.key]) out.push({ key: f.key, label_en: card.title[0] + (f.label ? ' · ' + f.label[0] : ''), label_th: card.title[1] + (f.label ? ' · ' + f.label[1] : ''), old: fmtRule(f, before[f.key]), new: fmtRule(f, after[f.key]) });
    }
    for (const x of velocity()) {
      const a = before.markup_by_group[x.group], b = after.markup_by_group[x.group];
      if (a !== b) out.push({ key: 'markup_' + x.group, label_en: 'Markup · ' + x.group, label_th: 'Markup · ' + C.groupLabel(x.group), old: C.num(a, 2), new: C.num(b, 2) });
    }
    if (!!before.sales_see_cost !== !!after.sales_see_cost) out.push({ key: 'sales_see_cost', label_en: 'Sales team sees cost', label_th: 'ฝ่ายขายเห็นต้นทุน', old: before.sales_see_cost ? t('On', 'เปิด') : t('Off', 'ปิด'), new: after.sales_see_cost ? t('On', 'เปิด') : t('Off', 'ปิด') });
    return out;
  }
  function draftHasImpossible(r) {
    for (const card of RULE_CARDS) for (const f of card.fields) if (SQ().checkRule(f.kind, r[f.key]) === 'impossible') return true;
    return velocity().some((x) => SQ().checkRule('markup', r.markup_by_group[x.group]) === 'impossible');
  }

  /* Impact of the draft, worked out before saving. Saved quotations are not
     changed; the count says how they would come out priced today. */
  function ruleImpact(before, after) {
    const open = S().list('quotes').filter((q) => q.status !== 'accepted');
    let toFail = 0, toPass = 0;
    for (const q of open) {
      const lines = quoteLines(q.id).map((l) => ({ kind: l.kind, sku: l.sku, qty: l.qty, unit_cost: l.unit_cost, unit_price: l.unit_price, market_ref: l.market_ref }));
      const a = SQ().priceQuote({ lines, labourHours: q.labour_hours || 0, rules: before }).passesFloor;
      const b = SQ().priceQuote({ lines, labourHours: q.labour_hours || 0, rules: after }).passesFloor;
      if (a === true && b === false) toFail++;
      if (a === false && b === true) toPass++;
    }
    const rowsA = stockRows(before), rowsB = stockRows(after);
    const count = (rows, f) => rows.filter(f).length;
    const rate = (r) => (r.utilisation > 0 ? SQ().labourRate({ techRate: r.tech_rate, overheadRate: r.overhead_rate, utilisation: r.utilisation }) : null);
    return {
      open: open.length, toFail, toPass,
      order: [count(rowsA, (x) => x.orderToday), count(rowsB, (x) => x.orderToday)],
      push: [count(rowsA, (x) => x.stock !== null && x.push), count(rowsB, (x) => x.stock !== null && x.push)],
      rate: [rate(before), rate(after)],
    };
  }

  function rulesView() {
    const editable = isManagement();
    const saved = resolveRules(savedRuleValues()), r = resolveRules(draftValues());
    const changes = ruleChanges(saved, r), impossible = draftHasImpossible(r);
    const note = '<p class="note">' + (editable ? t('Every value feeds the stock and quotation pages. Saved quotations keep the rules they were made with.', 'ทุกค่าที่นี่ใช้ในหน้าสต็อกและใบเสนอราคา ใบเสนอราคาที่บันทึกแล้วเก็บกฎ ณ วันที่ออกใบไว้') : t('Read only: only management can change these rules.', 'อ่านอย่างเดียว เฉพาะผู้บริหารแก้กฎได้')) + ' ' + t('Defaults pending client confirmation.', 'ค่าเริ่มต้นรอลูกค้ายืนยัน') + '</p>';
    let review = '';
    if (ui.rulesReview && editable && changes.length && !impossible) {
      const im = ruleImpact(saved, r);
      const arrow = (a, b, unit) => C.num(a) + ' → ' + C.num(b) + (unit || '') + (a === b ? t(' (no change)', ' (ไม่เปลี่ยน)') : '');
      review = '<section class="panel tb-rule-review" id="tb-rule-review-box" aria-live="polite"><h2>' + t('Check the effect before saving', 'ดูผลกระทบก่อนบันทึก') + '</h2><ul>' +
        '<li>' + esc(t('Open quotations (', 'ใบเสนอราคาที่ยังเปิดอยู่ (') + C.num(im.open) + t(') priced with the new rules: ', ' ใบ) ถ้าคิดด้วยกฎใหม่: ') + C.num(im.toFail) + t(' would change from passing to below the floor', ' ใบจะเปลี่ยนจากผ่านเป็นต่ำกว่า floor') + (im.toPass ? ', ' + C.num(im.toPass) + t(' from below to passing', ' ใบจากต่ำกว่าเป็นผ่าน') : '') + t('. The saved quotations themselves do not change.', ' ตัวใบที่บันทึกไว้ไม่เปลี่ยน')) + '</li>' +
        '<li>' + esc(t('Order today: ', 'ของที่ต้องสั่งวันนี้: ') + arrow(im.order[0], im.order[1], t(' items', ' รายการ'))) + '</li>' +
        '<li>' + esc(t('Push to sell: ', 'ของที่ควรเร่งขาย: ') + arrow(im.push[0], im.push[1], t(' items', ' รายการ'))) + '</li>' +
        (im.rate[0] !== im.rate[1] ? '<li>' + esc(t('Labour charged per hour: ', 'ค่าแรงที่คิดลูกค้าต่อชั่วโมง: ') + C.money(im.rate[0]) + ' → ' + C.money(im.rate[1])) + '</li>' : '') +
        '</ul><h3>' + t('Values changing', 'ค่าที่จะเปลี่ยน') + '</h3><ul class="tb-rule-diff">' + changes.map((c) => '<li><strong>' + esc(t(c.label_en, c.label_th)) + '</strong> ' + esc(c.old) + ' → ' + esc(c.new) + '</li>').join('') + '</ul>' +
        '<div class="tb-form-actions"><button type="button" class="button" data-tb="rules-confirm">' + t('Save these rules', 'ยืนยันบันทึก') + '</button><button type="button" class="button secondary" data-tb="rules-review-cancel">' + t('Keep editing', 'กลับไปแก้ต่อ') + '</button></div></section>';
    }
    const cards = '<div class="tb-rule-grid">' + RULE_CARDS.map((c) => ruleCardHtml(c, r, editable)).join('') + '</div>';
    const saveBar = editable ? '<div class="tb-toolbar tb-sticky-actions" id="tb-rules-savebar">' + rulesSaveBar(changes.length, impossible) + '</div>' : '';
    const history = S().list('rule_changes').sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 40);
    const historyHtml = C.panel(t('Change history', 'ประวัติการแก้กฎ'), history.length ? '<ol class="tb-timeline tb-rule-history">' + history.map((h) => '<li><span class="tb-tl-time">' + esc(new Date(h.at).toLocaleString(C.state.lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</span><span class="tb-tl-who">' + esc(h.by) + '</span><span class="tb-tl-move">' + esc(t(h.label_en, h.label_th)) + ': ' + esc(h.old) + ' → ' + esc(h.new) + '</span></li>').join('') + '</ol>' : '<p class="note">' + t('No changes yet: the defaults are in use.', 'ยังไม่เคยแก้ ใช้ค่าเริ่มต้นอยู่') + '</p>');
    return note + review + cards + saveBar + historyHtml;
  }
  function rulesSaveBar(changed, impossible) {
    return '<button type="button" class="button" data-tb="rules-review"' + (!changed || impossible ? ' disabled' : '') + '>' + t('Save…', 'บันทึก…') + '</button>' +
      '<span class="tb-rule-savenote">' + esc(impossible ? t('A value is not possible: fix the red one first.', 'มีค่าที่เป็นไปไม่ได้ แก้ค่าที่ขึ้นสีแดงก่อน') : changed ? C.num(changed) + t(' change(s) not saved yet', ' ค่าที่แก้ยังไม่บันทึก') : t('No changes', 'ยังไม่มีการแก้')) + '</span>' +
      (changed ? '<button type="button" class="button secondary" data-tb="rules-discard">' + t('Discard changes', 'ยกเลิกที่แก้') + '</button>' : '');
  }

  /* Typing in a card: update the draft, then only that card's example,
     warnings and the save bar, so the cursor stays where it is. */
  function onRuleInput(el) {
    if (!isManagement()) return;
    const d = draftValues(), key = el.dataset.tbRule;
    if (key === 'sales_see_cost') d.sales_see_cost = el.checked;
    else if (key === 'markup') {
      d.markup_by_group = { ...(d.markup_by_group || {}) };
      if (el.value.trim() === '') delete d.markup_by_group[el.dataset.group]; else d.markup_by_group[el.dataset.group] = Number(el.value);
    } else {
      const card = RULE_CARDS.find((c) => c.fields.some((f) => f.key === key)), f = card.fields.find((x) => x.key === key);
      if (el.value.trim() === '') delete d[key]; else d[key] = f.pct ? Number(el.value) / 100 : Number(el.value);
    }
    ui.rulesReview = false;
    const r = resolveRules(d);
    for (const card of RULE_CARDS) {
      const ex = document.getElementById('tb-rex-' + card.id);
      if (ex) ex.innerHTML = '<span>' + t('Example', 'ตัวอย่าง') + '</span> ' + esc(ruleExample(card.id, r));
      for (const f of card.fields) { const st = document.getElementById('tb-rs-' + f.key); if (st) st.innerHTML = fieldStatus(f, r[f.key]); }
    }
    if (key === 'markup') { const cell = document.getElementById('tb-mk-ex-' + el.dataset.group); if (cell) cell.innerHTML = esc(markupExample(r.markup_by_group[el.dataset.group])) + '<br>' + fieldStatus({ kind: 'markup' }, r.markup_by_group[el.dataset.group]); }
    document.getElementById('tb-rule-review-box')?.remove();
    const bar = document.getElementById('tb-rules-savebar');
    if (bar) bar.innerHTML = rulesSaveBar(ruleChanges(resolveRules(savedRuleValues()), r).length, draftHasImpossible(r));
  }
  function saveRulesDraft() {
    if (!isManagement()) return;
    const saved = resolveRules(savedRuleValues()), draft = draftValues(), r = resolveRules(draft);
    if (draftHasImpossible(r)) return;
    const changes = ruleChanges(saved, r);
    if (!changes.length) return;
    const at = new Date().toISOString();
    S().save('settings', { id: 'rules', values: JSON.parse(JSON.stringify(draft)) });
    for (const c of changes) S().save('rule_changes', { ...c, at, by: actor() });
    ui.rulesDraft = null; ui.rulesReview = false;
    C.toast(t('Rules saved: ', 'บันทึกกฎแล้ว: ') + C.num(changes.length) + t(' change(s).', ' ค่า'));
    C.render();
  }
  function resetRuleCard(id) {
    if (!isManagement()) return;
    const d = draftValues(), card = ruleCard(id);
    if (id === 'markup') delete d.markup_by_group;
    else if (id === 'sales_see_cost') delete d.sales_see_cost;
    else for (const f of card.fields) delete d[f.key];
    ui.rulesReview = false;
    C.render();
  }

  /* ---------- "why this number?" in quotations ---------- */

  function whyPop(title, steps, ruleId) {
    const link = ruleId && (isManagement() || isSupervisor()) ? '<button type="button" class="row-action" data-tb="open-rule" data-card="' + ruleId + '">' + t('See this rule →', 'ดูกฎนี้ →') + '</button>' : '';
    return '<details class="tb-why"><summary>' + t('Why this number?', 'ทำไมได้เท่านี้?') + '</summary><div class="tb-why-body" role="note"><strong>' + esc(title) + '</strong><ol>' + steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' + link + '</div></details>';
  }
  function whyFloor(p, seeCost) {
    const r = p.rulesUsed, m = (n) => (seeCost ? C.money(n) : t('(hidden)', '(ซ่อน)'));
    if (p.floor === null) return '';
    const hourCost = r.tech_rate + r.overhead_rate;
    const steps = [
      t('Goods cost ', 'ต้นทุนของ ') + m(p.partsCost) + ' + ' + t('labour ', 'ค่าแรง ') + C.num(p.labourHours, 2) + t(' h × ', ' ชม. × ') + (seeCost ? '(' + C.money(r.tech_rate) + ' + ' + C.money(r.overhead_rate) + ') = ' + C.money(p.labourHours * hourCost) : t('(hidden)', '(ซ่อน)')) + ' → ' + t('total cost ', 'ต้นทุนรวม ') + m(p.totalCost),
      r.floor_basis === 'cost_plus' ? m(p.totalCost) + ' × (1 + ' + C.pct(r.min_margin) + ') = floor ' + m(p.floor) + ' · ' + t('old formula', 'สูตรเดิม') : m(p.totalCost) + ' ÷ (1 − ' + C.pct(r.min_margin) + ') = floor ' + m(p.floor),
      t('This quotation ', 'ราคาใบนี้ ') + C.money(p.totalPrice) + ' → ' + (p.passesFloor ? t('passes', 'ผ่าน') : t('below the floor', 'ต่ำกว่า floor')),
    ];
    return whyPop('Floor', steps, 'min_margin');
  }
  function whyLabour(p, seeCost) {
    const r = p.rulesUsed;
    const steps = [
      seeCost ? '(' + t('pay ', 'ค่าช่าง ') + C.money(r.tech_rate) + ' + overhead ' + C.money(r.overhead_rate) + ') ÷ utilisation ' + C.pct(r.utilisation) + ' = ' + C.money(p.labourRate) + t(' an hour', ' ต่อชั่วโมง') : t('(pay + overhead: hidden) ÷ utilisation ', '(ค่าช่าง + overhead: ซ่อน) ÷ utilisation ') + C.pct(r.utilisation) + ' = ' + C.money(p.labourRate) + t(' an hour', ' ต่อชั่วโมง'),
      C.num(p.labourHours, 2) + t(' h × ', ' ชม. × ') + C.money(p.labourRate) + ' = ' + C.money(p.labourPrice),
    ];
    return whyPop(t('Labour', 'ค่าแรง'), steps, 'utilisation');
  }
  function whyMargin(p) {
    if (p.margin === null) return '';
    return whyPop('Margin', [
      '(' + t('price ', 'ราคา ') + C.money(p.totalPrice) + ' − ' + t('cost ', 'ต้นทุน ') + C.money(p.totalCost) + ') ÷ ' + C.money(p.totalPrice) + ' = ' + C.pct(p.margin),
      t('Minimum ', 'ขั้นต่ำ ') + C.pct(p.rulesUsed.min_margin) + t(' of the selling price → ', ' ของราคาขาย → ') + (p.margin >= p.rulesUsed.min_margin - 1e-9 ? t('enough', 'ถึงเกณฑ์') : t('not enough', 'ไม่ถึงเกณฑ์')),
    ], 'min_margin');
  }
  function whyCeiling(l) {
    if (l.market_ref === null) return '';
    return whyPop(t('Ceiling', 'เพดานราคา'), [
      t('Median price actually sold in the last 90 days: ', 'ราคากลางที่ขายจริง 90 วันล่าสุด: ') + C.money(l.market_ref),
      C.money(l.market_ref) + ' × 1.1 = ' + t('ceiling ', 'เพดาน ') + C.money(l.ceiling),
      t('This line ', 'บรรทัดนี้ ') + (l.unit_price === null ? '—' : C.money(l.unit_price)) + ' → ' + (l.overCeiling ? t('over the ceiling', 'เกินเพดาน') : t('within', 'ไม่เกิน')),
    ], null);
  }

  function addQuoteLine(given) {
    if (!ui.draft || !canEditQuotes()) return;
    const box = document.getElementById('tb-q-sku'), qtyBox = document.getElementById('tb-q-qty');
    const sku = String(given ? given.sku : box?.value || '').trim().toUpperCase(), qty = Number(given ? given.qty : qtyBox?.value);
    if (!sku) return;
    if (!knownSku(sku)) return C.toast(t('Unknown SKU: ', 'ไม่พบรหัสสินค้า: ') + sku);
    if (!(qty > 0)) return C.toast(t('Quantity must be more than 0.', 'จำนวนต้องมากกว่า 0'));
    const facts = lineFacts(sku), service = SQ().isService(sku);
    /* A service has no markup: its price starts at the median price it really
       sold for (when there is one), and can be changed. */
    const startPrice = service && facts.market_ref !== null ? Math.round(facts.market_ref * 100) / 100 : null;
    ui.draft.lines.push({ kind: service ? 'service' : 'item', sku, qty, unit_price: startPrice, unit_cost: facts.unit_cost, market_ref: facts.market_ref, name: facts.name, unit: facts.unit });
    C.render();
    requestAnimationFrame(() => document.getElementById('tb-q-sku')?.focus());
  }

  /* Open another Track B page the way the nav does. */
  function goTo(tab) {
    if (tab !== 'stock') { ui.rulesDraft = null; ui.rulesReview = false; }
    if (!(ROLE_TABS[role()] || []).includes(tab)) return;
    C.state.tab = tab;
    C.render();
    window.scrollTo(0, 0);
  }

  /* ---------- events ---------- */

  function bind() {
    document.addEventListener('change', (e) => {
      const input = e.target.closest && e.target.closest('input[data-tb-cell]');
      if (input) saveCell(input);
    });
    document.addEventListener('keydown', (e) => {
      const input = e.target.closest && e.target.closest('input[data-tb-cell]');
      if (!input || e.key !== 'Enter') return;
      e.preventDefault();
      /* Enter: save and move down the same column, like a spreadsheet. */
      saveCell(input);
      if (input.getAttribute('aria-invalid') === 'true') return;
      const col = input.dataset.tbCell;
      const rows = [...document.querySelectorAll('input[data-tb-cell="' + col + '"]:not([disabled])')];
      const next = rows[rows.indexOf(input) + 1];
      if (next) { next.focus(); next.select?.(); }
    });
    let searchTimer = null;
    document.addEventListener('input', (e) => {
      if (e.target.id !== 'tb-cost-search') return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        ui.costSearch = e.target.value; ui.costPage = 0;
        C.render();
        const box = document.getElementById('tb-cost-search');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
      }, 200);
    });
    document.addEventListener('submit', (e) => {
      const form = e.target.closest && e.target.closest('form[data-tb-form]');
      if (!form) return;
      e.preventDefault();
      submitForm(form);
    });
    /* Quote editor: every keystroke updates the draft and the figures in place. */
    document.addEventListener('input', (e) => { const el = e.target.closest && e.target.closest('input[data-tb-rule]'); if (el && el.type !== 'checkbox') onRuleInput(el); });
    document.addEventListener('change', (e) => { const el = e.target.closest && e.target.closest('input[data-tb-rule][type=checkbox]'); if (el) onRuleInput(el); });
    const onQuoteField = (e) => {
      const el = e.target.closest && e.target.closest('[data-tb-q]');
      if (!el || !ui.draft) return;
      const key = el.dataset.tbQ, d = ui.draft;
      if (key === 'customer') { d.customer = el.value; d.customer_id = customerIdsFor(el.value)[0] || ''; }
      else if (key === 'owner') d.owner = el.value;
      else if (key === 'labour_hours') d.labour_hours = Math.max(0, Number(el.value) || 0);
      else {
        const line = d.lines[Number(el.dataset.i)];
        if (!line) return;
        if (key === 'qty') line.qty = Math.max(0, Number(el.value) || 0);
        if (key === 'unit_price') line.unit_price = el.value.trim() === '' ? null : Math.max(0, Number(el.value) || 0);
      }
      quoteLive();
    };
    document.addEventListener('input', onQuoteField);
    document.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('select[data-tb-q]')) onQuoteField(e); });
    let quoteTimer = null;
    document.addEventListener('input', (e) => {
      if (e.target.id !== 'tb-quote-search') return;
      clearTimeout(quoteTimer);
      quoteTimer = setTimeout(() => {
        ui.quoteSearch = e.target.value;
        C.render();
        const box = document.getElementById('tb-quote-search');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
      }, 200);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.target.id === 'tb-q-sku' || e.target.id === 'tb-q-qty')) { e.preventDefault(); addQuoteLine(); }
    });
    let ordersTimer = null;
    document.addEventListener('input', (e) => {
      if (e.target.id !== 'tb-orders-search') return;
      clearTimeout(ordersTimer);
      ordersTimer = setTimeout(() => {
        ui.ordersSearch = e.target.value;
        C.render();
        const box = document.getElementById('tb-orders-search');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
      }, 200);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.matches && e.target.matches('.tb-card[data-tb="card-toggle"]') ? e.target : null;
      if (!card) return;
      e.preventDefault();
      ui.openCard = ui.openCard === card.dataset.kind + ':' + card.dataset.id ? '' : card.dataset.kind + ':' + card.dataset.id;
      C.render();
    });
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-tb]');
      if (!b || b.disabled) return;
      const action = b.dataset.tb;
      /* A tap inside an open card's form or on its buttons is not a card toggle. */
      if (action === 'card-toggle' && e.target.closest('form,button,input,select,label,a')) return;
      if (action === 'card-toggle') {
        const key = b.dataset.kind + ':' + b.dataset.id;
        ui.openCard = ui.openCard === key ? '' : key;
        C.render();
        return;
      }
      if (action === 'step-next' || action === 'step-back') { moveStep(b.dataset.kind, b.dataset.id, action === 'step-next' ? 1 : -1); return; }
      if (action === 'orders-kind') { ui.ordersKind = b.dataset.kind; ui.ordersSearch = ''; ui.newForm = ''; ui.openCard = ''; C.render(); return; }
      if (action === 'orders-view') { ui.ordersView = b.dataset.view; C.render(); return; }
      if (action === 'new-open') { ui.newForm = b.dataset.kind; C.render(); requestAnimationFrame(() => document.querySelector('form[data-tb-form$="-new"] input')?.focus()); return; }
      if (action === 'new-close') { ui.newForm = ''; ui.poPrefill = null; C.render(); return; }
      if (action === 'demo-enter') { enterDemo(); return; }
      if (action === 'demo-exit') { exitDemo(); return; }
      if (action === 'today-open') { ui.todayOpen = ui.todayOpen === b.dataset.key ? '' : b.dataset.key; C.render(); return; }
      if (action === 'open-card') {
        const kind = b.dataset.kind;
        ui.ordersKind = kind; ui.ordersView = 'list'; ui.ordersSearch = b.dataset.id; ui.openCard = kind + ':' + b.dataset.id;
        goTo('orders');
        return;
      }
      if (action === 'goto-stock-order') { ui.stockTab = 'order'; goTo('stock'); return; }
      if (action === 'rule-reset') { resetRuleCard(b.dataset.card); return; }
      if (action === 'rules-review') { ui.rulesReview = true; C.render(); requestAnimationFrame(() => document.getElementById('tb-rule-review-box')?.scrollIntoView({ block: 'start' })); return; }
      if (action === 'rules-review-cancel') { ui.rulesReview = false; C.render(); return; }
      if (action === 'rules-confirm') { saveRulesDraft(); return; }
      if (action === 'rules-discard') { ui.rulesDraft = null; ui.rulesReview = false; C.render(); return; }
      if (action === 'open-rule') {
        if (!(isManagement() || isSupervisor())) return;
        ui.stockTab = 'rules'; ui.ruleFocus = b.dataset.card;
        goTo('stock');
        requestAnimationFrame(() => { const card = document.getElementById('tb-rule-' + b.dataset.card); if (card) { card.scrollIntoView({ block: 'center' }); card.querySelector('input,button')?.focus({ preventScroll: true }); } });
        return;
      }
      if (action === 'q-open-today') { ui.quoteOpen = b.dataset.id; ui.draft = null; ui.convertQuote = ''; goTo('quotes'); return; }
      if (action === 'q-new') { if (!canEditQuotes()) return; ui.quoteOpen = 'new'; ui.draft = newDraft(); ui.convertQuote = ''; C.render(); window.scrollTo(0, 0); return; }
      if (action === 'q-open') { ui.quoteOpen = b.dataset.id; ui.draft = null; ui.convertQuote = ''; C.render(); window.scrollTo(0, 0); return; }
      if (action === 'q-close') { ui.quoteOpen = ''; ui.draft = null; ui.convertQuote = ''; C.render(); return; }
      if (action === 'q-add') { addQuoteLine(); return; }
      if (action === 'sug-add') { addQuoteLine({ sku: b.dataset.sku, qty: Number(b.dataset.qty) }); return; }
      if (action === 'sug-skip') { if (!ui.draft) return; ui.draft.dismissed = [...(ui.draft.dismissed || []), b.dataset.group]; C.render(); return; }
      if (action === 'q-remove') { if (!ui.draft || !canEditQuotes()) return; ui.draft.lines.splice(Number(b.dataset.i), 1); C.render(); return; }
      if (action === 'q-save') { saveQuote(); return; }
      if (action === 'q-accept') { ui.convertQuote = b.dataset.id; C.render(); requestAnimationFrame(() => document.querySelector('form[data-tb-form="quote-to-order"] input')?.focus()); return; }
      if (action === 'q-accept-cancel') { ui.convertQuote = ''; C.render(); return; }
      if (action === 'q-csv' || action === 'q-csv-all' || action === 'q-print') {
        b.closest('details')?.removeAttribute('open');
        if (action === 'q-print') { root.print(); return; }
        const day = todayIso();
        if (action === 'q-csv') C.download('quotation-' + b.dataset.id + '-' + day + '.csv', quoteCsv([b.dataset.id]), 'text/csv;charset=utf-8');
        else C.download('quotations-' + day + '.csv', quoteSummaryCsv(), 'text/csv;charset=utf-8');
        return;
      }
      if (action === 'stock-tab') { ui.stockTab = b.dataset.tabId; if (C.state.tab !== 'stock') goTo('stock'); else C.render(); return; }
      if (action === 'goto') { goTo(b.dataset.target); return; }
      if (action === 'po-from-stock') {
        if (!(isManagement() || isSupervisor())) return;
        const qty = Number(b.dataset.qty);
        if (!(qty > 0)) return;
        const po = createPurchaseOrder(b.dataset.sku, qty, todayIso(), '');
        C.toast(t('Purchase order created: ', 'สร้างใบสั่งซื้อแล้ว: ') + po.id + ' · ' + b.dataset.sku + ' × ' + C.num(qty, 2));
        C.render();
        return;
      }
      if (action === 'cost-page') {
        ui.costPage += Number(b.dataset.step);
        C.render();
        document.querySelector('.tb-grid-wrap')?.closest('.panel')?.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -72);
      }
    });
  }

  /* ---------- public ---------- */

  const VIEWS = { today: todayView, orders: ordersView, quotes: quotesView, stock: stockView };
  enable('today', ['management', 'supervisor', 'sales']);
  enable('orders', ['management', 'supervisor', 'sales']);
  enable('quotes', ['management', 'supervisor', 'sales']);
  enable('stock', ['management', 'supervisor']);

  const TrackB = {
    ids: () => Object.keys(VIEWS),
    tabsFor(r) { return (ROLE_TABS[r] || []).map((id) => [id, ...TAB_LABELS[id]]); },
    init(ctx) { C = ctx; bind(); },
    view(id) {
      if (!C) return '';
      if (!(ROLE_TABS[role()] || []).includes(id)) return C.heading(t('Not available', 'ไม่มีสิทธิ์'), t('This page is not available for this role', 'บทบาทนี้เปิดหน้านี้ไม่ได้'), '');
      if (!S().loaded) return '<p class="note" aria-busy="true">' + t('Loading saved records…', 'กำลังโหลดข้อมูลที่บันทึกไว้…') + '</p>';
      return demoOffer() + VIEWS[id]();
    },
    /* Called by app.js after every render, Track A pages included. */
    afterRender() { if (C && S()) syncDemoBar(); },
    isDemo: () => !!S() && S().isDemo(),
    applyStockFileRows,
    createPurchaseOrder,
    rules,
    canSeeCost,
  };
  root.TrackB = TrackB;
})(typeof window === 'undefined' ? globalThis : window);
