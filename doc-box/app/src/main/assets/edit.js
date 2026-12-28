'use strict';
// Two screens over everything: the desk, where all that belongs to a document is changed, and the picture editor.

const range = (v, a, b) => Math.min(b, Math.max(a, v));
const scene = (html, back, cls = '') => { hideToast(); closeMenu(); const s = $('#scene'); s.className = cls; s.innerHTML = html; s.hidden = false; s.querySelector('h2').tabIndex = -1; s.querySelector('h2').focus(); Scene.back = back; };
const Scene = { back: null, open: () => !$('#scene').hidden, close() { $('#scene').hidden = true; $('#scene').innerHTML = ''; Scene.back = null; Edit.d = Desk.d = null; next(); } };

// The editor. Every tool adds one step, the phone redraws the page with all steps, and undo removes the last one.

const TOOLS = [['turn', 'turn', '돌리기'], ['crop', 'crop', '자르기'], ['flat', 'flat', '펴기'], ['hide', 'hide', '가리기'], ['tint', 'tint', '색']];
const RATIOS = [['자유', 0], ['여권 사진', 35 / 45], ['반명함', 3 / 4], ['신분증', 85.6 / 54], ['정사각', 1]];
const TINTS = [['', '원래 색'], ['clear', '선명하게'], ['paper', '흰 종이'], ['gray', '흑백']];

