'use strict';
// The screens. Everything that touches the phone goes through `Native` (MainActivity.Bridge).
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const wide = () => matchMedia('(min-width:760px)').matches;

const P = {
  share: '<circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.4 10.7l7.2-4.3M8.4 13.3l7.2 4.3"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  save: '<path d="M12 4v11M7.5 11l4.500 4.500 4.500-4.500M5 20h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  tune: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.800"/><circle cx="8" cy="17" r="2.800"/>',
  cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.400"/>',
  img: '<rect x="4" y="4" width="16" height="16" rx="2"/><circle cx="9" cy="9" r="1.600"/><path d="M4 17l5-4 4 3 3-3 4 4"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  more: '<path d="M12 5h.01M12 12h.01M12 19h.01" stroke-width="3"/>',
  topic: '<path d="M4 4h13v16H4zM17 9a3 3 0 0 0 0 6"/>',
  up: '<path d="M12 16V5M7.500 9.500L12 5l4.500 4.500M5 20h14"/>',
  turn: '<path d="M19 12a7 7 0 1 1-2.200-5.100M17 3v4h-4"/>',
  crop: '<path d="M7 2v15h15M2 7h15v15"/>',
  flat: '<path d="M4 7l15-3 1 15-13 1z"/><circle cx="4" cy="7" r="1.500"/><circle cx="19" cy="4" r="1.500"/><circle cx="20" cy="19" r="1.500"/><circle cx="7" cy="20" r="1.500"/>',
  hide: '<path d="M3 7h18M3 17h10"/><path d="M5 12h14" stroke-width="5" stroke-linecap="butt"/>',
  tint: '<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500v17a8.500 8.500 0 0 0 0-17z" fill="currentColor"/>',
  undo: '<path d="M8 5L4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11H9"/>',
  pen: '<path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z"/>',
  pin: '<path d="M8 4h8l-1 6 3 3v2H6v-2l3-3zM12 15v6"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  ticks: '<path d="M4 7l2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7"/>',
  first: '<path d="M5 4h14M12 20V9M7.500 13L12 8.500l4.500 4.500"/>',
  key: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h4M7 14h7M16 10h1"/>',
  tap: '<path d="M9 13V5.500a1.700 1.700 0 0 1 3.400 0V11l5 1.200c1 .3 1.600 1.100 1.500 2.100l-.6 4.200c-.2 1.500-1.300 2.500-2.800 2.500h-2.800c-1 0-1.900-.4-2.500-1.200L6 14.500c-.9-1.300.8-2.700 2-1.600z"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  text: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M12 9v7"/>',
  pages: '<path d="M4 5h6v8H4zM14 5h6v8h-6zM5 18h14M8 16l-3 2 3 2M16 16l3 2-3 2"/>',
  gear: '<path d="M8.900 4.400A3.500 3.500 0 0 1 15.100 4.400A3.500 3.500 0 0 1 19.600 8.900A3.500 3.500 0 0 1 19.600 15.100A3.500 3.500 0 0 1 15.100 19.600A3.500 3.500 0 0 1 8.900 19.600A3.500 3.500 0 0 1 4.400 15.100A3.500 3.500 0 0 1 4.400 8.900A3.500 3.500 0 0 1 8.900 4.400z"/><circle cx="12" cy="12" r="2.800"/>',
  eye: '<path d="M2.500 12c2.500-4.500 5.800-6.500 9.500-6.500s7 2 9.500 6.500c-2.500 4.500-5.800 6.500-9.500 6.500s-7-2-9.500-6.500z"/><circle cx="12" cy="12" r="2.800"/>',
  noshot: '<path d="M8 3h9v13M17 20v1H7V7M4 4l16 16"/>',
  boxout: '<path d="M4 9h16v11H4zM4 9l2-5h12l2 5M12 18v-6M9.500 14l2.500-2.500 2.500 2.500"/>',
  boxin: '<path d="M4 9h16v11H4zM4 9l2-5h12l2 5M12 11.500v6M9.500 15l2.500 2.500 2.500-2.500"/>',
  again: '<path d="M4 12a8 8 0 1 0 2.600-5.900L4 8.500M4 4v4.500h4.500M12 8v4.500l3 1.800"/>',
  find: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>',
  off: '<path d="M3 9.500a13 13 0 0 1 18 0M6.500 13a8 8 0 0 1 11 0M12 18h.01M4 4l16 16"/>',
  warn: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>',
  empty: '<path d="M4 8h16v12H4zM4 8l2-4h12l2 4M9 12h6"/>',
  apart: '<path d="M11 16.500l-1.200 1.200A4 4 0 0 1 4.100 12l2-2M13 7.500l1.200-1.200A4 4 0 0 1 19.900 12l-2 2M4.500 4.500l2.500 2.500M17 17l2.500 2.500"/>',
  out: '<path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9"/>',
  auto: '<path d="M10 4l1.800 5.200L17 11l-5.200 1.800L10 18l-1.800-5.200L3 11l5.200-1.800zM18 15l.8 2.200L21 18l-2.200.8L18 21l-.8-2.200L15 18l2.200-.8z"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  bind: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.200 1.200M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.200-1.200"/>',
  finger: '<path d="M6 17c1-2 1-3.500 1-5a5 5 0 0 1 10 0c0 3-.3 5-1 7M12 11.500c0 4-.5 6.500-2 9M4 13c0-6 3.500-9 8-9s8 3 8 8"/>',
};
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const COLORS = ['#f2c230', '#4c9be8', '#ee7fa4', '#4dbb8a', '#9a86e6', '#ef8a4c', '#4fb8c4', '#9aa3ab'];
const HUES = ['노랑', '파랑', '분홍', '초록', '보라', '주황', '청록', '회색'];

let topics = [], docs = [], taken = [], bin = [], tips = [], backup = 0;
let topic = null, cur = null, query = '', sel = null, gone = false;
let about = {}, saying = '';
let form = null, opener = null, toastTimer;

const get = id => docs.find(d => d.id === id);
const tp = id => topics.find(t => t.id === id) || topics[0];
const inTopic = t => docs.filter(d => d.t === t);
const pinned = () => docs.filter(d => d.pin).sort((a, b) => (a.rank || 0) - (b.rank || 0));
const ids = a => JSON.stringify(a.map(d => d.id));

// Small pictures stay in memory while the box is open, so that a screen drawn again does not blink.
const thumbs = new Map();
/** A PDF that opens only with its password. */
const sealed = d => !d.pages && d.mime === 'application/pdf';
const pic = d => !d.thumb ? 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="210" height="297"><path d="M1 1h148l60 60v235H1z" fill="#fff" stroke="#c9ced3" stroke-width="2"/><path d="M149 1v60h60z" fill="#dfe2e5"/>${sealed(d) ? '<g transform="translate(57 100) scale(4)" fill="none" stroke="#15171a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + P.lock + '</g>'
    : `<text x="105" y="180" font-size="44" font-weight="700" font-family="sans-serif" text-anchor="middle" fill="#15171a">${esc(d.f.toUpperCase().slice(0, 5))}</text>`}</svg>`)
  : thumbs.get(d.k) || `/t/${d.id}/${d.k}`;
function warm() {
  const all = [...docs, ...bin, ...taken], live = new Set(all.map(d => d.k));
  for (const [k, u] of thumbs) if (!live.has(k)) { URL.revokeObjectURL(u); thumbs.delete(k); }
  for (const d of all) if (d.thumb && !thumbs.has(d.k)) fetch(`/t/${d.id}/${d.k}`).then(r => r.ok ? r.blob() : null).then(b => {
    if (b && !thumbs.has(d.k) && !$('#app').hidden) thumbs.set(d.k, URL.createObjectURL(b));
  }).catch(() => {});
}
function cool() { thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs.clear(); }
const img = (d, more = '') => `<img src="${pic(d)}" alt="" draggable="false" decoding="sync" ${more}>`;

function toast(text, undo) {
  clearTimeout(toastTimer);
  const t = $('#toast');
  t.hidden = false;
  placeToast();
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>되돌리기</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { hideToast(); undo(); };
  toastTimer = setTimeout(hideToast, undo ? 6000 : 3500);
}
const placeToast = () => { const c = $('#toast').classList; c.toggle('up', !!form || Scene.open() || !$('#full').hidden); c.toggle('low', !!cur && !wide()); };
/** True the second time. Anything else that is touched in between takes the question back. */
let asked = null;
function twice(who, text) {
  if (asked === who) { asked = null; hideToast(); return true; }
  toast(text); asked = who;
  return false;
}
const never = was => { if (was && asked === was) { asked = null; hideToast(); } };
function hideToast() { asked = null; clearTimeout(toastTimer); $('#toast').hidden = true; }

/** Changes the screen with a short glide. [dir] is 1 going in, -1 coming back, 0 in place. */
function go(dir, change) {
  if (!document.startViewTransition || calm() || document.hidden) return change();
  document.documentElement.dataset.dir = dir;
  document.startViewTransition(change).finished.catch(() => {});
}

// Pieces

const ACTS = [['share', '공유'], ['copy', '복사'], ['save', '다운로드']];
const acts = (d, cls, words) => `<div class="${cls}">${ACTS.map(([a, l]) =>
  `<button ${cls === 'mini' ? 'class="ib"' : ''} data-a="${a}" data-id="${d.id}" aria-label="${esc(d.n)} ${l}">${ic(a)}${words ? `<span>${l}</span>` : ''}</button>`).join('')}</div>`;

const size = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}MB` : `${Math.max(1, Math.round((n || 0) / 1e3))}KB`;
/** What was searched for, one pattern a word. Blanks and hyphens may stand anywhere, or be left out. */
const words = () => query.trim().split(/\s+/).map(w => [...w.replace(/[-.,/]/g, '') || w].map(c => c.replace(/[^\p{L}\p{N}]/u, '\\$&')).join('[\\s\\-.,/]*')).filter(Boolean).map(w => new RegExp(w, 'i'));
/** A few words around what was searched for, when it stands only in the document itself. */
const near = d => {
  if (!query.trim() || topic) return '';
  // The first word that the name does not explain.
  const w = words().find(r => ![d.n, tp(d.t).n, d.f].some(s => r.test(s)));
  if (!w) return '';
  const m = d.m.find(kv => kv.some(s => w.test(s))), x = m ? m.join(' ').trim() : d.x || '', hit = x.match(w);
  if (!hit) return '';
  const i = hit.index, q = hit[0], from = m ? 0 : Math.max(x.slice(0, i).search(/\S+\s*$/), i - 10, 0);
  const cut = s => esc(s.replace(/\s+/g, ' '));
  return `<small class="near">${ic(m ? 'key' : 'text')}<span>${cut(x.slice(from, i))}<mark>${cut(x.slice(i, i + q.length))}</mark>${cut(x.slice(i + q.length, i + q.length + 24))}</span></small>`;
};
/** In a list only how long it is good for. What kind of file it is stands on its own screen. */
const kind = d => { const e = expiry(d); return e ? `<small class="${e.soon ? 'soon' : ''}">${e.text}</small>` : ''; };

