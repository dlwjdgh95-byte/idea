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
  finger: '<path d="M6 17c1-2 1-3.500 1-5a5 5 0 0 1 10 0c0 3-.3 5-1 7M12 11.500c0 4-.5 6.500-2 9M4 13c0-6 3.500-9 8-9s8 3 8 8"/>',
};
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const COLORS = ['#f2c230', '#4c9be8', '#ee7fa4', '#4dbb8a', '#9a86e6', '#ef8a4c', '#4fb8c4', '#9aa3ab'];

let topics = [], docs = [], taken = [];
let topic = null, cur = null, query = '', sel = null;
let form = null, away = true, toastTimer, undoing = false;

const get = id => docs.find(d => d.id === id);
const tp = id => topics.find(t => t.id === id) || topics[0];
const pic = d => d.thumb ? `/t/${d.id}` : 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="210" height="297"><path d="M1 1h148l60 60v235H1z" fill="#fff" stroke="#c9ced3" stroke-width="2"/><path d="M149 1v60h60z" fill="#dfe2e5"/><text x="105" y="180" font-size="44" font-weight="700" font-family="sans-serif" text-anchor="middle" fill="#15171a">${esc(d.f.toUpperCase().slice(0, 5))}</text></svg>`);

function toast(text, undo) {
  clearTimeout(toastTimer);
  if (undoing) { Native.empty(); undoing = false; }
  const t = $('#toast');
  t.hidden = false;
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>되돌리기</button>' : ''}`;
  if (undo) {
    undoing = true;
    t.querySelector('button').onclick = () => { undoing = false; t.hidden = true; undo(); };
  }
  toastTimer = setTimeout(hideToast, undo ? 6000 : 3500);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('#toast').hidden = true;
  if (undoing) { Native.empty(); undoing = false; }
}

// Pieces

const ACTS = [['share', '공유'], ['copy', '복사'], ['save', '다운로드']];
const acts = (d, cls, words) => `<div class="${cls}">${ACTS.map(([a, l]) =>
  `<button ${cls === 'mini' ? 'class="ib"' : ''} data-a="${a}" data-id="${d.id}" aria-label="${esc(d.n)} ${l}">${ic(a)}${words ? `<span>${l}</span>` : ''}</button>`).join('')}</div>`;

const kind = d => d.f.toUpperCase() + (d.pages > 1 ? ` ${d.pages}쪽` : '');

const row = d => {
  const on = sel && sel.has(d.id);
  return `<div class="row" style="--c:${tp(d.t).c}">
    <button class="open" data-a="${sel ? 'tick' : 'doc'}" data-id="${d.id}"><span class="t"><img src="${pic(d)}" alt=""></span><span><strong>${esc(d.n)}</strong><small>${esc(kind(d))}</small></span></button>
    ${sel ? `<button data-a="tick" data-id="${d.id}" class="ck ${on ? 'on' : ''}" aria-label="${esc(d.n)} 고르기" aria-pressed="${on}">${on ? ic('check') : ''}</button>` : acts(d, 'mini')}</div>`;
};

const SPOTS = [[14, 8, -5], [34, 20, 4], [22, 30, -2]];
const holder = t => {
  const a = docs.filter(d => d.t === t.id);
  const inside = a.slice(0, 3).map((d, i) => {
    const [x, y, r] = SPOTS[i], w = d.w > d.h ? 62 : Math.min(46, 62 * d.w / d.h);
    return `<img src="${pic(d)}" alt="" style="width:${w}%;left:${x}%;top:${y}%;transform:rotate(${r}deg)">`;
  }).join('');
  const note = a.length ? `${a.length}개, ${esc(a[0].n)}${a.length > 1 ? ' 등' : ''}` : '비어 있어요';
  return `<button class="holder" style="--c:${t.c}" data-a="topic" data-t="${t.id}"><span class="film ${a.length ? '' : 'none'}">${inside}<i></i><b>${esc(t.n)}</b></span><span class="n">${note}</span></button>`;
};

