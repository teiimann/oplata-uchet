import { list, put, del, BlobPreconditionFailedError } from '@vercel/blob';
import { handle } from './_lib/handle.js';

const KEEP = 100;
const allowedId = process.env.SYNC_ID;
const prefix = `reg/${allowedId}/`;
const path = (rev) => `${prefix}${String(rev).padStart(12, '0')}.json`;
const revOf = (blob) => Number(blob.pathname.slice(prefix.length, -'.json'.length));

async function versions() {
  const all = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor });
    all.push(...page.blobs);
    cursor = page.cursor;
  } while (cursor);
  return all.sort((a, b) => revOf(a) - revOf(b));
}

// Каждое сохранение — новый неизменяемый файл: кэш CDN не мешает, старые версии служат копиями.
const store = {
  async latest() {
    const blob = (await versions()).at(-1);
    if (!blob) return null;
    const response = await fetch(blob.url);
    if (!response.ok) throw new Error('Blob unavailable');
    return { rev: revOf(blob), payload: await response.json() };
  },
  async create(rev, payload) {
    try {
      await put(path(rev), JSON.stringify(payload), { access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json' });
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || /already exists/i.test(error.message)) return false;
      throw error;
    }
    const old = (await versions()).filter(b => revOf(b) <= rev - KEEP).map(b => b.url);
    if (old.length) await del(old).catch(() => {});
    return true;
  }
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { status, json } = await handle({ store, allowedId, method: req.method, id: req.headers['x-sync-id'], body: req.body });
    res.status(status).json(json);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'storage unavailable' });
  }
}
