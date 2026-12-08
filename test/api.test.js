import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../api/_lib/handle.js';

const ID = 'a'.repeat(64);
const box = { iv: 'aXY', data: 'ZGF0YQ' };
function memory() {
  const revs = new Map();
  return {
    async latest() { const rev = Math.max(0, ...revs.keys()); return rev ? { rev, payload: revs.get(rev) } : null; },
    async create(rev, payload) { if (revs.has(rev)) return false; revs.set(rev, payload); return true; }
  };
}
const call = (store, method, body, id = ID) => handle({ store, allowedId: ID, method, id, body });

test('empty registry reads as revision 0', async () => {
  assert.deepEqual(await call(memory(), 'GET'), { status: 200, json: { rev: 0, payload: null } });
});
test('a saved payload is read back', async () => {
  const s = memory();
  assert.equal((await call(s, 'PUT', { rev: 0, payload: box })).status, 200);
  assert.deepEqual((await call(s, 'GET')).json, { rev: 1, payload: box });
});
test('a stale revision is refused', async () => {
  const s = memory();
  await call(s, 'PUT', { rev: 0, payload: box });
  assert.equal((await call(s, 'PUT', { rev: 0, payload: box })).status, 409);
  assert.equal((await call(s, 'PUT', { rev: 7, payload: box })).status, 409);
});
test('any other registry id is rejected, as is an unset server id', async () => {
  assert.equal((await call(memory(), 'GET', undefined, 'b'.repeat(64))).status, 404);
  assert.equal((await handle({ store: memory(), allowedId: undefined, method: 'GET', id: undefined })).status, 404);
});
test('malformed or oversized bodies and other methods are refused', async () => {
  assert.equal((await call(memory(), 'PUT', { rev: 0, payload: { iv: 1 } })).status, 400);
  assert.equal((await call(memory(), 'PUT', { rev: 0, payload: { iv: 'a', data: 'a'.repeat(2_000_001) } })).status, 400);
  assert.equal((await call(memory(), 'DELETE')).status, 405);
});
test('a save from an older app version is refused once a newer one has saved', async () => {
  const s = memory(), newer = { ...box, schema: 2 };
  assert.equal((await call(s, 'PUT', { rev: 0, payload: newer })).status, 200);
  assert.equal((await call(s, 'PUT', { rev: 1, payload: box })).status, 426);
  assert.deepEqual((await call(s, 'GET')).json, { rev: 1, payload: newer });
  assert.equal((await call(s, 'PUT', { rev: 1, payload: newer })).status, 200);
});
test('a bad schema number is refused', async () => {
  assert.equal((await call(memory(), 'PUT', { rev: 0, payload: { ...box, schema: 'x' } })).status, 400);
});
