import test from 'node:test';
import assert from 'node:assert/strict';
import '../ledger.js';
const L = globalThis.YetLedger;
const inv = (id, clientId, period, amount, kind) => ({ id, clientId, period, amount, kind });
const data = () => ({
  clients: [{ id: 'a', name: 'Альфа', active: true }, { id: 'b', name: 'Бета', active: true }, { id: 'z', name: 'Архивный', active: false }],
  invoices: [inv('a1', 'a', '2026-12', 100), inv('a2', 'a', '2026-12', 50.5, 'gas'), inv('a0', 'a', '2026-11', 70, 'electricity'), inv('b1', 'b', '2026-12', 200)],
  payments: [{ id: 'p', invoiceId: 'b1', amount: 200 }]
});

test('one row per payer: this month, debt of earlier months, debtors first', () => {
  const rows = L.summary(data(), '2026-12');
  assert.deepEqual(rows.map(r => [r.client.id, r.billed, r.due, r.earlier, r.kinds]), [['a', 150.5, 150.5, 70, ['rent', 'gas']], ['b', 200, 0, 0, ['rent']]]);
});
test('archived payers appear only while they owe something', () => {
  const d = data(); d.invoices.push(inv('z1', 'z', '2026-10', 10));
  assert.ok(L.summary(d, '2026-12').some(r => r.client.id === 'z'));
});
test('paying a payer for a month settles every open charge of that month only', () => {
  const d = data(); d.payments.push({ id: 'part', invoiceId: 'a1', amount: 40 });
  const added = L.payments(d, 'a', '2026-12', '2026-12-04');
  assert.deepEqual(added.map(p => [p.invoiceId, p.amount, p.date]), [['a1', 60, '2026-12-04'], ['a2', 50.5, '2026-12-04']]);
});
test('payment ids are stable, so the same tap on two phones is one payment', () => {
  const first = L.payments(data(), 'a', '2026-12', '2026-12-04'), second = L.payments(data(), 'a', '2026-12', '2026-12-05');
  assert.deepEqual(first.map(p => p.id), second.map(p => p.id));
  const d = data(); d.payments.push({ ...first[0], amount: 1 });
  assert.notEqual(L.payments(d, 'a', '2026-12', '2026-12-04')[0].id, first[0].id);
});
