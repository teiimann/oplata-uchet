import test from 'node:test';
import assert from 'node:assert/strict';
import '../sync.js';
const S = globalThis.YetSync;
const reg = (o = {}) => ({ version: 1, clients: [], items: [], invoices: [], payments: [], dueDay: 10, ...o });
const pay = (id, amount = 100, invoiceId = 'v1') => ({ id, invoiceId, amount });
const ids = (list) => list.map(x => x.id).sort();

test('first connection keeps records from both devices', () => {
  const m = S.merge(null, reg({ payments: [pay('mine')] }), reg({ payments: [pay('theirs')] }));
  assert.deepEqual(ids(m.payments), ['mine', 'theirs']);
});
test('new records added on both devices after a sync survive', () => {
  const base = reg({ payments: [pay('a')] });
  const m = S.merge(base, reg({ payments: [pay('a'), pay('b')] }), reg({ payments: [pay('a'), pay('c')] }));
  assert.deepEqual(ids(m.payments), ['a', 'b', 'c']);
});
test('a deletion is not resurrected by the other copy', () => {
  const base = reg({ payments: [pay('a'), pay('b')] });
  assert.deepEqual(ids(S.merge(base, reg({ payments: [pay('a')] }), base).payments), ['a']);
  assert.deepEqual(ids(S.merge(base, base, reg({ payments: [pay('b')] })).payments), ['b']);
});
test('an untouched local record takes the remote edit, a local edit wins', () => {
  const base = reg({ clients: [{ id: 'c', name: 'old' }], dueDay: 10 });
  const edited = (name, dueDay) => reg({ clients: [{ id: 'c', name }], dueDay });
  assert.deepEqual(S.merge(base, base, edited('remote', 5)), edited('remote', 5));
  assert.deepEqual(S.merge(base, edited('local', 7), edited('remote', 5)), edited('local', 7));
});
test('same month generated on two devices becomes one invoice and keeps payments', () => {
  const inv = (id) => ({ id, itemId: 'i', period: '2026-12', amount: 500 });
  const m = S.merge(reg(), reg({ invoices: [inv('b')], payments: [pay('p', 100, 'b')] }), reg({ invoices: [inv('a')] }));
  assert.deepEqual(ids(m.invoices), ['a']);
  assert.equal(m.payments[0].invoiceId, 'a');
});
test('encryption round-trips and hides the content', async () => {
  const key = S.newKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  const box = await S.encrypt(key, reg({ clients: [{ id: 'c', name: 'Меридиан' }] }));
  assert.ok(!JSON.stringify(box).includes('Меридиан'));
  assert.equal((await S.decrypt(key, box)).clients[0].name, 'Меридиан');
  await assert.rejects(S.decrypt(S.newKey(), box));
  assert.match(await S.idFor(key), /^[0-9a-f]{64}$/);
});

function server() {
  let current = null;
  return {
    async pull() { return current ? { ...current } : { rev: 0, payload: null }; },
    async push(rev, payload) {
      if (rev !== (current?.rev ?? 0)) return false;
      current = { rev: rev + 1, payload }; return true;
    }
  };
}
test('second device receives the history and its additions come back', async () => {
  const key = S.newKey(), api = server();
  const a = await S.cycle({ key, api, base: null, local: reg({ payments: [pay('mine')] }) });
  const b = await S.cycle({ key, api, base: null, local: reg() });
  assert.deepEqual(ids(b.data.payments), ['mine']);
  await S.cycle({ key, api, base: b.base, local: reg({ payments: [pay('mine'), pay('dad')] }) });
  const a2 = await S.cycle({ key, api, base: a.base, local: a.data });
  assert.deepEqual(ids(a2.data.payments), ['dad', 'mine']);
});
test('an empty device does not create an empty cloud registry', async () => {
  const api = server();
  await S.cycle({ key: S.newKey(), api, base: null, local: reg() });
  assert.equal((await api.pull()).rev, 0);
});
test('a write that loses the race is retried, not dropped', async () => {
  const key = S.newKey(), api = server();
  await S.cycle({ key, api, base: null, local: reg({ payments: [pay('a')] }) });
  let raced = false;
  const racing = { pull: api.pull, async push(rev, payload) {
    if (!raced) { raced = true; await api.push(rev, await S.encrypt(key, reg({ payments: [pay('a'), pay('other')] }))); }
    return api.push(rev, payload);
  } };
  const r = await S.cycle({ key, api: racing, base: reg({ payments: [pay('a')] }), local: reg({ payments: [pay('a'), pay('b')] }) });
  assert.deepEqual(ids(r.data.payments), ['a', 'b', 'other']);
});
test('a device that lost its data restores it instead of erasing the cloud', async () => {
  const key = S.newKey(), api = server();
  const a = await S.cycle({ key, api, base: null, local: reg({ payments: [pay('a')] }) });
  const r = await S.cycle({ key, api, base: a.base, local: reg() });
  assert.deepEqual(ids(r.data.payments), ['a']);
  assert.equal((await api.pull()).rev, 1);
});
test('a record added to the returned data after a sync is not treated as deleted', async () => {
  const key = S.newKey(), api = server();
  await S.cycle({ key, api, base: null, local: reg({ payments: [pay('a')] }) });
  const dad = await S.cycle({ key, api, base: null, local: reg() });
  dad.data.payments.push(pay('new')); // приложение дописывает в тот же объект
  const r = await S.cycle({ key, api, base: dad.base, local: dad.data });
  assert.deepEqual(ids(r.data.payments), ['a', 'new']);
});

// Новая версия приложения может добавить разделы, о которых эта ещё не знает.
test('a section this version does not know about survives the merge', () => {
  const premises = [{ id: 'p1', area: 300 }];
  const m = S.merge(reg(), reg(), reg({ premises, note: 'x' }));
  assert.deepEqual(m.premises, premises);
  assert.equal(m.note, 'x');
});
test('records in a new section are merged and deleted like the others', () => {
  const room = (id) => ({ id });
  const base = reg({ premises: [room('a'), room('b')] });
  const m = S.merge(base, reg({ premises: [room('a'), room('mine')] }), reg({ premises: [room('a'), room('b'), room('theirs')] }));
  assert.deepEqual(ids(m.premises), ['a', 'mine', 'theirs']);
});
test('a registry holding only a new section is not treated as empty', async () => {
  const api = server();
  await S.cycle({ key: S.newKey(), api, base: null, local: reg({ premises: [{ id: 'p' }] }) });
  assert.equal((await api.pull()).rev, 1);
});
test('an older version neither reads nor overwrites a newer cloud', async () => {
  const key = S.newKey(), api = server();
  await S.cycle({ key, api, base: null, local: reg({ payments: [pay('a')] }), schema: 2 });
  await assert.rejects(S.cycle({ key, api, base: null, local: reg({ payments: [pay('old')] }), schema: 1 }), /Outdated/);
  assert.equal((await api.pull()).rev, 1);
});
