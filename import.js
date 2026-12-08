// Разбор Excel прямо в браузере: файл никуда не отправляется.
(() => {
  'use strict';
  const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const TITLES = { rent: 'Аренда', electricity: 'Электричество', gas: 'Газ' };

  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer), view = new DataView(buffer), files = {};
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('Это не файл .xlsx');
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), offset = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) continue;
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const body = new Blob([bytes.subarray(start, start + size)]);
      const stream = method === 8 ? body.stream().pipeThrough(new DecompressionStream('deflate-raw')) : body.stream();
      files[name] = await new Response(stream).text();
    }
    return files;
  }

  const decode = (s) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()]);
  const texts = (xml) => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
  const plain = (xml = '') => xml.replace(/<(\/?)[A-Za-z]+:/g, '<$1');

  async function readXlsx(buffer) {
    const files = await unzip(buffer);
    const shared = [...plain(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
    return Object.keys(files).filter(n => n.includes('/worksheets/')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(name =>
      [...plain(files[name]).matchAll(/<row\b[^>]*?(?<!\/)>([\s\S]*?)<\/row>/g)].map(([, row]) => {
        const cells = {};
        for (const [, attrs, inner = ''] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const column = attrs.match(/\br="([A-Z]+)\d+"/)?.[1], type = attrs.match(/\bt="(\w+)"/)?.[1];
          const raw = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          const value = type === 'inlineStr' ? texts(inner) : raw === undefined ? '' : type === 's' ? shared[Number(raw)] : decode(raw);
          if (column && value !== '') cells[column] = value;
        }
        return cells;
      }));
  }

  // Таблица, прочитанная с фото, превращается в такие же строки, как из Excel:
  // дальше работают те же проверки.
  const HEADERS = {
    rent: (from, to) => ({ A: 'Дата', B: 'Отметка', C: 'Сумма', D: 'Контрагент', E: 'Примечание', F: 'Сомнение' }),
    electricity: (from, to) => ({ A: 'Организация', B: 'Помещение', C: `Показания ${to ?? 'новые'}`, D: `Показания ${from ?? 'старые'}`, E: 'Итого, кВт', F: 'Тариф', G: 'Всего', H: 'Сомнение' }),
    gas: () => ({ A: 'Организация', B: 'Помещение', C: 'Площадь', D: 'Доля, %', E: 'Общий счётчик за вычетом', F: 'Расход арендатора', G: 'Разница', H: 'Тариф', I: 'Итого к оплате', J: 'Сомнение' })
  };
  const CELLS = {
    rent: (r) => ({ B: { paid: '✓', unpaid: '—' }[r.mark] ?? '', C: r.amount, D: r.name, E: r.note, F: r.doubt }),
    electricity: (r) => ({ A: r.name, B: r.room, C: r.reading_now, D: r.reading_before, E: r.qty, F: r.tariff, G: r.amount, H: r.doubt }),
    gas: (r) => ({ A: r.name, B: r.room, C: r.area, D: r.share, E: r.base, F: r.used, G: r.diff, H: r.tariff, I: r.amount, J: r.doubt })
  };
  const TOTAL = { rent: 'C', electricity: 'G', gas: 'I' };
  const validDate = (s) => /^\d{2}\.\d{2}\.\d{4}$/.test(s ?? '') ? s : null;
  function fromScan(scan, today) {
    if (!HEADERS[scan?.kind]) return [];
    const from = validDate(scan.date_from), to = validDate(scan.date_to);
    const fallback = today ? today.split('-').reverse().join('.') : null;
    const clean = (cells) => Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    const title = { A: `Расчёт (${[from, to ?? (from ? null : fallback)].filter(Boolean).join(' – ')})` };
    const rows = (scan.rows ?? []).filter(r => String(r.name ?? '').trim()).map(r => clean(CELLS[scan.kind](r)));
    const total = scan.total === null || scan.total === undefined ? [] : [{ A: 'Итого', [TOTAL[scan.kind]]: String(scan.total) }];
    return [title, HEADERS[scan.kind](from, to), ...rows, ...total];
  }

  const number = (v) => {
    if (v === undefined || v === null || String(v).trim() === '') return null;
    const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const text = (v) => String(v ?? '').trim();
  const column = (header, pattern) => Object.keys(header).find(k => pattern.test(header[k]));
  const periodOf = (sheet, last) => {
    const dates = sheet.slice(0, 5).flatMap(row => Object.values(row)).flatMap(v => [...String(v).matchAll(/(\d{2})\.(\d{2})\.(\d{4})/g)]).map(m => `${m[3]}-${m[2]}`).sort();
    return (last ? dates.at(-1) : dates[0]) ?? null;
  };
  const off = (a, b) => Math.abs(a - b) > 0.06;
  // Колонка «Сомнение» есть только у таблиц с фото.
  const doubts = (h, r, room) => { const t = text(r[column(h, /Сомнени/i)]); return t ? [`${room ? `${room}: ` : ''}не уверен в цифрах с фото: ${t}`] : []; };

  function body(sheet, at) {
    const rows = [];
    let total = null;
    for (const row of sheet.slice(at + 1)) {
      if (Object.values(row).some(v => /^\s*Итого/i.test(v))) { total = row; break; }
      rows.push(row);
    }
    return { rows, total };
  }

  function rentTable(sheet, at, h) {
    const c = { name: column(h, /Контрагент/i), amount: column(h, /Сумма/i), mark: column(h, /Отметка/i), note: column(h, /Примечание/i), date: column(h, /Дата/i) };
    const { rows, total } = body(sheet, at);
    return {
      period: periodOf(sheet, false), total: number(total?.[c.amount]),
      rows: rows.filter(r => text(r[c.name])).map(r => {
        const amount = number(r[c.amount]);
        return { name: text(r[c.name]), amount, mark: /[✓✔vV+]/.test(text(r[c.mark])), note: text(r[c.note]), issues: [...(amount === null ? ['В файле нет суммы'] : []), ...doubts(h, r)] };
      })
    };
  }

  function electricityTable(sheet, at, h) {
    const meters = Object.keys(h).filter(k => /Показания/i.test(h[k]));
    const stamp = (k) => h[k].match(/(\d{2})\.(\d{2})\.(\d{4})/)?.slice(1).reverse().join('') ?? '';
    const [current, previous] = meters.sort((a, b) => stamp(b).localeCompare(stamp(a)));
    const c = { name: column(h, /Организаци/i), room: column(h, /Помещени/i), qty: column(h, /^\s*Итого/i), tariff: column(h, /Тариф/i), amount: column(h, /^\s*Всего/i) };
    let name = '';
    const rows = [];
    for (const r of body(sheet, at).rows) {
      // Название стоит только в первой строке объединённой ячейки.
      name = text(r[c.name]) || name;
      const room = text(r[c.room]);
      if (!name || !room) continue;
      const now = number(r[current]), before = number(r[previous]), qty = number(r[c.qty]), tariff = number(r[c.tariff]), amount = number(r[c.amount]);
      const issues = [];
      if (now !== null && before !== null && qty !== null && off(now - before, qty)) issues.push(`${room}: показания дают ${round(now - before)}, а в файле ${qty}`);
      if (now !== null && before !== null && now < before) issues.push(`${room}: новое показание меньше старого`);
      if (qty !== null && tariff !== null && amount !== null && off(qty * tariff, amount)) issues.push(`${room}: расход × тариф = ${round(qty * tariff)}, а в файле ${amount}`);
      if (amount === null) issues.push(`${room}: нет суммы`);
      issues.push(...doubts(h, r, room));
      rows.push({ name, room, before, now, qty, tariff, amount: amount === null ? null : round(amount), issues });
    }
    return { period: periodOf(sheet, true), rows };
  }

  function gasTable(sheet, at, h) {
    const c = { name: column(h, /Организаци/i), room: column(h, /Помещени/i), share: column(h, /Доля/i), area: column(h, /Площадь/i), base: column(h, /за вычетом/i), used: column(h, /Расход арендатора/i), own: column(h, /Разница/i), tariff: column(h, /Тариф/i), amount: column(h, /Итого к оплате/i) };
    const rows = body(sheet, at).rows.filter(r => text(r[c.name])).map(r => {
      const share = number(r[c.share]), base = number(r[c.base]), used = number(r[c.used]), qty = used ?? number(r[c.own]), tariff = number(r[c.tariff]), amount = number(r[c.amount]);
      const room = text(r[c.room]), issues = [];
      if (share !== null && base !== null && used !== null && off(base * share / 100, used)) issues.push(`${room}: ${share}% от ${base} = ${round(base * share / 100)}, а в файле ${used}`);
      if (qty !== null && tariff !== null && amount !== null && off(qty * tariff, amount)) issues.push(`${room}: расход × тариф = ${round(qty * tariff)}, а в файле ${round(amount)}`);
      if (amount === null) issues.push(`${room}: нет суммы`);
      issues.push(...doubts(h, r, room));
      return { name: text(r[c.name]), room, area: number(r[c.area]), share, qty, tariff, amount: amount === null ? null : round(amount), issues };
    });
    return { period: periodOf(sheet, true), rows };
  }

  function parse(sheets) {
    const found = {};
    for (const sheet of sheets) {
      for (let at = 0; at < sheet.length; at++) {
        const h = sheet[at], has = (p) => Boolean(column(h, p));
        if (has(/Контрагент/i) && has(/Сумма/i)) found.rent = rentTable(sheet, at, h);
        else if (has(/Организаци/i) && has(/Итого к оплате/i)) found.gas = gasTable(sheet, at, h);
        else if (has(/Организаци/i) && has(/Помещени/i) && has(/^\s*Всего/i) && has(/Показания/i)) found.electricity = electricityTable(sheet, at, h);
        else continue;
        break;
      }
    }
    if (!Object.keys(found).length) throw new Error('Не нашёл в файле таблиц аренды, электричества или газа');
    return found;
  }

  function nameKey(name) {
    return String(name).toLowerCase().replace(/ё/g, 'е')
      .replace(/товарищество с ограниченной ответственностью|акционерное общество/g, ' ')
      .replace(/["'«»“”]/g, ' ').split(/\s+/)
      .filter(w => !/^(тоо|ип|ао|ltd|лтд|[a-zа-я]\.([a-zа-я]\.?)?)$/.test(w))
      .join('').replace(/[^a-zа-я0-9]/g, '');
  }
  function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(prev[j] + 1, next[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = next;
    }
    return prev[b.length];
  }
  const alike = (a, b) => Math.min(a.length, b.length) >= 6 && distance(a, b) <= 2;
  function findClient(name, clients) {
    const key = nameKey(name);
    const exact = clients.find(c => nameKey(c.name) === key);
    if (exact) return { id: exact.id, exact: true };
    const close = clients.find(c => alike(nameKey(c.name), key));
    return close ? { id: close.id, exact: false } : null;
  }

  const kindOf = (inv) => inv.kind ?? 'rent';
  const sameCharge = (data, clientId, kind, period) => data.invoices.filter(i => i.clientId === clientId && kindOf(i) === kind && i.period === period);
  const paidOn = (data, id) => data.payments.filter(p => p.invoiceId === id).reduce((s, p) => s + Number(p.amount), 0);

  function plan(parsed, data, chosen = {}) {
    const utility = parsed.electricity?.period ?? parsed.gas?.period ?? null;
    const periods = { rent: chosen.rent ?? parsed.rent?.period ?? null, utility: chosen.utility ?? utility };
    const rows = [], warnings = [], newNames = new Map();
    const add = (kind, name, amount, extra) => {
      const period = kind === 'rent' ? periods.rent : periods.utility;
      const match = findClient(name, data.clients);
      let key = nameKey(name);
      const hints = [...extra.issues];
      if (match && !match.exact) hints.push(`Похоже на «${data.clients.find(c => c.id === match.id).name}», проверьте плательщика`);
      if (!match) {
        const close = [...newNames.keys()].find(k => k !== key && alike(k, key));
        if (!newNames.has(key) && close) { hints.push(`Объединено с «${newNames.get(close)}»: названия отличаются`); key = close; }
        if (!newNames.has(key)) newNames.set(key, name);
      }
      let include = amount !== null;
      if (match) {
        const existing = sameCharge(data, match.id, kind, period);
        if (existing.length) {
          include = false;
          hints.push(`За этот месяц уже есть начисление на ${round(existing.reduce((s, i) => s + Number(i.amount), 0))}. Отметьте, чтобы заменить`);
        }
        const last = data.invoices.filter(i => i.clientId === match.id && kindOf(i) === kind && i.period < period).sort((a, b) => a.period.localeCompare(b.period)).at(-1);
        if (kind === 'rent' && last && amount !== null && Math.abs(amount - last.amount) > last.amount * 0.3) hints.push(`Сильно отличается от прошлого раза (${last.amount})`);
        for (const line of extra.lines ?? []) {
          const earlier = last?.lines?.find(l => l.room === line.room);
          if (kind === 'electricity' && earlier && earlier.now !== null && line.before !== null && earlier.now !== line.before) hints.push(`${line.room}: старое показание ${line.before}, а в прошлый раз было ${earlier.now}`);
        }
      }
      rows.push({ kind, period, name, key, clientId: match?.id ?? null, amount, include, paid: false, mark: Boolean(extra.mark), note: extra.note ?? '', date: period ? `${period}-01` : null, lines: extra.lines ?? [], hints });
    };

    for (const r of parsed.rent?.rows ?? []) {
      add('rent', r.name, r.amount === null ? null : round(r.amount), { issues: r.note ? [...r.issues, `В файле пометка: ${r.note}. Проверьте сумму`] : r.issues, mark: r.mark, note: r.note });
    }
    for (const kind of ['electricity', 'gas']) {
      const groups = new Map();
      for (const r of parsed[kind]?.rows ?? []) {
        const key = nameKey(r.name);
        if (!groups.has(key)) groups.set(key, { name: r.name, lines: [], issues: [], amount: 0 });
        const g = groups.get(key);
        const { name, issues, ...line } = r;
        g.lines.push(line); g.issues.push(...issues); g.amount = round(g.amount + (r.amount ?? 0));
      }
      for (const g of groups.values()) if (g.amount > 0 || g.issues.length) add(kind, g.name, g.amount, g);
    }
    if (parsed.rent && parsed.rent.total !== null) {
      const sum = round(parsed.rent.rows.reduce((s, r) => s + (r.amount ?? 0), 0));
      if (off(sum, parsed.rent.total)) warnings.push(`Аренда: сумма строк ${sum}, а «Итого» в файле ${parsed.rent.total}`);
    }
    return { periods, rows, warnings };
  }

  function apply(data, { rows }, { today }) {
    const next = structuredClone(data);
    const day = String(next.dueDay).padStart(2, '0');
    for (const row of rows) {
      if (!row.include || !(row.amount > 0) || !row.period) continue;
      let clientId = row.clientId;
      if (!clientId || !next.clients.some(c => c.id === clientId)) {
        clientId = next.clients.find(c => nameKey(c.name) === row.key)?.id ?? `imp:client:${row.key}`;
        if (!next.clients.some(c => c.id === clientId)) next.clients.push({ id: clientId, name: row.name, phone: '', note: '', active: true });
      }
      // Коммуналку за месяц платят в следующем.
      const [year, month] = row.period.split('-').map(Number);
      const dueMonth = row.kind === 'rent' ? row.period : new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
      const existing = sameCharge(next, clientId, row.kind, row.period);
      const id = existing[0]?.id ?? `imp:${row.kind}:${clientId}:${row.period}`;
      const invoice = { id, itemId: `${row.kind}:${clientId}`, clientId, period: row.period, kind: row.kind, title: TITLES[row.kind], amount: round(row.amount), dueDate: `${dueMonth}-${day}`, createdAt: existing[0]?.createdAt ?? today, lines: row.lines };
      const replaced = new Set(existing.map(i => i.id));
      next.payments = next.payments.map(p => replaced.has(p.invoiceId) ? { ...p, invoiceId: id } : p);
      next.invoices = [...next.invoices.filter(i => !replaced.has(i.id)), invoice];
      const due = round(invoice.amount - paidOn(next, id));
      if (row.paid && due > 0) {
        let payId = `imp:pay:${id}`;
        while (next.payments.some(p => p.id === payId)) payId += '+';
        next.payments.push({ id: payId, invoiceId: id, amount: due, date: row.date, note: 'Из файла' });
      }
    }
    return next;
  }

  globalThis.YetImport = { fromScan, readXlsx, parse, plan, apply, nameKey, findClient, round, TITLES };
})();