const quick = d => `<article class="q"><button class="pic" data-a="doc" data-id="${d.id}" aria-label="${esc(d.n)} 열기"><img src="${pic(d)}" alt="" style="max-height:122px"></button><span class="nm">${esc(d.n)}</span>${acts(d, 'acts')}</article>`;

const detail = d => `<div class="bar">${wide() ? '' : `<button class="ib" data-a="closedoc" aria-label="뒤로">${ic('back')}</button>`}<h2 style="font-size:24px">${esc(d.n)}</h2></div>
  <button class="big" data-a="${d.pages ? 'full' : ''}" data-id="${d.id}" style="--c:${tp(d.t).c}" aria-label="${d.pages ? '크게 보기' : '미리 볼 수 없는 파일'}"><img src="${pic(d)}" alt=""></button>
  ${acts(d, 'do', true)}
  ${d.m.length ? `<p class="h">같이 적어 둔 것</p><div class="memo">${d.m.map(([k, v], i) => `<div><span>${esc(k)}</span><span>${esc(v)}</span><button class="ib" data-a="text" data-id="${d.id}" data-i="${i}" aria-label="${esc(k || v)} 복사">${ic('copy')}</button></div>`).join('')}</div>` : ''}
  <div class="foot"><button class="link" data-a="pin" data-id="${d.id}">${d.pin ? '바로 꺼내기에서 빼기' : '바로 꺼내기에 두기'}</button><button class="link" data-a="edit" data-id="${d.id}">고치기</button><button class="link" data-a="del" data-id="${d.id}">지우기</button></div>`;

function list() {
  const q = query.trim().toLowerCase();
  if (q) {
    const a = docs.filter(d => [d.n, tp(d.t).n, d.f, ...d.m.flat()].join(' ').toLowerCase().includes(q));
    return a.length ? a.map(row).join('') : '<p class="empty">찾는 서류가 없어요. 이름이나 주제를 짧게 적어 보세요.</p>';
  }
  const pins = docs.filter(d => d.pin);
  const top = pins.length ? `<p class="h">바로 꺼내기</p><div class="quick">${pins.map(quick).join('')}</div>`
    : docs.length ? '<p class="hint">자주 쓰는 서류를 열어 ‘바로 꺼내기에 두기’를 누르면 여기에 나와요.</p>'
      : '<p class="hint">아래 ‘넣기’로 첫 서류를 담아 보세요. 갤러리나 메신저에서 공유를 눌러 이 앱으로 보내도 돼요.</p>';
  return `${top}<p class="h">주제별</p><div class="holders">${topics.map(holder).join('')}</div>`;
}

// Screens

let drawn = '';
function draw() {
  const L = $('#left'), R = $('#right');
  let d = cur && get(cur);
  if (!d) cur = null;
  if (topic && !topics.some(t => t.id === topic)) topic = null;
  const now = d && !wide() ? 'doc' + cur : topic || 'home';
  const y = now === drawn ? L.scrollTop : 0;
  drawn = now;
  if (d && !wide()) L.innerHTML = detail(d);
  else if (topic) {
    const a = docs.filter(x => x.t === topic);
    L.innerHTML = `<div class="bar"><button class="ib" data-a="home" aria-label="뒤로">${ic('back')}</button><h1>${esc(tp(topic).n)}</h1>${a.length ? `<button class="link" data-a="sel">${sel ? '취소' : '여러 개 고르기'}</button>` : ''}</div>`
      + (a.length ? a.map(row).join('') : '<p class="empty">아직 비어 있어요. 아래 ‘넣기’로 첫 서류를 담아 보세요.</p>');
  } else {
    L.innerHTML = `<div class="bar"><h1>보관함</h1><button class="ib" data-a="lock" aria-label="잠그기">${ic('lock')}</button><button class="ib" data-a="menu" aria-label="더 보기">${ic('more')}</button></div>
      <input id="q" type="search" placeholder="서류 찾기" aria-label="서류 찾기" autocomplete="off"><div id="list">${list()}</div>`;
    const q = $('#q');
    q.value = query;
    q.oninput = () => { query = q.value; $('#list').innerHTML = list(); };
  }
  L.scrollTop = y;
  if (wide()) {
    d = d || docs.find(x => x.pin) || docs[0];
    R.innerHTML = d ? detail(d) : '<p class="empty">서류를 넣으면 여기에 크게 보여요.</p>';
  }
  $('#add').hidden = !!sel || (!!cur && !wide());
  $('#pick').hidden = !sel;
  if (sel) $('#pick').innerHTML = `<span>${sel.size}개 골랐어요</span><button class="btn" data-a="mshare" ${sel.size ? '' : 'disabled'}>공유</button><button class="btn" data-a="msave" ${sel.size ? '' : 'disabled'}>다운로드</button>`;
}