/** On a wide screen: the document that stands open on the right. */
const shown = () => wide() && !sel ? cur || (gone ? '' : (topic ? inTopic(topic)[0] : pinned()[0] || docs[0])?.id) : '';
const row = d => {
  const on = sel && sel.has(d.id);
  return `<div class="row ${d.id === shown() ? 'now' : ''}" style="--c:${tp(d.t).c}" ${sel ? '' : `data-hold="doc" data-id="${d.id}"`}>
    <button class="open" data-a="${sel ? 'tick' : 'doc'}" data-id="${d.id}"><span class="t">${img(d)}</span><span class="w"><strong>${esc(d.n)}</strong>${near(d) || kind(d)}</span></button>
    ${sel ? `<button data-a="tick" data-id="${d.id}" class="ck ${on ? 'on' : ''}" aria-label="${esc(d.n)} 고르기" aria-pressed="${on}">${on ? ic('check') : ''}</button>` : acts(d, 'mini')}</div>`;
};

/** The first document lies in front, the next two look out from behind it. */
const SPOTS = [[13, 14, -3], [35, 10, 3], [53, 16, 8]];
const holder = t => {
  const a = inTopic(t.id);
  const inside = a.slice(0, 3).map((d, i) => {
    const [x, y, r] = SPOTS[i], w = d.w > d.h ? 58 : Math.min(40, 56 * d.w / d.h);
    return img(d, `style="width:${w}%;left:${x}%;top:${y}%;transform:rotate(${r}deg)"`);
  }).reverse().join('');
  return `<button class="holder" style="--c:${t.c}" data-a="topic" data-t="${t.id}" data-hold="topic" data-id="${t.id}"><span class="film ${a.length ? '' : 'none'}">${inside}<i></i><b>${esc(t.n)}</b></span><span class="n">${a.length ? a.length + '개' : ''}</span></button>`;
};

const quick = d => `<article class="q" data-hold="doc" data-id="${d.id}"><button class="pic" data-a="doc" data-id="${d.id}" aria-label="${esc(d.n)} 열기"><span class="im">${img(d)}</span><span class="nm">${esc(d.n)}</span></button>${acts(d, 'acts')}</article>`;

const values = d => d.m.map(([k, v], i) => `<div class="val"><button data-a="text" data-id="${d.id}" data-i="${i}" aria-label="${esc(k || v)} 복사"><span>${k ? `<small>${esc(k)}</small>` : ''}<b>${esc(v)}</b></span>${ic('copy')}</button>${
  forms(v).map((f, j) => `<button class="tag" data-a="text" data-id="${d.id}" data-i="${i}" data-j="${j}" aria-label="${esc(f)} 복사">${esc(f)}${ic('copy')}</button>`).join('')}</div>`).join('');

const none = (i, l) => `<div class="none">${ic(i)}<span>${l}</span></div>`;

/** What the phone read and the person has not looked at yet. A tick stands where check digits agree. */
const offers = (d, a) => `<div class="found"><div class="vh">${ic('text')}<h3>읽은 정보${a.every(x => x[2]) ? '' : '<em>확인 필요</em>'}</h3><button class="ib" data-a="fno" data-id="${d.id}" aria-label="읽은 정보 치우기">${ic('x')}</button></div>
  ${a.map(([k, v, s], i) => `<button class="fv" data-a="ftext" data-id="${d.id}" data-i="${i}" aria-label="${esc(k)} 복사"><span><small>${esc(k)}</small><b>${esc(v)}</b></span>${s ? `<i class="yes" aria-label="검산 맞음">${ic('check')}</i>` : ''}${ic('copy')}</button>`).join('')}
  <div class="two"><button class="btn quiet" data-a="edit" data-at="rows" data-id="${d.id}">${ic('pen')}편집</button><button class="btn" data-a="fyes" data-id="${d.id}">${ic('check')}저장</button></div></div>`;
const vals = d => {
  const a = Read.offer(d);
  return `<section class="vals" data-of="${d.id}">${a.length ? offers(d, a) : ''}${d.m.length ? `<div class="vh"><h3>정보</h3></div>${values(d)}`
    : a.length ? '' : `<button class="ask" data-a="edit" data-at="rows" data-id="${d.id}">${ic('plus')}<b>정보 적기</b>${d.pages && d.x == null ? `<small class="reading">${ic('text')}읽는 중</small>` : ''}</button>`}</section>`;
};

/** All pages side by side. Each can be magnified. */
const pagesOf = d => `<div class="pages">${Array.from({ length: d.pages }, (_, i) => `<div class="z dbl"><img src="/p/${d.id}/${d.k}/${i}" loading="lazy" alt="${i + 1}쪽" draggable="false" style="aspect-ratio:${d.w}/${d.h};--r:${d.w / d.h}"></div>`).join('')}</div>${d.pages > 1 ? `<span class="count">1 / ${d.pages}</span>` : ''}`;

const word = d => `<div class="word"><label for="pw">PDF 암호</label><div><input id="pw" type="password" autocomplete="off" maxlength="127" spellcheck="false" autocapitalize="off" autocorrect="off"><button class="ib" data-a="peek" aria-label="암호 보기" aria-pressed="false">${ic('eye')}</button><button class="btn" data-a="openpdf" data-id="${d.id}">풀기</button></div></div>`;

/** One document: to look at, to send, to copy from. Everything that changes it is behind its name. */
const detail = d => `<div class="bar">${wide() ? '' : `<button class="ib" data-a="closedoc" aria-label="뒤로">${ic('back')}</button>`}<h2><button class="name" data-a="edit" data-id="${d.id}" aria-label="${esc(d.n)} 편집"><span>${esc(d.n)}</span>${ic('pen')}</button></h2><button class="ib" data-a="docmenu" data-id="${d.id}" aria-label="더 보기">${ic('more')}</button></div>
  <button class="big z" data-a="${d.pages ? 'full' : ''}" data-id="${d.id}" style="--c:${tp(d.t).c}" aria-label="${d.pages ? '크게 보기' : sealed(d) ? '암호가 걸린 PDF' : '미리 볼 수 없는 파일'}">${img(d, d.pages ? `data-hi="/p/${d.id}/${d.k}/0"` : '')}${d.pages > 1 ? `<span class="count">${d.pages}쪽</span>` : ''}</button>
  ${sealed(d) ? word(d) : ''}
  ${acts(d, 'do', true)}
  ${vals(d)}
  ${d.pages || sealed(d) ? '' : `<button class="src" data-a="openwith" data-id="${d.id}">${ic('out')}<span>다른 앱으로 열기</span></button>`}
  <p class="meta">${esc(tp(d.t).n)}<i></i>${esc(d.f.toUpperCase())}<i></i>${size(d.size)}${d.o ? `<i></i>${d.o.pages === 0 ? '암호 풀림' : '편집됨'}` : ''}</p>`;

const tipBox = (name, icon, text, more = '') => tips.includes(name) ? '' : `<div class="hint">${ic(icon)}<p>${text}</p>${more}<button class="ib" data-a="tip" data-tip="${name}" aria-label="닫기">${ic('x')}</button></div>`;

function list() {
  if (query.trim()) {
    const w = words(), a = docs.filter(d => { const all = [d.n, tp(d.t).n, d.f, ...d.m.flat(), d.x || ''].join('\u0001'); return w.every(r => r.test(all)); });
    return a.length ? a.map(row).join('') : none('find', '없음');
  }
  const pins = pinned(), fresh = docs.filter(d => d.added > backup).length;
  const top = pins.length ? `<p class="h">고정</p><div class="quick" data-sort="pins">${pins.map(quick).join('')}</div>`
    : docs.length ? ''
      : `<div class="ways"><button data-a="cam">${ic('cam')}카메라</button><button data-a="photos">${ic('img')}갤러리</button><button data-a="files">${ic('file')}파일</button></div>`;
  return `${top}<p class="h">주제</p><div class="holders" data-sort="topics">${topics.map(holder).join('')}<button class="holder more" data-a="newtopic"><span class="film none"><span>${ic('plus')}주제 더하기</span></span><span class="n"></span></button></div>
    ${docs.length && about.secure === false ? tipBox('secure', 'warn', '폰 화면 잠금이 꺼져 있어요') : ''}
    ${docs.length > 2 && fresh > (backup ? 9 : 0) ? tipBox(backup ? 'backup' + backup : 'backup', 'boxout', backup ? `백업 뒤 새 서류 ${fresh}개` : '백업 없음', '<button class="tag" data-a="backup">백업</button>') : ''}`;
}

