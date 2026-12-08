// Проверка распознавания: node scripts/scan-check.mjs эталон.xlsx фото1.jpg фото2.jpg …
// Читает фото той же функцией, что и сервер, и сверяет каждую сумму с эталонным Excel.
import fs from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import '../import.js';
import { scanImage } from '../api/_lib/scan.js';

const I = globalThis.YetImport;
const [xlsx, ...photos] = process.argv.slice(2);
if (!xlsx || !photos.length) { console.error('Использование: node scripts/scan-check.mjs эталон.xlsx фото.jpg …'); process.exit(1); }

const bytes = fs.readFileSync(xlsx);
const truth = I.parse(await I.readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)));
const client = new Anthropic();
const scans = await Promise.all(photos.map(async (file) => {
  const started = Date.now();
  const scan = await scanImage(client, fs.readFileSync(file).toString('base64'), 'image/jpeg');
  console.log(`${file}: ${scan.kind}, ${scan.rows.length} строк, ${((Date.now() - started) / 1000).toFixed(0)} с`);
  return scan;
}));
fs.writeFileSync(new URL('./last-scan.json', import.meta.url), JSON.stringify(scans, null, 2));
const read = I.parse(scans.map(s => I.fromScan(s)));

let errors = 0;
const key = (r) => `${I.nameKey(r.name)}|${String(r.room ?? '').replace(/\s/g, '').toLowerCase()}`;
for (const kind of ['rent', 'electricity', 'gas']) {
  if (!truth[kind] || !read[kind]) { if (truth[kind]) console.log(`\n${kind}: таблица на фото не найдена`); continue; }
  const got = new Map(read[kind].rows.map(r => [key(r), r]));
  console.log(`\n${kind}: эталон ${truth[kind].rows.length} строк, с фото ${read[kind].rows.length}, период ${read[kind].period} (эталон ${truth[kind].period})`);
  for (const t of truth[kind].rows) {
    const r = got.get(key(t)); got.delete(key(t));
    const fields = ['amount', 'before', 'now', 'qty', 'tariff', 'area', 'share'].filter(f => f in t && t[f] !== null);
    const wrong = !r ? ['нет строки'] : fields.filter(f => Math.abs((r[f] ?? NaN) - t[f]) > 0.06 || r[f] === null).map(f => `${f}: ${r[f]} вместо ${t[f]}`);
    const flagged = r?.issues.length ? ` ⚠ ${r.issues.join('; ')}` : '';
    if (wrong.length) errors++;
    if (wrong.length || flagged) console.log(`  ${wrong.length ? '✗' : '✓'} ${t.name} ${t.room ?? ''} ${wrong.join(', ')}${flagged}`);
    if (kind === 'rent' && r && r.mark !== t.mark) console.log(`  • ${t.name}: отметка ${r.mark ? '✓' : '—'}, в эталоне ${t.mark ? '✓' : '—'}`);
  }
  for (const extra of got.values()) { errors++; console.log(`  ✗ лишняя строка: ${extra.name} ${extra.room ?? ''} ${extra.amount}`); }
}
console.log(`\n${errors ? `Ошибок: ${errors}` : 'Все суммы и показания совпали с эталоном.'}`);
