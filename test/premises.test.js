import test from 'node:test';
import assert from 'node:assert/strict';
import '../import.js';
import '../premises.js';
const P = globalThis.YetPremises;
const room = (id, area = 300) => ({ id, name: id, area });
const lease = (id, o = {}) => ({ id, premiseId: 'r1', clientId: 'c1', area: null, from: '', to: '', ...o });
const reg = (o = {}) => ({ clients: [{ id: 'c1', name: 'Альфа', active: true }, { id: 'c2', name: 'Бета', active: true }], invoices: [], premises: [room('r1')], leases: [], history: [], ...o });

test('occupancy is calculated for the chosen date', () => {
  const data = reg({ premises: [room('r1', 500)], leases: [lease('a', { area: 300, from: '2026-02-01' }), lease('b', { clientId: 'c2', area: 100, from: '2026-01-01', to: '2026-03-31' })] });
  const at = (date) => P.occupancy(data, date).totals;
  assert.equal(at('2025-12-31').free, 500);
  assert.equal(at('2026-03-31').busy, 400);
  assert.equal(at('2026-04-01').busy, 300);
  assert.equal(at('2026-04-01').free, 200);
  assert.equal(at('2026-04-01').percent, 60);
});
test('a lease without an area takes the whole premise, a block is not counted as rented', () => {
  const data = reg({ premises: [room('r1', 100), room('r2', 50), room('r3', null)], leases: [lease('a'), lease('b', { premiseId: 'r2', clientId: null })] });
  const { rows, totals } = P.occupancy(data, '2026-05-01');
  assert.deepEqual(rows.map(r => r.state), ['busy', 'blocked', 'free']);
  assert.deepEqual([totals.area, totals.busy, totals.blocked, totals.free, totals.noArea], [150, 100, 50, 0, 1]);
});
test('renting more than the premise holds is refused', () => {
  const data = reg({ leases: [lease('a', { area: 200, from: '2026-01-01', to: '2026-06-30' })] });
  assert.match(P.conflict(data, lease('n', { area: 150, from: '2026-06-30' })), /100/);
  assert.equal(P.conflict(data, lease('n', { area: 100, from: '2026-03-01' })), null);
  assert.equal(P.conflict(data, lease('n', { area: 300, from: '2026-07-01' })), null);
  assert.ok(P.conflict(data, lease('n', { from: '2026-01-01' })));
  assert.ok(P.conflict(reg(), lease('n', { area: 301 })));
  assert.equal(P.conflict(data, { ...data.leases[0], area: 300 }), null);
});
test('a later start inside the period is also checked', () => {
  const data = reg({ leases: [lease('a', { area: 200, from: '2026-09-01' })] });
  assert.ok(P.conflict(data, lease('n', { area: 200, from: '2026-01-01' })));
});
test('changing terms from a date keeps the earlier terms', () => {
  const data = reg({ leases: [lease('a', { area: 300, from: '2026-01-01', rent: 100 })] });
  const next = P.changeTerms(data, 'a', '2026-03-01', { area: 200, rent: 120 }, 'b');
  assert.deepEqual(next.leases.map(l => [l.id, l.from, l.to, l.area, l.rent]), [['a', '2026-01-01', '2026-02-28', 300, 100], ['b', '2026-03-01', '', 200, 120]]);
  assert.equal(data.leases.length, 1);
  assert.throws(() => P.changeTerms(data, 'a', '2026-01-01', {}, 'b'), /позже/);
});
test('tenant status follows the lease dates and the archive flag', () => {
  const data = reg({ leases: [lease('a', { from: '2026-02-01', to: '2026-03-01' })] });
  const at = (date, active = true) => P.status(data, { id: 'c1', active }, date);
  assert.deepEqual([at('2026-01-01'), at('2026-02-15'), at('2026-04-01'), at('2026-02-15', false)], ['Будущая аренда', 'Арендует', 'Аренда завершена', 'Архив']);
  assert.equal(P.status(data, { id: 'c2', active: true }, '2026-02-15'), '');
});
test('only changed fields are written to history, with old and new values', () => {
  const rows = P.changes('c1', { name: 'Альфа', bin: '1' }, { name: 'Альфа', bin: '2', email: '' }, '2026-12-05T10:00:00Z', () => 'h1');
  assert.deepEqual(rows, [{ id: 'h1', ref: 'c1', at: '2026-12-05T10:00:00Z', field: 'bin', from: '1', to: '2' }]);
});

