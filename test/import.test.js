import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import '../import.js';
const I = globalThis.YetImport;

function zip(files) {
  const parts = [], central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), body = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(body.length, 18); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(body.length, 20); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(local, n, body); central.push(dir, n); offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end])).buffer;
}

test('reads shared, inline and numeric cells from an xlsx', async () => {
  const sheets = await I.readXlsx(zip({
    'xl/sharedStrings.xml': '<sst><si><t>ТОО &quot;А&quot;</t></si><si><r><t>Ито</t></r><r><t>го</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="2"/><c r="C1"><f>1+1</f><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="inlineStr"><is><t>x &amp; y</t></is></c></row></sheetData></worksheet>'
  }));
  assert.deepEqual(sheets, [[{ A: 'ТОО "А"', C: '2' }, { A: 'Итого', B: 'x & y' }]]);
});

const rentSheet = [{ A: 'Поступления за 01.12.2026' }, { A: 'Дата', B: 'Отметка', C: 'Сумма, тг', D: 'Контрагент', E: 'Примечание' },
  { B: '✓', C: '100', D: 'ТОО "АЛЬФА"' }, { B: '—', C: '200', D: 'ИП Бета Н.И', E: 'пометка' }, { B: 'Итого', C: '300' }, { C: '150', D: 'после итога' }];
const powerSheet = [{ A: 'Расчёт за электроэнергию (30.10.2026 – 30.11.2026)' },
  { A: '№', B: 'Организация', C: 'Помещение', D: 'Показания 30.11.2026, кВт', E: 'Показания 30.10.2026, кВт', F: 'Итого, кВт', G: 'Тариф, тг', H: 'Всего, тг' },
  { A: '1', B: 'ТОО "Альфа"', C: 'Скл 1', D: '20', E: '10', F: '10', G: '55.31', H: '553.1' }, { C: 'Скл 2', D: '5', E: '4', F: '3', G: '55.31', H: '165.93' },
  { B: 'Итого электроэнергия', H: '719.03' }, { B: 'Газ общий', H: '999' }];
const gasSheet = [{ A: 'Расчёт оплаты за газ (30.10.2026 – 30.11.2026)' },
  { A: '№', B: 'Организация', C: 'Помещение', D: 'Площадь', F: 'Доля, %', J: 'Общий счётчик за вычетом', K: 'Расход арендатора', L: 'Тариф', M: 'Итого к оплате, тг' },
  { B: 'ТОО "Альфа"', C: 'Офис', F: '10', J: '100', K: '10', L: '68.88', M: '688.8' }, { B: 'Итого', M: '688.8' }];

test('finds the three tables by their headers and stops at the total', () => {
  const p = I.parse([rentSheet, gasSheet, powerSheet]);
  assert.deepEqual(p.rent.rows.map(r => [r.name, r.amount, r.mark, r.note]), [['ТОО "АЛЬФА"', 100, true, ''], ['ИП Бета Н.И', 200, false, 'пометка']]);
  assert.equal(p.rent.period, '2026-12'); assert.equal(p.rent.total, 300);
  assert.deepEqual(p.electricity.rows.map(r => [r.name, r.room, r.amount]), [['ТОО "Альфа"', 'Скл 1', 553.1], ['ТОО "Альфа"', 'Скл 2', 165.93]]);
  assert.equal(p.electricity.period, '2026-11');
  assert.equal(p.gas.rows[0].amount, 688.8);
});
test('flags arithmetic that does not add up, and nothing else', () => {
  const p = I.parse([powerSheet, gasSheet]);
  assert.equal(p.electricity.rows[0].issues.length, 0);
  assert.match(p.electricity.rows[1].issues.join(), /показани/i);
  assert.equal(p.gas.rows[0].issues.length, 0);
});
test('rejects a workbook without any known table', () => {
  assert.throws(() => I.parse([[{ A: 'что-то' }]]));
});
test('matches names despite legal form, case, quotes and initials; typos only as a guess', () => {
  assert.equal(I.nameKey('Товарищество с ограниченной ответственностью "КаР-Тел"'), I.nameKey('ТОО "КарТел"'));
  assert.equal(I.nameKey('ИП «Прочухан Е.В»'), I.nameKey('ИП "Прочухан"'));
  assert.equal(I.nameKey('ЗАФАР ЛТД'), I.nameKey('ТОО "Зафар LTD"'));
  const clients = [{ id: 'c1', name: 'BC STORY GROUP' }];
  assert.deepEqual(I.findClient('BC Stroy Group', clients), { id: 'c1', exact: false });
  assert.deepEqual(I.findClient('bc story group', clients), { id: 'c1', exact: true });
  assert.equal(I.findClient('Другая фирма', clients), null);
});

const reg = () => ({ version: 1, clients: [], items: [], invoices: [], payments: [], dueDay: 10 });
let n = 0; const uid = () => `new${++n}`;
const run = (data, edit = () => {}) => {
  const plan = I.plan(I.parse([rentSheet, powerSheet]), data);
  edit(plan);
  return I.apply(data, plan, { uid, today: '2026-12-04' });
};

test('creates one client per name and separate rent and utility charges', () => {
  const d = run(reg());
  assert.equal(d.clients.length, 2);
  assert.deepEqual(d.invoices.map(i => [i.kind, i.period, i.amount]), [['rent', '2026-12', 100], ['rent', '2026-12', 200], ['electricity', '2026-11', 719.03]]);
  assert.equal(d.invoices[2].lines.length, 2);
  assert.equal(d.payments.length, 0, 'a tick in the file is only a hint');
});
test('records a payment only when the user ticks it, and keeps the user edits', () => {
  const d = run(reg(), plan => { plan.rows[0].paid = true; plan.rows[1].amount = 150; plan.rows[2].include = false; });
  assert.deepEqual(d.payments.map(p => p.amount), [100]);
  assert.deepEqual(d.invoices.map(i => i.amount), [100, 150]);
});
test('importing the same file twice does not duplicate anything', () => {
  const once = run(reg(), p => { p.rows[0].paid = true; });
  const plan = I.plan(I.parse([rentSheet, powerSheet]), once);
  assert.ok(plan.rows.every(r => !r.include && /уже есть/.test(r.hints.join())));
  const twice = run(once, p => p.rows.forEach(r => { r.include = true; r.paid = true; }));
  assert.equal(twice.invoices.length, 3); assert.equal(twice.clients.length, 2);
  assert.equal(twice.payments.filter(p => p.invoiceId === twice.invoices[0].id).length, 1);
});
test('replacing a monthly charge made earlier keeps its payments', () => {
  const data = { ...reg(), clients: [{ id: 'c', name: 'Альфа', active: true }], invoices: [{ id: 'old', itemId: 'i', clientId: 'c', period: '2026-12', amount: 90 }], payments: [{ id: 'p', invoiceId: 'old', amount: 40 }] };
  const d = run(data, p => { p.rows[0].include = true; });
  const rent = d.invoices.filter(i => i.clientId === 'c' && i.kind === 'rent');
  assert.deepEqual(rent.map(i => [i.id, i.amount]), [['old', 100]]);
  assert.equal(d.payments[0].invoiceId, 'old');
  assert.equal(data.invoices[0].amount, 90, 'input is not mutated');
});

test('the gas table keeps the room area', () => {
  const sheet = [{ A: 'Организация', B: 'Помещение', C: 'Площадь, м²', D: 'Итого к оплате, тг' }, { A: 'ТОО Альфа', B: 'Офис №1', C: '21,3', D: '100' }];
  assert.equal(globalThis.YetImport.parse([sheet]).gas.rows[0].area, 21.3);
});