function load() {
  const s = JSON.parse(Native.state());
  if (s.broken) return lockScreen('보관함을 열 수 없어요. 앱을 지우지 마시고, 폰을 다시 켠 뒤 열어 보세요.', false);
  if (s.locked) return lockScreen();
  ({ topics, docs, taken } = s);
  $('#lock').hidden = true;
  $('#app').hidden = false;
  draw();
  if (taken.length && !(form && form.kind === 'new' && form.items.length === taken.length)) newForm();
  else if (s.restoring && !form) restoreForm();
}
const refresh = () => { ({ topics, docs, taken } = JSON.parse(Native.state())); draw(); };

function lockScreen(text, button = true) {
  topics = []; docs = []; taken = []; sel = null; query = '';
  shut(); closeFull();
  $('#left').innerHTML = $('#right').innerHTML = '';
  drawn = '';
  $('#app').hidden = true;
  $('#lock').hidden = false;
  $('#lock').innerHTML = `<div class="stack">${COLORS.slice(0, 5).map((c, i) => `<em style="--c:${c};transform:translate(${(i - 2) * 9}px,${(i - 2) * 5}px) rotate(${(i - 2) * 4}deg)"></em>`).join('')}</div><h2>보관함</h2>${text ? `<p>${text}</p>` : ''}${button ? `<button class="btn" data-a="unlock">${ic('finger')}열기</button>` : ''}`;
}

// Sheets

function sheet(html, f) { hideToast(); form = f || { kind: 'menu' }; $('#sheet').innerHTML = html; $('#sheet').scrollTop = 0; $('#veil').hidden = false; }
function shut() { form = null; $('#veil').hidden = true; $('#sheet').innerHTML = ''; }

/** Closing by the back key or a tap outside. Files just read are thrown away only after a second thought. */
function dismiss() {
  if (!form) return;
  if (form.kind === 'new' && !form.sure) {
    const f = form;
    f.sure = true;
    setTimeout(() => { f.sure = false; }, 3500);
    toast('넣지 않으려면 한 번 더 누르세요.');
    return;
  }
  if (form.kind === 'new') { Native.drop(JSON.stringify(form.items.map(d => d.id))); refresh(); }
  if (form.kind === 'restore') Native.restoreStop();
  shut();
}

const item = (a, i, t, s = '') => `<button class="src" data-a="${a}">${ic(i)}<span>${t}${s ? `<small>${s}</small>` : ''}</span></button>`;
const chips = on => `<label id="tl">주제</label><div class="chips" role="group" aria-labelledby="tl">${topics.map(t => `<button style="--c:${t.c}" data-a="ftopic" data-t="${t.id}" aria-pressed="${t.id === on}">${esc(t.n)}</button>`).join('')}</div>`;

const addSheet = () => sheet(`<h2>어디에서 가져올까요?</h2><p class="s">원본은 그 자리에 그대로 남아 있어요.</p>`
  + item('cam', 'cam', '사진 찍기') + item('photos', 'img', '갤러리에서 고르기') + item('files', 'file', '파일에서 고르기', 'PDF 같은 서류'));

const menuSheet = () => sheet('<h2>더 보기</h2>'
  + item('topics', 'topic', '주제 고치기', '이름, 색, 추가, 지우기')
  + item('backup', 'save', '백업 파일 만들기', '비밀번호로 잠근 파일 하나에 모두 담아요')
  + item('restore', 'up', '백업에서 가져오기', '지금 있는 서류는 그대로 두고 더해요'));