// Screens

let drawn = '';
const places = new Map(); // how far each screen was scrolled
function draw() {
  Drag.stop();
  Hold.cancel();
  const L = $('#left'), R = $('#right');
  let d = cur && get(cur);
  if (!d) cur = null;
  if (topic && !topics.some(t => t.id === topic)) topic = null;
  const focus = keyOf(document.activeElement);
  const now = d && !wide() ? 'doc' + cur : topic || 'home';
  if (drawn) places.set(drawn, L.scrollTop);
  const sides = $('.quick')?.scrollLeft;
  const moved = now !== drawn;
  const y = now.startsWith('doc') && now !== drawn ? 0 : places.get(now) || 0;
  if (moved || wide()) Phone.at(JSON.stringify([topic, cur]));
  L.className = 'pane' + (now.startsWith('doc') ? ' one' : '');
  drawn = now;
  if (d && !wide()) L.innerHTML = detail(d);
  else if (topic) {
    const a = inTopic(topic);
    L.innerHTML = `<div class="bar">${sel ? `<button class="ib" data-a="sel" aria-label="고르기 끝">${ic('x')}</button>` : `<button class="ib" data-a="home" aria-label="뒤로">${ic('back')}</button>`}<h1>${sel ? sel.size ? `${sel.size}개` : '고르기' : `<button class="name" data-a="topicedit" data-t="${topic}" aria-label="${esc(tp(topic).n)} 이름·색"><span>${esc(tp(topic).n)}</span>${ic('pen')}</button>`}</h1>${sel ? `<button class="tag" data-a="all">${sel.size === a.length ? '모두 풀기' : '모두 고르기'}</button>`
      : `${a.length > 1 ? `<button class="ib" data-a="sel" aria-label="여러 개 고르기">${ic('ticks')}</button>` : ''}<button class="ib" data-a="topicmenu" data-t="${topic}" aria-label="더 보기">${ic('more')}</button>`}</div>`
      + (a.length ? `<div class="rows" data-sort="docs">${a.map(row).join('')}</div>` : none('empty', '비어 있음'));
  } else {
    L.innerHTML = `<div class="bar"><h1>보관함</h1>${about.lock ? `<button class="ib" data-a="lock" aria-label="잠그기">${ic('lock')}</button>` : ''}<button class="ib" data-a="menu" aria-label="설정">${ic('gear')}</button></div>
      <input id="q" type="search" placeholder="서류 찾기" aria-label="서류 찾기" autocomplete="off" ${docs.length ? '' : 'hidden'}><div id="list">${list()}</div>`;
    const q = $('#q');
    q.value = query;
    q.oninput = () => { query = q.value; $('#list').innerHTML = list(); fab(); };
    if (sides && $('.quick')) $('.quick').scrollLeft = sides;
  }
  L.scrollTop = y;
  if (wide()) {
    d = d || (gone ? null : topic ? inTopic(topic)[0] : pinned()[0] || docs[0]);
    const at = R.dataset.id === d?.id ? R.scrollTop : 0;
    R.innerHTML = d ? detail(d) : none('file', '');
    R.dataset.id = d?.id || '';
    R.scrollTop = at;
  } else R.innerHTML = '';
  // A screen reader stays where it was, or starts at the name of the new screen.
  const h = L.querySelector('h1,h2');
  if (h) h.tabIndex = -1;
  (focus && $('#app').querySelector(focus) || moved && h || null)?.focus({ preventScroll: true });
  // The small picture shows at once, and the sharp one takes its place when it is ready.
  document.querySelectorAll('img[data-hi]').forEach(i => { const h = new Image(); h.onload = () => { if (i.isConnected) i.src = h.src; }; h.src = i.dataset.hi; });
  fab();
  $('#pick').hidden = !sel;
  if (sel) $('#pick').innerHTML = [['mshare', 'share', '공유'], ['msave', 'save', '다운로드'], ['mbind', 'bind', '묶기'], ['mmove', 'topic', '옮기기'], ['mdel', 'bin', '지우기']]
    .map(([a, i, l]) => `<button data-a="${a}" ${(a === 'mbind' ? bindable().length > 1 && bindable().length === sel.size : sel.size) ? '' : 'disabled'}>${ic(i)}<span>${l}</span></button>`).join('');
}

/** The put-in button stands aside while choosing, searching or reading one, and where its three ways are open already. */
const fab = () => { $('#add').hidden = !!sel || (!!cur && !wide()) || !topic && (!!query.trim() || !docs.length); placeToast(); };
const take = s => { ({ topics, docs, taken } = s); bin = s.bin || []; tips = s.tips || []; backup = s.backup || 0; about = s; warm(); };
function load() {
  const s = JSON.parse(Phone.state());
  if (s.broken) return lockScreen('열리지 않아요. 앱을 지우지 말고 폰을 껐다 켜 보세요.', '<button class="tag" data-a="startover">백업에서 가져오기</button>');
  if (s.locked) return lockScreen();
  $('#lock').hidden = true;
  $('#app').hidden = false;
  take(s);
  if (!drawn && s.at) [topic, cur] = JSON.parse(s.at);
  draw();
  if (taken.length && form?.kind === 'new') { if (form.items.length !== taken.length) newForm(form); }
  else if (s.restoring && !form) restoreForm();
  else next();
  Desk.late(s.draft);
  if (saying) toast(saying);
  saying = '';
}
/** Files that another app sent wait until what is being written here is done. */
const next = () => setTimeout(() => {
  if (form || putting || Scene.open() || $('#app').hidden) return;
  const s = JSON.parse(Phone.state());
  if (!s.locked && !s.broken && s.taken.length) { take(s); newForm(); } else kept = null;
}, 0);
/** Finds the same button again after a screen is drawn anew. */
const keyOf = e => e?.dataset?.a ? `[data-a="${e.dataset.a}"]` + ['id', 't', 'i', 'j'].map(k => e.dataset[k] ? `[data-${k}="${e.dataset[k]}"]` : '').join('') : '';
const refresh = () => { const s = JSON.parse(Phone.state()); if (s.locked || s.broken) return load(); take(s); draw(); };

function lockScreen(text, button = `<button class="btn" data-a="unlock">${ic('finger')}열기</button>`) {
  topics = []; docs = []; taken = []; bin = []; sel = null; query = '';
  $('#app').hidden = true;
  under = kept = null; putting = false; Desk.home = ''; Desk.draft = null; Desk.away = false;
  shut(); closeMenu(); closeFull(); hideToast(); Scene.close(); cool(); places.clear();
  $('#left').innerHTML = $('#right').innerHTML = '';
  drawn = '';
  $('#lock').hidden = false;
  $('#lock').innerHTML = `<div class="stack">${COLORS.slice(0, 5).map((c, i) => `<em style="--c:${c};transform:translate(${(i - 2) * 9}px,${(i - 2) * 5}px) rotate(${(i - 2) * 4}deg)"></em>`).join('')}</div><h2>보관함</h2>${text ? `<p>${text}</p>` : ''}${button}`;
}

// The menu that a long press opens

