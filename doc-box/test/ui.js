// Drives the app's page in a browser with a stand-in for the phone.  node test/ui.js [folder for screenshots]
const { chromium } = require('playwright');
const { readFileSync } = require('fs');
const path = require('path');
const assets = path.join(__dirname, '../app/src/main/assets');
const shots = process.argv[2];

// Runs inside the page: the same methods as MainActivity.Bridge, over a list in memory.
function phone(start) {
  const s = window.S = { locked: false, topics: start.topics, docs: start.docs, taken: [], restoring: false };
  window.calls = [];
  const log = (n, r) => (...a) => { calls.push([n, ...a]); return r && r(...a); };
  const d = id => s.docs.find(x => x.id === id);
  window.Native = {
    state: () => JSON.stringify(s.locked ? { locked: true } : { ...s, docs: s.docs.filter(x => !x.bin) }),
    unlock: log('unlock', () => { s.locked = false; App.on('show', true); }),
    lock: log('lock', () => { s.locked = true; App.on('show', false); }),
    commit: log('commit', (items, t) => { for (const i of JSON.parse(items)) { const x = s.taken.find(y => y.id === i.id); s.docs.unshift({ ...x, n: i.n, t }); } s.taken = []; }),
    drop: log('drop', () => { s.taken = []; }),
    edit: log('edit', (id, n, t, m) => Object.assign(d(id), { n, t, m: JSON.parse(m) })),
    pin: log('pin', (id, on) => { d(id).pin = on; }),
    bin: log('bin', id => { d(id).bin = true; }), unbin: log('unbin', id => { d(id).bin = false; }),
    empty: log('empty', () => { s.docs = s.docs.filter(x => !x.bin); }),
    topics: log('topics', a => { s.topics = JSON.parse(a).filter(t => t.n.trim()).map((t, i) => ({ ...t, id: t.id || 'n' + i })); }),
    copy: log('copy', id => d(id).mime.startsWith('image') ? 'picture' : d(id).pages ? 'page' : 'file'),
    ...Object.fromEntries(['pick', 'share', 'copyText', 'download', 'backup', 'restorePick', 'restoreStop', 'restore'].map(n => [n, log(n)])),
  };
}

const topics = [['사진', '#f2c230'], ['신분증', '#4c9be8'], ['자격증', '#ee7fa4'], ['금융', '#4dbb8a'], ['집·회사', '#9a86e6']].map(([n, c], i) => ({ id: 't' + i, n, c }));
const doc = (id, t, n, f, more) => ({ id, t: 't' + t, n, f, mime: f === 'pdf' ? 'application/pdf' : f === 'jpg' ? 'image/jpeg' : 'application/x', pages: f === 'hwp' ? 0 : 1, w: 210, h: 297, thumb: f !== 'hwp', pin: false, m: [], ...more });
const docs = () => [
  doc('a', 0, '여권 사진', 'jpg', { w: 70, h: 90, pin: true }), doc('b', 1, '여권 사본', 'jpg', { w: 260, h: 180, pin: true, m: [['여권번호', 'M00000000'], ['', '메모만']] }),
  doc('c', 1, '주민등록등본', 'pdf', { pages: 3 }), doc('d', 2, '<img src=x onerror=alert(1)>', 'pdf'), doc('e', 4, '아주아주아주아주아주아주아주아주아주아주아주아주아주아주 긴 이름의 계약서 서식', 'hwp'),
];