function newForm() {
  const one = taken.length === 1;
  const photo = /^(\d{6,}.*|IMG.*|PXL.*|Screenshot.*|image.*|사진|KakaoTalk.*|temp.*|[0-9a-f-]{16,})$/i;
  form = { kind: 'new', items: taken, t: topic || topics[0].id };
  sheet(`<h2>${one ? '서류 넣기' : `서류 ${taken.length}개 넣기`}</h2><p class="s">${one ? '' : '이름은 넣은 뒤에 하나씩 고칠 수 있어요.'}</p>
    <div class="shots">${taken.map(d => `<img src="${pic(d)}" alt="${esc(d.n)}">`).join('')}</div>
    ${one ? `<label for="fn">이름</label><input id="fn" maxlength="80" autocomplete="off" value="${photo.test(taken[0].n) ? '' : esc(taken[0].n)}" placeholder="예: 여권 사진">` : ''}
    ${chips(form.t)}<button class="btn w" data-a="put">넣기</button>`, form);
}

function editForm(d) {
  form = { kind: 'edit', id: d.id, t: d.t };
  sheet(`<h2>고치기</h2><label for="fn">이름</label><input id="fn" maxlength="80" autocomplete="off" value="${esc(d.n)}">${chips(d.t)}
    <label for="fm" style="margin-top:0">같이 적어 둘 것</label><textarea id="fm" rows="4" placeholder="계좌번호: 000-0000&#10;만료일: 2031-03-14">${esc(d.m.map(([k, v]) => k ? `${k}: ${v}` : v).join('\n'))}</textarea>
    <p class="warn">한 줄에 하나씩 적으면 줄마다 복사 버튼이 생겨요.</p><button class="btn w" data-a="put">고치기</button>`, form);
}
/** "이름: 값" per line. A line without a colon is kept as a value alone. */
const memo = s => s.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 30).map(l => {
  const m = l.match(/^([^:：]{1,20})[:：]\s*(.+)$/);
  return m && !/^https?$/i.test(m[1]) ? [m[1].trim(), m[2].trim()] : ['', l];
});

function topicForm(all, focus) {
  form = { kind: 'topics', all };
  sheet(`<h2>주제 고치기</h2><p class="s">색을 누르면 바뀌어요.</p>${all.map((t, i) => {
    const n = docs.filter(d => d.t === t.id).length;
    return `<div class="tp" style="--c:${t.c}"><button class="sw" data-a="tcolor" data-i="${i}" aria-label="${esc(t.n)} 색 바꾸기"></button><input id="t${i}" maxlength="20" autocomplete="off" value="${esc(t.n)}" aria-label="주제 이름">${n ? `<small style="text-align:center">${n}개</small>` : `<button class="ib" data-a="tdel" data-i="${i}" aria-label="${esc(t.n)} 지우기">${ic('x')}</button>`}</div>`;
  }).join('')}<button class="link" data-a="tadd">주제 더하기</button><p class="warn">서류가 든 주제는 비운 뒤에 지울 수 있어요.</p><button class="btn w" data-a="tsave">저장</button>`, form);
  if (focus) $('#t' + (all.length - 1)).focus();
}
const readTopics = () => form.all.map((t, i) => ({ ...t, n: $('#t' + i).value }));

const backupForm = () => sheet(`<h2>백업 파일 만들기</h2><p class="s">폰을 바꾸거나 잃어버렸을 때 이 파일로 되살려요. 드라이브나 PC처럼 폰 밖에 두세요.</p>
  <label for="b1">백업 비밀번호</label><input id="b1" type="password" autocomplete="new-password" placeholder="8자 이상">
  <label for="b2">한 번 더</label><input id="b2" type="password" autocomplete="new-password">
  <p class="warn" id="bw">비밀번호를 잊으면 아무도 이 파일을 열 수 없어요.</p><button class="btn w" data-a="dobackup">저장할 곳 고르기</button>`, { kind: 'backup' });

