// Помещения и аренда: занятость на дату, изменение условий, подсказки из коммуналки.
// Запись аренды без арендатора означает «помещение временно недоступно».
(() => {
  'use strict';
  const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const activeOn = (lease, date) => (!lease.from || lease.from <= date) && (!lease.to || date <= lease.to);
  const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

  // Площадь null в записи аренды — занято всё помещение.
  function conflict(data, lease) {
    const premise = data.premises.find(p => p.id === lease.premiseId);
    if (!premise) return 'Помещение не найдено';
    if (premise.area !== null && lease.area !== null && lease.area > premise.area) return `Площадь помещения всего ${premise.area} м²`;
    const others = data.leases.filter(l => l.premiseId === premise.id && l.id !== lease.id);
    // Занятость меняется только в дни начала, поэтому достаточно проверить их.
    const points = [lease.from, ...others.map(l => l.from).filter(from => from && activeOn(lease, from))];
    for (const date of points) {
      const same = others.filter(l => activeOn(l, date));
      if (!same.length) continue;
      if (lease.area === null || same.some(l => l.area === null)) return 'На эти даты помещение уже занято целиком';
      const taken = round(same.reduce((s, l) => s + l.area, 0));
      if (premise.area !== null && taken + lease.area > premise.area + 1e-9) return `На эти даты свободно только ${round(Math.max(0, premise.area - taken))} м²`;
    }
    return null;
  }

  function occupancy(data, date) {
    const totals = { area: 0, busy: 0, blocked: 0, free: 0, noArea: 0, percent: 0 };
    const rows = data.premises.map(premise => {
      const leases = data.leases.filter(l => l.premiseId === premise.id && activeOn(l, date));
      const blocked = leases.length > 0 && leases.every(l => !l.clientId);
      const size = premise.area;
      const used = !leases.length ? 0 : leases.some(l => l.area === null) ? size ?? 0 : round(leases.reduce((s, l) => s + l.area, 0));
      const over = size !== null && used > size + 1e-9;
      const state = blocked ? 'blocked' : !leases.length ? 'free' : size !== null && used < size ? 'partial' : 'busy';
      if (size === null) totals.noArea++;
      else {
        const taken = Math.min(used, size);
        totals.area = round(totals.area + size);
        totals[blocked ? 'blocked' : 'busy'] = round(totals[blocked ? 'blocked' : 'busy'] + taken);
        totals.free = round(totals.free + size - taken);
      }
      return { premise, leases, used, free: size === null ? null : round(Math.max(0, size - used)), state, over };
    });
    totals.percent = totals.area ? Math.floor(totals.busy / totals.area * 100 + 1e-9) : 0;
    return { rows, totals };
  }

  function changeTerms(data, leaseId, date, patch, newId) {
    const old = data.leases.find(l => l.id === leaseId);
    if (!old) throw new Error('Аренда не найдена');
    if (!date || (old.from && date <= old.from) || (old.to && date > old.to)) throw new Error('Дата изменения должна быть позже начала аренды и не позже её окончания');
    const next = structuredClone(data);
    next.leases.find(l => l.id === leaseId).to = dayBefore(date);
    next.leases.push({ ...old, ...patch, id: newId, from: date, to: old.to });
    return next;
  }

  function status(data, client, date) {
    if (!client.active) return 'Архив';
    const leases = data.leases.filter(l => l.clientId === client.id);
    if (!leases.length) return '';
    if (leases.some(l => activeOn(l, date))) return 'Арендует';
    return leases.some(l => l.from > date) ? 'Будущая аренда' : 'Аренда завершена';
  }

  function changes(ref, before, after, at, uid) {
    return Object.keys(after).filter(k => String(before[k] ?? '') !== String(after[k] ?? ''))
      .map(field => ({ id: uid(), ref, at, field, from: before[field] ?? '', to: after[field] }));
  }

  // «Скл № 1А» и «Скл №1А» — одно помещение.
  // В таблицах пишут «2L», на схеме «2Л»; «Склад» и «Скл» тоже одно и то же.
  const roomKey = (name) => String(name).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, '').replace(/^склад/, 'скл').replace(/l/g, 'л').replace(/a/g, 'а');
  const looksLikeRoom = (name) => /^\s*(скл|офис|антенна|бокс|каб|помещ|цех|этаж)/i.test(name);

  function suggest(data) {
    const found = new Map();
    const invoices = data.invoices.filter(i => i.lines?.length).sort((a, b) => a.period.localeCompare(b.period));
    for (const inv of invoices) {
      for (const line of inv.lines) {
        const key = roomKey(line.room);
        const entry = found.get(key) ?? { name: line.room, area: null, period: '', clients: new Set() };
        if (line.area) entry.area = line.area;
        // Арендатора берём из самого свежего месяца.
        if (inv.period > entry.period) { entry.period = inv.period; entry.clients = new Set(); }
        entry.clients.add(inv.clientId);
        found.set(key, entry);
      }
    }
    const nameOf = (id) => data.clients.find(c => c.id === id)?.name ?? '';
    const rows = [...found].flatMap(([key, e]) => {
      const clients = [...e.clients].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'ru'));
      const shared = clients.length > 1;
      const hints = [];
      if (!looksLikeRoom(e.name)) hints.push('Не похоже на помещение');
      if (shared) hints.push('Такое же название у другого арендатора: проверьте, разные ли это места');
      const list = key.match(/^(.*?№?)([\p{L}\d/]+(?:;[\p{L}\d/]+)+)$/u);
      if (list && list[2].split(';').some(part => found.has(list[1] + part))) hints.push('Пересекается с отдельными помещениями из того же списка');
      return clients.map(clientId => {
        const name = shared ? `${e.name} · ${nameOf(clientId)}` : e.name;
        return { key: roomKey(name), name, area: e.area, clientId, hints, include: looksLikeRoom(e.name) && !hints.some(h => h.startsWith('Пересекается')) };
      });
    });
    const known = new Set(data.premises.filter(p => data.leases.some(l => l.premiseId === p.id)).map(p => roomKey(p.name)));
    return rows.filter(r => !known.has(r.key)).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }

  function addSuggested(data, rows) {
    const next = structuredClone(data);
    for (const row of rows) {
      if (!row.include) continue;
      let premise = next.premises.find(p => roomKey(p.name) === row.key);
      if (premise && next.leases.some(l => l.premiseId === premise.id)) continue;
      if (!premise) next.premises.push(premise = { id: `prem:${row.key}`, name: row.name, area: null, note: '' });
      premise.area ??= row.area || null;
      const id = premise.id;
      if (row.clientId) next.leases.push({ id: `lease:${row.key}:${row.clientId}`, premiseId: id, clientId: row.clientId, area: null, from: '', to: '', number: '', rentType: 'fixed', rent: null, note: '' });
    }
    return next;
  }

  // Номера складов через запятую или пробел; знакомые помещения переносятся в строение.
  function saveBuilding(data, building, list) {
    const next = structuredClone(data);
    next.buildings = [...(next.buildings ?? []).filter(b => b.id !== building.id), building];
    const names = String(list).split(/[,;\s]+/).filter(Boolean).map(token => /^\d/.test(token) ? `Скл №${token}` : token);
    const wanted = new Set(names.map(roomKey));
    for (const p of next.premises) if (p.buildingId === building.id && !wanted.has(roomKey(p.name))) p.buildingId = '';
    for (const name of names) {
      const premise = next.premises.find(p => roomKey(p.name) === roomKey(name));
      if (premise) premise.buildingId = building.id;
      else next.premises.push({ id: `prem:${roomKey(name)}`, name, area: null, note: '', buildingId: building.id });
    }
    return next;
  }

  // Строения по порядку добавления, помещения без строения — отдельной группой в конце.
  function byBuilding(data, date) {
    const { rows } = occupancy(data, date);
    const buildings = data.buildings ?? [];
    const group = (building, list) => {
      const known = round(list.reduce((s, r) => s + (r.premise.area ?? 0), 0));
      const area = building?.area ?? null;
      return {
        building, rows: list, area, known,
        complete: list.length > 0 && list.every(r => r.premise.area !== null),
        count: list.length,
        busy: list.filter(r => r.state === 'busy' || r.state === 'partial').length,
        free: list.filter(r => r.state === 'free').length,
        over: area !== null && known > area + 1e-9
      };
    };
    const groups = buildings.map(b => group(b, rows.filter(r => r.premise.buildingId === b.id)));
    const rest = rows.filter(r => !buildings.some(b => b.id === r.premise.buildingId));
    return rest.length ? [...groups, group(null, rest)] : groups;
  }

  // «ТОО "Мода мебели"» и «Мода Мебели ТОО» — один арендатор; латинские буквы-двойники сводим к кириллице.
  const LOOKALIKE = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
  const clientKey = (name) => String(name).toLowerCase().replace(/ё/g, 'е').replace(/[a-z]/g, ch => LOOKALIKE[ch] ?? ch)
    .replace(/(^|[^\p{L}])(тоо|ип|ао|тов|ооо)(?=[^\p{L}]|$)/gu, ' ').replace(/[^\p{L}\d]/gu, '');

  // Список арендаторов: для каждого имени — найденный плательщик или null (будет создан).
  function rosterTenants(data, roster) {
    const names = [...new Set(roster.rows.map(r => r.tenant))];
    return names.map(name => ({ name, clientId: data.clients.find(c => clientKey(c.name) === clientKey(name))?.id ?? null }));
  }

  // Переносит список арендаторов в помещения. Уже занятые другим арендатором места не трогает, а сообщает о них.
  function applyRoster(data, roster, tenants, { uid, at }) {
    const next = structuredClone(data);
    for (const k of ['buildings', 'premises', 'leases', 'history']) next[k] ??= [];
    const report = { clients: 0, premises: 0, leases: 0, updated: 0, conflicts: [] };
    const premiseFor = (name) => {
      let premise = next.premises.find(p => roomKey(p.name) === roomKey(name));
      if (!premise) { next.premises.push(premise = { id: uid(), name, area: null, note: '', buildingId: '' }); report.premises++; }
      return premise;
    };
    for (const b of roster.buildings ?? []) {
      const keys = new Set(b.rooms.map(roomKey));
      let building = next.buildings.find(x => clientKey(x.name) === clientKey(b.name))
        ?? next.buildings.find(x => next.premises.some(p => p.buildingId === x.id && keys.has(roomKey(p.name))));
      if (!building) next.buildings.push(building = { id: uid(), name: b.name, area: null });
      building.area ??= b.area ?? null;
      for (const name of b.rooms) premiseFor(name).buildingId = building.id;
    }
    const clientOf = new Map();
    for (const t of tenants) {
      let id = t.clientId;
      if (!id || !next.clients.some(c => c.id === id)) {
        id = uid(); report.clients++;
        next.clients.push({ id, name: t.name, bin: '', contact: '', phone: '', email: '', bank: '', note: '', active: true });
      }
      clientOf.set(t.name, id);
    }
    const date = roster.asOf;
    for (const row of roster.rows) {
      const premise = premiseFor(row.room);
      const clientId = clientOf.get(row.tenant);
      const area = row.area ?? null;
      if (premise.area === null && area !== null) premise.area = area;
      const values = { area, number: row.number ?? '', rentType: row.rentType ?? 'fixed', rent: row.rent ?? null, note: row.note ?? '' };
      const here = next.leases.filter(l => l.premiseId === premise.id && activeOn(l, date));
      const own = here.find(l => l.clientId === clientId);
      const lease = own ? { ...own, ...values } : { id: uid(), premiseId: premise.id, clientId, from: '', to: '', ...values };
      const trial = { ...next, leases: [...next.leases.filter(l => l.id !== lease.id), lease] };
      const problem = conflict(trial, lease);
      if (problem) { report.conflicts.push(`${premise.name} · ${row.tenant}: ${problem}`); continue; }
      if (own) {
        next.history.push(...changes(own.id, own, values, at, uid));
        Object.assign(own, values); report.updated++;
      } else { next.leases.push(lease); report.leases++; }
    }
    return { data: next, report };
  }

  globalThis.YetPremises = { saveBuilding, byBuilding, activeOn, conflict, occupancy, changeTerms, status, changes, roomKey, suggest, addSuggested, clientKey, rosterTenants, applyRoster };
})();