let failed = 0;
const is = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (w, h, start = { topics, docs: docs() }, dark) => {
    const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light' });
    const p = await c.newPage();
    p.setDefaultTimeout(3000);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await p.route('https://box.local/**', r => {
      const u = new URL(r.request().url()).pathname, f = { '/index.html': 'text/html', '/app.css': 'text/css', '/app.js': 'text/javascript' }[u];
      if (f) return r.fulfill({ contentType: f + ';charset=utf-8', body: readFileSync(assets + u) });
      const d = [...start.docs, { id: 'x1', w: 3, h: 4 }, { id: 'x2', w: 4, h: 3 }].find(x => x.id === u.split('/')[2]);
      return r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${d.w * 2}" height="${d.h * 2}"><rect width="100%" height="100%" fill="#fff"/><rect x="10%" y="10%" width="50%" height="5%" fill="#aab"/><rect x="10%" y="25%" width="80%" height="60%" fill="#dde4ea"/></svg>` });
    });
    await p.addInitScript(phone, start);
    await p.goto('https://box.local/index.html');
    return p;
  };
  const shot = async (p, n) => { if (shots) { await p.waitForTimeout(150); await p.screenshot({ path: `${shots}/${n}.png` }); } };
  const calls = p => p.evaluate(() => calls.splice(0));
  const back = p => p.evaluate(() => App.back());
  const fits = async (p, n) => is(`${n} does not scroll sideways`, await p.evaluate(() => ['#left', '#right', '#sheet'].map(s => document.querySelector(s)).every(e => e.scrollWidth <= e.clientWidth + 1) && document.documentElement.scrollWidth <= innerWidth), true);

  let p = await open(384, 832);
  await shot(p, 'home'); await fits(p, 'home');
  is('two pinned', await p.locator('.q').count(), 2);
  await p.click('.q >> nth=0 >> [data-a=copy]');
  is('one tap copies', await calls(p), [['copy', 'a']]);
  is('a picture needs no words', await p.isHidden('#toast'), true);
  await p.click('.q >> nth=1 >> [data-a=share]'); await p.click('.q >> nth=1 >> [data-a=save]');
  is('share and download', await calls(p), [['share', '["b"]'], ['download', '["b"]']]);

  await p.click('.holder >> nth=1'); await shot(p, 'topic'); await fits(p, 'topic');
  await p.click('text=여러 개 고르기'); await p.click('.ck >> nth=0'); await p.click('.ck >> nth=1'); await shot(p, 'select');
  await p.click('[data-a=mshare]');
  is('several at once', await calls(p), [['share', '["b","c"]']]);
  await p.click('.row >> nth=1 >> [data-a=copy]');
  is('a long pdf says only its first page is copied', (await p.textContent('#toast')).includes('첫 쪽'), true);
  await p.click('.row >> nth=0 >> .open >> strong'); await shot(p, 'doc'); await fits(p, 'doc'); await calls(p);
  await p.click('.memo [data-a=text] >> nth=0');
  is('copies a number', await calls(p), [['copyText', 'M00000000']]);
  await p.click('.big'); is('full page', await p.locator('#full img').count(), 1);
  await p.click('#full img'); is('zooms', await p.evaluate(() => document.querySelector('#full').className), 'zoom');
  is('back closes full, document, topic, then leaves', [await back(p), await back(p), await back(p), await back(p)], [true, true, true, false]);

  await p.click('.holder >> nth=1'); await p.click('.row >> nth=0 >> .open >> strong');
  await p.click('[data-a=edit]'); await p.fill('#fn', '여권'); await p.click('.chips button >> nth=0');
  await p.fill('#fm', '여권번호: M1\nhttps://a.b/c\n그냥 메모\n시간：3시: 반'); await shot(p, 'edit'); await fits(p, 'edit'); await calls(p);
  await p.click('[data-a=put]');
  is('edit', await calls(p), [['edit', 'b', '여권', 't0', JSON.stringify([['여권번호', 'M1'], ['', 'https://a.b/c'], ['', '그냥 메모'], ['시간', '3시: 반']])]]);
  await p.click('[data-a=del]'); await p.click('#toast button');
  is('delete and undo', await calls(p), [['bin', 'b'], ['unbin', 'b']]);
  await p.evaluate(() => { while (App.back()); });
  await p.click('.q >> nth=0 >> .pic'); await p.click('[data-a=del]'); await p.click('.holder >> nth=0'); await p.click('text=넣기 >> nth=-1');
  await p.click('[data-a=cam]');
  await p.evaluate(() => { S.taken = [{ id: 'x1', n: '20261225_101010', f: 'jpg', mime: 'image/jpeg', pages: 1, w: 3, h: 4, thumb: true, m: [] }]; App.on('taken', 1); });
  is('a camera name is not offered', await p.inputValue('#fn'), '');
  await p.click('[data-a=put]'); is('asks for a name', await p.textContent('#toast span'), '이름을 적어 주세요.');
  is('a delete is final once its undo is gone', (await calls(p)).map(c => c[0]), ['bin', 'empty', 'pick']);
  await shot(p, 'new'); await fits(p, 'new');
  await p.fill('#fn', '증명사진'); await p.press('#fn', 'Enter');
  is('put in', await calls(p), [['commit', '[{"id":"x1","n":"증명사진"}]', 't0']]);
  is('its topic opens', await p.textContent('#left h1'), '사진');

  await p.evaluate(() => { S.taken = ['x1', 'x2'].map(id => ({ id, n: 'f' + id, f: 'jpg', mime: 'image/jpeg', pages: 1, w: 3, h: 4, thumb: true, m: [] })); App.on('taken', 2); });
  await shot(p, 'new2');
  is('one back only warns', [await back(p), await p.isVisible('#sheet')], [true, true]);
  await back(p); is('a second drops', [(await calls(p)).map(c => c[0]), await p.isVisible('#sheet')], [['drop'], false]);

  await p.evaluate(() => { while (App.back()); });
  await p.click('[data-a=menu]'); await shot(p, 'menu'); await p.click('[data-a=topics]'); await shot(p, 'topics'); await fits(p, 'topics');
  await p.fill('#t0', '내 사진'); await p.click('[data-a=tcolor] >> nth=0'); await p.click('[data-a=tadd]'); await p.fill('#t5', '여행'); await p.click('[data-a=tsave]');
  is('topics', (await p.locator('.film b').allTextContents()), ['내 사진', '신분증', '자격증', '금융', '집·회사', '여행']);
  await calls(p);
  await p.click('[data-a=menu]'); await p.click('[data-a=backup]'); await p.fill('#b1', 'short'); await p.click('[data-a=dobackup]');
  is('a short password is refused', (await p.textContent('#bw')).includes('8자'), true);
  await p.fill('#b1', 'longenough'); await p.fill('#b2', 'longenougj'); await p.click('[data-a=dobackup]');
  is('two different passwords are refused', (await p.textContent('#bw')).includes('달라요'), true);
  await shot(p, 'backup');
  await p.fill('#b2', 'longenough'); await p.click('[data-a=dobackup]');
  is('backup', (await calls(p)).map(c => c.slice(0, 2)), [['backup', 'longenough']]);
  await p.evaluate(() => App.on('restore')); await p.fill('#r1', 'x'); await p.click('[data-a=dorestore]');
  await p.evaluate(() => App.on('restoreBad', '비밀번호가 달라요'));
  is('a wrong password can be tried again', await p.isVisible('#r1'), true);
  await p.evaluate(() => App.on('restored', 2)); is('restored', await p.textContent('#toast span'), '서류 2개를 가져왔어요.');

  await p.fill('#q', 'm1'); is('search finds a number', await p.locator('#list .row').count(), 1);
  await p.fill('#q', '없는 것'); is('search finds nothing', await p.locator('#list .empty').count(), 1);
  await p.evaluate(() => App.on('hide')); is('hidden when away', await p.evaluate(() => document.body.style.visibility), 'hidden');
  await p.evaluate(() => App.on('show', true)); is('kept when back soon', await p.inputValue('#q'), '없는 것');
  await p.evaluate(() => { S.locked = true; App.on('show', false); }); await shot(p, 'lock');
  is('nothing stays on the page when locked', await p.evaluate(() => document.querySelector('#left').innerHTML + document.querySelector('#sheet').innerHTML), '');
  await p.click('[data-a=unlock]'); is('opens again', await p.isVisible('#left h1'), true);

  p = await open(320, 560); await fits(p, 'small phone');
  p = await open(384, 832, { topics, docs: [] }); await shot(p, 'empty'); await fits(p, 'empty');
  p = await open(884, 1000); await shot(p, 'fold'); await fits(p, 'unfolded');
  await p.click('.holder >> nth=2'); await p.click('.row >> nth=0 >> .open >> strong');
  is('a name is text, never markup', await p.textContent('#right h2'), '<img src=x onerror=alert(1)>');
  await p.setViewportSize({ width: 384, height: 832 }); await p.waitForTimeout(200); is('folding keeps the document', await p.isVisible('#left .big'), true);
  p = await open(884, 1000, undefined, true); await shot(p, 'fold-dark');
  is('no page errors', errors, []);
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