const restoreForm = bad => sheet(`<h2>백업에서 가져오기</h2><p class="s">백업을 만들 때 정한 비밀번호를 적어 주세요.</p>
  <label for="r1">백업 비밀번호</label><input id="r1" type="password" autocomplete="off"><p class="warn">${esc(bad || '')}</p><button class="btn w" data-a="dorestore">가져오기</button>`, { kind: 'restore' });

// A document on the whole screen

function openFull(d) {
  const f = $('#full');
  f.className = '';
  f.innerHTML = `<button class="ib" data-a="unfull" aria-label="닫기">${ic('x')}</button>`
    + Array.from({ length: d.pages }, (_, i) => `<img src="/p/${d.id}/${i}" loading="lazy" alt="${i + 1}쪽" style="aspect-ratio:${d.w}/${d.h}" data-a="zoom">`).join('');
  f.hidden = false;
  f.scrollTop = 0;
}
function closeFull() { $('#full').hidden = true; $('#full').innerHTML = ''; }

// What a tap does

function flash(b) {
  const s = b.querySelector('svg');
  if (!s) return;
  s.innerHTML = P.check;
  setTimeout(() => { s.innerHTML = P.copy; }, 1400);
}

const DO = {
  unlock: () => Native.unlock(),
  lock: () => Native.lock(),
  home: () => { topic = null; sel = null; draw(); },
  topic: b => { topic = b.dataset.t; sel = null; if (!wide()) cur = null; draw(); },
  doc: (b, d) => { cur = d.id; draw(); if (wide()) $('#right').scrollTop = 0; },
  closedoc: () => { cur = null; draw(); },
  full: (b, d) => openFull(d),
  unfull: closeFull,
  zoom: (b, d, e) => {
    const f = $('#full'), x = e.clientX / f.clientWidth, y = (f.scrollTop + e.clientY) / f.scrollHeight;
    f.classList.toggle('zoom');
    f.scrollTop = y * f.scrollHeight - e.clientY;
    f.scrollLeft = x * f.scrollWidth - e.clientX;
  },
  share: (b, d) => Native.share(JSON.stringify([d.id])),
  copy: (b, d) => {
    const k = Native.copy(d.id);
    flash(b);
    if (k === 'page' && d.pages > 1) toast('첫 쪽을 그림으로 복사했어요. 전체는 공유나 다운로드로 꺼내세요.');
    else if (k === 'page') toast('그림으로 복사했어요. PDF 그대로는 공유나 다운로드로 꺼내세요.');
    else if (k === 'file') toast('이 파일은 붙여넣기가 안 되는 앱이 많아요. 안 되면 공유를 써 보세요.');
  },
  save: (b, d) => Native.download(JSON.stringify([d.id])),
  text: (b, d) => { Native.copyText(d.m[+b.dataset.i][1]); flash(b); },
  sel: () => { sel = sel ? null : new Set(); draw(); },
  tick: (b, d) => { sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id); draw(); },
  mshare: () => { Native.share(JSON.stringify([...sel])); sel = null; draw(); },
  msave: () => { Native.download(JSON.stringify([...sel])); sel = null; draw(); },
  pin: (b, d) => { Native.pin(d.id, !d.pin); refresh(); toast(d.pin ? '바로 꺼내기에서 뺐어요.' : '첫 화면 맨 위에 두었어요.'); },
  del: (b, d) => { hideToast(); Native.bin(d.id); cur = null; refresh(); toast(`‘${d.n}’ 지웠어요.`, () => { Native.unbin(d.id); refresh(); }); },
  edit: (b, d) => editForm(d),
  add: addSheet, menu: menuSheet,
  cam: () => { shut(); Native.pick('camera'); },
  photos: () => { shut(); Native.pick('photos'); },
  files: () => { shut(); Native.pick('files'); },
  ftopic: b => { form.t = b.dataset.t; document.querySelectorAll('.chips button').forEach(c => c.setAttribute('aria-pressed', c === b)); },
  put: () => {
    const f = form, name = $('#fn') && $('#fn').value.trim();
    if ($('#fn') && !name) { $('#fn').focus(); return toast('이름을 적어 주세요.'); }
    if (f.kind === 'edit') Native.edit(f.id, name, f.t, JSON.stringify(memo($('#fm').value)));
    else {
      Native.commit(JSON.stringify(f.items.map(d => ({ id: d.id, n: name || d.n }))), f.t);
      topic = f.t; cur = null; query = '';
    }
    shut(); refresh();
    toast(f.kind === 'edit' ? '고쳤어요.' : `‘${tp(f.t).n}’에 넣었어요.`);
  },
  topics: () => topicForm(topics.map(t => ({ ...t }))),
  tcolor: b => { const all = readTopics(), t = all[+b.dataset.i]; t.c = COLORS[(COLORS.indexOf(t.c) + 1) % COLORS.length]; topicForm(all); },
  tdel: b => { const all = readTopics(); if (all.length > 1) all.splice(+b.dataset.i, 1); topicForm(all); },
  tadd: () => { const all = readTopics(); all.push({ id: '', n: '', c: COLORS.find(c => !all.some(t => t.c === c)) || COLORS[all.length % COLORS.length] }); topicForm(all, true); },
  tsave: () => {
    const all = readTopics();
    if (all.some(t => !t.n.trim() && docs.some(d => d.t === t.id))) return toast('서류가 든 주제에는 이름이 있어야 해요.');
    if (!all.some(t => t.n.trim())) return toast('주제가 하나는 있어야 해요.');
    Native.topics(JSON.stringify(all)); shut(); refresh(); toast('저장했어요.');
  },
  backup: () => docs.length ? backupForm() : (shut(), toast('아직 백업할 서류가 없어요.')),
  dobackup: () => {
    const a = $('#b1').value, w = $('#bw');
    if (a.length < 8) { w.textContent = '비밀번호를 8자 이상으로 정해 주세요.'; return; }
    if (a !== $('#b2').value) { w.textContent = '두 비밀번호가 서로 달라요.'; return; }
    const d = new Date(), p = n => String(n).padStart(2, '0');
    shut(); Native.backup(a, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  },
  restore: () => { shut(); Native.restorePick(); },
  dorestore: () => { const w = $('#r1').value; if (w) Native.restore(w); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (b && DO[b.dataset.a]) DO[b.dataset.a](b, b.dataset.id && get(b.dataset.id), e);
  else if (e.target.id === 'veil') dismiss();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
  const go = document.querySelector('#sheet .btn.w');
  if (go && $('#sheet').contains(e.target)) go.click(); else e.target.blur();
});

