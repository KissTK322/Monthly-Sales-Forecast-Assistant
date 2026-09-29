/* tests/store.test.cjs — js/store.js: collections, ids, status events, the
 * demo namespace (never persisted, never in a backup) and backup round trip.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryAdapter } = require('../js/store.js');

const clock = () => { let n = 0; return () => '2026-09-30T08:00:' + String(n++).padStart(2, '0') + '.000Z'; };

test('save assigns readable ids per collection and keeps timestamps', async () => {
  const store = createStore({ adapter: memoryAdapter(), now: clock() });
  await store.ready;
  const a = store.save('orders', { customer: 'ลูกค้าตัวอย่าง 01' });
  const b = store.save('orders', { customer: 'ลูกค้าตัวอย่าง 02' });
  assert.deepStrictEqual([a.id, b.id], ['SO-0001', 'SO-0002']);
  assert.ok(a.created_at && a.updated_at);
  assert.strictEqual(store.get('orders', 'SO-0002').customer, 'ลูกค้าตัวอย่าง 02');
  assert.strictEqual(store.remove('orders', 'SO-0001'), true);
  assert.deepStrictEqual(store.list('orders').map((o) => o.id), ['SO-0002']);
  assert.throws(() => store.save('nope', {}), /Unknown collection/);
});

test('status events come back in time order for one entity', async () => {
  const store = createStore({ adapter: memoryAdapter(), now: clock() });
  store.addStatusEvent({ entity_type: 'order', entity_id: 'SO-0001', from: null, to: 'received', by: 'ผู้บริหาร' });
  store.addStatusEvent({ entity_type: 'order', entity_id: 'SO-0002', from: null, to: 'received', by: 'x' });
  store.addStatusEvent({ entity_type: 'order', entity_id: 'SO-0001', from: 'received', to: 'production', by: 'ผู้บริหาร', note: 'เริ่มรีดลอน' });
  const ev = store.eventsFor('order', 'SO-0001');
  assert.deepStrictEqual(ev.map((e) => e.to), ['received', 'production']);
  assert.strictEqual(ev[1].note, 'เริ่มรีดลอน');
});

test('records persist through the adapter and reload', async () => {
  const adapter = memoryAdapter();
  const a = createStore({ adapter, now: clock() });
  a.save('products_extra', { id: '01-208', unit_cost: 50 });
  await new Promise((r) => setTimeout(r, 0));
  const b = createStore({ adapter, now: clock() });
  await b.ready;
  assert.strictEqual(b.get('products_extra', '01-208').unit_cost, 50);
});

test('demo namespace: separate, never persisted, never in the backup', async () => {
  const adapter = memoryAdapter();
  const store = createStore({ adapter, now: clock() });
  store.save('orders', { customer: 'real' });
  store.enterDemo({ orders: [{ id: 'SO-9001', customer: 'ลูกค้าตัวอย่าง 01' }] });
  assert.strictEqual(store.isDemo(), true);
  assert.deepStrictEqual(store.list('orders').map((o) => o.customer), ['ลูกค้าตัวอย่าง 01']);
  store.save('orders', { customer: 'made in demo' });
  const backup = store.exportBackup();
  assert.deepStrictEqual(backup.collections.orders.map((o) => o.customer), ['real']);
  await new Promise((r) => setTimeout(r, 0));
  const saved = await adapter.load();
  assert.deepStrictEqual(saved.orders.map((o) => o.customer), ['real']);
  store.exitDemo();
  assert.deepStrictEqual(store.list('orders').map((o) => o.customer), ['real']);
});

test('backup round trip replaces the real records', async () => {
  const src = createStore({ adapter: memoryAdapter(), now: clock() });
  src.save('forecast_snapshots', { id: '2026-09|02', base: 100, low: 80, high: 125 });
  const dst = createStore({ adapter: memoryAdapter(), now: clock() });
  dst.save('orders', { customer: 'old' });
  dst.importBackup(JSON.parse(JSON.stringify(src.exportBackup())));
  assert.strictEqual(dst.list('orders').length, 0);
  assert.strictEqual(dst.get('forecast_snapshots', '2026-09|02').base, 100);
  assert.throws(() => dst.importBackup({}), /Not a store backup/);
});
