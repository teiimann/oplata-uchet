// Сводка по плательщикам для главного экрана.
(() => {
  'use strict';
  const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const total = (list, of) => round(list.reduce((s, x) => s + Number(of(x)), 0));
  const paidOn = (data, inv) => total(data.payments.filter(p => p.invoiceId === inv.id), p => p.amount);
  const dueOn = (data, inv) => Math.max(0, round(Number(inv.amount) - paidOn(data, inv)));

  function summary(data, period) {
    return data.clients.map(client => {
      const all = data.invoices.filter(i => i.clientId === client.id);
      const month = all.filter(i => i.period === period);
      return {
        client,
        kinds: [...new Set(month.map(i => i.kind ?? 'rent'))],
        billed: total(month, i => i.amount),
        due: total(month, i => dueOn(data, i)),
        earlier: total(all.filter(i => i.period < period), i => dueOn(data, i))
      };
    }).filter(r => r.client.active || r.due || r.earlier || r.billed)
      .sort((a, b) => Number(b.due + b.earlier > 0) - Number(a.due + a.earlier > 0) || a.client.name.localeCompare(b.client.name, 'ru'));
  }

  function payments(data, clientId, period, date) {
    return data.invoices.filter(i => i.clientId === clientId && i.period === period && dueOn(data, i) > 0).map(inv => {
      let id = `full:${inv.id}`;
      while (data.payments.some(p => p.id === id)) id += '+';
      return { id, invoiceId: inv.id, amount: dueOn(data, inv), date, note: '' };
    });
  }

  globalThis.YetLedger = { summary, payments };
})();
