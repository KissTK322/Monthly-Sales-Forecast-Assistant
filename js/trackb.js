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

  function rules() { return SQ().withRules((S().get('settings', 'rules') || {}).values); }
  /* Cost and margin figures: management always; supervisor and salespeople
     only when the Rules page switch allows it (otherwise pass / fail only). */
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
  function customerNames() {
    if (S().isDemo()) return [...new Set(S().list('orders').map((o) => o.customer).concat(S().list('quotes').map((q) => q.customer)))].sort();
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
    Object.assign(ui, { costSearch: '', costPage: 0, ordersSearch: '', openCard: '', newForm: '', quoteOpen: '', draft: null, convertQuote: '', todayOpen: '', poPrefill: null });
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
    resetUi();
    S().enterDemo(built.collections);
    C.render();
    window.scrollTo(0, 0);
  }
  function exitDemo() {
    S().exitDemo();
    demoCatalog = null;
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
        (seeCost ? '' : '<p class="note">' + t('Costs are hidden for this role (Rules page setting).', 'บทบาทนี้ไม่เห็นต้นทุน (ตั้งค่าในหน้ากฎ)') + '</p>') +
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
    if (kind === 'rules') { saveRules(form); return; }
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

  function stockRows() {
    const r = rules(), sales = salesRows(), end = endDate(), pos = S().list('purchase_orders'), extras = extrasMap();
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
      return head + stockTabBar(counts, extraTabs) + (ui.stockTab === 'data' ? costsView(true) : rulesView(true));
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
      body += '<p class="note">' + t('Order quantity = (review days + lead days) × usage − stock − on its way, rounded up to whole packs. Made-to-order groups (Rules page) are never listed.', 'จำนวนสั่ง = (รอบทบทวน + lead time) × อัตราใช้ − สต็อก − ของที่กำลังมา ปัดขึ้นตามขนาดแพ็ก กลุ่มที่สั่งตามออเดอร์ (ตั้งในหน้ากฎ) จะไม่ขึ้นในรายการ') + '</p>';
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
     figures never move when the Rules page changes later. */
  function newDraft() {
    return { id: '', customer: '', owner: isSales() ? C.state.identity : '', labour_hours: 0, lines: [], rules: null };
  }
  function draftFromQuote(q) {
    return {
      id: q.id, customer: q.customer || '', owner: q.owner || '', labour_hours: q.labour_hours || 0, status: q.status,
      lines: quoteLines(q.id).map((l) => ({ kind: l.kind, sku: l.sku, qty: l.qty, unit_price: l.unit_price_override ?? null, unit_cost: l.unit_cost, market_ref: l.market_ref, name: l.name, unit: l.unit })),
      rules: q.rules_used || null,
    };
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
      warn: warn.length ? '<ul class="tb-warn">' + warn.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '<span class="tb-ok">✓ ' + t('OK', 'ผ่าน') + '</span>',
      tone: l.belowFloor || l.overCeiling ? 'bad' : l.missingCost || l.missingPrice ? 'warn' : '',
    };
  }
  function totalsHtml(p, seeCost) {
    const rowsHtml = [
      [t('Parts and services', 'ค่าสินค้าและบริการ'), p.partsPrice === null ? '—' : C.money(p.partsPrice)],
      [t('Labour', 'ค่าแรง') + ' (' + C.num(p.labourHours, 2) + t(' h × ', ' ชม. × ') + C.money(p.labourRate) + ')', C.money(p.labourPrice)],
      [t('Quote total', 'ราคารวม'), p.totalPrice === null ? '—' : '<strong>' + C.money(p.totalPrice) + '</strong>'],
    ];
    if (seeCost) rowsHtml.push(
      [t('Total cost', 'ต้นทุนรวม'), p.totalCost === null ? t('Unknown: a line has no cost', 'ยังไม่ทราบ มีบรรทัดที่ไม่มีต้นทุน') : C.money(p.totalCost)],
      [t('Floor (cost × (1 + minimum margin))', 'Floor (ต้นทุน × (1 + margin ขั้นต่ำ))'), p.floor === null ? '—' : C.money(p.floor)],
      [t('Margin', 'Margin'), p.margin === null ? '—' : C.pct(p.margin)]);
    const verdict = p.passesFloor === null
      ? '<p class="tb-verdict warn">' + esc(p.missingCost ? t('No cost yet: margin and floor cannot be checked', 'ยังไม่มีต้นทุน คำนวณ margin และ floor ไม่ได้') : t('Add a price to every line', 'ใส่ราคาให้ครบทุกบรรทัด')) + '</p>'
      : p.passesFloor ? '<p class="tb-verdict good">✓ ' + t('Passes the floor', 'ผ่าน floor') + '</p>' : '<p class="tb-verdict bad">✗ ' + t('Below the floor', 'ต่ำกว่า floor') + '</p>';
    const ceilingNote = p.linesOverCeiling ? '<p class="tb-verdict bad">' + C.num(p.linesOverCeiling) + t(' line(s) over the ceiling', ' บรรทัดเกินเพดานราคา') + '</p>' : '';
    const lineFloor = p.linesBelowFloor ? '<p class="tb-verdict bad">' + C.num(p.linesBelowFloor) + t(' line(s) below their floor', ' บรรทัดต่ำกว่า floor ของบรรทัด') + '</p>' : '';
    return '<dl class="tb-totals">' + rowsHtml.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>' + verdict + lineFloor + ceilingNote;
  }

  function quoteEditor(d, readOnly) {
    const seeCost = canSeeCost(), p = priceDraft(d);
    const names = customerNames();
    const skus = soldSkus();
    const lineRows = p.lines.map((l, i) => {
      const c = lineComputed(l, seeCost);
      return '<tr class="tb-qline' + (c.tone ? ' tb-qline-' + c.tone : '') + '"><td class="tb-sku"><strong>' + esc(l.sku) + '</strong><small>' + esc(d.lines[i].name || productLabel(l.sku)) + '</small>' + (l.kind === 'service' ? '<small class="pill">' + t('Service', 'ค่าบริการ') + '</small>' : '') + '</td>' +
        '<td><input class="tb-input" data-tb-q="qty" data-i="' + i + '" type="number" min="0" step="any" inputmode="decimal" value="' + esc(l.qty) + '"' + (readOnly ? ' disabled' : '') + ' aria-label="' + esc(t('Quantity', 'จำนวน') + ' ' + l.sku) + '"><small class="muted">' + esc(d.lines[i].unit || productUnit(l.sku)) + '</small></td>' +
        '<td><input class="tb-input" data-tb-q="unit_price" data-i="' + i + '" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(d.lines[i].unit_price ?? '') + '" placeholder="' + esc(l.suggested_price === null ? '' : C.round2(l.suggested_price)) + '"' + (readOnly ? ' disabled' : '') + ' aria-label="' + esc(t('Unit price', 'ราคาต่อหน่วย') + ' ' + l.sku) + '">' +
        (l.suggested_price !== null && seeCost ? '<small class="muted">' + esc(t('Suggested ', 'ราคาแนะนำ ') + C.money(l.suggested_price) + ' (' + t('cost ', 'ต้นทุน ') + C.money(l.unit_cost) + ' × ' + C.num(l.markup, 2) + ')') + '</small>' : '') + '</td>' +
        (seeCost ? '<td>' + (l.unit_cost === null ? '<span class="muted">' + t('No cost', 'ยังไม่มีต้นทุน') + '</span>' : C.money(l.unit_cost)) + '</td>' : '') +
        '<td id="tb-ql-total-' + i + '">' + c.total + '</td>' + (seeCost ? '<td id="tb-ql-margin-' + i + '">' + c.margin + '</td>' : '') +
        '<td id="tb-ql-warn-' + i + '">' + c.warn + '</td>' +
        (readOnly ? '' : '<td><button type="button" class="button secondary tb-icon" data-tb="q-remove" data-i="' + i + '" aria-label="' + esc(t('Remove line ', 'ลบบรรทัด ') + l.sku) + '">✕</button></td>') + '</tr>';
    });
    const headers = [t('Product', 'สินค้า'), t('Qty', 'จำนวน'), t('Unit price', 'ราคา/หน่วย')].concat(seeCost ? [t('Unit cost', 'ต้นทุน/หน่วย')] : [], [t('Line total', 'รวมบรรทัด')], seeCost ? [t('Margin', 'Margin')] : [], [t('Checks', 'ตรวจสอบ')], readOnly ? [] : ['']);
    const addRow = readOnly ? '' : '<div class="tb-qadd"><label>' + t('Add SKU or service (77/88/99)', 'เพิ่มสินค้าหรือค่าบริการ (77/88/99)') + '<input id="tb-q-sku" list="tb-q-skus" autocomplete="off" placeholder="' + esc(t('Type code or name', 'พิมพ์รหัสหรือชื่อ')) + '"></label><datalist id="tb-q-skus">' + skus.map((x) => '<option value="' + esc(x.sku) + '">' + esc(productLabel(x.sku)) + '</option>').join('') + '</datalist>' +
      '<label>' + t('Qty', 'จำนวน') + '<input id="tb-q-qty" type="number" min="0" step="any" inputmode="decimal" value="1"></label><button type="button" class="button" data-tb="q-add">+ ' + t('Add line', 'เพิ่มบรรทัด') + '</button></div>';
    const header = '<div class="tb-form tb-qhead"><label>' + t('Customer', 'ลูกค้า') + ' *<input data-tb-q="customer" list="tb-customers-q" value="' + esc(d.customer) + '"' + (readOnly ? ' disabled' : '') + ' autocomplete="off"></label><datalist id="tb-customers-q">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<label>' + t('Salesperson', 'พนักงานขาย') + '<select data-tb-q="owner"' + (readOnly || isSales() ? ' disabled' : '') + '>' + ownerOptions(d.owner) + '</select></label>' +
      '<label>' + t('Labour hours', 'ชั่วโมงแรงงาน') + '<input data-tb-q="labour_hours" type="number" min="0" step="0.25" inputmode="decimal" value="' + esc(d.labour_hours) + '"' + (readOnly ? ' disabled' : '') + '></label></div>';
    const ruleNote = '<p class="note">' + (d.rules ? t('Figures use the rules saved on this quote.', 'ตัวเลขใช้กฎที่บันทึกไว้กับใบนี้') : t('Figures use the current rules; they are stored on the quote when you save it.', 'ตัวเลขใช้กฎปัจจุบัน และจะถูกเก็บไว้กับใบเมื่อบันทึก')) + ' ' +
      t('Minimum margin ', 'margin ขั้นต่ำ ') + C.pct(draftRules(d).min_margin) + ' · ' + t('ceiling = market price × 1.1', 'เพดาน = ราคาตลาด × 1.1') + '</p>';
    return header + addRow +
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
      return head + actions + convert + '<section class="panel tb-quote tb-print-area">' + printHead + quoteEditor(ui.draft, readOnly) + '</section>';
    }
    const list = visibleQuotes().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const q = ui.quoteSearch.trim().toLowerCase();
    const shown = q ? list.filter((x) => String(x.id).toLowerCase().includes(q) || String(x.customer || '').toLowerCase().includes(q)) : list;
    const toolbar = '<div class="tb-toolbar">' + (canEditQuotes() ? '<button type="button" class="button" data-tb="q-new">+ ' + t('New quotation', 'สร้างใบเสนอราคา') + '</button>' : '') + (list.length ? quoteExportMenu(null) : '') + (isSales() ? '' : '<button type="button" class="button secondary" data-tb="open-rules">' + t('Pricing rules', 'กฎราคา (markup / margin)') + '</button>') + '</div>' +
      (list.length ? '<label class="tb-search">' + t('Search customer or QT number', 'ค้นหาชื่อลูกค้าหรือเลข QT') + '<input id="tb-quote-search" type="search" value="' + esc(ui.quoteSearch) + '" autocomplete="off"></label>' : '');
    if (!list.length) return head + toolbar + needsData(isSales() ? t('You have no quotations yet.', 'ยังไม่มีใบเสนอราคาของคุณ') : t('No quotations yet.', 'ยังไม่มีใบเสนอราคา'));
    const seeCost = canSeeCost();
    const statusLabel = (x) => x.status === 'accepted' ? '<span class="pill good">' + t('Accepted', 'ลูกค้าตกลง') + (x.order_id ? ' · ' + esc(x.order_id) : '') + '</span>' : '<span class="pill">' + t('Sent', 'เสนอแล้ว') + '</span>';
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
      set('tb-ql-total-' + i, c.total); set('tb-ql-margin-' + i, c.margin); set('tb-ql-warn-' + i, c.warn);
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
      ...(existing || {}), id: d.id || undefined, customer: d.customer.trim(), owner: d.owner || '', status: existing?.status || 'sent', labour_hours: d.labour_hours,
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
  function quoteCsv(ids) {
    const seeCost = canSeeCost();
    const head = ['quote', 'date', 'customer', 'salesperson', 'status', 'line', 'sku', 'name', 'qty', 'unit', 'unit_price', 'line_total'].concat(seeCost ? ['unit_cost', 'line_cost', 'floor'] : [], ['ceiling', 'below_floor', 'over_ceiling']);
    const rows = [head];
    for (const id of ids) {
      const q = S().get('quotes', id);
      if (!q) continue;
      for (const l of quoteLines(id)) rows.push([q.id, localDay(q.created_at), q.customer, q.owner ? personName(q.owner) : '', q.status, l.pos, l.sku, l.name, l.qty, l.unit, r2(l.unit_price), r2(l.line_price)].concat(seeCost ? [r2(l.unit_cost), r2(l.line_cost), r2(l.floor)] : [], [r2(l.ceiling), l.below_floor ? 'yes' : 'no', l.over_ceiling ? 'yes' : 'no']));
      if (q.labour_hours) rows.push([q.id, localDay(q.created_at), q.customer, q.owner ? personName(q.owner) : '', q.status, 'labour', '', 'labour hours', q.labour_hours, 'h', r2(q.totals?.labourRate), r2(q.totals?.labourPrice)].concat(seeCost ? ['', '', ''] : [], ['', '', '']));
    }
    return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function quoteSummaryCsv() {
    const seeCost = canSeeCost();
    const rows = [['quote', 'date', 'customer', 'salesperson', 'status', 'total'].concat(seeCost ? ['total_cost', 'floor', 'margin'] : [], ['passes_floor', 'lines_over_ceiling', 'order'])];
    for (const q of visibleQuotes()) {
      const s = q.totals || {};
      rows.push([q.id, localDay(q.created_at), q.customer, q.owner ? personName(q.owner) : '', q.status, r2(s.totalPrice)].concat(seeCost ? [r2(s.totalCost), r2(s.floor), s.margin === null || s.margin === undefined ? '' : Math.round(s.margin * 10000) / 10000] : [], [s.passesFloor === null || s.passesFloor === undefined ? 'unknown' : s.passesFloor ? 'yes' : 'no', s.linesOverCeiling || 0, q.order_id || '']));
    }
    return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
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
    return { today, overduePay, shipToday, latePos, toOrder, staff };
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
    const grid = '<div class="tb-today-grid">' + cards.map(([key, label, n, tone, unitWord]) =>
      '<button type="button" class="tb-today-card' + (n ? ' tb-tone-' + tone : ' tb-tone-calm') + '" data-tb="today-open" data-key="' + key + '" aria-expanded="' + (ui.todayOpen === key) + '">' +
      '<span class="tb-today-label">' + esc(label) + '</span><strong>' + C.num(n) + '</strong><small>' + esc(n ? unitWord : t('Nothing to do', 'ไม่มีรายการ')) + '</small></button>').join('') + '</div>';

    let list = '';
    const open = (kind, id) => '<button type="button" class="row-action" data-tb="open-card" data-kind="' + kind + '" data-id="' + esc(id) + '">' + esc(id) + ' →</button>';
    if (ui.todayOpen === 'pay') list = listPanel(t('Payment overdue', 'ค้างจ่ายเกินกำหนด'), d.overduePay.map((o) => [open('order', o.id), esc(o.customer || '—'), esc(t('due ', 'กำหนด ') + nowLabel(o.payment_due) + ' · ' + t('late ', 'เลย ') + daysLabel(SQ().daysBetween(o.payment_due, d.today))), esc(SQ().balanceDue(o) === null ? t('Balance unknown (no total)', 'ไม่ทราบยอดค้าง (ยังไม่ใส่ยอดรวม)') : t('Balance ', 'ค้าง ') + C.money(SQ().balanceDue(o)))]));
    if (ui.todayOpen === 'ship') list = listPanel(t('To deliver today', 'ต้องส่งวันนี้'), d.shipToday.map((o) => [open('order', o.id), esc(o.customer || '—'), esc(lbl(ORDER_STEP_LABELS, o.status) + ' · ' + lbl(DELIVERY_LABELS, o.delivery_method)), o.delivery_date < d.today ? '<span class="pill bad">' + esc(t('Overdue ', 'เลยนัด ') + daysLabel(SQ().daysBetween(o.delivery_date, d.today))) + '</span>' : '<span class="pill warn">' + t('Today', 'วันนี้') + '</span>']));
    if (ui.todayOpen === 'late') list = listPanel(t('Incoming stock late', 'ของสั่งเข้าที่มาช้า'), d.latePos.map((p) => [open('po', p.id), esc(p.sku + ' · ' + productLabel(p.sku)), esc(lbl(PO_STEP_LABELS, p.status)), esc(t('expected ', 'ควรถึง ') + nowLabel(poExpected(p)))]));
    if (ui.todayOpen === 'order') list = listPanel(t('Order today', 'ของที่ต้องสั่งวันนี้'), d.toOrder.map((x) => ['<strong>' + esc(x.sku) + '</strong>', esc(productLabel(x.sku)), esc(t('lasts ', 'เหลือใช้ ') + coverLabel(x.cover)), esc(t('order ', 'สั่ง ') + C.num(x.orderQty, 2) + ' ' + productUnit(x.sku))]),
      '<button type="button" class="button" data-tb="goto-stock-order">' + t('Open Stock → Order today', 'ไปหน้าสต็อก → ต้องสั่งวันนี้') + ' →</button>');
    return head + grid + list;
  }
  function listPanel(title, rows, footer) {
    return C.panel(title, rows.length ? '<ul class="tb-today-list">' + rows.map((cells) => '<li>' + cells.map((c) => '<span>' + c + '</span>').join('') + '</li>').join('') + '</ul>' + (footer || '') : '<p class="empty">' + t('Nothing here today.', 'วันนี้ไม่มีรายการ') + '</p>');
  }

  /* ---------- page: rules ---------- */

  function rulesView(embedded) {
    const r = rules(), editable = isManagement(), D = SQ().DEFAULT_RULES;
    const groups = [...new Set(soldSkus().map((x) => SQ().groupOf(x.sku)))].filter((g) => !SQ().SERVICE_GROUPS.includes(g)).sort();
    const dis = editable ? '' : ' disabled';
    const numField = (name, label, value, def, opts = {}) => '<label>' + esc(label) + '<input name="' + name + '" type="number" inputmode="decimal" min="' + (opts.min ?? 0) + '"' + (opts.max !== undefined ? ' max="' + opts.max + '"' : '') + ' step="' + (opts.step || 'any') + '" value="' + esc(value) + '"' + dis + '><small class="muted">' + esc(t('Default ', 'ค่าเริ่มต้น ') + def) + '</small></label>';
    const pct = (v) => Math.round(v * 10000) / 100;
    const saved = S().get('settings', 'rules');
    const head = embedded ? '<p class="note">' + (editable ? t('Every value here feeds the stock and quotation pages. Saved quotations keep the rules they were made with.', 'ทุกค่าที่นี่ใช้ในหน้าสต็อกและใบเสนอราคา ใบเสนอราคาที่บันทึกแล้วเก็บกฎ ณ วันที่ออกใบไว้') : t('Read only: only management can change these rules.', 'อ่านอย่างเดียว เฉพาะผู้บริหารแก้กฎได้')) + '</p>' : C.heading(t('Settings', 'ตั้งค่า'), t('Pricing and stock rules', 'กฎการคำนวณราคาและสต็อก'),
      editable ? t('Every value here feeds the stock and quotation pages. Saved quotations keep the rules they were made with.', 'ทุกค่าที่นี่ใช้ในหน้าสต็อกและใบเสนอราคา ใบเสนอราคาที่บันทึกแล้วเก็บกฎ ณ วันที่ออกใบไว้')
        : t('Read only: only management can change these rules.', 'อ่านอย่างเดียว เฉพาะผู้บริหารแก้กฎได้'));
    const rate = SQ().labourRate({ techRate: r.tech_rate, overheadRate: r.overhead_rate, utilisation: r.utilisation });
    return head + '<p class="callout">' + t('Defaults are the worked example and the reviewed prototype settings, pending client confirmation.', 'ค่าเริ่มต้นมาจากตัวอย่างที่คำนวณไว้และค่าจากต้นแบบที่ทบทวนแล้ว รอลูกค้ายืนยัน') +
      (saved ? ' ' + t('Last saved ', 'บันทึกล่าสุด ') + esc(nowLabel(saved.updated_at)) : '') + '</p>' +
      '<form data-tb-form="rules" class="tb-rules">' +
      C.panel(t('Prices and margin', 'ราคาและ margin'), '<div class="tb-form">' +
        numField('markup_default', t('Markup, all groups (× cost)', 'Markup ทุกกลุ่ม (× ต้นทุน)'), r.markup_default, D.markup_default, { step: '0.01', min: 0.01 }) +
        numField('min_margin', t('Minimum margin (%)', 'Margin ขั้นต่ำ (%)'), pct(r.min_margin), pct(D.min_margin) + '%', { step: '0.1', max: 99 }) + '</div>' +
        (groups.length ? '<h3 class="tb-sub">' + t('Markup by product group (blank = all groups)', 'Markup รายกลุ่มสินค้า (เว้นว่าง = ใช้ค่าทุกกลุ่ม)') + '</h3><div class="tb-form tb-form-dense">' +
          groups.map((g) => '<label>' + esc(C.groupLabel(g)) + '<input name="markup_' + esc(g) + '" type="number" inputmode="decimal" min="0.01" step="0.01" value="' + esc(r.markup_by_group[g] ?? '') + '" placeholder="' + esc(r.markup_default) + '"' + dis + '></label>').join('') + '</div>' : '')) +
      C.panel(t('Labour', 'ค่าแรง'), '<div class="tb-form">' +
        numField('tech_rate', t('Technician pay (baht / hour)', 'ค่าช่าง (บาท/ชม.)'), r.tech_rate, D.tech_rate) +
        numField('overhead_rate', t('Overhead (baht / hour)', 'Overhead (บาท/ชม.)'), r.overhead_rate, D.overhead_rate) +
        numField('utilisation', t('Utilisation (%)', 'Utilisation (%)'), pct(r.utilisation), pct(D.utilisation) + '%', { step: '1', min: 1, max: 100 }) + '</div>' +
        '<p class="note" id="tb-rate-preview">' + esc(t('Labour price per hour = (pay + overhead) ÷ utilisation = ', 'ค่าแรงต่อชั่วโมง = (ค่าช่าง + overhead) ÷ utilisation = ') + '(' + C.num(r.tech_rate, 2) + ' + ' + C.num(r.overhead_rate, 2) + ') ÷ ' + C.num(r.utilisation, 2) + ' = ' + C.money(rate)) + '</p>') +
      C.panel(t('Stock', 'สต็อก'), '<div class="tb-form">' +
        numField('safety_days', t('Safety stock (days of usage)', 'สต็อกกันขาด (จำนวนวันของอัตราใช้)'), r.safety_days, D.safety_days + t(' days', ' วัน')) +
        numField('review_days', t('Review period (days)', 'รอบทบทวน (วัน)'), r.review_days, D.review_days + t(' days', ' วัน'), { step: '1' }) +
        numField('push_days', t('Push to sell above (days of cover)', 'เกณฑ์เร่งขาย (วันที่สต็อกพอใช้)'), r.push_days, D.push_days + t(' days', ' วัน'), { step: '1' }) +
        numField('lead_days_normal', t('Lead time, normal (days)', 'Lead time ปกติ (วัน)'), r.lead_days_normal, D.lead_days_normal + t(' days', ' วัน'), { step: '1', max: 365 }) +
        numField('lead_days_special', t('Lead time, special order (days)', 'Lead time สั่งพิเศษ (วัน)'), r.lead_days_special, D.lead_days_special + t(' days', ' วัน'), { step: '1', max: 365 }) + '</div>' +
        (groups.length ? '<h3 class="tb-sub">' + t('Groups made or bought to order (special lead time, never in "order today")', 'กลุ่มที่สั่งตามออเดอร์ (ใช้ lead time สั่งพิเศษ และไม่ขึ้นในรายการต้องสั่ง)') + '</h3><div class="tb-checks">' +
          groups.map((g) => '<label class="tb-check"><input type="checkbox" name="special_' + esc(g) + '"' + (r.special_order_groups.includes(g) ? ' checked' : '') + dis + '> ' + esc(C.groupLabel(g)) + '</label>').join('') + '</div>' : '')) +
      C.panel(t('Who sees costs', 'ใครเห็นต้นทุน'), '<label class="tb-switch"><input type="checkbox" name="sales_see_cost" role="switch"' + (r.sales_see_cost ? ' checked' : '') + dis + '><span>' + t('Sales team sees cost and margin', 'ฝ่ายขายเห็นต้นทุน') + '</span></label>' +
        '<p class="note">' + t('Off: the supervisor and salespeople see pass / fail against the floor only, no cost or margin figures.', 'ปิด: หัวหน้าฝ่ายขายและพนักงานขายเห็นแค่ ผ่าน/ไม่ผ่าน floor ไม่เห็นตัวเลขต้นทุนและ margin') + '</p>') +
      (editable ? '<div class="tb-toolbar tb-sticky-actions"><button class="button" type="submit">' + t('Save rules', 'บันทึกกฎ') + '</button><button class="button secondary" type="button" data-tb="rules-reset">' + t('Reset to defaults', 'คืนค่าเริ่มต้น') + '</button></div>' : '') +
      '</form>';
  }

  function saveRules(form) {
    if (!isManagement()) return;
    const v = formValues(form), bad = [];
    const n = (key, { min = 0, max = Infinity, integer = false, pct = false } = {}) => {
      const x = Number(v[key]);
      if (v[key] === '' || !Number.isFinite(x) || x < min || x > max || (integer && !Number.isInteger(x))) { bad.push(key); return null; }
      return pct ? x / 100 : x;
    };
    const values = {
      markup_default: n('markup_default', { min: 0.01 }),
      min_margin: n('min_margin', { max: 99, pct: true }),
      tech_rate: n('tech_rate'), overhead_rate: n('overhead_rate'),
      utilisation: n('utilisation', { min: 1, max: 100, pct: true }),
      safety_days: n('safety_days'), review_days: n('review_days', { integer: true }), push_days: n('push_days', { integer: true }),
      lead_days_normal: n('lead_days_normal', { integer: true, max: 365 }), lead_days_special: n('lead_days_special', { integer: true, max: 365 }),
      markup_by_group: {}, special_order_groups: [],
      sales_see_cost: !!form.elements.sales_see_cost?.checked,
    };
    for (const el of form.elements) {
      if (el.name && el.name.startsWith('markup_') && el.name !== 'markup_default' && el.value.trim() !== '') {
        const x = Number(el.value);
        if (!(x > 0)) bad.push(el.name); else values.markup_by_group[el.name.slice(7)] = x;
      }
      if (el.name && el.name.startsWith('special_') && el.checked) values.special_order_groups.push(el.name.slice(8));
    }
    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    if (bad.length) {
      for (const name of bad) form.elements[name]?.setAttribute('aria-invalid', 'true');
      form.elements[bad[0]]?.focus();
      return C.toast(t('Check the highlighted values.', 'ตรวจค่าที่ขึ้นกรอบแดง'));
    }
    S().save('settings', { id: 'rules', values });
    C.toast(t('Rules saved.', 'บันทึกกฎแล้ว'));
    C.render();
  }

  function addQuoteLine() {
    if (!ui.draft || !canEditQuotes()) return;
    const box = document.getElementById('tb-q-sku'), qtyBox = document.getElementById('tb-q-qty');
    const sku = String(box?.value || '').trim().toUpperCase(), qty = Number(qtyBox?.value);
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
    const onQuoteField = (e) => {
      const el = e.target.closest && e.target.closest('[data-tb-q]');
      if (!el || !ui.draft) return;
      const key = el.dataset.tbQ, d = ui.draft;
      if (key === 'customer') d.customer = el.value;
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
      if (action === 'rules-reset') {
        if (!isManagement()) return;
        if (!root.confirm(t('Put every rule back to its default value?', 'คืนค่ากฎทั้งหมดเป็นค่าเริ่มต้นหรือไม่?'))) return;
        S().remove('settings', 'rules');
        C.toast(t('Rules reset to defaults.', 'คืนค่าเริ่มต้นแล้ว'));
        C.render();
        return;
      }
      if (action === 'q-new') { if (!canEditQuotes()) return; ui.quoteOpen = 'new'; ui.draft = newDraft(); ui.convertQuote = ''; C.render(); window.scrollTo(0, 0); return; }
      if (action === 'q-open') { ui.quoteOpen = b.dataset.id; ui.draft = null; ui.convertQuote = ''; C.render(); window.scrollTo(0, 0); return; }
      if (action === 'q-close') { ui.quoteOpen = ''; ui.draft = null; ui.convertQuote = ''; C.render(); return; }
      if (action === 'q-add') { addQuoteLine(); return; }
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
      if (action === 'open-rules') { ui.stockTab = 'rules'; goTo('stock'); return; }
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