const mi = (a, i, l, more = '') => `<button role="menuitem" data-a="${a}" ${more}>${ic(i)}<span>${l}</span></button>`;
const order = (name, ...a) => `<div class="mstep"><span>${name}</span>${a.map(([k, l, more]) => `<button role="menuitem" data-a="${k}" ${more}>${l}</button>`).join('')}</div>`;
/** The same as carrying a topic with a finger, for whom that is hard. */
const steps = id => order('순서', ...[['first', '맨 앞'], ['up', '앞'], ['down', '뒤']].map(([w, l]) => ['step', l, `data-w="${w}" data-id="${id}"`]));
/** [held] by a long press: then its values are at hand too, which its own screen shows anyway. */
function docMenu(d, held) {
  const id = `data-id="${d.id}"`;
  return (held ? d.m : []).slice(0, 5).map(([k, v], i) => `<button role="menuitem" class="mv" data-a="text" ${id} data-i="${i}">${ic('copy')}<span>${k ? `${esc(k)}<small>${esc(v)}</small>` : esc(v)}</span></button>`).join('')
    + (held ? mi('edit', 'pen', '편집', id) : '')
    + mi('pin', 'pin', d.pin ? '고정 풀기' : '고정', id + (d.pin ? ' class="on"' : ''))
    + (d.o ? mi('revert', 'again', d.o.pages === 0 ? '암호 있는 원본으로' : '원본으로', id) : '')
    + (d.mime === 'application/pdf' || held && !d.pages ? mi('openwith', 'out', '다른 앱으로 열기', id) : '')
    + mi('del', 'bin', '지우기', id);
}
function topicMenu(t) {
  const n = inTopic(t.id).length, id = `data-t="${t.id}"`;
  return (topic ? '' : mi('addto', 'plus', '여기에 넣기', id) + mi('topicedit', 'pen', '이름·색', id))
    + (n ? mi('tshare', 'share', '모두 공유', id) + mi('tsave', 'save', '모두 다운로드', id) : '')
    + (topic ? n > 1 ? order('정렬', ['byname', '이름순', id], ['bynew', '최근순', id]) : '' : steps(t.id))
    + (topics.length > 1 ? mi('topicdel', 'bin', '지우기', id) : '');
}
/** Opens beside what it belongs to, where there is room. */
function openMenu(html, el) {
  hideToast();
  const m = $('#menu'), r = el.getBoundingClientRect(), W = document.body.clientWidth, H = document.body.clientHeight;
  m.innerHTML = html;
  m.dataset.open = 1;
  $('#mveil').hidden = m.hidden = false;
  m.style.maxHeight = H - 16 + 'px';
  const w = m.offsetWidth, h = m.offsetHeight, small = r.width < 60;
  const x = small ? r.right - w : r.left + r.width / 2 - w / 2;
  const below = r.bottom + 8 + h < H, above = r.top - 8 - h > 0;
  const y = below ? r.bottom + 8 : above ? r.top - 8 - h : H - h - 8;
  m.style.left = Math.max(8, Math.min(W - w - 8, x)) + 'px';
  m.style.top = Math.max(8, y) + 'px';
  back0 = keyOf(el.matches('button') ? el : el.querySelector('[data-a]'));
  $('#app').inert = $('#sheet').inert = true;
  m.tabIndex = -1;
  m.focus({ preventScroll: true });
  m.style.transformOrigin = `${small ? '100%' : '50%'} ${below ? '0' : '100%'}`;
}
let back0 = '';
function closeMenu() {
  const m = $('#menu');
  if (m.hidden) return;
  delete m.dataset.open;
  $('#mveil').hidden = m.hidden = true;
  $('#app').inert = !!form;
  $('#sheet').inert = false;
  if (back0) document.querySelector(back0)?.focus({ preventScroll: true });
  document.querySelectorAll('.held').forEach(x => x.classList.remove('held'));
}
Hold.menu = el => {
  if (!tips.includes('hold')) { Phone.tip('hold'); tips.push('hold'); }
  if (el.dataset.hold === 'page') return; // a page is only carried
  if (el.dataset.hold === 'chip') return openMenu(chipMenu(tp(el.dataset.id)), el);
  if (el.dataset.hold === 'topic') openMenu(topicMenu(tp(el.dataset.id)), el); else openMenu(docMenu(get(el.dataset.id), true), el);
};
Hold.sorted = (what, order) => {
  if (what === 'pages') { form.order = order; form.dirty = true; return form.show(true); }
  if (what === 'topics') Phone.topics(JSON.stringify(order.map(tp)));
  else if (what === 'pins') Phone.orderPins(JSON.stringify(order));
  else Phone.order(JSON.stringify(order));
  refresh();
  if (what === 'topics') rechip();
};
/** The topics to choose from, after one of them changed or moved. */
function rechip() {
  document.querySelectorAll('.chips.all').forEach(c => {
    const on = c.querySelector('[aria-pressed=true]')?.dataset.t;
    c.innerHTML = chipsIn(!Desk.d || topics.some(t => t.id === on) ? on : get(Desk.d.id)?.t);
  });
}
/** Puts documents of a topic in an order, and can take that back. */
function arrange(t, by, word) {
  const was = inTopic(t).map(d => d.id), next = [...inTopic(t)].sort(by).map(d => d.id);
  Phone.order(JSON.stringify(next));
  go(0, refresh);
  toast(word, () => { Phone.order(JSON.stringify(was)); go(0, refresh); });
}

// Sheets

function sheet(html, f) {
  hideToast(); closeMenu();
  if (!form) opener = keyOf(document.activeElement);
  form = f || { kind: 'menu' };
  const s = $('#sheet');
  s.innerHTML = '<i class="grip"></i>' + html;
  s.scrollTop = 0;
  $('#veil').hidden = false;
  $('#app').inert = $('#scene').inert = true;
  const h = s.querySelector('h2');
  h.id = 'sh';
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}
function shut() {
  if (!form) return;
  hideToast();
  if (under) { const u = under; under = u.up; form = u; return u.again(); }
  form = null;
  $('#veil').hidden = true;
  $('#sheet').innerHTML = '';
  $('#app').inert = $('#scene').inert = false;
  if (opener) document.querySelector(opener)?.focus({ preventScroll: true });
  opener = null;
  next();
}

/** Closing by the back key, a pull or a tap outside. Files just read are thrown away only after a second thought. */
function dismiss() {
  if (!form) return;
  if ((form.kind === 'new' || form.dirty) && !twice(form, form.kind === 'new' ? '한 번 더 누르면 넣지 않아요' : '한 번 더 누르면 버려요')) return;
  if (form.kind === 'new') { Phone.drop(ids(form.items)); refresh(); }
  if (form.kind === 'restore') Phone.restoreStop();
  shut();
}

/** Opens a sheet above the one that is being filled in, which comes back afterwards. */
const over = open => { if (form?.again) { form.up = under; under = form; } open(); };

const item = (a, i, t, s = '') => `<button class="src" data-a="${a}">${ic(i)}<span>${t}${s ? `<small>${s}</small>` : ''}</span></button>`;
const chipsIn = (on, all = topics, plus = all === topics) => all.map(t => `<button style="--c:${t.c}" data-a="ftopic" data-t="${t.id}" ${all === topics ? `data-hold="chip" data-id="${t.id}"` : ''} aria-pressed="${t.id === on}">${esc(t.n)}</button>`).join('') + (plus ? `<button class="plus" data-a="newtopic" aria-label="주제 더하기">${ic('plus')}</button>` : '');
const chips = (on, label = '주제', all = topics, plus) => `<label id="tl">${label}</label><div class="chips ${all === topics ? 'all' : ''}" ${all === topics ? 'data-sort="topics"' : ''} role="group" aria-labelledby="tl">${chipsIn(on, all, plus)}</div>`;
const chipMenu = t => mi('topicedit', 'pen', '이름·색', `data-t="${t.id}"`) + steps(t.id) + (topics.length > 1 ? mi('topicdel', 'bin', '지우기', `data-t="${t.id}"`) : '');

