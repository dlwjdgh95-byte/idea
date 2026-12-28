// The app's page in a browser, with a stand-in for the phone. Used by ui.js, and for trying the app by hand or by script:
//   const { open } = require('./stand-in'); const p = await open({ width: 416, height: 940 }); p is a Playwright page.
const { chromium } = require('playwright');
const { readFileSync } = require('fs');
const path = require('path');
const assets = path.join(__dirname, '../app/src/main/assets');

// Runs inside the page: the same methods as MainActivity.Bridge, over a list in memory.
function phone(start) {
  const s = window.S = { locked: false, topics: start.topics, docs: start.docs, taken: [], bin: [], backup: 0, tips: [], restoring: false, lock: false, away: 60000, noShots: false, secure: true, tidy: true, rough: [], want: '', version: '1.3', ...start.more };
  window.calls = [];
  const log = (n, r) => (...a) => { calls.push([n, ...a]); return r && r(...a); };
  const all = () => [...s.docs, ...s.taken, ...s.bin], d = id => all().find(x => x.id === id), J = JSON.parse;
  const sort = o => { const set = new Set(o), it = o.map(d)[Symbol.iterator](); s.docs = s.docs.map(x => set.has(x.id) ? it.next().value : x); };
  window.join = (n, id) => { const x = d(id), i = s.docs.indexOf(x), y = { ...x, id: id + 'j', k: id + 'j', f: 'pdf', mime: 'application/pdf', pages: x.pages + n }; s.docs[i] = y; s.bin.unshift({ ...x, binned: Date.now() }); App.on('joined', JSON.stringify([y.id, id, n])); };
  window.Native = {
    state: () => JSON.stringify(s.broken ? { broken: true } : s.locked ? { locked: true } : s),
    unlock: log('unlock', () => { s.locked = false; App.on('show', true); }),
    lock: log('lock', () => { s.locked = true; App.on('show', false); }),
    set: log('set', (n, v) => { s[n] = J(v); }),
    put: log('put', a => {
      const made = J(a).map(({ ids, n, t }) => {
        const from = ids.map(i => s.taken.find(y => y.id === i)), x = from.length > 1 ? { ...from[0], id: 'm' + ids[0], k: 'm' + ids[0], pages: from.length, f: 'pdf', mime: 'application/pdf' } : from[0];
        s.taken = s.taken.filter(y => !ids.includes(y.id)); s.docs.unshift({ ...x, n, t }); return x.id;
      });
      setTimeout(() => { App.on('busy', false); App.on('put', JSON.stringify(made)); }, 30);
    }),
    bind: log('bind', (a, n) => { const from = J(a).map(d); s.docs.unshift({ ...from[0], id: 'bound', k: 'bound', n, pages: from.reduce((k, x) => k + x.pages, 0), f: 'pdf', mime: 'application/pdf' }); Native.bin(a); calls.pop(); App.on('bound', 'bound'); }),
    pages: log('pages', (id, o) => { const x = d(id); x.pages = J(o).length; x.k += 'p'; App.on('edited', id); }),
    corners: () => '[0.2,0.1,0.8,0.12,0.82,0.9,0.18,0.88]', wanted: () => { s.want = ''; }, untip: n => { s.tips = s.tips.filter(x => x !== n); },
    drop: log('drop', a => { s.taken = s.taken.filter(x => !J(a).includes(x.id)); s.bin = s.bin.filter(x => !J(a).includes(x.id)); }),
    edit: log('edit', (id, n, t, m) => { if (s.full) throw new Error('Java exception was raised during method invocation'); Object.assign(d(id), { n, t, m: J(m) }); }),
    pin: log('pin', (id, on) => Object.assign(d(id), { pin: on, rank: on ? 99 : 0 })),
    bin: log('bin', a => { for (const i of J(a)) { s.bin.unshift({ ...d(i), binned: Date.now() }); s.docs = s.docs.filter(x => x.id !== i); } }),
    unbin: log('unbin', a => { for (const i of J(a)) { s.docs.unshift(d(i)); s.bin = s.bin.filter(x => x.id !== i); } }),
    order: log('order', a => sort(J(a))), orderPins: log('orderPins', a => J(a).forEach((i, n) => { d(i).rank = n + 1; })),
    move: log('move', (a, t) => J(a).forEach(i => { d(i).t = t; })),
    topics: log('topics', a => { s.topics = J(a).filter(t => t.n.trim()).map((t, i) => ({ ...t, id: t.id || 'n' + i })); }),
    copy: log('copy', id => d(id).mime.startsWith('image') ? 'picture' : d(id).pages ? 'page' : 'file'),
    at: a => { s.at = a; }, tip: log('tip', n => { s.tips.push(n); }), buzz: () => {},
    editSave: log('editSave', id => { const x = d(id); x.o ||= { k: x.k }; x.k += 'e'; App.on('edited', id); }), editStop: () => {},
    revert: log('revert', id => { const x = d(id); x.k = x.o.k; if ('pages' in x.o) x.pages = x.o.pages; x.thumb = !!x.pages; delete x.o; }),
    openPdf: log('openPdf', (id, w) => { const x = d(id); if (w !== '1234') return App.on('wrongWord', id); Object.assign(x, { o: { k: x.k, pages: 0 }, k: x.k + 'o', pages: 2, thumb: true }); App.on('pdfOpen', id); }),
    stash: log('stash', x => { s.draft = x; }),
    pick: log('pick', (how, to) => { if (to) window.join(how === 'photos' ? 2 : 1, to); }),
    ...Object.fromEntries(['share', 'copyText', 'download', 'backup', 'restorePick', 'restoreStop', 'restore', 'openWith', 'startOver'].map(n => [n, log(n)])),
  };
}

