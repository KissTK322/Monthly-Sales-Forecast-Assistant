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
    if (data.demo && !S().isDemo()) return [];
    const agg = new Map();
    for (const s of data.sales) {
      const a = agg.get(s.sku) || { sku: s.sku, revenue: 0, qty: 0 };
      a.revenue += Number(s.amount) || 0; a.qty += Number(s.quantity) || 0;
      agg.set(s.sku, a);
    }
    return [...agg.values()].sort((a, b) => b.revenue - a.revenue || a.sku.localeCompare(b.sku));
  }
  function productLabel(sku) {
    const p = C.bySku(sku);
    return p ? C.productName(p) : sku;
  }
  function productUnit(sku) {
    const p = C.bySku(sku);
    return p ? C.productUnit(p) : '';
  }

  /* A notice when there is nothing to work from, with the sample-data button. */
  function needsData(message) {
    return '<div class="tb-empty"><p>' + esc(message) + '</p>' + demoButton() + '</div>';
  }
  function demoButton() {
    return '';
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

  function costsView() {
    const list = soldSkus();
    const head = C.heading(t('Data entry', 'กรอกข้อมูล'), t('Cost and stock by SKU', 'ต้นทุนและสต็อกรายสินค้า'),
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
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-tb]');
      if (!b || b.disabled) return;
      const action = b.dataset.tb;
      if (action === 'cost-page') {
        ui.costPage += Number(b.dataset.step);
        C.render();
        document.querySelector('.tb-grid-wrap')?.closest('.panel')?.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -72);
      }
    });
  }

  /* ---------- public ---------- */

  const VIEWS = { costs: costsView };
  enable('costs', ['management', 'supervisor']);

  const TrackB = {
    ids: () => Object.keys(VIEWS),
    tabsFor(r) { return (ROLE_TABS[r] || []).map((id) => [id, ...TAB_LABELS[id]]); },
    init(ctx) { C = ctx; bind(); },
    view(id) {
      if (!C) return '';
      if (!(ROLE_TABS[role()] || []).includes(id)) return C.heading(t('Not available', 'ไม่มีสิทธิ์'), t('This page is not available for this role', 'บทบาทนี้เปิดหน้านี้ไม่ได้'), '');
      if (!S().loaded) return '<p class="note" aria-busy="true">' + t('Loading saved records…', 'กำลังโหลดข้อมูลที่บันทึกไว้…') + '</p>';
      return VIEWS[id]();
    },
    applyStockFileRows,
    rules,
    canSeeCost,
  };
  root.TrackB = TrackB;
})(typeof window === 'undefined' ? globalThis : window);
