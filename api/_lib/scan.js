// Распознавание фото расчётов. Модель только переписывает таблицу;
// все проверки арифметики делает import.js, как и для Excel.
export const MODEL = 'claude-opus-5-5';
const LIMIT = 4_000_000;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const num = { type: ['number', 'null'] };
const str = { type: ['string', 'null'] };
const row = {
  type: 'object', additionalProperties: false,
  properties: {
    name: { type: 'string' }, room: str,
    mark: { type: 'string', enum: ['paid', 'unpaid', 'none'] }, note: str,
    reading_now: num, reading_before: num, qty: num,
    area: num, share: num, base: num, used: num, diff: num,
    tariff: num, amount: num, doubt: str
  }
};
row.required = Object.keys(row.properties);
export const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['rent', 'electricity', 'gas', 'other'] },
    date_from: str, date_to: str, total: num,
    rows: { type: 'array', items: row }
  },
  required: ['kind', 'date_from', 'date_to', 'total', 'rows']
};

export const PROMPT = `На фото — бумажная таблица расчётов с арендаторами складского комплекса (Казахстан). Фото может быть повёрнуто. Перепиши таблицу в JSON по схеме.

Виды таблиц (kind):
- rent — поступления аренды: колонки «Дата», отметка, «Сумма», «Контрагент». Отметка ручкой: галочка → mark "paid", прочерк → "unpaid", пусто → "none". Рукописные пометки возле строки (например «−301 600 = 1 545 370») перепиши дословно в note. Итоговую сумму внизу — в total. date_to — дата из колонки «Дата».
- electricity — расчёт за электроэнергию: организация, помещение, показания на две даты, «Итого квт», тариф, «Всего тг». reading_now — показание на более позднюю дату, reading_before — на раннюю, qty — «Итого квт», amount — «Всего». Строки про газ (общий счётчик газа, газ отдельного арендатора) и пустые строки пропусти. Строку «Итого», если есть, не добавляй в rows, а её сумму запиши в total.
- gas — расчёт за газ: area — м², share — «%» (доля), diff — «Разница м3», base — «Показания общего счётчика за вычетом…», used — «Показания счётчика газа арендатора» (расход арендатора), tariff, amount — «Итого сумма оплаты».
- other — если это не одна из этих таблиц (rows пустой).

Правила:
- Одна строка таблицы = один элемент rows. Если название организации в объединённой ячейке на несколько строк, повтори его в каждой строке. Название переписывай как напечатано, вместе с ТОО/ИП/АО.
- Числа переписывай ровно как напечатаны: запятая — десятичный разделитель, пробелы внутри числа — разделители тысяч. Ничего не пересчитывай и не исправляй, даже если число кажется неверным.
- Если цифру нельзя уверенно прочитать, поставь наиболее вероятное значение и коротко опиши сомнение в doubt; иначе doubt = null. Если число совсем не читается — null и пояснение в doubt.
- Поля, которых нет в таблице этого вида, — null (mark — "none").
- date_from и date_to — даты периода из заголовка в виде ДД.ММ.ГГГГ (раньше и позже); если даты одной нет — null.`;

export async function scanImage(client, image, mediaType) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
      { type: 'text', text: PROMPT }
    ] }]
  });
  if (response.stop_reason === 'refusal') throw new Error('refused');
  if (response.stop_reason === 'max_tokens') throw new Error('truncated');
  const text = response.content.find(b => b.type === 'text')?.text;
  if (!text) throw new Error('empty');
  return JSON.parse(text);
}

const reply = (status, json) => ({ status, json });
export async function handleScan({ allowedId, id, method, body, scan }) {
  if (!allowedId || id !== allowedId) return reply(404, { error: 'not found' });
  if (method !== 'POST') return reply(405, { error: 'method not allowed' });
  const { image, mediaType } = body ?? {};
  if (typeof image !== 'string' || !image || image.length > LIMIT || !TYPES.includes(mediaType)) return reply(400, { error: 'bad request' });
  return reply(200, { scan: await scan(image, mediaType) });
}