const topics = [['사진', '#f2c230'], ['신분증', '#4c9be8'], ['자격증', '#ee7fa4'], ['금융', '#4dbb8a'], ['집·회사', '#9a86e6']].map(([n, c], i) => ({ id: 't' + i, n, c }));
const doc = (id, t, n, f, more) => ({ id, k: id, t: 't' + t, n, f, mime: f === 'pdf' ? 'application/pdf' : f === 'jpg' ? 'image/jpeg' : 'application/x', size: 812345, pages: f === 'hwp' ? 0 : 1, w: 210, h: 297, thumb: f !== 'hwp', pin: false, rank: 0, added: 1, m: [], ...more });
const docs = () => [
  doc('a', 0, '여권 사진', 'jpg', { w: 70, h: 90, pin: true, rank: 1 }),
  doc('b', 1, '여권 사본', 'jpg', { w: 260, h: 180, pin: true, rank: 2, m: [['여권번호', 'M00000000'], ['영문 이름', 'GILDONG'], ['만료일', '2031-03-14'], ['', '메모만']] }),
  doc('c', 1, '주민등록등본', 'pdf', { pages: 3 }), doc('f', 1, '운전면허증', 'jpg', { w: 86, h: 54 }),
  doc('d', 2, '<img src=x onerror=alert(1)>', 'pdf'), doc('s', 3, '급여명세서', 'pdf', { pages: 0, thumb: false }), doc('e', 4, '아주아주아주아주아주아주아주아주아주아주아주아주아주아주 긴 이름의 계약서 서식', 'hwp'),
];
const fresh = id => ({ id, k: id, n: '20261225_101010', f: 'jpg', mime: 'image/jpeg', pages: 1, w: 3, h: 4, thumb: true, m: [], t: '' });
const picture = (w, h) => {
  const s = 1200 / Math.max(w, h), W = w * s, H = h * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#f3efe4"/><rect x="5%" y="14%" width="27%" height="52%" fill="#c9d3dc"/><circle cx="${W * .185}" cy="${H * .34}" r="${W * .07}" fill="#8fa0ad"/><g font-family="monospace" font-size="${W * .034}" fill="#23303a"><text x="36%" y="22%">SPECIMEN</text><text x="36%" y="34%">M00000000</text><text x="36%" y="46%">GILDONG</text><text x="36%" y="58%">14 MAR 2031</text><text x="5%" y="82%">P&lt;SPECIMEN&lt;&lt;GILDONG</text><text x="5%" y="91%">M000000000&lt;&lt;&lt;</text></g></svg>`;
};

/** Answers for the phone: the app's own files, and made-up pictures. */
async function serve(p, start, font = 1) {
  await p.route('https://box.local/**', r => {
    const url = new URL(r.request().url()), u = url.pathname, f = { html: 'text/html', css: 'text/css', js: 'text/javascript' }[u.split('.')[1]];
    const larger = s => s.replace(/(font(?:-size)?:)(\d+)px/g, (_, a, n) => a + n * font + 'px'); // what the phone's text size does
    if (f) return r.fulfill({ contentType: f + ';charset=utf-8', body: u === '/app.css' ? larger(readFileSync(assets + u, 'utf8')) : readFileSync(assets + u) });
    const d = [...start.docs, ...['x1', 'x2', 'x3', 'mx1'].map(fresh)].find(x => x.id === u.split('/')[2]) || start.docs[1];
    const turned = u.startsWith('/e/') && JSON.parse(url.searchParams.get('s')).s.filter(x => x[0] === 'turn').length % 2;
    return r.fulfill({ contentType: 'image/svg+xml', body: turned ? picture(d.h, d.w) : picture(d.w, d.h) });
  });
}

// What the camera, the gallery and the reader do when the app is tried by hand.
const SAMPLES = ['주민등록증\n홍길동\n900514-1234567\n서울특별시 가상구 견본로 12\n2019. 6. 7.', '가족관계증명서(상세)\n등록기준지\t서울특별시 가상구\n1 / 2', '위의 가족관계증명서는 사실과 틀림없음을 증명합니다.\n2 / 2', '통장사본\n계좌번호\t110-234-567890\n예금주\t홍길동'];
function live(texts) {
  let n = 0;
  const come = k => setTimeout(() => {
    const a = Array.from({ length: k }, () => ({ id: 'x' + ++n, k: 'x' + n, n: '20261228_10101' + n, f: 'jpg', mime: 'image/jpeg', pages: 1, w: 210, h: 297, thumb: true, m: [], t: '' }));
    S.taken = [...[...a].reverse(), ...S.taken]; App.on('taken', k); // the newest first, as the phone keeps them
    a.forEach((d, i) => setTimeout(() => { const x = [...S.taken, ...S.docs].find(y => y.id === d.id); if (x) { x.x = texts[(+d.id.slice(1) - 1) % texts.length]; App.on('read', d.id); } }, 700 + i * 300));
  }, 300);
  const was = Native.pick;
  Native.pick = (how, to) => { was(how, to); if (!to) come(how === 'photos' ? 3 : 1); };
  window.arrive = come; // photos sent from another app
}
async function open({ width = 416, height = 940, dark = false, scale = 2, start = {} } = {}) {
  start = { topics, docs: docs(), ...start };
  const browser = await chromium.launch();
  const c = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: scale, colorScheme: dark ? 'dark' : 'light' });
  const p = await c.newPage();
  await serve(p, start);
  await p.addInitScript(phone, start);
  await p.goto('https://box.local/index.html');
  await p.evaluate(live, SAMPLES);
  return p;
}
module.exports = { phone, topics, doc, docs, fresh, serve, open };
