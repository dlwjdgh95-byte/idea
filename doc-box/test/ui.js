// Drives the app's page in a browser with a stand-in for the phone.  node test/ui.js [folder for screenshots]
const { chromium } = require('playwright');
const { phone, topics, docs, fresh, serve } = require('./stand-in');
const shots = process.argv[2];

let failed = 0;
const is = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (w, h, start = {}, dark, motion, font = 1) => {
    start = { topics, docs: docs(), ...start };
    const c = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1, colorScheme: dark ? 'dark' : 'light', reducedMotion: motion ? 'no-preference' : 'reduce' });
    const p = await c.newPage();
    p.setDefaultTimeout(3000);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await serve(p, start, font);
    await p.addInitScript(phone, start);
    await p.goto('https://box.local/index.html');
    p.cdp = await c.newCDPSession(p);
    return p;
  };
  const shot = async (p, n) => { await p.waitForTimeout(150); if (shots) { await p.screenshot({ path: `${shots}/${n}.png` }); } };
  const calls = p => p.evaluate(() => calls.splice(0));
  const back = p => p.evaluate(() => App.back());
  const home = p => p.evaluate(() => { while (App.back()); });
  const fits = async (p, n) => is(`${n} does not scroll sideways`, await p.evaluate(() => ['#left', '#right', '#sheet', '#menu', '#vals'].map(s => document.querySelector(s)).filter(Boolean).every(e => e.scrollWidth <= e.clientWidth + 1) && document.documentElement.scrollWidth <= innerWidth), true);
  const touch = (p, type, ...pts) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const mid = async (p, sel) => { const b = await p.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const hold = async (p, sel) => { const at = await mid(p, sel); await touch(p, 'touchStart', at); await p.waitForTimeout(450); return at; };
  const carry = async (p, sel, to, picName) => {
    const from = await hold(p, sel), end = await mid(p, to);
    for (let i = 1; i <= 8; i++) { await touch(p, 'touchMove', [from[0] + (end[0] - from[0]) * i / 8, from[1] + (end[1] - from[1]) * i / 8]); await p.waitForTimeout(20); }
    await p.waitForTimeout(60);
    if (picName) await shot(p, picName);
    await touch(p, 'touchEnd'); await p.waitForTimeout(60);
  };

  const main = async () => {
  let p = await open(416, 940);
  await shot(p, 'home'); await fits(p, 'home');
  is('two pinned', await p.locator('.q').count(), 2);
  is('no lock button unless a lock is on', await p.locator('[data-a=lock]').count(), 0);
  await p.click('.q >> nth=0 >> [data-a=copy]');
  is('one tap copies', await calls(p), [['copy', 'a']]);
  is('a picture needs no words', await p.isHidden('#toast'), true);
  await p.click('.q >> nth=1 >> [data-a=share]'); await p.click('.q >> nth=1 >> [data-a=save]');
  is('share and download', await calls(p), [['share', '["b"]'], ['download', '["b"]']]);

  is('the first document lies in front', await p.evaluate(() => [...document.querySelectorAll('.holder[data-id=t1] img')].at(-1).style.left === '50%'), true);

  // Holding and carrying
  await hold(p, '.holder[data-id=t1]'); await touch(p, 'touchEnd'); await shot(p, 'topic-menu'); is('topics are put in order by carrying them, not in a menu', await p.locator('#menu .mstep').count(), 0); await fits(p, 'topic menu');
  is('holding a topic opens its menu, and letting go keeps it', [await p.isVisible('#menu'), await p.isVisible('[data-a=home]')], [true, false]);
  await p.click('#mveil', { position: { x: 5, y: 5 } }); is('a tap outside closes it', await p.isHidden('#menu'), true);
  await calls(p);
  const order = () => p.locator('.holder:not(.more) b').allTextContents();
  await carry(p, '.holder[data-id=t0]', '.holder[data-id=t3]', 'carry');
  is('a topic goes down and across', await order(), ['신분증', '자격증', '금융', '사진', '집·회사']);
  await carry(p, '.holder[data-id=t4]', '.holder[data-id=t1]');
  is('and back up', await order(), ['집·회사', '신분증', '자격증', '금융', '사진']);
  await carry(p, '.holder[data-id=t1]', '.holder[data-id=t4]');
  is('and to the side', await order(), ['신분증', '집·회사', '자격증', '금융', '사진']);
  is('each move is saved', (await calls(p)).map(c => c[0]), ['topics', 'topics', 'topics']);
  await carry(p, '.q[data-id=a]', '.q[data-id=b]');
  is('pinned ones can change places', [(await calls(p))[0], await p.locator('.q .nm').allTextContents()], [['orderPins', '["b","a"]'], ['여권 사본', '여권 사진']]);
  await hold(p, '.q[data-id=b]'); await touch(p, 'touchEnd'); await shot(p, 'doc-menu'); await fits(p, 'document menu');
  await p.click('#menu .mv >> nth=0'); is('the menu copies a value', (await calls(p)).at(-1), ['copyText', 'M00000000']);
  await carry(p, '.holder[data-id=t2]', '.holder[data-id=t1]'); is('and to the front', (await order())[0], '자격증');
  { // the other hand touches while a card is carried
    const was = await order(), [x, y] = await hold(p, '.holder[data-id=t0]'), [X, Y] = await mid(p, `.holder[data-id=${was[0] === '자격증' ? 't2' : 't0'}]`);
    await touch(p, 'touchMove', [x, y - 20]); await touch(p, 'touchStart', [x, y - 20], [390, 300]); await touch(p, 'touchMove', [X, Y], [390, 310]); await p.waitForTimeout(80);
    await touch(p, 'touchEnd'); await p.waitForTimeout(80);
    is('another finger does not leave a card in the air', [await p.locator('.carried,.sorting').count(), (await order())[0]], [0, '사진']);
    await hold(p, '.holder[data-id=t1]'); await touch(p, 'touchMove', [200, 600]); await p.evaluate(() => refresh());
    is('a screen drawn anew ends the carrying', await p.evaluate(() => [!!Drag.el, !!Hold.el]), [false, false]); await touch(p, 'touchEnd');
  }
  {
    const frame = () => p.evaluate(() => [document.activeElement.dataset.id, getComputedStyle(document.activeElement).outlineStyle]);
    await hold(p, '.holder[data-id=t1]'); await touch(p, 'touchEnd'); await p.touchscreen.tap(8, 930); await p.waitForTimeout(80);
    is('a menu closed by a finger leaves no blue frame', await frame(), ['t1', 'none']);
    await p.keyboard.press('Shift'); await p.keyboard.press('Tab'); is('the Tab key shows the frame', (await frame())[1], 'solid');
    await hold(p, '.holder[data-id=t1]'); await p.evaluate(() => refresh()); await touch(p, 'touchEnd'); await p.evaluate(() => closeMenu());
    await hold(p, '.holder[data-id=t1]'); is('a screen drawn anew under a finger does not eat the next hold', await p.isVisible('#menu'), true); await touch(p, 'touchEnd'); await p.evaluate(() => closeMenu());
  }
  await hold(p, '.holder[data-id=t1]'); await touch(p, 'touchEnd'); await back(p);
  is('focus goes back to where the menu came from', await p.evaluate(() => [document.activeElement.dataset.t, document.querySelector('#app').inert]), ['t1', false]);
  { // a plain scroll neither holds nor carries
    const [x, y] = await mid(p, '.holder[data-id=t0]');
    await touch(p, 'touchStart', [x, y]); for (let i = 1; i < 6; i++) await touch(p, 'touchMove', [x, y - i * 20]); await p.waitForTimeout(450); await touch(p, 'touchEnd');
    is('scrolling opens nothing', [await p.isHidden('#menu'), await p.isVisible('.bar h1')], [true, true]);
  }
  await calls(p);

  await p.click('.holder[data-id=t1]'); await shot(p, 'topic'); await fits(p, 'topic');
  is('a list says how long it is good for, and nothing about files', await p.locator('.row small').allTextContents(), ['2031.3.14 만료']);
  await carry(p, '.row[data-id=b]', '.row[data-id=f]', 'carry-row');
  is('a document moves down', await calls(p), [['order', '["c","f","b"]']]);
  await p.click('[data-a=topicmenu]'); await p.click('[data-a=byname]');
  is('by name', (await calls(p)).at(-1), ['order', '["b","f","c"]']);
  await p.click('#toast button'); is('and that can be taken back', (await calls(p)).at(-1), ['order', '["c","f","b"]']);
  await p.click('[data-a=sel]'); await p.click('.ck >> nth=0'); await p.click('.ck >> nth=1'); await shot(p, 'select'); await fits(p, 'choosing');
  await p.click('[data-a=mshare]');
  is('several at once', await calls(p), [['share', '["c","f"]']]);
  await p.click('[data-a=sel]'); await p.click('.ck >> nth=0'); await p.click('[data-a=mmove]'); await p.click('.chips button >> nth=0'); await p.click('[data-a=mgo]');
  is('move to another topic', (await calls(p))[0], ['move', '["c"]', 't0']); await p.click('#toast button'); await calls(p);
  await p.click('.row[data-id=c] [data-a=copy]');
  is('a long pdf says only its first page is copied', (await p.textContent('#toast')).includes('첫 쪽만'), true);

  // A document
  await p.click('.row[data-id=b] strong'); await shot(p, 'doc'); await fits(p, 'doc'); await calls(p);
  await p.click('.val [data-a=text] >> nth=0'); is('copies a number', await calls(p), [['copyText', 'M00000000']]);
  await p.click('.val .tag >> nth=0'); is('copies a date without its marks', await calls(p), [['copyText', '20310314']]);
  { // two fingers
    const [x, y] = await mid(p, '.big');
    await touch(p, 'touchStart', [x - 40, y], [x + 40, y]); for (let i = 1; i <= 5; i++) await touch(p, 'touchMove', [x - 40 - i * 20, y], [x + 40 + i * 20, y]); await touch(p, 'touchEnd');
    await p.evaluate(() => hideToast());
    is('two fingers magnify the picture', await p.evaluate(() => document.querySelector('.big').zoom.s > 2.5), true);
    const before = await p.evaluate(() => document.querySelector('.big img').getBoundingClientRect().width);
    await p.setViewportSize({ width: 404, height: 297 }); await p.waitForTimeout(100); await shot(p, 'split-zoomed');
    is('and it stays that large when the window shrinks', Math.abs(await p.evaluate(() => document.querySelector('.big img').getBoundingClientRect().width) / before - 1) < .05, true);
    await p.evaluate(() => Zoom.set(document.querySelector('.big'), 1, 0, 0)); await shot(p, 'split'); await fits(p, 'split screen');
    is('beside a keyboard the picture and its values are both seen', await p.evaluate(() => { const i = document.querySelector('.big img').getBoundingClientRect(), v = document.querySelector('.val').getBoundingClientRect(); return i.height > 150 && v.bottom <= innerHeight && i.top >= 0; }), true);
    await p.setViewportSize({ width: 416, height: 940 });
  }
  await p.evaluate(() => hideToast()); await p.click('.big'); await shot(p, 'full'); is('full page', [await p.locator('#full .z').count(), await p.isVisible('#full .strip')], [1, true]);
  is('back closes full, document, topic, then leaves', [await back(p), await back(p), await back(p), await back(p)], [true, true, true, false]);

  // Values
  await p.click('.holder[data-id=t1]'); await p.click('.row[data-id=f] strong'); is('one button changes it, left of the others, with or without values', [await p.locator('.do button').allTextContents(), await p.locator('#left [data-a=edit]:not(.name)').count(), await p.locator('.vals button').count()], [['편집', '공유', '복사', '다운로드'], 1, 0]);
  await p.click('.do [data-a=edit]');
  await p.click('[data-k=면허번호]'); await p.keyboard.type('11-00-000000-00'); await p.click('[data-k=만료일]'); await p.keyboard.type('2027.1.5');
  await shot(p, 'values'); await fits(p, 'values');
  await p.setViewportSize({ width: 404, height: 297 }); await p.waitForTimeout(80); await shot(p, 'values-split');
  is('the picture is still there while typing in a small pane', await p.evaluate(() => { const l = document.querySelector('.look').getBoundingClientRect(), a = document.activeElement.getBoundingClientRect(); return l.height > 90 && a.top >= l.bottom && a.bottom <= innerHeight; }), true);
  await p.setViewportSize({ width: 416, height: 940 });
  is('leaving asks once', [await back(p), await p.isVisible('#scene')], [true, true]);
  await calls(p); await p.click('[data-a=dsave]');
  is('values are kept', (await calls(p))[0], ['edit', 'f', '운전면허증', 't1', '[["면허번호","11-00-000000-00"],["만료일","2027.1.5"]]']);
  is('ready to paste', await p.locator('.val .tag').allTextContents(), ['11000000000000'.slice(0, 12), '20270105', '2027-01-05', '270105']);
  is('dates in other ways', await p.evaluate(() => ['14 3월/MAR 2031', '20310230', '2031년 3월 4일', 'M12345678', '02 Jan 2030'].map(v => dateOf(v))), [[2031, 3, 14], null, [2031, 3, 4], null, [2030, 1, 2]]);

  // Editor
  await p.click('.name'); await p.click('[data-a=editor]'); await p.waitForFunction(() => Edit.w); await shot(p, 'edit');
  await p.click('[data-t=turn]'); await p.waitForTimeout(150); await p.click('[data-t=crop]'); await p.click('[data-a=eratio] >> nth=1'); await shot(p, 'crop'); await fits(p, 'editor');
  is('a passport shape', await p.evaluate(() => { const c = document.querySelector('.cut').getBoundingClientRect(); return Math.abs(c.width / c.height - 35 / 45) < .01; }), true);
  await p.click('[data-a=eratio] >> nth=0');
  { const [x, y] = await mid(p, '.dot[data-g=lt]'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 60, y + 40, { steps: 4 }); await p.mouse.up(); }
  await p.click('[data-a=eapply]'); await p.waitForTimeout(100);
  await p.click('[data-t=hide]');
  { const b = await p.locator('#over').boundingBox(); await p.mouse.move(b.x + 40, b.y + 40); await p.mouse.down(); await p.mouse.move(b.x + 140, b.y + 60, { steps: 4 }); await p.mouse.up(); }
  await shot(p, 'hide'); await p.click('[data-a=eapply]'); await p.waitForTimeout(100);
  await p.click('[data-t=flat]'); await shot(p, 'flat'); await p.click('[data-a=eclose]');
  await p.click('[data-t=tint]'); await p.click('[data-c=paper]'); await shot(p, 'tint'); await p.click('[data-a=eundo]'); await p.click('[data-a=eundo]');
  is('undo drops the last step', await p.evaluate(() => Edit.pages[0].s.map(x => x[0]).join() + Edit.pages[0].c), 'turn,crop');
  await calls(p); is('leaving unsaved work asks', [await back(p), await p.isVisible('#stage')], [true, true]);
  await p.click('[data-a=esave]');
  const saved = JSON.parse((await calls(p)).find(c => c[0] === 'editSave')[2]);
  is('what is saved', [saved[0].s[0], saved[0].s[1][0], saved[0].s[1][1] > .06], [['turn'], 'crop', true]);
  is('back where the editing began', await p.isVisible('#dn'), true); await back(p); is('and then on the document', await p.isVisible('.name'), true);
  await p.click('[data-a=docmenu]'); await p.click('[data-a=revert]'); await p.click('[data-a=revertgo]'); is('the original can come back', (await calls(p)).at(-1), ['revert', 'f']);
  await home(p); await p.click('.holder[data-id=t1]'); await p.click('.row[data-id=c] strong'); await p.click('.big');
  await p.evaluate(() => { document.querySelector('.pages').scrollLeft = 9999; }); await p.waitForTimeout(100);
  is('pages are counted', await p.textContent('#full .count'), '3 / 3'); await back(p);
  await p.click('.name'); await p.click('[data-a=editor]'); await p.waitForTimeout(100);
  const bar = async () => { await p.click('[data-t=hide]'); const b = await p.locator('#over').boundingBox(); await p.mouse.move(b.x + 40, b.y + 40); await p.mouse.down(); await p.mouse.move(b.x + 140, b.y + 60, { steps: 3 }); await p.mouse.up(); };
  await bar(); await p.click('[data-a=enext]'); await p.waitForTimeout(80); await bar(); await p.click('[data-t=crop]'); await p.waitForTimeout(80); await p.click('[data-t=crop]'); await bar(); await p.click('[data-t=turn]'); await p.waitForTimeout(80);
  is('a bar that was drawn is never lost by going on', await p.evaluate(() => [Edit.pages[0], Edit.pages[1]].map(x => x.s.map(y => y[0]).join())), ['hide', 'hide,hide,turn']);
  { const [x, y] = await mid(p, '#stage');
    await touch(p, 'touchStart', [x - 30, y], [x + 30, y]); for (let i = 1; i <= 5; i++) await touch(p, 'touchMove', [x - 30 - i * 15, y], [x + 30 + i * 15, y]); await touch(p, 'touchEnd'); await p.waitForTimeout(50);
    is('the page can be magnified while editing', await p.evaluate(() => Edit.view.s > 2.5), true); await bar(); await shot(p, 'edit-zoom');
    is('and a bar is still where the finger was', await p.evaluate(() => { const b = document.querySelector('.bar0').getBoundingClientRect(); return Edit.box.length === 1 && b.width > 90 && b.width < 110; }), true); }
  for (let i = 0; i < 6; i++) await p.click('[data-a=eundo]').catch(() => {});
  await p.waitForTimeout(80); await p.evaluate(() => { Edit.pages = {}; Edit.done = []; Edit.page = 1; Edit.pick(null); Edit.show(); }); await p.waitForTimeout(80); await p.click('[data-t=turn]'); await p.waitForTimeout(100); await p.click('[data-a=esave]');
  is('only that page', JSON.parse((await calls(p)).find(c => c[0] === 'editSave')[2])[1].s, [['turn']]);

  };
  const names = async () => {
  // Names, deleting, putting in
  let p = await open(416, 940); await p.click('.holder[data-id=t1]'); await p.click('.row[data-id=b] strong'); await p.click('.name'); is('the name opens everything that can be changed', await p.evaluate(() => ['#dn', '.chips', '#rows', '[data-a=editor]', '[data-a=addpage]'].every(x => document.querySelector('#scene ' + x))), true);
  await p.fill('#dn', '여권'); await p.click('.chips [data-t=t0]'); await shot(p, 'desk');
  is('a half-written form asks before it goes', [await back(p), await p.isVisible('#dn')], [true, true]);
  await calls(p); await p.click('[data-a=dsave]');
  is('name and topic, and the values stay', (await calls(p))[0].slice(0, 4), ['edit', 'b', '여권', 't0']);
  await p.evaluate(() => { S.full = true; }); await p.click('.name'); await p.fill('#dn', '여권 둘'); await p.click('[data-a=dsave]');
  is('a failure on the phone is told, and nothing closes', [(await p.textContent('#toast')).includes('하지 못했어요'), await p.isVisible('#dn')], [true, true]);
  await p.evaluate(() => { S.full = false; }); await back(p); await back(p); errors.splice(0, errors.length, ...errors.filter(e => !e.startsWith('phone: ')));
  await calls(p); await p.click('[data-a=docmenu]'); await p.click('#menu [data-a=del]'); await p.click('#toast button');
  is('delete and undo', (await calls(p)).filter(c => c[0] !== 'tip'), [['bin', '["b"]'], ['unbin', '["b"]']]);
  await home(p); await p.click('.q >> nth=0 >> .nm'); await p.click('[data-a=docmenu]'); await p.click('#menu [data-a=del]');
  await p.evaluate(() => { App.on('hide'); App.on('show', true); });
  is('leaving the app does not make a delete final', (await calls(p)).map(c => c[0]), ['bin']);
  await p.click('[data-a=menu]'); await shot(p, 'menu'); await p.click('[data-a=bins]'); await shot(p, 'bin'); await p.click('[data-a=unbin]');
  is('it comes back from the bin', (await calls(p)).at(-1)[0], 'unbin');

  };
  const putting = async () => {
  let p = await open(416, 940);
  const come = (p, n, more = {}) => p.evaluate(a => { S.taken = [...[...a].reverse(), ...S.taken]; App.on('taken', a.length); }, Array.from({ length: n }, (_, i) => ({ ...fresh('x' + (i + 1)), ...more, ...more[i] })));
  const read = (p, id, x) => p.evaluate(([id, x]) => { [...S.taken, ...S.docs].find(d => d.id === id).x = x; App.on('read', id); }, [id, x]);
  await p.click('.holder[data-id=t0]'); await p.click('#add'); await shot(p, 'add'); await p.click('[data-a=cam]');
  await come(p, 1);
  is('a camera name is not offered', await p.inputValue('#fn'), '');
  await shot(p, 'new'); await fits(p, 'new'); await calls(p);
  await p.fill('#fn', '증명사진'); await p.click('[data-a=neweditor]'); await p.waitForTimeout(150); await p.click('[data-t=turn]'); await p.waitForTimeout(150); await p.click('[data-a=esave]'); await p.waitForTimeout(80);
  is('a photo just taken can be turned before it goes in', [(await calls(p))[0][0], await p.inputValue('#fn')], ['editSave', '증명사진']);
  await p.press('#fn', 'Enter'); await p.waitForTimeout(80); is('Enter in a name does not put it in yet', (await calls(p)).length, 0);
  await p.click('#sheet .btn.w'); await p.waitForTimeout(80);
  is('put in', await calls(p), [['put', '[{"ids":["x1"],"n":"증명사진","t":"t0"}]']]);
  is('and it opens', await p.textContent('#left h2'), '증명사진');
  await p.click('.name'); await p.fill('#dn', '쓰던 이름'); await come(p, 2, { 0: { id: 'x2', k: 'y2' }, 1: { id: 'x3', k: 'y3' } });
  is('files sent from another app wait for the form', await p.inputValue('#dn'), '쓰던 이름');
  await p.click('[data-a=dsave]'); await p.waitForTimeout(50); is('and then come', await p.locator('.shots .pg').count(), 2);
  await calls(p); is('one back only warns', [await back(p), await p.isVisible('#sheet')], [true, true]);
  await back(p); is('a second drops', [(await calls(p)).map(c => c[0]), await p.isVisible('#sheet')], [['drop'], false]);

  // Several at once: apart, together, or some of them
  await home(p); await come(p, 3); await shot(p, 'new3'); await fits(p, 'three new');
  is('three photos are three documents at first', await p.locator('.out').count(), 3);
  await p.click('.link >> nth=0'); await shot(p, 'new3-linked');
  is('two of them become one', [await p.locator('.out').count(), await p.locator('.pg > b').allTextContents()], [2, ['1', '2']]);
  await p.fill('.out input >> nth=0', '계약서'); await p.click('.out .top >> nth=1'); await shot(p, 'new3-topic'); await p.click('#menu [data-t=t3]');
  is('each has its own topic, and what was typed stays', [await p.locator('.out .top').allTextContents(), await p.inputValue('.out input >> nth=0')], [['사진', '금융'], '계약서']);
  await calls(p); await carry(p, '.pg[data-id=x3]', '.pg[data-id=x1]');
  is('a page carried in front stays apart', await p.locator('.pg').evaluateAll(a => a.map(x => x.dataset.id + (x.classList.contains('on') ? '+' : ''))), ['x3', 'x1+', 'x2']);
  await carry(p, '.pg[data-id=x3]', '.pg[data-id=x1]');
  is('carried between two pages, it joins them', await p.locator('.out').count(), 0); await shot(p, 'new3-one');
  await p.click('[data-a=fbind][data-v="0"]'); is('apart again', await p.locator('.out').count(), 3);
  await p.click('[data-a=fbind][data-v="1"]'); is('one with one tap', [await p.locator('.out').count(), await p.inputValue('#fn')], [0, '계약서']);
  await p.click('.chips [data-a=newtopic]'); await p.fill('#tn', '집'); await shot(p, 'new-newtopic'); await p.click('[data-a=tput]');
  is('a new topic from here, and it is chosen', [await p.textContent('.chips [aria-pressed=true]'), await p.inputValue('#fn'), await p.locator('.pg').count()], ['집', '계약서', 3]);
  await hold(p, '.chips [data-id=t1]'); await touch(p, 'touchEnd'); await shot(p, 'chip-menu'); await p.click('#menu [data-a=topicedit]'); await p.fill('#tn', '신분'); await p.click('[data-a=tput]');
  is('a topic is renamed from here', (await p.locator('.chips [data-t]').allTextContents())[1], '신분');
  await carry(p, '.chips [data-id=t1]', '.chips [data-id=t0]'); is('and carried', (await p.locator('.chips [data-t]').allTextContents())[0], '신분');
  await calls(p); await p.click('[data-a=put]'); await p.waitForTimeout(100);
  is('one document goes in', (await calls(p)).map(c => c[1]), ['[{"ids":["x1","x3","x2"],"n":"계약서","t":"n5"}]']);
  is('and shows its pages', await p.textContent('.big .count'), '3쪽');

  // What the phone reads
  await home(p); await come(p, 2); await read(p, 'x2', '가족관계증명서(상세)\n1 / 2'); await read(p, 'x1', '2 / 2');
  is('pages that count themselves become one in their order, named after what they say', [await p.locator('.out').count(), await p.inputValue('#fn'), await p.locator('.pg').evaluateAll(a => a.map(x => x.dataset.id))], [0, '가족관계증명서', ['x2', 'x1']]);
  await shot(p, 'new-read'); await back(p); await back(p); await p.waitForTimeout(30);
  await come(p, 1); await p.fill('#fn', '내 것'); await read(p, 'x1', '주민등록증\n홍길동\n900514-1234567\n2019.6.7.');
  is('a written name is not changed, a topic that fits is chosen', [await p.inputValue('#fn'), await p.textContent('.chips [aria-pressed=true]')], ['내 것', '신분']);
  await p.click('[data-a=put]'); await p.waitForTimeout(80); await shot(p, 'offer'); await fits(p, 'read values');
  is('values are offered, not stored', [await p.locator('.fv b').allTextContents(), await p.locator('.val').count()], [['900514-1234567', '2019-06-07'], 0]);
  await calls(p); await p.click('[data-a=fyes]'); is('one tap keeps them', (await calls(p))[0][4], '[["주민등록번호","900514-1234567"],["발급일","2019-06-07"]]');
  await p.click('.name'); await p.click('[data-a=words]'); await shot(p, 'words'); await calls(p); await p.click('.words button >> nth=1'); is('a piece of the text is copied', await calls(p), [['copyText', '홍길동']]); await back(p); is('the text lies above what is being changed', await p.isVisible('#dn'), true);
  await home(p); await p.fill('#q', '홍길'); is('search finds what is written in it', [await p.locator('#list .row').count(), await p.textContent('.near mark')], [1, '홍길']); await shot(p, 'search'); await home(p);

  // Put in before it was read
  const hid = 'late'; await come(p, 1, { id: hid }); await p.click('[data-a=put]'); await p.waitForTimeout(80);
  is('put in unread, it waits under a plain name', /^서류 /.test(await p.textContent('#left h2')), true);
  await read(p, hid, '운전면허증\n홍길동'); await p.waitForTimeout(60);
  is('read later, it gets its name and its topic', [await p.textContent('#left h2'), (await p.textContent('.meta')).slice(0, 2)], ['운전면허증', '신분']);
  await p.click('#toast button'); is('and that can be taken back', /^서류 /.test(await p.textContent('#left h2')), true); await p.evaluate(id => { S.docs = S.docs.filter(d => d.id !== id); refresh(); }, hid); await home(p);

  // Binding what is already here, and the order of pages
  await p.click('.holder[data-id=t1]'); await p.click('[data-a=sel]'); await p.click('.ck >> nth=1'); await p.click('.ck >> nth=2'); await p.click('[data-a=mbind]'); await shot(p, 'bind'); await fits(p, 'bind');
  await calls(p); await p.fill('#fn', '묶음'); await p.click('[data-a=bindgo]'); is('documents are bound', [(await calls(p))[0][0], await p.textContent('#left h2')], ['bind', '묶음']);
  await p.click('.name'); await p.click('[data-a=sheets]'); await p.waitForTimeout(60); await shot(p, 'pages'); await carry(p, '.pg[data-id="0"]', '.pg[data-id="1"]'); await calls(p); await p.click('[data-a=pagesgo]');
  is('pages change places', (await calls(p))[0], ['pages', 'bound', '[1,0,2,3]']);

  // The phone closed the app while something was half written
  await home(p); await p.evaluate(() => { const d = S.docs[0]; S.half = [d.id, d.t]; S.draft = JSON.stringify({ id: d.id, n: '반쯤 적은 이름' }); load(); });
  is('it is written down on return', await p.evaluate(() => [get(S.half[0]).n, get(S.half[0]).t === S.half[1], S.draft, document.querySelector('#toast span').textContent]), ['반쯤 적은 이름', true, '', '적던 것 저장됨']);

  // Shared from another app while a topic is open: it goes where it belongs
  await home(p); await p.click('.holder[data-id=t2]'); await come(p, 1, { id: 'sh' }); await p.waitForSelector('#fn'); await read(p, 'sh', '주민등록증\n홍길동\n900101-1234568\n2020.05.06.\n서울특별시 종로구청장'); is('a topic that stands open does not catch it', await p.evaluate(() => topicOf(form, outOf(form)[0].g)), await p.evaluate(() => homeOf('주민등록증')));
  await p.evaluate(() => { App.back(); App.back(); S.taken = []; refresh(); }); await home(p);

  // More pages for what is already here
  await p.evaluate(() => { S.docs = S.docs.filter(d => d.id !== 'bound'); S.bin = []; S.docs.push({ ...S.docs[0], id: 'g', k: 'g', t: 't2', n: '등록증', pages: 1, f: 'jpg', mime: 'image/jpeg', m: [] }); refresh(); }); await home(p);
  await p.click('.holder[data-id=t2]'); await p.click('.row[data-id=g] strong'); await p.click('.name'); await p.fill('#dn', '새 등록증'); await p.click('[data-a=addpage]'); await shot(p, 'addpage'); await calls(p); await p.click('#menu [data-how=photos]'); await p.waitForTimeout(60);
  is('pages are added to a document, and what was written stays', [(await calls(p)).filter(c => c[0] !== 'stash').map(c => c.slice(0, 3)), await p.inputValue('#dn'), await p.textContent('#scene .count'), await p.textContent('#toast span')], [[['pick', 'photos', 'g']], '새 등록증', '2 / 3', '쪽 2개 더함']);
  await p.click('#scene [data-a=dclose]'); is('but it is not saved before one says so', [await p.isVisible('#dn'), (await calls(p)).filter(c => c[0] === 'edit').length], [true, 0]);
  await p.click('[data-a=editor]'); await p.waitForFunction(() => Edit.w); await p.click('[data-a=eclose]'); is('it waits behind the picture editor too', [await p.inputValue('#dn'), (await calls(p)).filter(c => c[0] === 'edit').length, await p.isVisible('[data-a=dsave].quiet')], ['새 등록증', 0, false]);
  // The camera comes back empty, or the phone closes the app meanwhile
  await p.click('[data-a=addpage]'); await calls(p); await p.evaluate(() => { window.pick0 = Native.pick; Native.pick = () => {}; }); await p.click('#menu [data-how=camera]'); await p.evaluate(() => { Native.pick = pick0; }); is('a sealed copy waits with the phone', JSON.parse((await calls(p)).find(c => c[0] === 'stash')[1]).n, '새 등록증');
  await p.evaluate(() => App.on('hide')); is('the camera alone saves nothing', (await calls(p)).filter(c => c[0] === 'edit').length, 0);
  await p.evaluate(() => App.on('show', true)); await calls(p); await p.evaluate(() => App.on('hide')); is('leaving afterwards does', (await calls(p)).filter(c => c[0] === 'edit').map(c => c[2]), ['새 등록증']); await p.evaluate(() => App.on('show', true));
  await p.fill('#dn', '또 새 이름'); await p.evaluate(() => App.on('joined', JSON.stringify([S.docs.at(-1).id, 'g', 2]))); await p.click('#toast button'); await p.waitForTimeout(60); is('and that can be taken back', [(await calls(p)).map(c => c[0]).filter(c => c !== 'stash'), await p.locator('#scene .count').count(), await p.inputValue('#dn')], [['unbin', 'bin'], 0, '또 새 이름']);
  await p.click('.chips [data-a=newtopic]'); await p.fill('#tn', '면허'); await p.click('[data-a=tput]'); is('a new topic from here is chosen', await p.textContent('#vals .chips [aria-pressed=true]'), '면허');
  await p.click('[data-a=dsave]'); is('and kept', (await p.textContent('.meta')).slice(0, 2), '면허'); await p.click('.name');
  await p.evaluate(() => { S.docs.find(d => d.id === 'g').x = '홍길동\n2020.05.06.'; App.on('read', 'g'); }); is('what is read meanwhile comes in', await p.isVisible('#vals [data-a=words]'), true); await home(p);

  // A PDF with a password
  await p.click('.holder[data-id=t3]'); await p.click('.row[data-id=s] strong'); await shot(p, 'sealed'); await p.click('[data-a=openpdf]'); is('it asks for the password', (await p.textContent('.wrong')).includes('적어'), true);
  await p.fill('#pw', '0000'); await p.press('#pw', 'Enter'); is('a wrong one can be tried again', [(await p.textContent('.wrong')).includes('맞지'), await p.isVisible('#pw')], [true, true]); await shot(p, 'sealed-wrong');
  await p.click('[data-a=peek]'); is('it can be looked at', await p.getAttribute('#pw', 'type'), 'text');
  await p.fill('#pw', '1234'); await p.click('[data-a=openpdf]'); is('the right one opens it for good', [await p.locator('#pw').count(), await p.textContent('.big .count'), (await p.textContent('.meta')).includes('암호 풀림')], [0, '2쪽', true]);
  await p.click('[data-a=docmenu]'); await p.click('#menu [data-a=revert]'); await p.click('[data-a=revertgo]'); is('the locked one can come back', await p.isVisible('#pw'), true); await home(p);

  // Changing one's mind
  await come(p, 3, { 0: { id: 'y1' }, 1: { id: 'y2' }, 2: { id: 'y3' } }); await p.click('[data-a=shotdrop] >> nth=1'); is('a photo chosen by mistake is left out', [await p.locator('.pg').count(), await p.locator('.out').count()], [2, 2]);
  await p.click('#toast button'); is('and comes back to its place', await p.locator('.pg').evaluateAll(a => a.map(x => x.dataset.id)), ['y1', 'y2', 'y3']);
  await p.click('[data-a=shotdrop] >> nth=2'); await p.click('.out input >> nth=0'); await read(p, 'y1', '운전면허증\n홍길동');
  is('a name does not jump into the field one is in', [await p.inputValue('.out input >> nth=0'), await p.getAttribute('.out input >> nth=0', 'placeholder')], ['', '운전면허증']);
  await back(p); is('leaving asks once more', await p.isVisible('#toast'), true); await p.click('.link'); is('and doing something else takes the question back', await p.isHidden('#toast'), true);
  await back(p); is('so it asks again', await p.isVisible('#sheet h2'), true); await calls(p); await p.click('[data-a=put]'); await p.waitForTimeout(80);
  is('what was left out is not put in', (await calls(p)).map(c => [c[0], JSON.stringify(c[1]).includes('y3')]), [['drop', true], ['put', false]]);
  await p.evaluate(() => { S.docs = S.docs.filter(d => !/^y/.test(d.id)); refresh(); }); await home(p);

  // An edit can be changed later
  await p.evaluate(() => { const d = S.docs.find(x => x.id === 'f'); d.o = { k: 'f0' }; d.e = '{"0":{"s":[["flat",0.1,0.1,0.9,0.1,0.9,0.9,0.1,0.9]],"c":"paper"}}'; refresh(); });
  await p.evaluate(() => Edit.open(get('f'))); await p.waitForFunction(() => Edit.w); is('nothing to save yet', await p.isDisabled('[data-a=esave]'), true);
  await p.click('[data-t=flat]'); await p.waitForTimeout(150); is('its corners come back', await p.evaluate(() => [Edit.box[0], Edit.now().s.length]), [.1, 0]);
  { const [x, y] = await mid(p, '.dot[data-g="0"]'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 20, y + 20, { steps: 3 }); await p.mouse.up(); }
  await p.click('[data-a=eapply]'); await p.waitForTimeout(120); is('moved, and still one step', await p.evaluate(() => [Edit.now().s.length, Edit.now().s[0][1] > .1]), [1, true]);
  await p.click('[data-a=eundo]'); await p.waitForTimeout(100); is('undo puts them back', await p.evaluate(() => Edit.now().s[0][1]), .1); await p.evaluate(() => Scene.close());

  // Bound by mistake and let go again: each has its own name and topic back
  await come(p, 3, { 0: { id: 'y1' }, 1: { id: 'y2' }, 2: { id: 'y3' } }); await p.waitForSelector('.out');
  { const names = () => p.evaluate(() => outOf(form).map(r => [form.info[r.g].n, tp(topicOf(form, r.g)).n])), want = topics => [['', topics[0]], ['엄마 서류', topics[1]], ['', topics[0]]];
    await p.fill('.out input >> nth=1', '엄마 서류'); await p.evaluate(() => { const r = outOf(form)[1]; form.info[r.g].t = topics.at(-1).id; form.info[r.g].own = true; }); const ts = await p.evaluate(() => [tp(form.t).n, topics.at(-1).n]);
    is('names as written', await names(), want(ts)); await p.locator('.link').first().click(); is('the written one is kept', (await names())[0][0], '엄마 서류'); await p.locator('.link').first().click(); is('and given back', await names(), want(ts));
    await p.click('[data-a=fbind]'); await p.click('[data-a=fbind]'); is('also when all are bound', await names(), want(ts)); }
  await p.evaluate(() => { App.back(); App.back(); S.taken = []; refresh(); }); await home(p);

  // A second tap on the same spot meets the same button
  await come(p, 3, {}); await p.waitForTimeout(400); { const at = async () => { const b = await p.locator('.link').first().boundingBox(); return Math.round(b.y); }, y = await at(); await p.locator('.link').first().click(); await p.waitForTimeout(60); const z = await at(); await p.locator('.link').first().click(); await p.waitForTimeout(60); is('binding moves nothing under the finger', [z, await at()], [y, y]); }
  await p.evaluate(() => { App.back(); App.back(); }); await home(p);

  // A name written by hand outlives being bound to the page before
  await come(p, 2, { 0: { id: 'z1' }, 1: { id: 'z2' } }); await p.fill('.out input >> nth=1', '직접 쓴 이름'); await p.click('.link'); is('a written name is kept when bound', await p.inputValue('#fn'), '직접 쓴 이름');
  is('particles follow the word', await p.evaluate(() => ['여행', '신분증', '회사', '서울', 'A'].map(toward)), ['으로', '으로', '로', '로', '로']); await p.evaluate(() => { App.back(); App.back(); S.docs = S.docs.filter(d => !/^z/.test(d.id)); refresh(); }); await home(p);

  // Corners that were found are used, also without the round button
  await p.evaluate(() => Edit.open(get('a'))); await p.waitForFunction(() => Edit.w); await p.click('[data-t=turn]'); await p.waitForTimeout(120); await p.click('[data-t=flat]'); await p.waitForTimeout(60); await calls(p); await p.click('[data-a=esave]'); await p.waitForTimeout(80);
  is('laid flat when saved', JSON.parse((await calls(p)).find(c => c[0] === 'editSave')[2])[0].s.map(x => x[0]), ['turn', 'flat']); await p.evaluate(() => { if (Scene.open()) Scene.close(); }); await home(p);

  await p.evaluate(() => Edit.open(get('a'))); await p.waitForFunction(() => Edit.w); await p.click('[data-t=flat]'); await p.waitForTimeout(60); await p.click('[data-t=flat]'); await p.waitForTimeout(60); is('looking at the corners alone changes nothing', await p.evaluate(() => [Edit.tool, Edit.changed(), document.querySelector('[data-a=esave]').disabled]), [null, false, true]); await p.evaluate(() => Scene.close()); await home(p);

  // What was read and taken out is not offered again
  await p.evaluate(() => { const d = S.docs.find(x => x.id === 'a'); S.m0 = d.m; S.x0 = d.x; d.m = []; d.x = '주민등록증\n홍길동\n900101-1234568\n2020.05.06.\n서울특별시 종로구청장'; refresh(); });
  const offered = () => p.evaluate(() => Read.offer(get('a')).map(x => x[0])); is('there is something to offer', (await offered()).length > 0, true);
  const all = await offered(), stored = () => p.evaluate(() => get('a').m.map(x => x[0]));
  await p.evaluate(() => Desk.open(get('a'))); await p.fill('#dn', '새 이름'); await p.click('[data-a=dsave]'); is('a new name alone confirms no number', [await stored(), await offered()], [[], all]);
  await p.evaluate(() => Desk.open(get('a'))); await p.fill('#rows .v >> nth=0', '900101-1234567'); await p.click('[data-a=editor]'); await p.waitForFunction(() => Edit.w); await p.click('[data-a=eclose]'); await p.click('[data-a=dsave]'); is('what was put right is kept, the rest is still asked', [await stored(), await offered()], [all.slice(0, 1), all.slice(1)]);
  await p.evaluate(() => { cur = 'a'; refresh(); }); await p.click('[data-a=fyes]'); is('and kept at one touch', [(await stored()).sort(), await offered()], [[...all].sort(), []]);
  await p.evaluate(() => { get('a').m = []; S.docs.find(x => x.id === 'a').m = []; refresh(); });
  await p.evaluate(() => Desk.open(get('a'))); while (await p.locator('#rows .vr').count()) await p.click('[data-a=vdel] >> nth=0');
  await p.click('[data-a=dsave]'); is('and it stays out', await offered(), []);
  await p.evaluate(() => { const d = S.docs.find(x => x.id === 'a'); d.m = S.m0; d.x = S.x0; refresh(); }); await home(p);

  // Black bars are taken back one at a time, and thrown away only after a second thought
  await p.evaluate(() => Edit.open(get('a'))); await p.waitForFunction(() => Edit.w); await p.click('[data-t=hide]');
  for (const y of [.2, .4, .6]) { const b = await p.locator('#stage .wrap').boundingBox(); await p.mouse.move(b.x + b.width * .2, b.y + b.height * y); await p.mouse.down(); await p.mouse.move(b.x + b.width * .7, b.y + b.height * (y + .06), { steps: 3 }); await p.mouse.up(); }
  await p.click('[data-a=eundo]'); is('undo takes the last bar only', await p.evaluate(() => Edit.box.length), 2);
  await p.click('[data-a=eclose]'); is('bars are not lost at one touch', await p.evaluate(() => Edit.box?.length), 2); await p.click('[data-a=eclose]'); is('but at a second', await p.evaluate(() => Edit.tool), null); await p.evaluate(() => Scene.close()); await home(p);

  // Enter saves once, and the sheet stays closed
  await p.click('.pic[data-id=a]'); await p.click('.name'); await p.click('.chips [data-a=newtopic]'); await p.fill('#tn', '새것'); await p.press('#tn', 'Enter'); await p.waitForTimeout(80); is('Enter does not open the sheet again', await p.isHidden('#sheet h2'), true);
  is('the menu holds each thing once', await p.evaluate(() => ['d', 's'].map(i => [...docMenu(get(i)).matchAll(/data-a="(\w+)"/g)].map(m => m[1]).join())), ['pin,openwith,del', 'pin,openwith,del']);
  is('two digits are enough for a year', await p.evaluate(() => ['27.1.5', '270105', '2027-01-05'].map(v => expiry({ m: [['만료일', v]] })?.text).every((x, i, a) => x && x === a[0])), true); await home(p);
  };
  const rest = async () => {
  let p = await open(416, 940);
  // Topics, settings, backup
  await home(p); await p.click('[data-a=newtopic]'); await p.fill('#tn', '여행'); await shot(p, 'topic-new'); await p.click('[data-a=tput]');
  is('a new topic', (await p.locator('.film b').allTextContents()).at(-1), '여행');
  await hold(p, '.holder[data-id=t4]'); await touch(p, 'touchEnd'); await p.click('#menu [data-a=topicdel]'); await shot(p, 'topic-del'); await calls(p);
  is('where they go is for the person to choose', await p.isDisabled('[data-a=topicgo]'), true); await p.click('.chips [data-t] >> nth=0'); await p.click('[data-a=topicgo]');
  is('a topic with documents gives them away first', (await calls(p)).map(c => c[0]), ['move', 'topics']);
  await p.click('#toast button'); is('undo brings the topic back', (await calls(p)).map(c => c[0]), ['topics', 'move']);
  await p.click('[data-a=menu]'); await p.click('[data-n=lock]'); await shot(p, 'settings');
  is('a lock can be turned on', [(await calls(p)).at(-1), await p.locator('[data-a=away]').count()], [['set', 'lock', 'true'], 3]);
  await home(p); await p.click('[data-a=menu]'); await p.click('#sheet [data-a=backup]'); await p.fill('#b1', 'short'); await p.click('[data-a=dobackup]');
  is('a short password is refused', (await p.textContent('.wrong')).includes('8자'), true);
  await p.fill('#b1', 'longenough'); await p.fill('#b2', 'longenougj'); await p.click('[data-a=dobackup]');
  is('two different passwords are refused', (await p.textContent('.wrong')).includes('달라요'), true);
  await shot(p, 'backup'); await calls(p);
  await p.fill('#b2', 'longenough'); await p.click('[data-a=dobackup]');
  is('backup', (await calls(p)).map(c => c.slice(0, 2)), [['backup', 'longenough']]);
  await p.evaluate(() => App.on('restore')); await p.fill('#r1', 'x'); await p.click('[data-a=dorestore]');
  await p.evaluate(() => App.on('restoreBad', '비밀번호가 달라요'));
  is('a wrong password can be tried again', await p.isVisible('#r1'), true);
  await p.evaluate(() => App.on('restored', 2)); is('restored', await p.textContent('#toast span'), '2개 가져옴');

  await p.fill('#q', 'm0000'); is('search finds a number', await p.locator('#list .row').count(), 1);
  await p.fill('#q', 'M0-000 여권'); is('blanks, hyphens and the order of words do not matter', [await p.locator('#list .row').count(), (await p.textContent('.near mark')).slice(0, 5)], [1, 'M0000']);
  await p.fill('#q', '없는 것'); is('search finds nothing', await p.locator('#list .none').count(), 1);
  await p.evaluate(() => { S.lock = true; refresh(); App.on('hide'); }); is('hidden when away, with a lock on', await p.evaluate(() => document.body.style.visibility), 'hidden');
  await p.evaluate(() => App.on('show', true)); is('kept when back', await p.inputValue('#q'), '없는 것');
  await p.evaluate(() => { toast('비밀 이름'); S.locked = true; App.on('show', false); }); await shot(p, 'lock');
  is('nothing stays on the page when locked', [await p.evaluate(() => document.querySelector('#left').innerHTML + document.querySelector('#sheet').innerHTML + thumbs.size), await p.isHidden('#toast')], ['0', true]);
  await p.click('[data-a=unlock]'); is('opens again', await p.isVisible('#left h1'), true);

  };
  const sizes = async () => {
  let p = await open(416, 940, { more: { broken: true } }); await shot(p, 'broken'); await p.click('[data-a=startover]'); await p.click('[data-a=startgo]');
  is('a damaged box can start over from a backup', await calls(p), [['startOver']]);
  p = await open(416, 940, { more: { at: '["t1","b"]' } }); is('Android ended the app, and it opens where it was', await p.textContent('#left h2'), '여권 사본');
  p = await open(320, 560); await fits(p, 'small phone'); await hold(p, '.holder[data-id=t1]'); await touch(p, 'touchEnd'); await fits(p, 'menu on a small phone');
  p = await open(416, 940, { docs: [] }); await shot(p, 'empty'); await fits(p, 'empty');
  p = await open(404, 297); await shot(p, 'split-home'); await fits(p, 'split home');
  p = await open(884, 1000); await shot(p, 'fold'); await fits(p, 'unfolded');
  await calls(p); await p.click('#right [data-a=docmenu]'); await p.click('#menu [data-a=del]'); await p.waitForTimeout(50);
  is('nothing slides under a second tap on delete', [(await calls(p)).map(c => c[0]), await p.locator('#right .name').count()], [['bin'], 0]);
  await p.click('.holder[data-id=t2]'); is('the other side shows this topic', await p.textContent('#right h2'), '<img src=x onerror=alert(1)>'); // a name is text, never markup
  await p.click('#right .name'); await p.click('[data-k=발급일]'); await shot(p, 'fold-values'); await fits(p, 'unfolded values'); await p.click('[data-a=dclose]');
  await p.click('.row strong'); await p.setViewportSize({ width: 384, height: 832 }); await p.waitForTimeout(200); is('folding keeps the document', await p.isVisible('#left .big'), true);
  p = await open(884, 1000, {}, true); await shot(p, 'fold-dark');
  p = await open(416, 940, {}, true); await p.click('.holder[data-id=t1]'); await p.click('.row[data-id=b] strong'); await shot(p, 'doc-dark');
  p = await open(416, 940, {}, false, true); await p.click('.holder[data-id=t1]'); await p.waitForTimeout(400); await p.click('.row[data-id=b] strong'); await p.waitForTimeout(400); await p.evaluate(() => App.back()); await p.waitForTimeout(400);
  is('with motion on, screens still change', await p.textContent('#left h1'), '신분증');
  };
  const large = async font => {
    const p = await open(416, 940, {}, false, false, font); await shot(p, 'text-home' + font); await fits(p, `home with text ${font} times as large`);
    is('no name is under the add button', await p.evaluate(() => { const l = document.querySelector('#left'); l.scrollTop = 1e6; const a = document.querySelector('#add').getBoundingClientRect(); return [...document.querySelectorAll('.film b')].every(b => { const r = b.getBoundingClientRect(); return r.right < a.left || r.bottom < a.top; }); }), true);
    await p.click('.holder[data-id=t1]'); await shot(p, 'text-topic' + font); await fits(p, 'topic'); await p.click('.row[data-id=b] strong'); await shot(p, 'text-doc' + font); await fits(p, 'document');
    await p.click('[data-a=docmenu]'); await shot(p, 'text-menu' + font); await fits(p, 'menu'); await back(p); await p.click('.name'); await shot(p, 'text-desk' + font); await fits(p, 'desk'); await p.click('[data-a=editor]'); await p.waitForTimeout(100); await p.click('[data-t=hide]'); await shot(p, 'text-edit' + font);
  }
  await Promise.all([main(), names(), putting(), rest(), sizes(), large(1.3), large(2)]);
  is('no page errors', errors, []);
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