const Edit = {
  d: null,
  open(d, page = 0) {
    Desk.d = null;
    // What was done before can be changed again: the edits are kept beside the original.
    Object.assign(Edit, { d, page, pages: d.e ? JSON.parse(d.e) : {}, done: [], tool: null, box: null, again: null });
    Edit.was = Edit.sum();
    scene(`<div class="ebar"><button class="ib" data-a="eclose" aria-label="닫기">${ic('x')}</button><h2>사진 편집</h2>
      <button class="ib" data-a="eundo" aria-label="하나 되돌리기">${ic('undo')}</button><button class="btn" data-a="esave">저장</button></div>
      <div id="stage"><div class="wrap"><img alt="" draggable="false"><div id="over"></div></div></div>
      ${d.pages > 1 ? `<div class="pager"><button class="ib" data-a="eprev" aria-label="앞 쪽">${ic('back')}</button><span></span><button class="ib flip" data-a="enext" aria-label="다음 쪽">${ic('back')}</button></div>` : ''}
      <div id="opts"></div><div class="tools">${TOOLS.map(([a, i, l]) => `<button data-a="etool" data-t="${a}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`, Edit.leave);
    Edit.view = { s: 1, x: 0, y: 0 };
    Edit.show();
  },
  now: () => Edit.pages[Edit.page] ||= { s: [], c: '' },
  sum: () => JSON.stringify(Object.entries(Edit.pages).filter(([, p]) => p.s.length || p.c)),
  changed: () => Edit.sum() !== Edit.was,

  /** Asks the phone for the page as it is now. */
  show() {
    const i = $('#stage img'), p = Edit.now(), n = Edit.n = (Edit.n || 0) + 1;
    const next = new Image();
    $('#stage').classList.add('wait');
    next.onload = () => {
      if (n !== Edit.n || !Edit.d) return;
      i.src = next.src;
      if (Edit.w !== next.naturalWidth || Edit.h !== next.naturalHeight) Edit.view = { s: 1, x: 0, y: 0 };
      Edit.w = next.naturalWidth; Edit.h = next.naturalHeight;
      $('#stage').classList.remove('wait');
      Edit.fit(); Edit.tools();
    };
    next.onerror = () => { if (n === Edit.n && Edit.d) { $('#stage').classList.remove('wait'); toast('그리지 못한 쪽이에요'); } };
    next.src = `/e/${Edit.d.id}/${Edit.page}?s=${encodeURIComponent(JSON.stringify(p))}`;
    const n1 = $('.pager span');
    if (n1) n1.textContent = `${Edit.page + 1} / ${Edit.d.pages}`;
    Edit.tools();
  },
  fit() {
    const st = $('#stage'), k = Math.min((st.clientWidth - 36) / Edit.w, (st.clientHeight - 36) / Edit.h), w = $('#stage .wrap');
    const v = Edit.view, W = Edit.w * k * v.s, H = Edit.h * k * v.s;
    const mx = Math.max(0, (W - st.clientWidth) / 2 + 50), my = Math.max(0, (H - st.clientHeight) / 2 + 50);
    if (v.s === 1) v.x = v.y = 0;
    v.x = range(v.x, -mx, mx); v.y = range(v.y, -my, my);
    w.style.width = W + 'px'; w.style.height = H + 'px';
    w.style.transform = `translate(${v.x}px,${v.y}px)`;
    if (Edit.tool) Edit.draw();
  },
  add(step) { Edit.now().s.push(step); Edit.done.push({ page: Edit.page }); Edit.pick(null); Edit.show(); },
  undo() {
    if (Edit.tool === 'hide' && Edit.box.length) { Edit.box.pop(); Edit.touched = !!Edit.box.length; Edit.draw(); return Edit.tools(); }
    if (Edit.tool && Edit.tool !== 'tint') return Edit.pick(null);
    const u = Edit.done.pop();
    if (!u) return;
    Edit.page = u.page;
    if ('c' in u) Edit.now().c = u.c; else if (u.s) Edit.now().s = u.s; else Edit.now().s.pop();
    Edit.show();
  },

  /** A frame or a bar that was set but not applied counts when the person goes on to something else. Corners that were only found count when saving. */
  settle(saving) { if (Edit.touched || saving && Edit.guess) Edit.apply(); else if (Edit.tool) Edit.pick(null); },
  turnTo(page) { Edit.settle(); Edit.page = page; Edit.view = { s: 1, x: 0, y: 0 }; Edit.show(); },

  pick(t) {
    const p = Edit.now(), i = p.s.findIndex(x => x[0] === 'flat'), was = Edit.again;
    if (was) { p.s = was.s; Edit.again = null; }
    Edit.tool = t;
    Edit.touched = Edit.guess = false;
    Edit.ratio = 0;
    Edit.box = t === 'crop' ? [0, 0, 1, 1] : t === 'flat' ? Edit.corners() : t === 'hide' ? [] : null;
    $('#over').innerHTML = '';
    // Laid flat before: its corners come back to be corrected. A black bar would then sit elsewhere, so with one this is a new step.
    if (t === 'flat' && i >= 0 && !p.s.slice(i).some(x => x[0] === 'hide')) {
      Edit.again = { s: p.s, i };
      Edit.box = p.s[i].slice(1);
      p.s = p.s.slice(0, i);
      return Edit.show();
    }
    if (was) return Edit.show();
    if (t === 'flat') Edit.guess = Edit.found;
    if (t) Edit.draw();
    Edit.tools();
  },
  corners() { const a = Phone.corners(Edit.d.id, Edit.page, JSON.stringify(Edit.now())); Edit.found = !!a; return a ? JSON.parse(a) : [.1, .1, .9, .1, .9, .9, .1, .9]; },
  tools() {
    document.querySelectorAll('.tools button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === Edit.tool));
    const set = Edit.touched || Edit.guess || !!Edit.again;
    $('[data-a=eundo]').disabled = !Edit.done.length && !set;
    $('[data-a=esave]').disabled = !Edit.changed() && !set;
    const t = Edit.tool, go = `<button class="ib yes" data-a="eapply" aria-label="적용" ${t === 'hide' && !Edit.box.length || t === 'crop' && !Edit.touched ? 'disabled' : ''}>${ic('check')}</button>`;
    $('#opts').innerHTML = !t ? (Edit.d.o && !Edit.changed() ? '<button class="tag" data-a="erevert">원본으로</button>' : '')
      : t === 'tint' ? `<div class="tags">${TINTS.map(([c, l]) => `<button class="tag" data-a="etint" data-c="${c}" aria-pressed="${Edit.now().c === c}">${l}</button>`).join('')}</div>`
        : t === 'crop' ? `<div class="tags">${RATIOS.map(([l, r]) => `<button class="tag" data-a="eratio" data-r="${r}" aria-pressed="${Edit.ratio === r}">${l}</button>`).join('')}</div>${go}`
          : `<p>${t === 'hide' && !Edit.box.length ? `<span role="img" aria-label="가릴 곳 긋기">${ic('tap')}${ic('hide')}</span>` : ''}</p>${go}`;
  },

  /** The frame, corners or bars over the picture. */
  draw() {
    const o = $('#over'), b = Edit.box, pc = v => v * 100 + '%';
    if (Edit.tool === 'crop') {
      const [x, y, w, h] = b;
      o.innerHTML = `<div class="cut" data-g="m" style="left:${pc(x)};top:${pc(y)};width:${pc(w)};height:${pc(h)}"></div>`
        + [[x, y, 'lt'], [x + w, y, 'rt'], [x + w, y + h, 'rb'], [x, y + h, 'lb']].map(([a, c, g]) => `<b class="dot sq" data-g="${g}" style="left:${pc(a)};top:${pc(c)}"></b>`).join('')
        + (Edit.ratio ? '' : [[x + w / 2, y, 't'], [x + w, y + h / 2, 'r'], [x + w / 2, y + h, 'b'], [x, y + h / 2, 'l']].map(([a, c, g]) => `<b class="dot bar" data-g="${g}" style="left:${pc(a)};top:${pc(c)}"></b>`).join(''));
    } else if (Edit.tool === 'flat') {
      const q = [0, 1, 2, 3].map(i => `${b[2 * i] * 100},${b[2 * i + 1] * 100}`).join(' ');
      o.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 0H100V100H0Z M${q.replaceAll(' ', 'L')}Z" fill-rule="evenodd"/><polygon points="${q}"/></svg>`
        + [0, 1, 2, 3].map(i => `<b class="dot" data-g="${i}" style="left:${pc(b[2 * i])};top:${pc(b[2 * i + 1])}"></b>`).join('') + '<em id="lens" hidden></em>';
    } else if (Edit.tool === 'hide') {
      o.innerHTML = b.map(([x, y, w, h]) => `<div class="bar0" style="left:${pc(x)};top:${pc(y)};width:${pc(w)};height:${pc(h)}"></div>`).join('');
    }
  },
  /** Changes the crop frame to a fixed shape, as large as fits around its middle. */
  shape(r) {
    Edit.touched = true;
    Edit.ratio = r;
    if (r) {
      const k = r * Edit.h / Edit.w, w = Math.min(.94, .94 * k), h = w / k;
      Edit.box = [(1 - w) / 2, (1 - h) / 2, w, h];
    }
    Edit.draw(); Edit.tools();
  },

  fingers: new Map(), two: null,
  /** Two fingers magnify the page; one moves it when no tool is using the finger. */
  pinch(e) {
    const st = $('#stage').getBoundingClientRect(), [a, b] = [...Edit.fingers.values()];
    const m = { x: (a.x + b.x) / 2 - st.left - st.width / 2, y: (a.y + b.y) / 2 - st.top - st.height / 2 }, d = Math.hypot(a.x - b.x, a.y - b.y);
    if (!Edit.two) { Edit.two = { m, d, v: { ...Edit.view } }; return; }
    const { m: m0, d: d0, v } = Edit.two, s = range(v.s * d / d0, 1, 8), k = s / v.s;
    Edit.view = { s, x: m.x - (m0.x - v.x) * k, y: m.y - (m0.y - v.y) * k };
    Edit.fit();
  },
  down(e) {
    if (!Edit.d || !e.target.closest('#stage')) return;
    Edit.fingers.set(e.pointerId, spot(e));
    if (Edit.fingers.size === 2) {
      if (Edit.grab) { Edit.box = Edit.tool === 'hide' ? Edit.grab.from.slice(0, -1) : Edit.grab.from; Edit.grab = null; Edit.draw(); if ($('#lens')) $('#lens').hidden = true; }
      Edit.two = null;
      return Edit.pinch(e);
    }
    if (Edit.fingers.size > 1) return;
    if (!Edit.tool || Edit.tool === 'tint') { Edit.pan = { p: spot(e), v: { ...Edit.view } }; return; }
    const r = $('#over').getBoundingClientRect(), p = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    let g = e.target.dataset.g;
    if (Edit.tool === 'hide') { g = 'new'; Edit.box.push([range(p.x, 0, 1), range(p.y, 0, 1), 0, 0]); }
    if (g === undefined) return;
    e.preventDefault();
    Edit.grab = { g, p, r, from: structuredClone(Edit.box) };
    $('#stage').setPointerCapture(e.pointerId);
  },
  drag(e) {
    if (Edit.fingers.has(e.pointerId)) Edit.fingers.set(e.pointerId, spot(e));
    if (Edit.fingers.size === 2) return Edit.pinch(e);
    if (Edit.pan && Edit.view.s > 1) { Edit.view.x = Edit.pan.v.x + e.clientX - Edit.pan.p.x; Edit.view.y = Edit.pan.v.y + e.clientY - Edit.pan.p.y; return Edit.fit(); }
    const m = Edit.grab;
    if (!m) return;
    const x = (e.clientX - m.r.left) / m.r.width, y = (e.clientY - m.r.top) / m.r.height, dx = x - m.p.x, dy = y - m.p.y, f = m.from;
    if (Edit.tool === 'hide') {
      const a = f.at(-1), X = range(x, 0, 1), Y = range(y, 0, 1);
      Edit.box[Edit.box.length - 1] = [Math.min(a[0], X), Math.min(a[1], Y), Math.abs(X - a[0]), Math.abs(Y - a[1])];
    } else if (Edit.tool === 'flat') {
      const i = +m.g;
      Edit.box[2 * i] = range(f[2 * i] + dx, 0, 1); Edit.box[2 * i + 1] = range(f[2 * i + 1] + dy, 0, 1);
    } else if (m.g === 'm') {
      Edit.box = [range(f[0] + dx, 0, 1 - f[2]), range(f[1] + dy, 0, 1 - f[3]), f[2], f[3]];
    } else {
      let [l, t, w, h] = f, rr = l + w, bb = t + h;
      const min = .05;
      if (m.g.includes('l')) l = range(l + dx, 0, rr - min);
      if (m.g.includes('r')) rr = range(rr + dx, l + min, 1);
      if (m.g.includes('t')) t = range(t + dy, 0, bb - min);
      if (m.g.includes('b')) bb = range(bb + dy, t + min, 1);
      if (Edit.ratio) {
        const k = Edit.ratio * Edit.h / Edit.w; // width over height, both as fractions
        const roomH = m.g.includes('t') ? bb : 1 - t;
        const W = Math.min(rr - l, roomH * k), H = W / k;
        if (m.g.includes('l')) l = rr - W; else rr = l + W;
        if (m.g.includes('t')) t = bb - H; else bb = t + H;
      }
      Edit.box = [l, t, rr - l, bb - t];
    }
    Edit.draw();
    if (Edit.tool === 'flat') Edit.lens(+m.g);
  },
  /** A round magnifier, because the finger covers the corner. */
  lens(i) {
    const x = Edit.box[2 * i], y = Edit.box[2 * i + 1], r = $('#over').getBoundingClientRect(), l = $('#lens'), k = 2.6;
    l.hidden = false;
    l.style.cssText = `left:${x < .5 ? r.width - 96 : 0}px;top:0;background-image:url("${$('#stage img').src}");background-size:${r.width * k}px ${r.height * k}px;background-position:${48 - x * r.width * k}px ${48 - y * r.height * k}px`;
  },
  up(e) {
    Edit.fingers.delete(e.pointerId);
    Edit.two = Edit.pan = null;
    if (!Edit.grab) return;
    Edit.grab = null;
    Edit.touched = true;
    if (Edit.tool === 'hide') { // A quick stroke along a line of writing covers the line.
      Edit.box = Edit.box.filter(b => b[2] > .008).map(([x, y, w, h]) => h < .025 ? [x, range(y - (.03 - h) / 2, 0, .97), w, .03] : [x, y, w, h]); Edit.touched = !!Edit.box.length; Edit.draw(); }
    Edit.tools();
    if ($('#lens')) $('#lens').hidden = true;
  },
  apply() {
    const b = Edit.box, t = Edit.tool, r = n => Math.round(n * 1e5) / 1e5;
    if (Edit.again) {
      const { s, i } = Edit.again;
      Edit.again = null;
      Edit.now().s = [...s.slice(0, i), ['flat', ...b.map(r)], ...s.slice(i + 1)];
      Edit.done.push({ page: Edit.page, s });
      Edit.pick(null);
      return Edit.show();
    }
    if (t !== 'hide') return Edit.add([t, ...b.map(r)]);
    b.forEach(x => { Edit.now().s.push(['hide', ...x.map(r)]); Edit.done.push({ page: Edit.page }); });
    Edit.pick(null); Edit.show();
  },
  leave() {
    if (Edit.tool === 'hide' && Edit.box.length && !twice(Edit.box, '한 번 더 누르면 버려요')) return;
    if (Edit.tool && Edit.tool !== 'tint') return Edit.pick(null);
    if (Edit.changed() && !twice(Edit, '한 번 더 누르면 버려요')) return;
    Phone.editStop(); Scene.close(); Desk.again();
  },
  save() {
    Edit.settle(true);
    Phone.editSave(Edit.d.id, JSON.stringify(Edit.pages));
  },
};
document.addEventListener('pointerdown', e => Edit.down(e));
document.addEventListener('pointermove', e => Edit.drag(e));
document.addEventListener('pointerup', e => Edit.up(e));
document.addEventListener('pointercancel', e => Edit.up(e));

// Values: a label and what to paste.

const PRESETS = ['여권번호', '영문 성', '영문 이름', '생년월일', '발급일', '만료일', '주민등록번호', '면허번호', '계좌번호'];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** [year, month, day] of a date written the usual ways, also as a Korean passport prints it (14 3월/MAR 2031). */
function dateOf(v) {
  v = v.trim();
  let m = v.match(/^((?:19|20)\d\d)(\d\d)(\d\d)$/) || v.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[.일]?$/), a = m && [m[1], m[2], m[3]];
  if (!a && (m = v.match(/^(\d{1,2})\s*(?:\d{1,2}월\s*\/?\s*)?([a-z]{3})[a-z]*\.?,?\s*(\d{4})$/i))) a = [m[3], MONTHS.indexOf(m[2].toUpperCase()) + 1, m[1]];
  if (!a) return null;
  const [y, mo, d] = a.map(Number), t = new Date(y, mo - 1, d);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? [y, mo, d] : null;
}
/** Other ways to write the same value, for boxes that take only one. */
function forms(v) {
  const d = dateOf(v), p = n => String(n).padStart(2, '0');
  let a = [];
  if (d) a = [`${d[0]}${p(d[1])}${p(d[2])}`, `${d[0]}-${p(d[1])}-${p(d[2])}`, `${p(d[0] % 100)}${p(d[1])}${p(d[2])}`];
  else if (/^[A-Z0-9]*[\d][A-Z0-9]*([- ][A-Z0-9]+)+$/i.test(v) && v.replace(/\D/g, '').length > 5) a = [v.replace(/[- ]/g, '')];
  return a.filter(x => x !== v);
}
/** The day a document runs out, if one of its values says so. */
function expiry(d) {
  // Here two digits can only be a year of this century: 27.1.5, 270105.
  const day = v => dateOf(v) || dateOf(v.trim().replace(/^(\d\d)(?=\s*[-./년]|\d{4}$)/, '20$1'));
  const m = d.m.find(([k, v]) => /만료|유효|expir/i.test(k) && day(v));
  if (!m) return null;
  const [y, mo, da] = day(m[1]), left = Math.ceil((new Date(y, mo - 1, da) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return { text: `${y}.${mo}.${da} ${left < 0 ? '만료됨' : left ? '만료' : '오늘 만료'}${left > 0 && left <= 183 ? ` (${left}일 남음)` : ''}`, soon: left <= 183 };
}

/** Name, topic, pages and values of one document, beside its picture. */
const Desk = {
  d: null,
  /** The document to come back to from the picture editor. */
  home: '',
  open(d, at, draft, page = 0) {
    Desk.d = d; Desk.sure = at === 'rows' || !!draft?.sure; Desk.home = ''; Desk.draft = null; Desk.away = false; Desk.unstash();
    const kit = (a, i, l) => `<button data-a="${a}" data-id="${d.id}">${ic(i)}<span>${l}</span></button>`;
    scene(`<div class="ebar"><button class="ib" data-a="dclose" aria-label="닫기">${ic('x')}</button><h2>편집</h2><button class="btn" data-a="dsave">저장</button></div>
      <div class="look">${d.pages ? pagesOf(d) : `<div class="only">${img(d)}</div>`}</div>
      <div id="vals">${d.pages ? `<div class="kit">${kit('editor', 'tune', '사진 편집')}${kit('addpage', 'plus', '쪽 더하기')}${d.pages > 1 ? kit('sheets', 'pages', '쪽 순서') : ''}</div>` : ''}
        <label for="dn">이름</label><input id="dn" maxlength="80" autocomplete="off" value="${esc(d.n)}">${chips(d.t)}
        <div class="vh"><h3>정보</h3>${d.x ? `<button class="tag" data-a="words" data-id="${d.id}">${ic('text')}읽은 글자</button>` : ''}</div>
        <div id="rows"></div><div class="tags" id="pre"></div></div>`, Desk.leave, 'viewing');
    d.m.forEach(([k, v]) => Desk.row(k, v));
    Desk.offered = Read.offer(d).map(x => x[0]);
    Read.offer(d).forEach(([k, v, sure]) => Desk.row(k, v, false, sure ? 'yes' : 'ask'));
    Desk.was = Desk.sum();
    // What was written before the picture or the pages were changed, and not kept yet.
    if (draft && 'n' in draft) $('#dn').value = draft.n;
    if (draft && 'm' in draft) { $('#rows').innerHTML = ''; draft.m.forEach(([k, v, read]) => Desk.row(k, v, false, read)); }
    if (draft && 't' in draft && topics.some(t => t.id === draft.t)) Desk.topic(draft.t);
    Desk.presets(); Desk.mark();
    Desk.watch.disconnect(); Desk.watch.observe($('#vals'));
    if (page) $('#scene .pages').scrollLeft = page * $('#scene .pages').clientWidth;
    if (at === 'rows') $('#vals').scrollTop = $('#vals .vh').offsetTop - $('#vals').offsetTop;
  },
  /** A keyboard takes half of the room: the field one writes in stays in sight. */
  watch: new ResizeObserver(() => { const a = document.activeElement; if (a.closest('#vals')) a.scrollIntoView({ block: 'nearest' }); }),
  /** Comes back after the picture was edited. */
  again() { const d = Desk.home && get(Desk.home); Desk.home = ''; if (d) Desk.open(d, '', Desk.draft); },
  /** Only the save button writes a document down. Until then, what was written waits here while another screen is open. */
  draft: null,
  hold() {
    const now = Desk.now(), was = JSON.parse(Desk.was), draft = {};
    ['n', 't', 'm'].forEach((k, i) => { if (JSON.stringify(now[i]) !== JSON.stringify(was[i])) draft[k] = now[i]; });
    if (draft.m) draft.m = Desk.rows();
    draft.sure = Desk.sure;
    Desk.draft = draft;
    Desk.stash();
  },
  /** The phone keeps a sealed copy meanwhile, for when it closes or locks the app. */
  stashed: false,
  stash() {
    if (!Desk.changed()) return;
    const [n, t] = Desk.now(), w = JSON.parse(Desk.was), m = Desk.kept();
    Phone.stash(JSON.stringify({ id: Desk.d.id, ...n && n !== w[0] && { n }, ...t !== w[1] && { t }, ...JSON.stringify(m) !== JSON.stringify(Desk.d.m) && { m } })); Desk.stashed = true;
  },
  unstash() { if (Desk.stashed) { Phone.stash(''); Desk.stashed = false; } },
  /** Writes such a copy down after all. */
  late(s) {
    if (!s || Desk.d || Desk.draft) return;
    const p = JSON.parse(s), d = get(p.id);
    if (!d) return Phone.stash('');
    Phone.edit(d.id, p.n || d.n, topics.some(t => t.id === p.t) ? p.t : d.t, JSON.stringify(p.m || d.m)); Phone.stash(''); Desk.stashed = false;
    refresh(); toast('적던 것 저장됨');
  },
  /** The phone has read it in the meantime. What is being written stays as it is. */
  fresh(d) {
    if (Desk.d?.id !== d.id || Desk.changed() || form || $('#vals').contains(document.activeElement)) return;
    const y = $('#vals').scrollTop; Desk.open(d); $('#vals').scrollTop = y;
  },
  topic(t) { document.querySelectorAll('#vals .chips [data-t]').forEach(c => c.setAttribute('aria-pressed', c.dataset.t === t)); Desk.mark(); },
  row(k = '', v = '', focus, read = '') {
    const r = document.createElement('div');
    r.className = `vr ${read}`;
    r.innerHTML = `<input class="k" maxlength="20" placeholder="항목" aria-label="항목"><input class="v" maxlength="200" placeholder="값" aria-label="값" autocapitalize="off"><button class="ib" data-a="vdel" aria-label="빼기">${ic('x')}</button>`;
    r.querySelectorAll('input').forEach(i => { i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autocorrect', 'off'); });
    const [a, b] = r.querySelectorAll('input');
    a.value = k; b.value = v;
    if (/여권번호|영문/.test(k)) b.setAttribute('autocapitalize', 'characters');
    if (/일$|주민|계좌/.test(k)) b.inputMode = 'tel';
    $('#rows').append(r);
    if (focus) { (k ? b : a).focus(); r.scrollIntoView({ block: 'nearest' }); }
  },
  presets() {
    const used = [...document.querySelectorAll('#rows .k')].map(i => i.value);
    $('#pre').innerHTML = PRESETS.filter(p => !used.includes(p)).map(p => `<button class="tag" data-a="vadd" data-k="${p}">${ic('plus')}${p}</button>`).join('') + `<button class="tag" data-a="vadd" data-k="">${ic('plus')}직접 적기</button>`;
  },
  /** [label, value, 'yes' or 'ask' while it is only what the phone has read]. */
  rows: () => [...document.querySelectorAll('#rows .vr')].map(r => [...[...r.querySelectorAll('input')].map(i => i.value.trim()), r.classList[1] || '']).filter(([, v]) => v),
  read: () => Desk.rows().map(([k, v]) => [k, v]),
  /** What the phone has read counts once the person came to look at it, took one out, or wrote in it. Saving a new name alone does not confirm a number. */
  sure: false,
  gone: () => { const k = Desk.read().map(x => x[0]); return Desk.offered.some(o => !k.includes(o)); },
  kept: () => { const all = Desk.sure || Desk.gone(); return Desk.rows().filter(([, , read]) => all || !read).map(([k, v]) => [k, v]); },
  now: () => [$('#dn').value.trim(), $('#vals .chips [aria-pressed=true]')?.dataset.t || Desk.d.t, Desk.read()],
  sum: () => JSON.stringify(Desk.now()),
  changed: () => Desk.sum() !== Desk.was,
  /** What was read and not kept yet counts as well. */
  unsaved: () => Desk.changed() || JSON.stringify(Desk.kept()) !== JSON.stringify(Desk.d.m),
  /** The save button is quiet while there is nothing to save. */
  mark() {
    const some = Desk.unsaved(), b = $('[data-a=dclose]');
    $('[data-a=dsave]').classList.toggle('quiet', !some);
    b.innerHTML = ic(some || !Desk.put ? 'x' : 'back');
  },
  /** Pages or the picture were changed since it was opened. That is kept already. */
  put: false,
  write() {
    const d = get(Desk.d.id) || Desk.d, [n, t] = Desk.now(), m = Desk.kept(), no = 'no' + d.k;
    Phone.edit(d.id, n || d.n, t, JSON.stringify(m));
    Desk.was = Desk.sum();
    // What was read and taken out here is not offered again.
    if (!tips.includes(no) && Desk.gone()) { Phone.tip(no); tips.push(no); }
  },
  save() {
    if (!$('#dn').value.trim()) return wrong('#dn', '이름을 적어 주세요');
    const some = Desk.unsaved();
    if (some) Desk.write();
    Desk.close(); if (some) toast('저장됨');
  },
  close() { const { id } = Desk.d; Desk.draft = null; Desk.unstash(); Scene.close(); go(0, () => { refresh(); const d = get(id); if (d) settle(d); }); },
  leave() { if (!Desk.changed() || twice(Desk, Desk.put ? '한 번 더 누르면 적은 것만 버려요' : '한 번 더 누르면 버려요')) Desk.close(); },
  /** When the app goes away, what was written is kept, and said so on return. Not for the camera, which comes straight back. */
  away: false,
  keep() { if (!Desk.d || Desk.away || !Desk.changed()) return false; Desk.write(); refresh(); Desk.d = get(Desk.d.id) || Desk.d; return true; },
};
