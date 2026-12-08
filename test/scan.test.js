import test from 'node:test';
import assert from 'node:assert/strict';
import '../import.js';
import { handleScan, SCHEMA } from '../api/_lib/scan.js';
const I = globalThis.YetImport;

const blank = { room: null, mark: 'none', note: null, reading_now: null, reading_before: null, qty: null, area: null, share: null, base: null, used: null, diff: null, tariff: null, amount: null, doubt: null };
const r = (o) => ({ ...blank, ...o });
// То, что модель должна вернуть по фото (фрагменты декабрьских расчётов).
const rent = { kind: 'rent', date_from: null, date_to: '01.12.2026', total: 2_116_970, rows: [
  r({ name: 'Товарищество с ограниченной ответственностью "КаР-Тел"', amount: 116000, mark: 'paid' }),
  r({ name: 'Акционерное общество "Кселл"', amount: 154000, mark: 'paid' }),
  r({ name: 'Товарищество с ограниченной ответственностью "МЕРТСАН"', amount: 1846970, mark: 'unpaid', note: '−301 600 = 1 545 370' })
] };
const power = { kind: 'electricity', date_from: '30.10.2026', date_to: '30.11.2026', total: null, rows: [
  r({ name: 'ТОО " МЕРТСАН"', room: 'Скл №1', reading_now: 410, reading_before: 307, qty: 103, tariff: 55.31, amount: 5696.93 }),
  r({ name: 'ТОО " МЕРТСАН"', room: 'Скл №8', reading_now: 280, reading_before: 280, qty: 0, tariff: 55.31, amount: 0 }),
  r({ name: 'ТОО " Айс Prof"', room: 'Скл №4', reading_now: 24629, reading_before: 22654, qty: 1975, tariff: 55.31, amount: 109237.3 }),
  r({ name: 'ТОО " Айс Prof"', room: 'Холостой ход', qty: 759, tariff: 55.31, amount: 41980.29 })
] };
const gas = { kind: 'gas', date_from: '30.10.2026', date_to: '30.11.2026', total: null, rows: [
  r({ name: 'ТОО "Айс Prof"', room: 'Скл № 1А', area: 80, diff: 26, tariff: 68.88, amount: 1790.88 }),
  r({ name: 'ТОО "Ормис"', room: 'Офис № 6;7', area: 22, share: 11, base: 481, used: 52.91, diff: 507, tariff: 68.88, amount: 3644.4408 })
] };
const sheets = (...scans) => scans.map(s => I.fromScan(s, '2026-12-08'));

test('photo tables go through the same parser as Excel', () => {
  const p = I.parse(sheets(rent, power, gas));
  assert.equal(p.rent.period, '2026-12');
  assert.equal(p.rent.total, 2_116_970);
  assert.deepEqual(p.rent.rows.map(x => [x.amount, x.mark]), [[116000, true], [154000, true], [1846970, false]]);
  assert.equal(p.electricity.period, '2026-11');
  assert.deepEqual(p.electricity.rows.map(x => [x.name, x.room, x.before, x.now, x.amount]), [
    ['ТОО " МЕРТСАН"', 'Скл №1', 307, 410, 5696.93], ['ТОО " МЕРТСАН"', 'Скл №8', 280, 280, 0],
    ['ТОО " Айс Prof"', 'Скл №4', 22654, 24629, 109237.3], ['ТОО " Айс Prof"', 'Холостой ход', null, null, 41980.29]]);
  assert.deepEqual(p.gas.rows.map(x => [x.room, x.area, x.qty, x.amount]), [['Скл № 1А', 80, 26, 1790.88], ['Офис № 6;7', 22, 52.91, 3644.44]]);
  assert.ok([...p.electricity.rows, ...p.gas.rows].every(x => !x.issues.length), 'printed rounding is not flagged');
});
test('the plan matches names written in full and marks the handwritten note', () => {
  const plan = I.plan(I.parse(sheets(rent)), { version: 1, clients: [{ id: 'k', name: 'ТОО "КарТел"', active: true }], items: [], invoices: [], payments: [], dueDay: 10 });
  assert.equal(plan.rows[0].clientId, 'k');
  assert.match(plan.rows[2].hints.join(), /301 600/);
  assert.equal(plan.warnings.length, 0, 'rows add up to the printed total');
});
test('a misread digit is caught by the arithmetic checks', () => {
  const bad = structuredClone(power); bad.rows[0].reading_now = 416;
  assert.match(I.parse(sheets(bad)).electricity.rows[0].issues.join(), /показания дают 109/);
  const wrongTotal = { ...rent, total: 2_000_000 };
  assert.match(I.plan(I.parse(sheets(wrongTotal)), { version: 1, clients: [], items: [], invoices: [], payments: [], dueDay: 10 }).warnings.join(), /Итого/);
});
test('doubts reported by the model become warnings on the row', () => {
  const unsure = structuredClone(gas); unsure.rows[1].doubt = 'последняя цифра площади размыта';
  assert.match(I.parse(sheets(unsure)).gas.rows[1].issues.join(), /Офис № 6;7: не уверен.*размыта/);
});
test('a photo of something else gives no table; missing dates fall back to today', () => {
  assert.deepEqual(I.fromScan({ kind: 'other', rows: [] }), []);
  assert.throws(() => I.parse(sheets({ kind: 'other', rows: [] })));
  assert.equal(I.parse(sheets({ ...rent, date_to: 'декабрь' })).rent.period, '2026-12');
});

test('the scan endpoint needs the private link and a sane image', async () => {
  const ID = 'a'.repeat(64), scan = async () => ({ kind: 'other', rows: [] });
  const call = (o) => handleScan({ allowedId: ID, id: ID, method: 'POST', body: { image: 'abc', mediaType: 'image/jpeg' }, scan, ...o });
  assert.equal((await call()).status, 200);
  assert.equal((await call({ id: 'b'.repeat(64) })).status, 404);
  assert.equal((await call({ allowedId: undefined, id: undefined })).status, 404);
  assert.equal((await call({ method: 'GET' })).status, 405);
  assert.equal((await call({ body: { image: 'abc', mediaType: 'application/pdf' } })).status, 400);
  assert.equal((await call({ body: { image: 'a'.repeat(4_000_001), mediaType: 'image/jpeg' } })).status, 400);
});
test('every field of the schema is required, as structured outputs demand', () => {
  const check = (s) => { if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(check); } if (s.items) check(s.items); };
  check(SCHEMA);
});
