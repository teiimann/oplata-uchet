(() => {
  'use strict';
  // Номер формата данных. Увеличивать, когда появляется раздел, который старая версия приложения не должна затирать.
  const SCHEMA = 2; // 2: помещения, аренда, история изменений
  const stable = (v) => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x);
  const same = (a, b) => stable(a) === stable(b);
  const isEmpty = (d) => Object.values(d).every(v => !Array.isArray(v) || !v.length);

  // Трёхсторонняя сверка: запись, которую здесь не трогали, берётся из облака.
  const pick = (base, local, remote) => base === null ? (remote ?? local) : same(local, base.value) ? remote : local;

  // Разделы берутся из самих данных, поэтому незнакомые не теряются.
  function merge(base, local, remote) {
    const out = {};
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      if (k === 'version') out[k] = 1;
      else if (Array.isArray(local[k] ?? remote[k])) {
        const [b, l, r] = [base?.[k], local[k], remote[k]].map(list => new Map((list ?? []).map(x => [x.id, x])));
        out[k] = [...new Set([...r.keys(), ...l.keys()])].map(id => pick(base && { value: b.get(id) }, l.get(id), r.get(id))).filter(Boolean);
      } else out[k] = pick(base && { value: base[k] }, local[k], remote[k]);
    }
    return dedupe(out);
  }

  // Оба телефона могли создать начисления за один месяц.
  function dedupe(d) {
    const keep = new Map(), moved = new Map();
    for (const inv of [...d.invoices].sort((a, b) => a.id < b.id ? -1 : 1)) {
      const slot = `${inv.itemId}|${inv.period}`;
      if (keep.has(slot)) moved.set(inv.id, keep.get(slot)); else keep.set(slot, inv.id);
    }
    if (!moved.size) return d;
    return { ...d, invoices: d.invoices.filter(i => !moved.has(i.id)), payments: d.payments.map(p => moved.has(p.invoiceId) ? { ...p, invoiceId: moved.get(p.invoiceId) } : p) };
  }

  const toText = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const cryptoKey = (key) => crypto.subtle.importKey('raw', toBytes(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const newKey = () => toText(crypto.getRandomValues(new Uint8Array(32)));
  const idFor = async (key) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', toBytes(key)))].map(b => b.toString(16).padStart(2, '0')).join('');
  async function encrypt(key, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(key), new TextEncoder().encode(JSON.stringify(value)));
    return { iv: toText(iv), data: toText(new Uint8Array(data)) };
  }
  async function decrypt(key, box) {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(box.iv) }, await cryptoKey(key), toBytes(box.data));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  async function cycle({ key, api, base, local, schema = SCHEMA }) {
    // Пустое устройство не может «удалить всё»: оно только получает данные.
    const from = isEmpty(local) ? null : base;
    for (let attempt = 0; attempt < 4; attempt++) {
      const { rev, payload } = await api.pull();
      if ((payload?.schema ?? 1) > schema) throw new Error('Outdated');
      const remote = payload ? await decrypt(key, payload) : null;
      if (!remote && isEmpty(local)) return { data: local, base: null };
      const data = remote ? merge(from, local, remote) : local;
      if ((remote && same(data, remote)) || await api.push(rev, { ...await encrypt(key, data), ...(schema > 1 && { schema }) })) return { data, base: structuredClone(data) };
    }
    throw new Error('Sync conflict');
  }

  globalThis.YetSync = { merge, same, newKey, idFor, encrypt, decrypt, cycle };
})();