/** Called by the app. */
const App = {
  /** The back key. Returns false on the first screen, where it leaves the app. */
  back() {
    if (!$('#lock').hidden) return false;
    if (!$('#full').hidden) closeFull();
    else if (form) dismiss();
    else if (sel) { sel = null; draw(); }
    else if (cur && !wide()) { cur = null; draw(); }
    else if (topic) { topic = null; draw(); }
    else if (query) { query = ''; draw(); }
    else return false;
    return true;
  },
  on(what, data) {
    if (what === 'hide') { document.body.style.visibility = 'hidden'; hideToast(); }
    if (what === 'show') {
      document.body.style.visibility = '';
      // Coming back within a minute keeps the screen, and a half-filled form, as it was.
      if (!data) lockScreen(); else if ($('#app').hidden) load();
    }
    if (what === 'busy') $('#busy').hidden = !data;
    if (what === 'say') toast(data);
    if (what === 'taken' && !$('#app').hidden) load();
    if (what === 'restore' && !$('#app').hidden) restoreForm();
    if (what === 'restoreBad') restoreForm(data);
    if (what === 'restored') { shut(); refresh(); toast(data ? `서류 ${data}개를 가져왔어요.` : '모두 이미 들어 있는 서류예요.'); }
  },
};
window.App = App;

let was = wide();
addEventListener('resize', () => { if (was !== wide()) { was = wide(); if (!$('#app').hidden) draw(); } });
$('#add').innerHTML = ic('plus') + '넣기';
load();