const util = (clientId, kind, lines, period = '2026-11') => ({ id: `${kind}:${clientId}:${period}`, clientId, kind, period, lines });
test('premises are suggested from utility lines; doubtful ones are left unticked', () => {
  const data = reg({ premises: [], invoices: [
    util('c1', 'electricity', [{ room: 'Скл №1' }, { room: 'Офис №8' }, { room: 'Холостой ход' }, { room: 'Антенна' }]),
    util('c1', 'gas', [{ room: 'Скл № 1', area: 80 }, { room: 'Офис № 8;9', area: 40 }]),
    util('c2', 'electricity', [{ room: 'Антенна' }])
  ] });
  const rows = P.suggest(data);
  const by = Object.fromEntries(rows.map(r => [r.name, r]));
  assert.deepEqual([by['Скл №1'].include, by['Скл №1'].area, by['Скл №1'].clientId], [true, 80, 'c1']);
  assert.equal(by['Холостой ход'].include, false);
  assert.equal(by['Офис № 8;9'].include, false);
  assert.deepEqual(rows.filter(r => r.name.startsWith('Антенна')).map(r => r.name), ['Антенна · Альфа', 'Антенна · Бета']);
});
test('accepted suggestions create premises and leases once', () => {
  const data = reg({ premises: [], invoices: [util('c1', 'gas', [{ room: 'Скл № 1', area: 80 }])] });
  const next = P.addSuggested(data, P.suggest(data));
  assert.deepEqual(next.premises.map(p => [p.name, p.area]), [['Скл № 1', 80]]);
  assert.deepEqual(next.leases.map(l => [l.clientId, l.premiseId === next.premises[0].id]), [['c1', true]]);
  assert.deepEqual(P.suggest(next), []);
});

test('Latin and Cyrillic spellings of a room are the same room', () => {
  assert.equal(P.roomKey('Скл №2L'), P.roomKey('Склад № 2Л'));
  assert.equal(P.roomKey('Скл №1A'), P.roomKey('скл №1А'));
});
test('a building takes its rooms: existing ones are attached, missing ones created', () => {
  const data = reg({ buildings: [], premises: [{ id: 'old', name: 'Скл №2L', area: null }] });
  const next = P.saveBuilding(data, { id: 'b1', name: 'Холодные склады', area: 500 }, '2Л, 15 1/1');
  assert.deepEqual(next.premises.map(p => [p.name, p.buildingId]), [['Скл №2L', 'b1'], ['Скл №15', 'b1'], ['Скл №1/1', 'b1']]);
  const edited = P.saveBuilding(next, { id: 'b1', name: 'Холодные', area: 600 }, '15');
  assert.deepEqual(edited.premises.map(p => p.buildingId), ['', 'b1', '']);
  assert.deepEqual(edited.buildings, [{ id: 'b1', name: 'Холодные', area: 600 }]);
});
test('building summary counts rooms and never invents the free area', () => {
  const data = reg({
    buildings: [{ id: 'b1', name: 'Корпус', area: 1000 }],
    premises: [{ id: 'r1', name: '1', area: 400, buildingId: 'b1' }, { id: 'r2', name: '2', area: null, buildingId: 'b1' }, { id: 'r3', name: 'офис', area: 20 }],
    leases: [lease('a')]
  });
  const [main, other] = P.byBuilding(data, '2026-05-01');
  assert.deepEqual([main.area, main.known, main.complete, main.count, main.busy, main.free, main.over], [1000, 400, false, 2, 1, 1, false]);
  assert.deepEqual([other.building, other.rows.length], [null, 1]);
});
test('rooms entered from the scheme still get their tenants from utility lines', () => {
  const data = reg({ premises: [{ id: 'old', name: 'Скл №2Л', area: null, buildingId: 'b1' }], invoices: [util('c1', 'electricity', [{ room: 'Скл №2L' }])] });
  const next = P.addSuggested(data, P.suggest(data));
  assert.equal(next.premises.length, 1);
  assert.deepEqual(next.leases.map(l => [l.premiseId, l.clientId]), [['old', 'c1']]);
  assert.deepEqual(P.suggest(next), []);
});

