const LIMIT = 2_000_000;
const reply = (status, json) => ({ status, json });

export async function handle({ store, allowedId, method, id, body }) {
  if (!allowedId || id !== allowedId) return reply(404, { error: 'not found' });
  if (method === 'GET') return reply(200, (await store.latest()) ?? { rev: 0, payload: null });
  if (method !== 'PUT') return reply(405, { error: 'method not allowed' });
  const { rev, payload } = body ?? {};
  if (!Number.isInteger(rev) || rev < 0 || typeof payload?.iv !== 'string' || typeof payload?.data !== 'string' || payload.iv.length > 64 || payload.data.length > LIMIT || !Number.isInteger(payload.schema ?? 1)) return reply(400, { error: 'bad request' });
  const latest = await store.latest();
  const schema = payload.schema ?? 1;
  // Старая версия приложения не знает новых разделов и стёрла бы их.
  if (schema < (latest?.payload?.schema ?? 1)) return reply(426, { error: 'outdated' });
  const box = { iv: payload.iv, data: payload.data, ...(schema > 1 && { schema }) };
  if (rev !== (latest?.rev ?? 0) || !(await store.create(rev + 1, box))) return reply(409, { error: 'conflict' });
  return reply(200, { rev: rev + 1 });
}
