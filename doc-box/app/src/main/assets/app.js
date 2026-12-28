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
  tag: '<path d="M4 4h8l8 8-8 8-8-8z"/><path d="M8.500 8.500h.01" stroke-width="3"/>',
  ticks: '<path d="M4 7l2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7"/>',
  sort: '<path d="M7 4v16M3.500 16.500L7 20l3.500-3.500M14 6h6M14 12h5M14 18h3"/>',
  first: '<path d="M5 4h14M12 20V9M7.500 13L12 8.500l4.500 4.500"/>',
  key: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h4M7 14h7M16 10h1"/>',
  finger: '<path d="M6 17c1-2 1-3.500 1-5a5 5 0 0 1 10 0c0 3-.3 5-1 7M12 11.500c0 4-.5 6.500-2 9M4 13c0-6 3.500-9 8-9s8 3 8 8"/>',
};
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const COLORS = ['#f2c230', '#4c9be8', '#ee7fa4', '#4dbb8a', '#9a86e6', '#ef8a4c', '#4fb8c4', '#9aa3ab'];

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
const pic = d => !d.thumb ? 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="210" height="297"><path d="M1 1h148l60 60v235H1z" fill="#fff" stroke="#c9ced3" stroke-width="2"/><path d="M149 1v60h60z" fill="#dfe2e5"/><text x="105" y="180" font-size="44" font-weight="700" font-family="sans-serif" text-anchor="middle" fill="#15171a">${esc(d.f.toUpperCase().slice(0, 5))}</text></svg>`)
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
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>되돌리기</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { hideToast(); undo(); };
  toastTimer = setTimeout(hideToast, undo ? 6000 : 3500);
}
function hideToast() { clearTimeout(toastTimer); $('#toast').hidden = true; }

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
const kind = d => {
  const e = expiry(d);
  return e ? `<small class="${e.soon ? 'soon' : ''}">${e.text}</small>` : `<small>${esc(d.f.toUpperCase())}${d.pages > 1 ? ` ${d.pages}쪽` : ''}</small>`;
};

const row = d => {
  const on = sel && sel.has(d.id);
  return `<div class="row" style="--c:${tp(d.t).c}" ${sel ? '' : `data-hold="doc" data-id="${d.id}"`}>
    <button class="open" data-a="${sel ? 'tick' : 'doc'}" data-id="${d.id}"><span class="t">${img(d)}</span><span class="w"><strong>${esc(d.n)}</strong>${kind(d)}</span></button>
    ${sel ? `<button data-a="tick" data-id="${d.id}" class="ck ${on ? 'on' : ''}" aria-label="${esc(d.n)} 고르기" aria-pressed="${on}">${on ? ic('check') : ''}</button>` : acts(d, 'mini')}</div>`;
};

const SPOTS = [[14, 10, -5], [36, 20, 4], [24, 30, -2]];
const holder = t => {
  const a = inTopic(t.id);
  const inside = a.slice(0, 3).map((d, i) => {
    const [x, y, r] = SPOTS[i], w = d.w > d.h ? 58 : Math.min(40, 56 * d.w / d.h);
    return img(d, `style="width:${w}%;left:${x}%;top:${y}%;transform:rotate(${r}deg)"`);
  }).join('');
  return `<button class="holder" style="--c:${t.c}" data-a="topic" data-t="${t.id}" data-hold="topic" data-id="${t.id}"><span class="film ${a.length ? '' : 'none'}">${inside}<i></i><b>${esc(t.n)}</b></span><span class="n">${a.length ? `${a.length}개` : '비어 있어요'}</span></button>`;
};

const quick = d => `<article class="q" data-hold="doc" data-id="${d.id}"><button class="pic" data-a="doc" data-id="${d.id}" aria-label="${esc(d.n)} 열기">${img(d)}</button><span class="nm">${esc(d.n)}</span>${acts(d, 'acts')}</article>`;

const values = d => d.m.map(([k, v], i) => `<div class="val"><button data-a="text" data-id="${d.id}" data-i="${i}" aria-label="${esc(k || v)} 복사"><span>${k ? `<small>${esc(k)}</small>` : ''}<b>${esc(v)}</b></span>${ic('copy')}</button>${
  forms(v).map((f, j) => `<button class="tag" data-a="text" data-id="${d.id}" data-i="${i}" data-j="${j}" aria-label="${esc(f)}로 복사">${esc(f)}</button>`).join('')}</div>`).join('');

/** All pages side by side. Each can be magnified. */
const pagesOf = d => `<div class="pages">${Array.from({ length: d.pages }, (_, i) => `<div class="z dbl"><img src="/p/${d.id}/${d.k}/${i}" loading="lazy" alt="${i + 1}쪽" draggable="false" style="aspect-ratio:${d.w}/${d.h};--r:${d.w / d.h}"></div>`).join('')}</div>${d.pages > 1 ? `<span class="count">1 / ${d.pages}</span>` : ''}`;

const tile = (a, i, l, d, on = false) => `<button data-a="${a}" data-id="${d.id}" ${on ? 'class="on" aria-pressed="true"' : ''}>${ic(i)}<span>${l}</span></button>`;

const detail = d => `<div class="bar">${wide() ? '' : `<button class="ib" data-a="closedoc" aria-label="뒤로">${ic('back')}</button>`}<h2>${esc(d.n)}</h2><button class="ib" data-a="docmenu" data-id="${d.id}" aria-label="더 보기">${ic('more')}</button></div>
  <button class="big z" data-a="${d.pages ? 'full' : ''}" data-id="${d.id}" style="--c:${tp(d.t).c}" aria-label="${d.pages ? '크게 보기' : '미리 볼 수 없는 파일'}">${img(d, d.pages ? `data-hi="/p/${d.id}/${d.k}/0"` : '')}${d.pages > 1 ? `<span class="count">${d.pages}쪽</span>` : ''}</button>
  ${acts(d, 'do', true)}
  <section class="vals"><div class="vh"><h3>적어 둔 값</h3>${d.m.length ? `<button class="tag" data-a="values" data-id="${d.id}">고치기</button>` : ''}</div>
  ${d.m.length ? values(d) : `<button class="ask" data-a="values" data-id="${d.id}">${ic('key')}<span><b>값 적어 두기</b><small>여권번호나 만료일을 적어 두면 눌러서 바로 복사할 수 있어요.</small></span></button>`}</section>
  ${d.pages ? '' : `<button class="src" data-a="openwith" data-id="${d.id}">${ic('file')}<span>다른 앱으로 열기<small>이 앱에서는 미리 볼 수 없는 파일이에요.</small></span></button>`}
  <div class="tiles">${d.mime.startsWith('image/') || d.pages ? tile('editor', 'crop', '편집', d) : ''}${tile('pin', 'pin', '바로 꺼내기', d, d.pin)}${tile('edit', 'pen', '이름과 주제', d)}${tile('del', 'bin', '지우기', d)}</div>
  <p class="meta">${esc(tp(d.t).n)}, ${esc(d.f.toUpperCase())} ${size(d.size)}${d.o ? ', 편집함' : ''}</p>`;

const tipBox = (name, text, more = '') => tips.includes(name) ? '' : `<div class="hint"><p>${text}</p>${more}<button class="ib" data-a="tip" data-tip="${name}" aria-label="닫기">${ic('x')}</button></div>`;

function list() {
  const q = query.trim().toLowerCase();
  if (q) {
    const a = docs.filter(d => [d.n, tp(d.t).n, d.f, ...d.m.flat()].join(' ').toLowerCase().includes(q));
    return a.length ? a.map(row).join('') : '<p class="empty">찾는 서류가 없어요. 이름이나 주제를 짧게 적어 보세요.</p>';
  }
  const pins = pinned(), fresh = docs.filter(d => d.added > backup).length;
  const top = pins.length ? `<p class="h">바로 꺼내기</p><div class="quick" data-sort="pins">${pins.map(quick).join('')}</div>`
    : docs.length ? tipBox('pin', '자주 쓰는 서류를 꾹 눌러 ‘바로 꺼내기에 두기’를 고르면 여기에 나와요.')
      : '<div class="hint"><p>아래 ‘넣기’로 첫 서류를 담아 보세요. 갤러리나 메신저에서 공유를 눌러 이 앱으로 보내도 돼요.</p></div>';
  return `${top}<p class="h">주제${docs.length && !tips.includes('hold') ? '<small>꾹 누르면 메뉴, 끌면 순서가 바뀌어요</small>' : ''}</p><div class="holders" data-sort="topics">${topics.map(holder).join('')}<button class="holder more" data-a="newtopic"><span class="film none">${ic('plus')}</span><span class="n">주제 더하기</span></button></div>
    ${docs.length && about.secure === false ? tipBox('secure', '이 폰에는 화면 잠금이 없어서 누구나 보관함을 열 수 있어요. 폰 설정에서 잠금을 켜 두세요.') : ''}
    ${docs.length > 2 && fresh > (backup ? 9 : 0) ? tipBox(backup ? 'backup' + backup : 'backup', backup ? `백업한 뒤로 서류가 ${fresh}개 늘었어요.` : '아직 백업이 없어요. 폰을 잃어도 되살릴 수 있게 파일 하나로 담아 두세요.', '<button class="tag" data-a="backup">백업하기</button>') : ''}`;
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
    L.innerHTML = `<div class="bar"><button class="ib" data-a="home" aria-label="뒤로">${ic('back')}</button><h1>${esc(tp(topic).n)}</h1>${sel ? `<button class="tag" data-a="all">${sel.size === a.length ? '모두 풀기' : '모두 고르기'}</button><button class="tag" data-a="sel">취소</button>`
      : `${a.length > 1 ? `<button class="ib" data-a="sel" aria-label="여러 개 고르기">${ic('ticks')}</button>` : ''}<button class="ib" data-a="topicmenu" data-t="${topic}" aria-label="더 보기">${ic('more')}</button>`}</div>`
      + (a.length ? `<div class="rows" data-sort="docs">${a.map(row).join('')}</div>` : '<p class="empty">아직 비어 있어요. 아래 ‘넣기’로 첫 서류를 담아 보세요.</p>');
  } else {
    L.innerHTML = `<div class="bar"><h1>보관함</h1>${about.lock ? `<button class="ib" data-a="lock" aria-label="잠그기">${ic('lock')}</button>` : ''}<button class="ib" data-a="menu" aria-label="더 보기">${ic('more')}</button></div>
      <input id="q" type="search" placeholder="서류 찾기" aria-label="서류 찾기" autocomplete="off"><div id="list">${list()}</div>`;
    const q = $('#q');
    q.value = query;
    q.oninput = () => { query = q.value; $('#list').innerHTML = list(); };
    if (sides && $('.quick')) $('.quick').scrollLeft = sides;
  }
  L.scrollTop = y;
  if (wide()) {
    d = d || (gone ? null : topic ? inTopic(topic)[0] : pinned()[0] || docs[0]);
    const at = R.dataset.id === d?.id ? R.scrollTop : 0;
    R.innerHTML = d ? detail(d) : `<p class="empty">${docs.length && !topic || gone ? '왼쪽에서 서류를 고르면 여기에 크게 보여요.' : '서류를 넣으면 여기에 크게 보여요.'}</p>`;
    R.dataset.id = d?.id || '';
    R.scrollTop = at;
  } else R.innerHTML = '';
  // A screen reader stays where it was, or starts at the name of the new screen.
  const h = L.querySelector('h1,h2');
  if (h) h.tabIndex = -1;
  (focus && $('#app').querySelector(focus) || moved && h || null)?.focus({ preventScroll: true });
  // The small picture shows at once, and the sharp one takes its place when it is ready.
  document.querySelectorAll('img[data-hi]').forEach(i => { const h = new Image(); h.onload = () => { if (i.isConnected) i.src = h.src; }; h.src = i.dataset.hi; });
  $('#add').hidden = !!sel || (!!cur && !wide());
  $('#pick').hidden = !sel;
  if (sel) $('#pick').innerHTML = `<span>${sel.size}개</span>` + [['mshare', 'share', '공유'], ['msave', 'save', '다운로드'], ['mmove', 'tag', '옮기기'], ['mdel', 'bin', '지우기']]
    .map(([a, i, l]) => `<button data-a="${a}" ${sel.size ? '' : 'disabled'}>${ic(i)}<span>${l}</span></button>`).join('');
}

const take = s => { ({ topics, docs, taken } = s); bin = s.bin || []; tips = s.tips || []; backup = s.backup || 0; about = s; warm(); };
function load() {
  const s = JSON.parse(Phone.state());
  if (s.broken) return lockScreen('보관함을 열 수 없어요. 앱을 지우지 마시고, 폰을 다시 켠 뒤 열어 보세요. 그래도 안 열리면 백업 파일로 되살릴 수 있어요.', '<button class="tag" data-a="startover">백업에서 되살리기</button>');
  if (s.locked) return lockScreen();
  $('#lock').hidden = true;
  $('#app').hidden = false;
  take(s);
  if (!drawn && s.at) [topic, cur] = JSON.parse(s.at);
  draw();
  if (taken.length && form?.kind === 'new' && form.items.length !== taken.length) newForm();
  else if (s.restoring && !form) restoreForm();
  else next();
  if (saying) toast(saying);
  saying = '';
}
/** Files that another app sent wait until what is being written here is done. */
const next = () => setTimeout(() => {
  if (form || Scene.open() || $('#app').hidden) return;
  const s = JSON.parse(Phone.state());
  if (!s.locked && !s.broken && s.taken.length) { take(s); newForm(); }
}, 0);
/** Finds the same button again after a screen is drawn anew. */
const keyOf = e => e?.dataset?.a ? `[data-a="${e.dataset.a}"]` + ['id', 't', 'i', 'j'].map(k => e.dataset[k] ? `[data-${k}="${e.dataset[k]}"]` : '').join('') : '';
const refresh = () => { const s = JSON.parse(Phone.state()); if (s.locked || s.broken) return load(); take(s); draw(); };

function lockScreen(text, button = `<button class="btn" data-a="unlock">${ic('finger')}열기</button>`) {
  topics = []; docs = []; taken = []; bin = []; sel = null; query = '';
  $('#app').hidden = true;
  shut(); closeMenu(); closeFull(); hideToast(); Scene.close(); cool(); places.clear();
  $('#left').innerHTML = $('#right').innerHTML = '';
  drawn = '';
  $('#lock').hidden = false;
  $('#lock').innerHTML = `<div class="stack">${COLORS.slice(0, 5).map((c, i) => `<em style="--c:${c};transform:translate(${(i - 2) * 9}px,${(i - 2) * 5}px) rotate(${(i - 2) * 4}deg)"></em>`).join('')}</div><h2>보관함</h2>${text ? `<p>${text}</p>` : ''}${button}`;
}

// The menu that a long press opens

const mi = (a, i, l, more = '') => `<button role="menuitem" data-a="${a}" ${more}>${ic(i)}<span>${l}</span></button>`;
/** The same as carrying it with a finger, for whom that is hard. */
const steps = (what, id) => `<div class="mstep"><span>순서</span>${[['first', '맨 앞'], ['up', '앞으로'], ['down', '뒤로']].map(([w, l]) => `<button role="menuitem" data-a="step" data-w="${w}" data-s="${what}" data-id="${id}">${l}</button>`).join('')}</div>`;
function docMenu(d) {
  const id = `data-id="${d.id}"`, home = !topic && !query;
  return `<div class="mtop">${ACTS.map(([a, l]) => mi(a, a, l, id)).join('')}</div>`
    + d.m.slice(0, 5).map(([k, v], i) => `<button role="menuitem" class="mv" data-a="text" ${id} data-i="${i}">${ic('copy')}<span>${esc(k || '값')}<small>${esc(v)}</small></span></button>`).join('')
    + mi('values', 'key', d.m.length ? '값 고치기' : '값 적어 두기', id)
    + (d.pages ? mi('editor', 'crop', '돌리기, 자르기', id) : '')
    + (d.o ? mi('revert', 'undo', '원본으로 되돌리기', id) : '')
    + mi('edit', 'pen', '이름과 주제 고치기', id)
    + mi('pin', 'pin', d.pin ? '바로 꺼내기에서 빼기' : '바로 꺼내기에 두기', id)
    + (home && d.pin || topic === d.t ? steps(topic ? 'docs' : 'pins', d.id) : '')
    + (d.pages && d.mime.startsWith('image/') ? '' : mi('openwith', 'file', '다른 앱으로 열기', id))
    + mi('del', 'bin', '지우기', id);
}
function topicMenu(t) {
  const n = inTopic(t.id).length, id = `data-t="${t.id}"`;
  return mi('addto', 'plus', '여기에 넣기', id) + mi('topicedit', 'pen', '이름과 색 고치기', id)
    + (n > 1 ? mi('byname', 'sort', '이름순으로 놓기', id) + mi('bynew', 'sort', '최근에 넣은 순으로 놓기', id) : '')
    + (n ? mi('tshare', 'share', '모두 공유', id) + mi('tsave', 'save', '모두 다운로드', id) : '')
    + (topic ? '' : steps('topics', t.id))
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
  $('#app').inert = true;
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
  $('#app').inert = false;
  if (back0) $('#app').querySelector(back0)?.focus({ preventScroll: true });
  document.querySelectorAll('.held').forEach(x => x.classList.remove('held'));
}
Hold.menu = el => {
  if (!tips.includes('hold')) { Phone.tip('hold'); tips.push('hold'); }
  if (el.dataset.hold === 'topic') openMenu(topicMenu(tp(el.dataset.id)), el); else openMenu(docMenu(get(el.dataset.id)), el);
};
Hold.sorted = (what, order) => {
  if (what === 'topics') Phone.topics(JSON.stringify(order.map(tp)));
  else if (what === 'pins') Phone.orderPins(JSON.stringify(order));
  else Phone.order(JSON.stringify(order));
  refresh();
};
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
  if ((form.kind === 'new' || form.dirty) && !form.sure) {
    const f = form;
    f.sure = true;
    setTimeout(() => { f.sure = false; }, 3500);
    toast(f.kind === 'new' ? '넣지 않으려면 한 번 더 누르세요.' : '적던 것을 버리려면 한 번 더 누르세요.');
    return;
  }
  if (form.kind === 'new') { Phone.drop(ids(form.items)); refresh(); }
  if (form.kind === 'restore') Phone.restoreStop();
  shut();
}

const item = (a, i, t, s = '') => `<button class="src" data-a="${a}">${ic(i)}<span>${t}${s ? `<small>${s}</small>` : ''}</span></button>`;
const chips = (on, label = '주제', all = topics) => `<label id="tl">${label}</label><div class="chips" role="group" aria-labelledby="tl">${all.map(t => `<button style="--c:${t.c}" data-a="ftopic" data-t="${t.id}" aria-pressed="${t.id === on}">${esc(t.n)}</button>`).join('')}</div>`;

const addSheet = () => sheet(`<h2>어디에서 가져올까요?</h2><p class="s">원본은 그 자리에 그대로 남아 있어요.</p>`
  + item('cam', 'cam', '사진 찍기') + item('photos', 'img', '갤러리에서 고르기') + item('files', 'file', '파일에서 고르기', 'PDF 같은 서류'));

const day = ms => { const d = new Date(ms); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
const menuSheet = () => sheet('<h2>더 보기</h2>'
  + item('backup', 'save', '백업 파일 만들기', backup ? `마지막 백업 ${day(backup)}` : '아직 백업한 적이 없어요')
  + item('restore', 'up', '백업에서 가져오기', '지금 있는 서류는 그대로 두고 더해요')
  + item('bins', 'bin', '휴지통', bin.length ? `${bin.length}개, 지운 지 30일이 지나면 사라져요` : '비어 있어요')
  + item('settings', 'lock', '잠금과 화면', about.lock ? '열 때 지문을 물어요' : '지문을 묻지 않고 바로 열려요')
  + `<p class="warn">서류와 값은 이 폰 안에만 암호화해 둬요. 이 앱은 인터넷을 쓰지 않아요. 앱을 지우면 서류도 함께 지워지니 그 전에 꼭 백업하세요.</p><p class="warn">보관함 ${esc(about.version || '')}</p>`);
const AWAYS = [[0, '바로'], [60000, '1분 뒤'], [300000, '5분 뒤']];
const settingsSheet = () => sheet(`<h2>잠금과 화면</h2><label>보관함을 열 때</label><div class="tags">${[[false, '바로 열기'], [true, '지문 묻기']].map(([v, l]) => `<button class="tag" data-a="locks" data-v="${v}" aria-pressed="${about.lock === v}">${l}</button>`).join('')}</div>
  ${about.lock ? `<label>앱을 벗어나면</label><div class="tags">${AWAYS.map(([m, l]) => `<button class="tag" data-a="away" data-m="${m}" aria-pressed="${about.away === m}">${l} 잠그기</button>`).join('')}</div>` : ''}
  <label>화면 캡처</label><div class="tags">${[[false, '허용'], [true, '막기']].map(([v, l]) => `<button class="tag" data-a="shots" data-v="${v}" aria-pressed="${about.noShots === v}">${l}</button>`).join('')}</div><p class="warn">막아 두면 이 앱의 화면은 캡처나 화면 녹화에 나오지 않아요.</p>`);

const binSheet = () => sheet(`<h2>휴지통</h2><p class="s">${bin.length ? '지운 지 30일이 지나면 저절로 사라져요.' : '비어 있어요.'}</p>`
  + bin.map(d => `<div class="row" style="--c:${tp(d.t).c}"><span class="t">${img(d)}</span><span class="w"><strong>${esc(d.n)}</strong><small>${Math.max(1, 30 - Math.floor((Date.now() - d.binned) / 864e5))}일 남음</small></span><button class="tag" data-a="unbin" data-b="${d.id}">되살리기</button></div>`).join('')
  + (bin.length ? '<button class="btn w quiet" data-a="purge">모두 완전히 지우기</button>' : ''));

const PHOTO = /^(\d{6,}.*|IMG.*|PXL.*|Screenshot.*|image.*|사진|KakaoTalk.*|temp.*|[0-9a-f-]{16,})$/i;
/** What was written about new files before one of them went to the editor. */
let kept = null;
function newForm() {
  const one = taken.length === 1, was = form?.kind === 'new' ? { name: $('#fn')?.value, t: form.t } : kept;
  kept = null;
  const name = was?.name || (one && !PHOTO.test(taken[0].n) ? taken[0].n : '');
  form = { kind: 'new', items: taken, t: was?.t || topic || topics[0].id };
  sheet(`<h2>${one ? '서류 넣기' : `서류 ${taken.length}개 넣기`}</h2><p class="s">${one ? '' : '이름은 넣은 뒤에 하나씩 고칠 수 있어요.'}</p>
    <div class="shots">${taken.map(d => `<button ${d.pages ? `data-a="neweditor" data-b="${d.id}" aria-label="${esc(d.n)} 편집"` : ''}>${img(d)}${d.pages ? `<span>${ic('crop')}편집</span>` : ''}</button>`).join('')}</div>
    ${one ? `<label for="fn">이름</label><input id="fn" maxlength="80" autocomplete="off" value="${esc(name)}" placeholder="예: 여권 사진">` : ''}
    ${chips(form.t)}<button class="btn w" data-a="put">넣기</button>`, form);
}

function editForm(d) {
  sheet(`<h2>이름과 주제</h2><label for="fn">이름</label><input id="fn" maxlength="80" autocomplete="off" value="${esc(d.n)}">${chips(d.t)}
    <button class="btn w" data-a="put">저장</button>`, { kind: 'edit', id: d.id, t: d.t });
}

function topicForm(t) {
  const c = t?.c || COLORS.find(x => !topics.some(y => y.c === x)) || COLORS[0];
  sheet(`<h2>${t ? '이름과 색' : '주제 더하기'}</h2><label for="tn">이름</label><input id="tn" maxlength="20" autocomplete="off" value="${esc(t?.n || '')}" placeholder="예: 여행">
    <label>색</label><div class="sws">${COLORS.map((x, i) => `<button class="sw" style="--c:${x}" data-a="color" data-c="${x}" aria-label="색 ${i + 1}" aria-pressed="${x === c}"></button>`).join('')}</div>
    <button class="btn w" data-a="tput">저장</button>`, { kind: 'topic', id: t?.id || '', c });
  if (!t) $('#tn').focus();
}

function topicGone(t) {
  const n = inTopic(t.id).length, rest = topics.filter(x => x.id !== t.id);
  if (!n) return dropTopic(t);
  sheet(`<h2>‘${esc(t.n)}’ 지우기</h2><p class="s">안에 든 서류 ${n}개는 지우지 않고 다른 주제로 옮겨요.</p>${chips(rest[0].id, '옮길 주제', rest)}<button class="btn w" data-a="topicgo">옮기고 지우기</button>`, { kind: 'gone', id: t.id, t: rest[0].id });
}
function dropTopic(t, to) {
  const was = topics, moved = inTopic(t.id);
  if (to) Phone.move(ids(moved), to);
  Phone.topics(JSON.stringify(topics.filter(x => x.id !== t.id)));
  if (topic === t.id) topic = null;
  shut(); go(0, refresh);
  toast(`‘${t.n}’ 주제를 지웠어요.`, () => { Phone.topics(JSON.stringify(was)); if (to) Phone.move(ids(moved), t.id); go(0, refresh); });
}

const backupForm = () => sheet(`<h2>백업 파일 만들기</h2><p class="s">폰을 바꾸거나 잃어버렸을 때 이 파일로 되살려요. 드라이브나 PC처럼 폰 밖에 두세요.</p>
  <label for="b1">백업 비밀번호</label><input id="b1" type="password" autocomplete="new-password" placeholder="8자 이상">
  <label for="b2">한 번 더</label><input id="b2" type="password" autocomplete="new-password">
  <p class="warn" id="bw">비밀번호를 잊으면 아무도 이 파일을 열 수 없어요.</p><button class="btn w" data-a="dobackup">저장할 곳 고르기</button>`, { kind: 'backup' });

const restoreForm = bad => sheet(`<h2>백업에서 가져오기</h2><p class="s">백업을 만들 때 정한 비밀번호를 적어 주세요.</p>
  <label for="r1">백업 비밀번호</label><input id="r1" type="password" autocomplete="off"><p class="warn">${esc(bad || '')}</p><button class="btn w" data-a="dorestore">가져오기</button>`, { kind: 'restore' });

// A document on the whole screen, with its values at hand

function openFull(d) {
  const f = $('#full');
  f.innerHTML = `${pagesOf(d)}<button class="ib" data-a="unfull" aria-label="닫기">${ic('x')}</button>${d.m.length ? `<div class="strip">${values(d)}</div>` : ''}`;
  f.hidden = false;
}
function closeFull() { $('#full').hidden = true; $('#full').innerHTML = ''; }

// What a tap does

function flash(b) {
  const s = b.querySelector('svg');
  b.classList.add('ok');
  Phone.buzz('done');
  if (s) s.innerHTML = P.check;
  setTimeout(() => { b.classList.remove('ok'); if (s) s.innerHTML = P.copy; }, 1400);
}
const chosen = () => docs.filter(d => sel.has(d.id));
function throwAway(a) {
  Phone.bin(ids(a));
  if (wide()) gone = !cur || a.some(d => d.id === cur);
  if (a.some(d => d.id === cur)) cur = null;
  sel = null; closeFull();
  go(-1, refresh);
  toast(a.length === 1 ? `‘${a[0].n}’ 지웠어요.` : `${a.length}개를 지웠어요.`, () => { Phone.unbin(ids(a)); gone = false; go(0, refresh); });
}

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
    if (k === 'page' && d.pages > 1) toast('첫 쪽을 그림으로 복사했어요. 전체는 공유나 다운로드로 꺼내세요.');
    else if (k === 'page') toast('그림으로 복사했어요. PDF 그대로는 공유나 다운로드로 꺼내세요.');
    else if (k === 'file') toast('이 파일은 붙여넣기가 안 되는 앱이 많아요. 안 되면 공유를 써 보세요.');
    else if (menu) toast('복사했어요.');
  },
  save: (b, d) => Phone.download(ids([d])),
  text: (b, d) => {
    const [k, v] = d.m[+b.dataset.i];
    Phone.copyText('j' in b.dataset ? forms(v)[+b.dataset.j] : v);
    if (b.closest('#menu')) toast(`${k || '값'} 복사했어요.`); else flash(b);
  },
  values: (b, d) => { closeFull(); Values.open(d); },
  vclose: () => Values.leave(), vsave: () => Values.save(),
  vadd: b => { Values.row(b.dataset.k, '', true); Values.presets(); },
  vdel: b => { b.closest('.vr').remove(); Values.presets(); },
  editor: (b, d) => Edit.open(d),
  neweditor: b => { const d = taken.find(x => x.id === b.dataset.b); kept = { name: $('#fn')?.value, t: form.t }; shut(); Edit.open(d); },
  eclose: () => Edit.leave(), eundo: () => Edit.undo(), esave: () => Edit.save(), eapply: () => Edit.apply(),
  etool: b => { const t = b.dataset.t, same = Edit.tool === t; Edit.settle(); if (t === 'turn') Edit.add(['turn']); else if (!same) Edit.pick(t); },
  eratio: b => Edit.shape(+b.dataset.r),
  etint: b => { const p = Edit.now(); if (p.c === b.dataset.c) return; Edit.done.push({ page: Edit.page, c: p.c }); p.c = b.dataset.c; Edit.show(); },
  eprev: () => { if (Edit.page) Edit.turnTo(Edit.page - 1); },
  enext: () => { if (Edit.page < Edit.d.pages - 1) Edit.turnTo(Edit.page + 1); },
  erevert: () => DO.revert(null, Edit.d),
  revert: (b, d) => sheet(`<h2>원본으로 되돌릴까요?</h2><p class="s">지금까지 고친 것은 사라져요.</p><button class="btn w" data-a="revertgo" data-b="${d.id}">되돌리기</button>`),
  revertgo: b => { shut(); Phone.revert(b.dataset.b); if (Scene.open()) { Phone.editStop(); Scene.close(); } go(0, refresh); toast('원본으로 되돌렸어요.'); },
  sel: () => { sel = sel ? null : new Set(); draw(); },
  all: () => { const a = inTopic(topic); sel = sel.size === a.length ? new Set() : new Set(a.map(d => d.id)); draw(); },
  tick: (b, d) => { sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id); draw(); },
  mshare: () => { Phone.share(ids(chosen())); sel = null; draw(); },
  msave: () => { Phone.download(ids(chosen())); sel = null; draw(); },
  mdel: () => throwAway(chosen()),
  mmove: () => { const rest = topics.filter(t => t.id !== topic); if (rest.length) sheet(`<h2>${sel.size}개 옮기기</h2>${chips(rest[0].id, '옮길 주제', rest)}<button class="btn w" data-a="mgo">옮기기</button>`, { kind: 'move', t: rest[0].id }); else toast('옮길 다른 주제가 없어요.'); },
  mgo: () => { const a = chosen(), from = topic, to = form.t; Phone.move(ids(a), to); sel = null; shut(); go(0, refresh); toast(`‘${tp(to).n}’ 주제로 옮겼어요.`, () => { Phone.move(ids(a), from); go(0, refresh); }); },
  pin: (b, d) => { const on = !d.pin; Phone.pin(d.id, on); refresh(); toast(on ? '첫 화면 맨 위에 두었어요.' : '바로 꺼내기에서 뺐어요.'); },
  step: b => {
    const { s, w, id } = b.dataset, a = (s === 'topics' ? topics : s === 'pins' ? pinned() : inTopic(topic)).map(x => x.id), i = a.indexOf(id);
    const to = w === 'first' ? 0 : range(i + (w === 'up' ? -1 : 1), 0, a.length - 1);
    if (to !== i) { a.splice(to, 0, a.splice(i, 1)[0]); go(0, () => Hold.sorted(s, a)); }
  },
  openwith: (b, d) => Phone.openWith(d.id),
  startover: () => sheet('<h2>새 보관함에 되살릴까요?</h2><p class="s">열리지 않는 보관함은 지우지 않고 옆에 옮겨 둬요. 백업 파일과 그 비밀번호가 있어야 해요.</p><button class="btn w" data-a="startgo">되살리기</button>'),
  startgo: () => { shut(); Phone.startOver(); },
  settings: () => settingsSheet(),
  away: b => { Phone.set('away', b.dataset.m); refresh(); settingsSheet(); },
  locks: b => { if (b.dataset.v === 'true' && !about.secure) return toast('폰 설정에서 화면 잠금을 먼저 켜 주세요.'); Phone.set('lock', b.dataset.v); refresh(); settingsSheet(); },
  shots: b => { Phone.set('noShots', b.dataset.v); refresh(); settingsSheet(); },
  del: (b, d) => throwAway([d]),
  edit: (b, d) => editForm(d),
  add: addSheet, menu: menuSheet, bins: binSheet,
  addto: b => { topic = b.dataset.t; cur = null; draw(); addSheet(); },
  unbin: b => { Phone.unbin(JSON.stringify([b.dataset.b])); refresh(); binSheet(); toast('되살렸어요.'); },
  purge: () => sheet(`<h2>${bin.length}개를 완전히 지울까요?</h2><p class="s">다시 되살릴 수 없어요.</p><button class="btn w" data-a="purgego">완전히 지우기</button><button class="btn w quiet" data-a="bins">그만두기</button>`),
  purgego: () => { Phone.drop(ids(bin)); refresh(); shut(); toast('휴지통을 비웠어요.'); },
  cam: () => { shut(); Phone.pick('camera'); },
  photos: () => { shut(); Phone.pick('photos'); },
  files: () => { shut(); Phone.pick('files'); },
  ftopic: b => { form.dirty = true; form.t = b.dataset.t; document.querySelectorAll('.chips button').forEach(c => c.setAttribute('aria-pressed', c === b)); },
  put: () => {
    const f = form, name = $('#fn') && $('#fn').value.trim();
    if ($('#fn') && !name) { $('#fn').focus(); return toast('이름을 적어 주세요.'); }
    if (f.kind === 'edit') Phone.edit(f.id, name, f.t, JSON.stringify(get(f.id).m));
    else {
      Phone.commit(JSON.stringify(f.items.map(d => ({ id: d.id, n: name || d.n }))), f.t);
      topic = f.t; cur = f.items.length === 1 && wide() ? f.items[0].id : null; query = '';
    }
    shut(); go(0, refresh);
    toast(f.kind === 'edit' ? '저장했어요.' : `‘${tp(f.t).n}’에 넣었어요.`);
  },
  newtopic: () => topicForm(),
  topicedit: b => topicForm(tp(b.dataset.t)),
  color: b => { form.dirty = true; form.c = b.dataset.c; document.querySelectorAll('.sw').forEach(c => c.setAttribute('aria-pressed', c === b)); },
  tput: () => {
    const n = $('#tn').value.trim(), { id, c } = form;
    if (!n) { $('#tn').focus(); return toast('이름을 적어 주세요.'); }
    if (topics.some(t => t.n === n && t.id !== id)) return toast('같은 이름의 주제가 있어요.');
    Phone.topics(JSON.stringify(id ? topics.map(t => t.id === id ? { id, n, c } : t) : [...topics, { id, n, c }]));
    shut(); go(0, refresh); toast('저장했어요.');
  },
  topicdel: b => topicGone(tp(b.dataset.t)),
  topicgo: () => dropTopic(tp(form.id), form.t),
  byname: b => arrange(b.dataset.t, (x, y) => x.n.localeCompare(y.n, 'ko', { numeric: true }), '이름순으로 놓았어요.'),
  bynew: b => arrange(b.dataset.t, (x, y) => y.added - x.added, '최근에 넣은 순으로 놓았어요.'),
  tshare: b => Phone.share(ids(inTopic(b.dataset.t))),
  tsave: b => Phone.download(ids(inTopic(b.dataset.t))),
  backup: () => docs.length ? backupForm() : (shut(), toast('아직 백업할 서류가 없어요.')),
  dobackup: () => {
    const a = $('#b1').value, w = $('#bw');
    if (a.length < 8) { w.textContent = '비밀번호를 8자 이상으로 정해 주세요.'; return; }
    if (a !== $('#b2').value) { w.textContent = '두 비밀번호가 서로 달라요.'; return; }
    const d = new Date(), p = n => String(n).padStart(2, '0');
    shut(); Phone.backup(a, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  },
  restore: () => { shut(); Phone.restorePick(); },
  dorestore: () => { const w = $('#r1').value; if (w) Phone.restore(w); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (e.target.id === 'mveil') return closeMenu();
  if (b && DO[b.dataset.a]) {
    if (b.closest('#menu') && b.dataset.a !== 'step') closeMenu(); // several steps in a row
    DO[b.dataset.a](b, b.dataset.id && get(b.dataset.id), e);
  } else if (e.target.id === 'veil') dismiss();
});
document.addEventListener('input', e => { if (form && e.target.closest('#sheet')) form.dirty = true; });
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
  if (e.target.closest('.vr')) {
    const all = [...document.querySelectorAll('.vr input')], n = all[all.indexOf(e.target) + 1];
    return n ? n.focus() : e.target.blur();
  }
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
    if (what === 'hide') { Values.keep(); closeMenu(); if (about.lock) document.body.style.visibility = 'hidden'; }
    if (what === 'show') {
      document.body.style.visibility = '';
      // Coming back within a minute keeps the screen, and a half-filled form, as it was.
      if (!data) lockScreen(); else if ($('#app').hidden) load();
      if (data && Values.d && Values.kept) toast('적던 값을 저장해 두었어요.');
      Values.kept = false;
    }
    if (what === 'busy') $('#busy').hidden = !data;
    if ($('#app').hidden) { if (what === 'say') { saying = saying ? `${saying} ${data}` : data; if ($('#lock').querySelector('[data-a=startover]')) toast(data); } return; }
    if (what === 'say') toast(data);
    if (what === 'taken') load();
    if (what === 'fresh') refresh();
    if (what === 'edited') { Scene.close(); go(0, refresh); toast('저장했어요. 원본은 남겨 두었어요.'); }
    if (what === 'restore') restoreForm();
    if (what === 'restoreBad') restoreForm(data);
    if (what === 'restored') { shut(); refresh(); toast(data ? `서류 ${data}개를 가져왔어요.` : '모두 이미 들어 있는 서류예요.'); }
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