const WAYS = [['camera', 'cam', '카메라'], ['photos', 'img', '갤러리'], ['files', 'file', '파일']], FROM = { camera: 'cam', photos: 'photos', files: 'files' };
const addSheet = () => sheet(`<h2>넣기</h2><div class="from">${WAYS.map(([a, i, l]) => `<button data-a="${FROM[a]}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`);

const day = ms => { const d = new Date(ms); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };
const flip = (name, i, l, on) => `<button class="src flip2" role="switch" aria-checked="${on}" data-a="set" data-n="${name}">${ic(i)}<span>${l}</span><i class="knob"></i></button>`;
const AWAYS = [[0, '바로'], [60000, '1분'], [300000, '5분']];
const menuSheet = () => sheet('<h2>설정</h2>'
  + flip('lock', 'finger', '지문 잠금', about.lock)
  + (about.lock ? `<div class="tags sub" role="group" aria-label="다시 잠그기"><span>나간 뒤</span>${AWAYS.map(([m, l]) => `<button class="tag" data-a="away" data-m="${m}" aria-pressed="${about.away === m}">${l}</button>`).join('')}</div>` : '')
  + flip('tidy', 'auto', '사진 자동 보정', about.tidy)
  + flip('noShots', 'noshot', '화면 캡처 막기', about.noShots)
  + item('backup', 'boxout', '백업', backup ? day(backup) : '')
  + item('restore', 'boxin', '백업에서 가져오기')
  + item('bins', 'bin', '휴지통', bin.length ? `${bin.length}개` : ''), { kind: 'menu', again: menuSheet });

const binSheet = () => sheet(`<h2>휴지통</h2>${bin.length ? '' : none('bin', '비어 있음')}`
  + bin.map(d => `<div class="row" style="--c:${tp(d.t).c}"><span class="t">${img(d)}</span><span class="w"><strong>${esc(d.n)}</strong><small>${d.stay ? '저절로 지워지지 않음' : `${Math.max(1, 30 - Math.floor((Date.now() - d.binned) / 864e5))}일 뒤 지워짐`}</small></span><button class="tag" data-a="unbin" data-b="${d.id}">되살리기</button></div>`).join('')
  + (bin.length ? '<button class="btn w quiet" data-a="purge">비우기</button>' : ''), { kind: 'menu', again: binSheet });

const PHOTO = /^(\d{6,}.*|IMG.*|PXL.*|Screenshot.*|image.*|사진|KakaoTalk.*|temp.*|[0-9a-f-]{16,})$/i;
/** A half-filled sheet that waits below another one, or behind the editor. */
let under = null, kept = null;
/** The topic one was in when asking for new ones. What another app sends goes where it belongs instead. */
let here = null;
/** Where a document of a kind usually goes, if there is such a topic. */
const HOMES = [[/여권|등록증$|면허/, /신분/], [/자격|졸업|성적/, /자격/], [/통장/, /금융|은행/], [/등본|초본|계약|증명/, /집|회사|서류/]];
const homeOf = k => HOMES.filter(([r]) => k && r.test(k)).map(([, t]) => topics.find(x => t.test(x.n))?.id).find(Boolean);
/** The number stands on the page, and a finger carries the page to another place. */
const sheetsOf = (order, src, more) => order.map((id, i) => `<div class="pg" data-hold="page" data-id="${id}">${src(id)}<b>${i + 1}</b>${more ? more(id) : ''}</div>`).join('');

/** The documents that will come out: neighbours with the same mark in [of] are pages of one. */
const outOf = f => f.order.reduce((a, id) => { if (a.at(-1)?.g === f.of[id]) a.at(-1).ids.push(id); else a.push({ g: f.of[id], ids: [id] }); return a; }, []);
const raw = id => taken.find(d => d.id === id);
const topicOf = (f, g) => f.info[g].t || f.t;
const today = () => { const d = new Date(); return `서류 ${d.getMonth() + 1}.${d.getDate()}`; };
/** What a new document is called when nobody writes a name. */
const plain = ids => { const n = ids.map(id => Read.kind(raw(id).x || '')).find(Boolean) || raw(ids[0]).n; return PHOTO.test(n) ? today() : n; };

function newForm(was = kept) {
  kept = null;
  const f = was?.kind === 'new' ? was : { kind: 'new', order: [], out: [], of: {}, info: {}, t: topic || topics[0].id, own: !!topic && here === topic, n: 0, again: () => newForm(f), topicTo: id => topicTo(f, id) };
  f.items = taken; f.high = 0;
  // The newest stands first in the box, but pages come in the order they were chosen.
  f.order = f.order.filter(raw).concat(taken.map(d => d.id).reverse().filter(id => !f.order.includes(id) && !f.out.includes(id)));
  f.order.forEach(id => { if (!f.of[id]) { f.of[id] = ++f.n; f.info[f.n] = { n: '' }; } });
  if (!topics.some(t => t.id === f.t)) f.t = topics[0].id;
  if (topics.some(t => t.id === about.want)) { f.t = about.want; f.own = true; Phone.wanted(); about.want = ''; }
  sheet('<div class="vh"><h2>넣기</h2><span id="how"></span></div><div class="shots" data-sort="pages"></div><div id="outs"></div><button class="btn w" data-a="put">넣기</button>', f);
  f.show = moved => showNew(f, moved);
  f.show();
  guess();
}
function showNew(f, moved) {
  const o = f.order, can = id => raw(id).pages > 0;
  // One that was carried between two pages of a document belongs to it.
  if (moved) f.moved = true;
  if (moved) o.forEach((id, i) => { const g = f.of[o[i - 1]]; if (i && g && g === f.of[o[i + 1]] && can(id)) f.of[id] = g; });
  // One document torn in two: the later part gets a name of its own.
  const seen = new Set();
  outOf(f).forEach(r => { if (seen.has(r.g)) { f.info[++f.n] = { n: '', t: f.info[r.g].t, own: f.info[r.g].own }; r.ids.forEach(id => { f.of[id] = f.n; }); } seen.add(r.g); });
  const outs = outOf(f), many = o.length > 1, all = o.filter(can).length > 1;
  $('#how').innerHTML = all ? `<button class="tag" data-a="fbind" data-v="${outs.length === 1 ? 0 : 1}">${ic(outs.length === 1 ? 'apart' : 'bind')}${outs.length === 1 ? '모두 따로' : '모두 묶기'}</button>` : '';
  const s = $('#sheet .shots');
  s.classList.toggle('lone', !many);
  s.innerHTML = o.map((id, i) => {
    const d = raw(id), r = outs.find(x => x.g === f.of[id]), on = f.of[id] === f.of[o[i + 1]];
    return `<div class="pg ${on ? 'on' : ''}" ${many ? 'data-hold="page"' : ''} data-id="${id}"><button class="shot" ${can(id) ? `data-a="neweditor" data-b="${id}" aria-label="${i + 1}번째 사진 편집"` : ''}>${img(d)}${can(id) ? `<i class="pen">${ic('tune')}</i>` : ''}${about.rough?.includes(id) ? '<i class="spin"></i>' : ''}</button>${r.ids.length > 1 ? `<b>${r.ids.indexOf(id) + 1}</b>` : ''}${many ? `<button class="ib" data-a="shotdrop" data-b="${id}" aria-label="${esc(d.n)} 빼기">${ic('x')}</button>` : ''}${
      o[i + 1] && can(id) && can(o[i + 1]) ? `<button class="link" data-a="flink" data-i="${i}" aria-pressed="${on}" aria-label="다음 것과 묶기">${ic('bind')}</button>` : ''}</div>`;
  }).join('') + `<button class="shot more" data-a="shotmore" aria-label="더 넣기">${ic('plus')}</button>`;
  $('#outs').innerHTML = outs.length === 1
    ? `<label for="fn">이름</label><input id="fn" data-g="${outs[0].g}" maxlength="80" autocomplete="off" value="${esc(f.info[outs[0].g].n)}" placeholder="${esc(plain(outs[0].ids))}">${chips(topicOf(f, outs[0].g))}`
    : `<label>서류 ${outs.length}개</label>${outs.map(r => { const t = tp(topicOf(f, r.g)); return `<div class="out"><span class="t">${img(raw(r.ids[0]))}${r.ids.length > 1 ? `<b>${r.ids.length}쪽</b>` : ''}</span><input data-g="${r.g}" maxlength="80" autocomplete="off" aria-label="이름" value="${esc(f.info[r.g].n)}" placeholder="${esc(plain(r.ids))}"><button class="top" style="--c:${t.c}" data-a="outtopic" data-g="${r.g}" aria-label="주제 ${esc(t.n)}"><span>${esc(t.n)}</span>${ic('down')}</button></div>`; }).join('')}${chips(sameTopic(f), '모두 같은 주제로')}`;
  steady(f);
}
/** The sheet does not shrink while it is open, so that a finger that comes twice meets the same button. */
function steady(f) {
  const s = $('#sheet'), o = $('#outs');
  o.style.minHeight = '';
  f.high = Math.max(f.high || 0, o.offsetHeight);
  o.style.minHeight = f.high + 'px';
  const over = s.scrollHeight - s.clientHeight;
  if (over > 0) o.style.minHeight = Math.max(0, f.high - over) + 'px';
}
const sameTopic = f => { const a = new Set(outOf(f).map(r => topicOf(f, r.g))); return a.size === 1 ? [...a][0] : ''; };
/** Gives a topic to the document that asked for it, or to all of them. */
/** Before documents become one: what each of them was called and where it was to go. */
const recall = f => { f.before ||= {}; outOf(f).forEach(r => { f.before[r.ids[0]] = { ...f.info[r.g] }; }); };
/** And when they are let go again, each has its own back. [g] is the one they had become, [made] those that part from it. */
function letGo(f, g, made) {
  const was = f.before || {}, one = f.info[g];
  outOf(f).forEach(r => {
    const b = was[r.ids[0]];
    if (made.includes(r.g)) f.info[r.g] = b ? { ...b } : { ...one, n: '', typed: false };
    // The name it carried came from another one of them.
    else if (r.g === g && b && b.n !== one.n && Object.values(was).some(o => o !== b && o.typed && o.n === one.n)) Object.assign(one, { n: b.n, typed: b.typed });
  });
}
/** Of documents that become one, a name written by hand is the one to keep. */
function keepName(f, to, from) {
  const g = from.find(x => f.info[x].typed && f.info[x].n.trim());
  if (g && !f.info[to].typed) Object.assign(f.info[to], { n: f.info[g].n, typed: true });
}

function topicTo(f, id) {
  if (f.ask) Object.assign(f.info[f.ask], { t: id, own: true });
  else { f.t = id; f.own = true; Object.values(f.info).forEach(x => { x.t = ''; x.own = true; }); }
  f.ask = 0;
}
/** Fills in names, topics and what belongs together once the phone has read the pages, unless the person was first. */
function guess() {
  const f = form;
  if (f?.kind !== 'new') return;
  const text = id => raw(id)?.x || '', page = id => Read.page(text(id));
  let new1 = false;
  // All pages of one paper, chosen in another order: they stand where the first of them stood.
  const own = f.order.filter(page), of = own.length > 1 && page(own[0])[1], in1 = [...own].sort((a, b) => page(a)[0] - page(b)[0]);
  if (!f.linked && !f.moved && !f.dirty && own.length === of && in1.every((id, i) => page(id)[0] === i + 1 && page(id)[1] === of) && in1.join() !== own.join()) {
    const at = f.order.indexOf(own[0]), others = f.order.filter(id => !own.includes(id));
    others.splice(at, 0, ...in1); f.order = others; new1 = true;
  }
  const on = f.order.map(page);
  if (!f.linked && !f.dirty) on.forEach((p, i) => {
    const q = on[i + 1], [a, b] = [f.of[f.order[i]], f.of[f.order[i + 1]]];
    if (p && q && a !== b && p[1] === q[1] && q[0] === p[0] + 1) { f.order.forEach(id => { if (f.of[id] === b) f.of[id] = a; }); new1 = true; }
  });
  outOf(f).forEach(({ g, ids }) => {
    const x = f.info[g], k = ids.map(id => Read.kind(text(id))).find(Boolean);
    if (!k) return;
    // A field the person is in is not written into. The name then stands there in grey.
    if (!x.typed && x.n !== k) { if (document.activeElement?.dataset.g !== String(g)) x.n = k; new1 = true; }
    const t = !f.own && !x.own && homeOf(k);
    if (t && x.t !== t) { x.t = t; new1 = true; }
  });
  if (!new1) return;
  const a = document.activeElement, g = a?.dataset?.g, at = a?.selectionStart;
  f.show();
  if (g) { const i = $(`#outs input[data-g="${g}"]`); if (i) { i.focus(); i.setSelectionRange(at, at); } }
}

/** Several documents become one. Their order is the order of the pages. */
function bindForm(a) {
  const f = { kind: 'bind', order: a.map(d => d.id) };
  sheet(`<h2>묶기</h2><div class="shots" data-sort="pages"></div><label for="fn">이름</label><input id="fn" maxlength="80" autocomplete="off" value="${esc(a[0].n)}"><button class="btn w" data-a="bindgo">${ic('bind')}묶기</button>`, f);
  f.show = () => { $('#sheet .shots').innerHTML = sheetsOf(f.order, id => img(get(id))); };
  f.show();
}
/** The pages of one document. */
function pagesForm(d) {
  const f = { kind: 'pages', id: d.id, order: Array.from({ length: d.pages }, (_, i) => String(i)) };
  sheet(`<h2>쪽 순서</h2><div class="shots" data-sort="pages"></div><button class="btn w" data-a="pagesgo">저장</button>`, f);
  f.show = () => { $('#sheet .shots').innerHTML = sheetsOf(f.order, i => `<img src="/s/${d.id}/${d.k}/${i}" alt="${+i + 1}쪽" draggable="false" style="aspect-ratio:${d.w}/${d.h}">`, i => f.order.length > 1 ? `<button class="ib" data-a="pagedrop" data-i="${i}" aria-label="이 쪽 빼기">${ic('x')}</button>` : ''); };
  f.show();
}
/** Everything that was read. A tap copies one piece. */
const wordsSheet = d => sheet(`<div class="vh"><h2>읽은 글자</h2><button class="tag" data-a="allwords" data-id="${d.id}">${ic('copy')}모두</button></div><div class="words">${
  d.x.split('\n').map(r => `<p>${r.split('\t').filter(Boolean).map(w => `<button data-a="word">${esc(w)}${ic('copy')}</button>`).join('')}</p>`).join('')}</div>`);

function topicForm(t) {
  const c = t?.c || COLORS.find(x => !topics.some(y => y.c === x)) || COLORS[0];
  sheet(`<h2>${t ? '이름·색' : '주제 더하기'}</h2><label for="tn">이름</label><input id="tn" maxlength="20" autocomplete="off" value="${esc(t?.n || '')}" placeholder="예: 여행">
    <label>색</label><div class="sws">${COLORS.map((x, i) => `<button class="sw" style="--c:${x}" data-a="color" data-c="${x}" aria-label="${HUES[i]}" aria-pressed="${x === c}"></button>`).join('')}</div>
    <button class="btn w" data-a="tput">저장</button>`, { kind: 'topic', id: t?.id || '', c });
  if (!t) $('#tn').focus();
}

function topicGone(t) {
  const n = inTopic(t.id).length, rest = topics.filter(x => x.id !== t.id);
  if (!n) { if (under) { form = under; under = form.up; } return dropTopic(t); }
  sheet(`<h2>‘${esc(t.n)}’ 지우기</h2>${chips('', `서류 ${n}개 옮길 주제`, rest)}<button class="btn w" data-a="topicgo" disabled>옮기고 지우기</button>`, { kind: 'gone', id: t.id });
}
function dropTopic(t, to) {
  const was = topics, moved = inTopic(t.id);
  if (to) Phone.move(ids(moved), to);
  Phone.topics(JSON.stringify(topics.filter(x => x.id !== t.id)));
  if (topic === t.id) topic = null;
  refresh();
  const f = form;
  if (under) shut(); else if (f?.again) f.again(); else shut();
  rechip();
  toast(`‘${t.n}’ 지움`, () => { Phone.topics(JSON.stringify(was)); if (to) Phone.move(ids(moved), t.id); refresh(); if (form?.again) form.again(); rechip(); });
}

/** Says below a field what is wrong with it. */
function wrong(id, text) {
  const f = $(id);
  document.querySelectorAll('input.bad').forEach(i => i.classList.remove('bad'));
  document.querySelectorAll('.wrong').forEach(p => p.remove());
  f.classList.add('bad');
  (f.closest('.word') || f).insertAdjacentHTML('afterend', `<p class="warn bad wrong" role="alert">${ic('warn')}${text}</p>`);
  f.focus();
}

const backupForm = () => sheet(`<h2>백업</h2>
  <label for="b1">암호</label><input id="b1" type="password" autocomplete="new-password" placeholder="8자 이상">
  <label for="b2">한 번 더</label><input id="b2" type="password" autocomplete="new-password">
  <p class="warn">${ic('warn')}잊으면 되살릴 수 없어요</p><button class="btn w" data-a="dobackup">드라이브나 PC에 저장</button>`, { kind: 'backup' });

const restoreForm = () => sheet(`<h2>백업에서 가져오기</h2><label for="r1">백업 암호</label><input id="r1" type="password" autocomplete="off"><button class="btn w" data-a="dorestore">가져오기</button>`, { kind: 'restore' });

// A document on the whole screen, with its values at hand

function openFull(d) {
  const f = $('#full');
  f.innerHTML = `${pagesOf(d)}<button class="ib" data-a="unfull" aria-label="닫기">${ic('x')}</button>${d.m.length ? `<div class="strip">${values(d)}</div>` : ''}`;
  f.hidden = false;
}
function closeFull() { $('#full').hidden = true; $('#full').innerHTML = ''; }

// What a tap does

function flash(b) {
  const s = [...b.querySelectorAll('svg')].at(-1);
  b.classList.add('ok');
  Phone.buzz('done');
  if (s) s.innerHTML = P.check;
  setTimeout(() => { b.classList.remove('ok'); if (s) s.innerHTML = P.copy; }, 1400);
}
/** What was just bound, to take it back, and whether new files are on their way into the box. */
let bound = [], putting = false, hasty = [];
const late = new Map(); // by document, what it was given only because nothing was read yet
/** Names and files a document by what the phone has read since. */
function settle(d) {
  if (Desk.d?.id === d.id) return; // its name is being written by hand; this is asked again when that is done
  const w = late.get(d.id), k = w && d.x != null && Read.kind(d.x);
  if (w && d.x != null) late.delete(d.id);
  if (!k) return;
  const n = w.n && d.n === w.n ? k : d.n, t = w.t && d.t === w.t && homeOf(k) || d.t;
  if (n === d.n && t === d.t) return;
  Phone.edit(d.id, n, t, JSON.stringify(d.m));
  if (topic === d.t && topic !== t) topic = t;
  refresh();
  toast(`‘${tp(t).n}’에 ‘${n}’${toward(n)} 넣음`, () => { Phone.edit(d.id, d.n, d.t, JSON.stringify(get(d.id).m)); refresh(); });
}
const bindable = () => chosen().filter(d => d.pages);
/** Only this part of the screen is drawn again, so that nothing jumps while the phone reads. */
const valsAgain = d => document.querySelectorAll(`.vals[data-of="${d.id}"]`).forEach(e => { e.outerHTML = vals(d); });
const chosen = () => docs.filter(d => sel.has(d.id));
function throwAway(a) {
  Phone.bin(ids(a));
  if (wide()) gone = !cur || a.some(d => d.id === cur);
  if (a.some(d => d.id === cur)) cur = null;
  sel = null; closeFull();
  go(-1, refresh);
  toast(a.length === 1 ? `‘${a[0].n}’ 지움` : `${a.length}개 지움`, () => { Phone.unbin(ids(a)); gone = false; go(0, refresh); });
}

/** More pages for what is being put in, or something new. */
/** 으로 after a final consonant other than ㄹ, else 로. */
const toward = w => { const c = w.charCodeAt(w.length - 1) - 0xac00, end = c >= 0 && c < 11172 ? c % 28 : 0; return end && end !== 8 ? '으로' : '로'; };

/** Where the chosen ones go. A topic made on the way is taken at once. */
function moveForm(f = { kind: 'move', again: () => moveForm(f), topicTo: id => { f.t = id; } }) {
  sheet(`<h2>${sel.size}개 옮기기</h2>${chips(f.t, '옮길 주제', topics.filter(t => t.id !== topic), true)}<button class="btn w" data-a="mgo" ${f.t ? '' : 'disabled'}>옮기기</button>`, f);
}

const fetchMore = how => { if (form?.kind !== 'new') shut(); here = topic; Phone.pick(how, ''); };
const DO = {
  unlock: () => Phone.unlock(),
  lock: () => Phone.lock(),
  home: () => go(-1, () => { gone = false; topic = null; sel = null; draw(); }),
  topic: b => go(1, () => { topic = b.dataset.t; places.delete(topic); sel = null; gone = false; cur = null; draw(); }),
  doc: (b, d) => go(wide() ? 0 : 1, () => { cur = d.id; draw(); }),
  closedoc: () => go(-1, () => { cur = null; draw(); }),
  full: (b, d) => { if (!(b.zoom?.s > 1)) openFull(d); },
  unfull: closeFull,
  docmenu: (b, d) => openMenu(docMenu(d), b),
  topicmenu: b => openMenu(topicMenu(tp(b.dataset.t)), b),
  tip: b => { Phone.tip(b.dataset.tip); tips.push(b.dataset.tip); $('#list').innerHTML = list(); },
  share: (b, d) => Phone.share(ids([d])),
  copy: (b, d) => {
    const k = Phone.copy(d.id), menu = b.closest('#menu');
    if (!menu) flash(b);
    if (k === 'page' && d.pages > 1) toast('첫 쪽만 그림으로 복사됨');
    else if (k === 'page') toast('그림으로 복사됨');
    else if (k === 'file') toast('파일로 복사됨');
    else if (menu) toast('복사됨');
  },
  save: (b, d) => Phone.download(ids([d])),
  text: (b, d) => {
    const [k, v] = d.m[+b.dataset.i];
    Phone.copyText('j' in b.dataset ? forms(v)[+b.dataset.j] : v);
    if (b.closest('#menu')) toast(`${k || '정보'} 복사됨`); else flash(b);
  },
  ftext: (b, d) => { Phone.copyText(Read.offer(d)[+b.dataset.i][1]); flash(b); },
  edit: (b, d) => { closeFull(); Desk.put = false; Desk.open(d, b.dataset.at); },
  dclose: () => Desk.leave(), dsave: () => Desk.save(),
  peek: b => { const i = $('#pw'), on = i.type === 'password'; i.type = on ? 'text' : 'password'; b.setAttribute('aria-pressed', on); i.focus(); },
  openpdf: (b, d) => { const w = $('#pw').value; if (w) { $('#pw').blur(); Phone.openPdf(d.id, w); } else wrong('#pw', '암호를 적어 주세요'); },
  addpage: b => openMenu(WAYS.map(([a, i, l]) => mi('addfrom', i, l, `data-how="${a}"`)).join(''), b),
  addfrom: b => { Desk.away = true; Desk.stash(); Phone.pick(b.dataset.how, Desk.d.id); },
  vadd: b => { Desk.row(b.dataset.k, '', true); Desk.presets(); Desk.mark(); },
  vdel: b => { b.closest('.vr').remove(); Desk.presets(); Desk.mark(); },
  editor: (b, d) => { const l = $('#scene .pages'), page = l ? Math.round(l.scrollLeft / l.clientWidth) : 0; Desk.hold(); Desk.home = d.id; Edit.open(get(d.id), page); },
  neweditor: b => { const d = raw(b.dataset.b); kept = form; shut(); Edit.open(d); },
  shotmore: b => openMenu(WAYS.map(([a, i, l]) => mi(FROM[a], i, l)).join(''), b),
  shotdrop: b => {
    const f = form, id = b.dataset.b, was = [...f.order];
    f.order = was.filter(x => x !== id); f.out.push(id); f.dirty = true; f.show();
    toast('뺌', () => { if (form !== f) return; f.out = f.out.filter(x => x !== id); f.order = was.filter(x => f.order.includes(x) || x === id).concat(f.order.filter(x => !was.includes(x))); f.show(); });
  },
  flink: b => {
    const f = form, i = +b.dataset.i, [x, y] = [f.of[f.order[i]], f.of[f.order[i + 1]]];
    f.linked = f.dirty = true;
    if (x !== y) { recall(f); keepName(f, x, [x, y]); }
    if (x !== y) f.order.forEach(id => { if (f.of[id] === y) f.of[id] = x; });
    else { f.info[++f.n] = {}; f.order.slice(i + 1).forEach(id => { if (f.of[id] === x) f.of[id] = f.n; }); letGo(f, x, [f.n]); }
    Phone.buzz('tick'); f.show(); guess();
  },
  outtopic: b => openMenu(topics.map(t => `<button role="menuitem" data-a="outto" data-t="${t.id}" data-g="${b.dataset.g}" style="--c:${t.c}"><i class="sq"></i><span>${esc(t.n)}</span>${topicOf(form, +b.dataset.g) === t.id ? ic('check') : ''}</button>`).join('') + mi('outto', 'plus', '주제 더하기', `data-g="${b.dataset.g}"`), b),
  outto: b => { form.ask = +b.dataset.g; form.dirty = true; if (!b.dataset.t) return over(() => topicForm()); topicTo(form, b.dataset.t); form.show(); },
  eclose: () => Edit.leave(), eundo: () => Edit.undo(), esave: () => Edit.save(), eapply: () => Edit.apply(),
  etool: b => { const t = b.dataset.t, same = Edit.tool === t; Edit.settle(); if (t === 'turn') Edit.add(['turn']); else if (!same) Edit.pick(t); },
  eratio: b => Edit.shape(+b.dataset.r),
  etint: b => { const p = Edit.now(); if (p.c === b.dataset.c) return; Edit.done.push({ page: Edit.page, c: p.c }); p.c = b.dataset.c; Edit.show(); },
  eprev: () => { if (Edit.page) Edit.turnTo(Edit.page - 1); },
  enext: () => { if (Edit.page < Edit.d.pages - 1) Edit.turnTo(Edit.page + 1); },
  erevert: () => DO.revert(null, Edit.d),
  revert: (b, d) => sheet(`<h2>원본으로 되돌리기</h2><button class="btn w" data-a="revertgo" data-b="${d.id}">되돌리기</button>`),
  revertgo: b => { shut(); Phone.revert(b.dataset.b); if (Scene.open()) { Phone.editStop(); Scene.close(); } go(0, () => { refresh(); Desk.again(); toast('원본으로 돌아감'); }); },
  sel: () => { sel = sel ? null : new Set(); draw(); },
  all: () => { const a = inTopic(topic); sel = sel.size === a.length ? new Set() : new Set(a.map(d => d.id)); draw(); },
  tick: (b, d) => { sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id); draw(); },
  mshare: () => { Phone.share(ids(chosen())); sel = null; draw(); },
  msave: () => { Phone.download(ids(chosen())); sel = null; draw(); },
  mdel: () => throwAway(chosen()),
  mbind: () => bindForm(bindable()),
  bindgo: () => { bound = form.order; const name = $('#fn').value.trim(); shut(); sel = null; Phone.bind(JSON.stringify(bound), name); },
  fbind: b => {
    const f = form, one = b.dataset.v === '1', g = f.of[f.order.find(id => raw(id).pages)];
    const made = [];
    f.linked = f.dirty = true;
    if (one) { const rest = f.order.filter(id => !raw(id).pages); f.order = [...f.order.filter(id => raw(id).pages), ...rest]; }
    if (one) recall(f);
    if (one) keepName(f, g, f.order.map(id => f.of[id]));
    f.order.forEach((id, i) => { if (!raw(id).pages) return; if (one) f.of[id] = g; else if (i && f.order.slice(0, i).some(x => f.of[x] === f.of[id])) { f.info[++f.n] = {}; made.push([f.of[id], f.n]); f.of[id] = f.n; } });
    [...new Set(made.map(m => m[0]))].forEach(x => letGo(f, x, made.filter(m => m[0] === x).map(m => m[1])));
    f.show(); guess();
  },
  sheets: (b, d) => pagesForm(d),
  pagedrop: b => { form.order = form.order.filter(i => i !== b.dataset.i); form.dirty = true; form.show(); },
  pagesgo: () => { const { id, order } = form, same = order.length === get(id).pages && order.every((x, i) => +x === i); shut(); if (!same) Phone.pages(id, JSON.stringify(order.map(Number))); },
  words: (b, d) => wordsSheet(d),
  word: b => { Phone.copyText(b.textContent); flash(b); },
  allwords: (b, d) => { Phone.copyText(d.x.replaceAll('\t', ' ')); toast('모두 복사됨'); },
  fyes: (b, d) => { Phone.edit(d.id, d.n, d.t, JSON.stringify([...d.m, ...Read.offer(d).map(([k, v]) => [k, v])])); Phone.buzz('done'); refresh(); toast('저장됨'); },
  fno: (b, d) => { Phone.tip('no' + d.k); tips.push('no' + d.k); valsAgain(d); toast('치움', () => { Phone.untip('no' + d.k); refresh(); }); },
  mmove: () => moveForm(),
  mgo: () => { const a = chosen(), from = topic, to = form.t; Phone.move(ids(a), to); sel = null; shut(); go(0, refresh); toast(`‘${tp(to).n}’${toward(tp(to).n)} 옮김`, () => { Phone.move(ids(a), from); go(0, refresh); }); },
  pin: (b, d) => { const on = !d.pin; Phone.pin(d.id, on); refresh(); toast(on ? '첫 화면에 고정됨' : '고정 풀림'); },
  step: b => {
    const { w, id } = b.dataset, a = topics.map(x => x.id), i = a.indexOf(id);
    const to = w === 'first' ? 0 : range(i + (w === 'up' ? -1 : 1), 0, a.length - 1);
    if (to !== i) { a.splice(to, 0, a.splice(i, 1)[0]); go(0, () => Hold.sorted('topics', a)); }
  },
  openwith: (b, d) => Phone.openWith(d.id),
  startover: () => sheet('<h2>새 보관함에 가져올까요?</h2><p class="s">백업 파일과 암호가 필요해요. 열리지 않는 보관함도 지우지 않아요.</p><button class="btn w" data-a="startgo">가져오기</button>'),
  startgo: () => { shut(); Phone.startOver(); },
  away: b => { Phone.set('away', b.dataset.m); refresh(); menuSheet(); },
  set: b => {
    const n = b.dataset.n, on = !about[n];
    if (n === 'lock' && on && !about.secure) return toast('폰 화면 잠금을 먼저 켜 주세요');
    Phone.set(n, String(on)); refresh();
    const y = $('#sheet').scrollTop;
    menuSheet(); $('#sheet').scrollTop = y; $(`#sheet [data-n=${n}]`).focus({ preventScroll: true });
  },
  del: (b, d) => throwAway([d]),
  add: addSheet, menu: menuSheet, bins: () => over(binSheet),
  addto: b => { topic = b.dataset.t; cur = null; draw(); addSheet(); },
  unbin: b => { Phone.unbin(JSON.stringify([b.dataset.b])); refresh(); binSheet(); toast('되살림'); },
  purge: () => over(() => sheet(`<h2>휴지통 비우기</h2><p class="s">${bin.length}개, 되살릴 수 없어요</p><button class="btn w red" data-a="purgego">비우기</button>`)),
  purgego: () => { Phone.drop(ids(bin)); refresh(); shut(); toast('비움'); },
  cam: () => fetchMore('camera'), photos: () => fetchMore('photos'), files: () => fetchMore('files'),
  ftopic: b => {
    if (!form) return Desk.topic(b.dataset.t);
    form.dirty = true;
    if (form.kind === 'new') { form.ask = 0; topicTo(form, b.dataset.t); return form.show(); }
    form.t = b.dataset.t;
    $('#sheet .btn.w').disabled = false;
    document.querySelectorAll('.chips [data-t]').forEach(c => c.setAttribute('aria-pressed', c === b));
  },
  put: () => {
    const f = form;
    putting = true;
    if (f.out.length) Phone.drop(JSON.stringify(f.out));
    const all = outOf(f).map(r => ({ ids: r.ids, n: f.info[r.g].n.trim() || plain(r.ids), t: topicOf(f, r.g) }));
    // Put in before the phone had read them: the name and the topic follow, where the person chose none.
    hasty = outOf(f).map((r, i) => { const x = f.info[r.g]; return { n: !x.n && all[i].n, t: !f.own && !x.own && !x.t && all[i].t }; });
    Phone.put(JSON.stringify(all));
    shut();
  },
  newtopic: () => over(() => topicForm()),
  topicedit: b => over(() => topicForm(tp(b.dataset.t))),
  color: b => { form.dirty = true; form.c = b.dataset.c; document.querySelectorAll('.sw').forEach(c => c.setAttribute('aria-pressed', c === b)); },
  tput: () => {
    const n = $('#tn').value.trim(), { id, c } = form;
    if (!n) return wrong('#tn', '이름을 적어 주세요');
    if (topics.some(t => t.n === n && t.id !== id)) return wrong('#tn', '같은 이름이 있어요');
    Phone.topics(JSON.stringify(id ? topics.map(t => t.id === id ? { id, n, c } : t) : [...topics, { id, n, c }]));
    refresh();
    const seen = !!under || !!Desk.d, made = topics.find(t => t.n === n).id; // what lies below shows it
    if (!id) under?.topicTo?.(made);
    shut(); rechip(); if (!id && !form && Desk.d) Desk.topic(made);
    if (!seen) toast('저장됨');
  },
  topicdel: b => over(() => topicGone(tp(b.dataset.t))),
  topicgo: () => dropTopic(tp(form.id), form.t),
  byname: b => arrange(b.dataset.t, (x, y) => x.n.localeCompare(y.n, 'ko', { numeric: true }), '이름순'),
  bynew: b => arrange(b.dataset.t, (x, y) => y.added - x.added, '최근순'),
  tshare: b => Phone.share(ids(inTopic(b.dataset.t))),
  tsave: b => Phone.download(ids(inTopic(b.dataset.t))),
  backup: () => docs.length ? over(backupForm) : (shut(), toast('백업할 서류가 없어요')),
  dobackup: () => {
    const a = $('#b1').value;
    if (a.length < 8) return wrong('#b1', '8자 이상으로 정해 주세요');
    if (a !== $('#b2').value) { wrong('#b2', '두 암호가 달라요'); return $('#b2').select(); }
    const d = new Date(), p = n => String(n).padStart(2, '0');
    shut(); Phone.backup(a, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  },
  restore: () => { shut(); Phone.restorePick(); },
  dorestore: () => { const w = $('#r1').value; if (w) Phone.restore(w); else wrong('#r1', '암호를 적어 주세요'); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'), was = asked;
  if (e.target.id === 'mveil') return closeMenu();
  if (b && DO[b.dataset.a]) {
    if (!asked && !$('#toast button')) hideToast(); // the last word was about something else
    if (b.closest('#menu') && b.dataset.a !== 'step') closeMenu(); // several steps in a row
    here = null;
    DO[b.dataset.a](b, b.dataset.id && get(b.dataset.id), e);
    never(was);
  } else if (e.target.id === 'veil') dismiss();
});
document.addEventListener('input', e => {
  never(asked);
  // What was wrong is being put right.
  if (e.target.classList.contains('bad')) { e.target.classList.remove('bad'); document.querySelectorAll('.wrong').forEach(p => p.remove()); }
  // Written in by hand, it is no longer only what the phone has read.
  e.target.closest('.vr')?.classList.remove('yes', 'ask');
  if (Desk.d) Desk.mark();
  if (!form || !e.target.closest('#sheet')) return;
  form.dirty = true;
  if (e.target.dataset.g) Object.assign(form.info[e.target.dataset.g], { n: e.target.value, typed: true });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
  if (e.target.id === 'pw') return $('[data-a=openpdf]').click();
  if (e.target.closest('.vr')) {
    const all = [...document.querySelectorAll('.vr input')], n = all[all.indexOf(e.target) + 1];
    return n ? n.focus() : e.target.blur();
  }
  e.preventDefault(); // else the same key presses the button that gets the focus back
  // Several names, or a password and once more: on to the next. Files are put in by the button alone.
  const all = [...document.querySelectorAll('#sheet input')], n = all[all.indexOf(e.target) + 1];
  if (n) return n.focus();
  if (form?.kind === 'new') return e.target.blur();
  const b = document.querySelector('#sheet .btn.w');
  if (b && $('#sheet').contains(e.target)) b.click(); else e.target.blur();
});
// The blue frame shows where the keys are, so a finger does not leave one behind.
document.addEventListener('keydown', e => { if (/^(Tab|Arrow|Enter| )/.test(e.key) && !e.target.closest('input,textarea')) document.documentElement.classList.add('keys'); }, true);
document.addEventListener('pointerdown', () => document.documentElement.classList.remove('keys'), true);
document.addEventListener('scroll', e => {
  if (!e.target.classList?.contains('pages')) return;
  const c = e.target.parentNode.querySelector('.count');
  if (c) c.textContent = `${Math.round(e.target.scrollLeft / e.target.clientWidth) + 1} / ${e.target.children.length}`;
}, true);

/** Called by the app. */
const App = {
  /** The back key. Returns false on the first screen, where it leaves the app. */
  back() {
    if (!$('#lock').hidden) return false;
    if (!$('#menu').hidden) closeMenu();
    else if (form) dismiss();
    else if (Scene.open()) Scene.back();
    else if (!$('#full').hidden) closeFull();
    else if (sel) { sel = null; draw(); }
    else if (cur && !wide()) DO.closedoc();
    else if (topic) DO.home();
    else if (query) { query = ''; draw(); }
    else return false;
    return true;
  },
  on(what, data) {
    if (what === 'hide') { Desk.said = Desk.keep(); closeMenu(); if (about.lock) document.body.style.visibility = 'hidden'; }
    if (what === 'show') {
      document.body.style.visibility = '';
      // Coming back within a minute keeps the screen, and a half-filled form, as it was.
      if (!data) lockScreen(); else if ($('#app').hidden) load();
      if (data && Desk.d) Desk.unstash();
      if (data && Desk.d && Desk.said) toast('적던 것 저장됨');
      Desk.said = Desk.away = false;
    }
    if (what === 'busy') { $('#busy').hidden = !data; if (!data && putting) { putting = false; next(); } }
    if ($('#app').hidden) { if (what === 'say') { saying = saying ? `${saying} ${data}` : data; if ($('#lock').querySelector('[data-a=startover]')) toast(data); } return; }
    if (what === 'say') toast(data);
    if (what === 'taken') load();
    if (what === 'fresh') refresh();
    if (what === 'read') {
      const s = JSON.parse(Phone.state());
      if (s.locked || s.broken) return;
      take(s);
      guess();
      const d = get(data);
      if (d) { valsAgain(d); settle(d); Desk.fresh(d); }
    }
    if (what === 'tidy') {
      const s = JSON.parse(Phone.state());
      if (s.locked || s.broken) return;
      take(s);
      if (form?.kind === 'new' && !Hold.held) form.show(); else if (!form && !Scene.open() && document.activeElement?.id !== 'pw') draw();
    }
    if (what === 'put') {
      const made = JSON.parse(data);
      made.forEach((id, i) => { if (hasty[i]?.n || hasty[i]?.t) late.set(id, hasty[i]); });
      hasty = [];
      refresh();
      setTimeout(() => made.map(get).filter(Boolean).forEach(settle), 0); // it may have been read in the meantime
      const at = new Set(made.map(id => get(id)?.t));
      if (at.size === 1) topic = [...at][0]; else topic = null;
      cur = made.length === 1 ? made[0] : null; query = ''; sel = null;
      go(0, draw);
      toast(`${[...at].map(t => `‘${tp(t).n}’`).join(' ')}에 ${made.length > 1 ? `${made.length}개 ` : ''}넣음`);
    }
    if (what === 'bound') {
      const was = bound;
      cur = data; query = '';
      go(0, refresh);
      toast('묶음', () => { Phone.unbin(JSON.stringify(was)); Phone.bin(JSON.stringify([data])); cur = null; go(0, refresh); });
    }
    if (what === 'goto' && topics.some(t => t.id === data)) { if (form) return; Scene.open() || go(0, () => { topic = data; cur = sel = null; draw(); }); }
    if (what === 'edited') { Desk.put = true; if (Desk.d) Desk.hold(); Desk.home ||= Desk.d?.id; Scene.close(); drawn = ''; go(0, () => { refresh(); Desk.again(); toast('저장됨'); }); }
    if (what === 'joined') {
      const [id, old, n] = JSON.parse(data), swap = (to, page) => { const desk = !!Desk.d; if (desk) { Desk.hold(); Scene.close(); } cur = to; go(0, () => { refresh(); if (desk) Desk.open(get(to), '', Desk.draft, page); }); };
      if (form?.kind === 'new') shut();
      if (late.has(old)) late.set(id, late.get(old));
      Desk.put = true;
      swap(id, JSON.parse(Phone.state()).docs.find(d => d.id === id).pages - n);
      go(0, () => toast(`쪽 ${n}개 더함`, () => { Phone.unbin(JSON.stringify([old])); Phone.bin(JSON.stringify([id])); swap(old); }));
    }
    if (what === 'wrongWord' && $('#pw')) { wrong('#pw', '암호가 맞지 않아요'); $('#pw').select(); }
    if (what === 'pdfOpen') { drawn = ''; go(0, refresh); toast('암호를 풀어 저장함', () => { Phone.revert(data); go(0, refresh); }); }
    if (what === 'restore') restoreForm();
    if (what === 'restoreBad') { restoreForm(); wrong('#r1', data); }
    if (what === 'restored') { shut(); refresh(); toast(data ? `${data}개 가져옴` : '모두 이미 있어요'); }
  },
};
window.App = App;

let was = wide();
addEventListener('resize', () => {
  closeMenu();
  if (Edit.d && Edit.w) Edit.fit();
  if (was !== wide()) { was = wide(); if (!$('#app').hidden) draw(); }
  const a = document.activeElement;
  if (a?.tagName === 'INPUT') a.scrollIntoView({ block: 'nearest' });
});
$('#add').innerHTML = ic('plus') + '넣기';
load();