test('tenant names match regardless of company form, quotes and look-alike letters', () => {
  assert.equal(P.clientKey('ТОО "Мода мебели"'), P.clientKey('Мода Мебели ТОО'));
  assert.equal(P.clientKey('ТОО "TE and DI"'), P.clientKey('ТЕ and DI'));
  assert.notEqual(P.clientKey('ИП "ELITE"'), P.clientKey('ИП Прочухан'));
});
test('a tenant roster fills buildings, premises and leases and keeps what was there', () => {
  let n = 0; const uid = () => `u${++n}`;
  const data = reg({ buildings: [], premises: [room('r1', 500), { id: 'old', name: 'Скл №4', area: null, note: '' }], leases: [{ id: 'l0', premiseId: 'old', clientId: 'c1', area: null, from: '', to: '', number: '', rentType: 'fixed', rent: null, note: '' }] });
  const roster = { asOf: '2026-10-01', buildings: [{ name: 'Основное', area: 7057, rooms: ['Склад №3', 'Склад №4'] }], rows: [
    { tenant: 'ТОО "Альфа"', number: '01/26', room: 'Склад №4', area: 1044, rentType: 'sqm', rent: 1160 },
    { tenant: 'АО "Новый"', number: 'A-1', room: 'Антенна', area: null, rentType: 'fixed', rent: 116000 },
    { tenant: 'ТОО "Бета"', number: '02/26', room: 'r1', area: 400, rentType: 'sqm', rent: 1000 }
  ] };
  const tenants = P.rosterTenants(data, roster);
  assert.deepEqual(tenants.map(t => t.clientId), ['c1', null, 'c2']);
  const { data: next, report } = P.applyRoster(data, roster, tenants, { uid, at: '2026-12-14T00:00:00Z' });
  assert.deepEqual([report.clients, report.premises, report.leases, report.updated, report.conflicts.length], [1, 2, 2, 1, 0]);
  const four = next.premises.find(p => p.id === 'old');
  assert.equal(four.area, 1044);
  assert.equal(four.buildingId, next.buildings[0].id);
  assert.deepEqual(next.leases.find(l => l.id === 'l0'), { id: 'l0', premiseId: 'old', clientId: 'c1', area: 1044, from: '', to: '', number: '01/26', rentType: 'sqm', rent: 1160, note: '' });
  assert.ok(next.premises.some(p => p.name === 'Склад №3' && p.area === null));
  assert.ok(next.history.some(h => h.ref === 'l0' && h.field === 'number'));
  assert.equal(data.leases[0].number, '', 'original data is not changed');
});
test('a roster row is skipped when someone else already rents the premise', () => {
  const data = reg({ leases: [lease('a')] });
  const roster = { asOf: '2026-10-01', rows: [{ tenant: 'Бета', room: 'r1', area: 100, rentType: 'sqm', rent: 1 }] };
  const { data: next, report } = P.applyRoster(data, roster, P.rosterTenants(data, roster), { uid: () => 'x', at: '' });
  assert.equal(report.conflicts.length, 1);
  assert.equal(next.leases.length, 1);
});
