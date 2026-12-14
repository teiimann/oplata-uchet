// Схема территории, обведённая по спутниковому снимку (координаты — пиксели снимка 657×1056, север сверху).
(() => {
  'use strict';
  // Склады: номер и углы по часовой стрелке, начиная с северо-западного.
  const ROOMS = [
    ['9', [[70, 372], [145, 362], [155, 458], [82, 468]]],
    ['10', [[84, 468], [176, 455], [181, 495], [92, 507]]],
    ['11', [[94, 507], [184, 496], [190, 550], [103, 560]]],
    ['12', [[103, 560], [190, 550], [198, 598], [110, 608]]],
    ['13', [[110, 608], [198, 598], [203, 626], [113, 635]]],
    ['17', [[113, 637], [162, 630], [180, 722], [131, 730]]],
    ['16', [[131, 730], [180, 722], [195, 802], [146, 810]]],
    ['15', [[146, 810], [195, 802], [209, 876], [160, 884]]],
    ['8', [[195, 352], [236, 347], [250, 425], [208, 432]]],
    ['1/1', [[238, 428], [300, 420], [304, 448], [242, 456]]],
    ['1Л', [[300, 418], [366, 409], [370, 440], [304, 448]]],
    ['2Л', [[368, 398], [408, 393], [430, 508], [390, 515]]],
    ['3Л', [[402, 580], [442, 573], [465, 693], [425, 700]]],
    ['4Л', [[425, 700], [465, 693], [484, 790], [443, 797]]],
    ['7', [[232, 478], [322, 468], [326, 515], [236, 523]]],
    ['6', [[236, 523], [326, 515], [332, 560], [242, 567]]],
    ['5', [[243, 568], [355, 557], [375, 634], [261, 640]]],
    ['4', [[261, 640], [375, 634], [391, 694], [276, 700]]],
    ['3', [[276, 700], [391, 694], [406, 746], [290, 752]]],
    ['2', [[295, 760], [385, 748], [408, 845], [315, 857]]],
    ['14', [[175, 912], [305, 896], [322, 1015], [190, 1035]]],
    ['1', [[322, 895], [410, 885], [420, 955], [330, 965]]],
    ['2А', [[330, 965], [377, 960], [382, 1000], [335, 1005]]],
    ['1А', [[377, 960], [420, 955], [426, 995], [382, 1000]]]
  ];
  // Домик у парковки: офисы и всё, что не нарисовано отдельно (антенны, территория).
  const OFFICE = [[435, 830], [500, 821], [508, 872], [441, 880]];
  const SERVICE = [['Т/П', [[390, 515], [430, 508], [442, 573], [402, 580]]]];
  // Соседние строения без номеров — только для ориентира.
  const CONTEXT = [
    [[188, 258], [298, 220], [325, 380], [214, 386]],
    [[298, 220], [318, 245], [336, 300], [325, 380]],
    [[322, 305], [436, 300], [446, 358], [330, 382]],
    [[125, 42], [182, 38], [190, 124], [138, 130]],
    [[305, 86], [372, 80], [392, 184], [322, 190]],
    [[452, 8], [657, 0], [657, 150], [470, 96]],
    [[452, 168], [508, 160], [596, 214], [592, 252], [462, 232]],
    [[60, 128], [96, 124], [98, 165], [62, 168]],
    [[500, 760], [598, 752], [604, 822], [508, 830]]
  ];
  const SILOS = [[210, 80, 22], [210, 126, 22]];
  const YARD = [[62, 350], [240, 338], [410, 392], [498, 815], [562, 862], [565, 975], [330, 1045], [185, 1048], [100, 640], [62, 470]];
  const PARK = [[442, 884], [545, 866], [556, 958], [455, 975]];
  const VIEW = [30, 180, 600, 876];

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const short = (name) => String(name).replace(/^\s*(ТОО|ИП|АО)\s+/i, '').replace(/["«»“”]/g, '').trim();
  const fit = (text, room) => { const max = Math.max(3, Math.floor(room / 7)); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
  const pts = (p) => p.map(([x, y]) => `${x},${y}`).join(' ');
  const dist = ([ax, ay], [bx, by]) => Math.hypot(bx - ax, by - ay);
  const deg = ([ax, ay], [bx, by]) => Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
  // Подпись по центру и вдоль длинной стороны, с тем же наклоном, что у здания.
  function labels(p, num, who) {
    const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length;
    const w = dist(p[0], p[1]), h = dist(p[1], p[2]);
    const tall = h > w * 1.5;
    const angle = tall ? deg(p[1], p[2]) : deg(p[0], p[1]);
    const along = tall ? h : w, across = tall ? w : h;
    const big = Math.min(22, across * 0.5);
    const both = across > 34 || (tall && along > 70);
    const g = (inner) => `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${angle.toFixed(1)})">${inner}</g>`;
    if (!who || !both) return `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${deg(p[0], p[1]).toFixed(1)})"><text class="map-num" y="${big * 0.35}" style="font-size:${big}px">${esc(num)}</text></g>`;
    if (tall && across < 50) {
      // Номер стоит прямо у северного торца, имя идёт вдоль полосы.
      const ux = (p[2][0] - p[1][0]) / h, uy = (p[2][1] - p[1][1]) / h;
      const mx = (p[0][0] + p[1][0]) / 2, my = (p[0][1] + p[1][1]) / 2;
      const at = (t) => `translate(${(mx + ux * t).toFixed(1)} ${(my + uy * t).toFixed(1)})`;
      const head = big * 1.1, rest = along - head * 1.6;
      return `<g transform="${at(head * 0.95)} rotate(${deg(p[0], p[1]).toFixed(1)})"><text class="map-num" y="${big * 0.35}" style="font-size:${big}px">${esc(num)}</text></g><g transform="${at(head * 1.6 + rest / 2)} rotate(${angle.toFixed(1)})"><text class="map-who" y="4">${esc(fit(who, rest))}</text></g>`;
    }
    return g(`<text class="map-num" y="-2" style="font-size:${big}px">${esc(num)}</text><text class="map-who" y="${big * 0.35 + 10}">${esc(fit(who, along - 8))}</text>`);
  }

  const stateOf = (r) => !r ? 'missing' : r.over ? 'over' : r.state;
  // Сводное состояние группы помещений: всё занято, всё свободно или частично.
  function groupState(rows) {
    if (!rows.length) return 'missing';
    const taken = rows.filter(r => r.state !== 'free').length;
    return taken === rows.length ? 'busy' : taken ? 'partial' : 'free';
  }

  // rows — строки занятости (YetPremises.occupancy); focus — id арендатора для подсветки.
  function render({ rows, tenantName, focus = null }) {
    const key = YetPremises.roomKey;
    const byKey = new Map(rows.map(r => [key(r.premise.name), r]));
    const lit = (list) => focus && list.some(r => r?.leases.some(l => l.clientId === focus));
    const room = ([num, p]) => {
      const r = byKey.get(key(`Склад №${num}`));
      const state = stateOf(r);
      const tenants = r ? [...new Set(r.leases.filter(l => l.clientId).map(tenantName))] : [];
      const on = lit([r]);
      const who = state === 'free' ? 'свободно' : state === 'missing' ? '' : state === 'blocked' ? 'недоступно' : tenants.map(short).join(', ');
      const title = `Склад №${num}: ${r ? (tenants.join(', ') || who) : 'не заведён'}${r?.premise.area ? `, ${r.premise.area} м²` : ''}`;
      return `<g class="map-room ${state}${on ? ' lit' : focus ? ' dim' : ''}" role="button" tabindex="0" data-action="map-room" data-id="${esc(r?.premise.id ?? '')}" data-name="${esc(`Склад №${num}`)}" aria-label="${esc(title)}"><title>${esc(title)}</title><polygon points="${pts(p)}"/>${labels(p, num, who)}</g>`;
    };
    const others = rows.filter(r => !has(r.premise.name));
    const busy = others.filter(r => r.state !== 'free').length;
    const officeTitle = `Офисы и прочее: занято ${busy} из ${others.length}`;
    const office = `<g class="map-room ${groupState(others)}${lit(others) ? ' lit' : focus ? ' dim' : ''}" role="button" tabindex="0" data-action="map-offices" aria-label="${esc(officeTitle)}"><title>${esc(officeTitle)}</title><polygon points="${pts(OFFICE)}"/><g transform="translate(471 851) rotate(-7)"><text class="map-who" y="-3">Офисы</text><text class="map-who" y="9">${busy}/${others.length}</text></g></g>`;
    const service = ([name, p]) => `<g class="map-service"><polygon points="${pts(p)}"/>${labels(p, name, '')}</g>`;
    const arrow = (x, y, angle) => `<path class="map-gate" transform="translate(${x} ${y}) rotate(${angle})" d="M-20 -8h20v-10l20 18-20 18v-10h-20z"/>`;
    return `<svg class="site-map" viewBox="${VIEW.join(' ')}" role="group" aria-label="Схема территории">
      <rect class="map-land" x="${VIEW[0]}" y="${VIEW[1]}" width="${VIEW[2]}" height="${VIEW[3]}"/>
      <path class="map-road" d="M40 180 L58 1056 M300 1056 L657 968"/>
      <path class="map-rail" d="M92 180 L128 345 M108 180 L144 345"/>
      <polygon class="map-yard" points="${pts(YARD)}"/>
      ${CONTEXT.map(p => `<polygon class="map-context" points="${pts(p)}"/>`).join('')}
      ${SILOS.map(([x, y, r]) => `<circle class="map-context" cx="${x}" cy="${y}" r="${r}"/>`).join('')}
      <polygon class="map-park" points="${pts(PARK)}"/><text class="map-p" x="500" y="935">P</text>
      ${arrow(170, 905, -8)}${arrow(452, 1000, -96)}
      ${ROOMS.map(room).join('')}${SERVICE.map(service).join('')}${office}
      <text class="map-note" x="${VIEW[0] + VIEW[2] - 12}" y="${VIEW[1] + 24}" text-anchor="end">север ↑</text>
    </svg>`;
  }

  const has = (name) => ROOMS.some(([num]) => YetPremises.roomKey(`Склад №${num}`) === YetPremises.roomKey(name));
  globalThis.YetSiteMap = { render, has };
})();
