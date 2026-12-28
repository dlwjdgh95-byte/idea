'use strict';
// Fingers: hold for a menu, hold and move to reorder, pinch to magnify, pull a sheet down.

/** The app's side of the bridge. When it cannot do what was asked, the person is told and the tap goes no further. */
const Phone = new Proxy({}, { get: (_, what) => (...a) => {
  try { return Native[what](...a); } catch (e) {
    if (JSON.parse(Native.state()).locked) load(); else toast('폰이 이 일을 하지 못했어요. 저장 공간을 확인하고 다시 해 보세요.');
    throw new Error('phone: ' + what);
  }
} });

const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
const spot = t => ({ x: t.clientX, y: t.clientY });

/**
 * [data-hold] opens its menu when held. Inside [data-sort] it can then be carried to another place.
 * Hold.menu(element) and Hold.sorted(kind, ids) are set by app.js.
 */
const Hold = {
  menu() {}, sorted() {},
  el: null, timer: 0, from: null, held: false, drag: null,

  start(e) {
    if (Hold.held) return; // another finger touching while one is carrying changes nothing
    if (e.touches.length > 1) return Hold.cancel();
    const el = e.target.closest('[data-hold]');
    if (!el) return;
    Hold.el = el;
    Hold.finger = e.touches[0].identifier;
    Hold.from = spot(e.touches[0]);
    el.classList.add('press');
    Hold.timer = setTimeout(() => {
      Hold.held = true;
      el.classList.replace('press', 'held');
      Phone.buzz('hold');
      Hold.menu(el);
    }, 380);
  },

  move(e) {
    if (!Hold.el) return;
    const t = [...e.touches].find(x => x.identifier === Hold.finger);
    if (!t) return;
    const p = spot(t), far = Math.hypot(p.x - Hold.from.x, p.y - Hold.from.y);
    if (!Hold.held) { if (far > 10) Hold.cancel(); return; }
    e.preventDefault();
    if (!Hold.drag && far > 10 && Hold.el.closest('[data-sort]')) { closeMenu(); Drag.begin(Hold.el, Hold.from); Hold.drag = Drag; }
    if (Hold.drag) Drag.to(p);
  },

  end(e) {
    if (!Hold.el || ![...e.changedTouches].some(x => x.identifier === Hold.finger)) return;
    if (Hold.held && e.cancelable) e.preventDefault(); // no click after a hold
    if (Hold.drag) Drag.drop(e.type === 'touchcancel');
    Hold.cancel();
  },

  cancel() {
    clearTimeout(Hold.timer);
    Hold.el?.classList.remove('press');
    if (!$('#menu')?.dataset.open) Hold.el?.classList.remove('held');
    Hold.el = Hold.drag = null;
    Hold.held = false;
  },
};

const Drag = {
  begin(el, at) {
    const box = el.closest('[data-sort]'), all = [...box.querySelectorAll('[data-hold]')];
    const across = box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'visible';
    Object.assign(Drag, { el, box, all, at, now: at, pane: box.closest('.pane,#sheet,#vals'), across, from: all.indexOf(el), slot: all.indexOf(el) });
    Drag.scroll0 = Drag.scrolled();
    Drag.rects = all.map(x => x.getBoundingClientRect());
    box.classList.add('sorting');
    el.classList.add('carried');
    const tick = () => { if (Drag.el !== el) return; Drag.edge(); Drag.place(); Drag.frame = requestAnimationFrame(tick); };
    Drag.frame = requestAnimationFrame(tick);
  },
  scrolled: () => ({ x: Drag.box.scrollLeft, y: Drag.pane.scrollTop }),
  to(p) { Drag.now = p; },

  /** Scrolls when the finger comes near an edge, faster the nearer it is. One that began there must first move toward it. */
  edge() {
    const r = Drag.pane.getBoundingClientRect(), near = 64;
    const [now, at, a, b] = Drag.across ? [Drag.now.x, Drag.at.x, r.left, r.right] : [Drag.now.y, Drag.at.y, r.top, Math.min(r.bottom, innerHeight)];
    const up = a + near - now, down = now - (b - near), by = Math.max(up, down);
    if (by <= 0 || (up > down ? at - now : now - at) < 12) return;
    const step = Math.ceil(Math.min(by, near) / near * 11) * (up > down ? -1 : 1);
    if (Drag.across) Drag.box.scrollLeft += step; else Drag.pane.scrollTop += step;
  },

  place() {
    const s = Drag.scrolled(), sx = s.x - Drag.scroll0.x, sy = s.y - Drag.scroll0.y;
    const dx = Drag.now.x - Drag.at.x + sx, dy = Drag.now.y - Drag.at.y + sy;
    const me = Drag.rects[Drag.from], cx = me.left + me.width / 2 + dx, cy = me.top + me.height / 2 + dy;
    Drag.el.style.transform = `translate(${dx}px,${dy}px) scale(1.03)`;
    let best = 0, least = Infinity;
    Drag.rects.forEach((r, i) => {
      const far = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (far < least) { least = far; best = i; }
    });
    if (best === Drag.slot) return;
    Drag.slot = best;
    Phone.buzz('tick');
    Drag.all.forEach((x, i) => {
      if (x === Drag.el) return;
      const to = i > Drag.from && i <= best ? i - 1 : i < Drag.from && i >= best ? i + 1 : i;
      x.style.transform = to === i ? '' : `translate(${Drag.rects[to].left - Drag.rects[i].left}px,${Drag.rects[to].top - Drag.rects[i].top}px)`;
    });
  },

  /** The screen is drawn anew under the finger: everything stays where it was. */
  stop() {
    if (!Drag.el) return;
    cancelAnimationFrame(Drag.frame);
    Drag.el = null;
    Hold.cancel();
  },

  drop(cancelled) {
    cancelAnimationFrame(Drag.frame);
    const { el, box, all, rects, from } = Drag, slot = cancelled ? from : Drag.slot;
    Drag.el = null;
    el.classList.replace('carried', 'landing');
    el.style.transform = `translate(${rects[slot].left - rects[from].left}px,${rects[slot].top - rects[from].top}px)`;
    if (cancelled) all.forEach(x => { if (x !== el) x.style.transform = ''; });
    const done = () => {
      box.classList.remove('sorting');
      all.forEach(x => { x.style.transform = ''; x.classList.remove('landing', 'held'); });
      if (slot === from) return;
      const next = [...all];
      next.splice(slot, 0, next.splice(from, 1)[0]);
      Hold.sorted(box.dataset.sort, next.map(x => x.dataset.id));
    };
    if (calm()) done(); else setTimeout(done, 170);
  },
};

document.addEventListener('touchstart', e => Hold.start(e), { passive: true });
document.addEventListener('touchmove', e => Hold.move(e), { passive: false });
document.addEventListener('touchend', e => Hold.end(e), { passive: false });
document.addEventListener('touchcancel', e => Hold.end(e));
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input,textarea')) return;
  e.preventDefault();
  const el = e.target.closest('[data-hold]');
  if (el && e.pointerType === 'mouse') Hold.menu(el);
});

/** Two fingers magnify what is inside a .z, one finger then moves it, two quick taps go in and out. */
const Zoom = {
  z: null, tapped: 0,
  get(z) { return z.zoom ||= { s: 1, x: 0, y: 0 }; },
  /** The window changed: what was magnified keeps its size and its place on the screen. */
  watch: new ResizeObserver(all => all.forEach(({ target: i }) => {
    const z = i.parentNode;
    if (!z?.classList.contains('in')) return;
    const { x, y, w } = z.zoom, now = i.offsetWidth * z.zoom.s;
    // Measured against what the fingers made of it: on the way to its new size a window can be very small for a moment.
    if (now && Math.abs(now - w) > 1) { Zoom.set(z, w / i.offsetWidth, x, y); z.zoom.w = w; }
  })),
  set(z, s, x, y, soft) {
    const w = z.clientWidth, h = z.clientHeight, i = z.firstElementChild;
    s = Math.min(10, Math.max(1, s));
    const mx = Math.max(0, (i.offsetWidth * s - w) / 2), my = Math.max(0, (i.offsetHeight * s - h) / 2);
    Zoom.watch.observe(i);
    z.zoom = { s, w: i.offsetWidth * s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
    i.style.transition = soft && !calm() ? 'transform .22s cubic-bezier(.2,0,0,1)' : '';
    i.style.transform = s === 1 ? '' : `translate(${z.zoom.x}px,${z.zoom.y}px) scale(${s})`;
    z.classList.toggle('in', s > 1);
  },
  mid(z, a, b = a) {
    const r = z.getBoundingClientRect();
    return { x: (a.clientX + b.clientX) / 2 - r.left - r.width / 2, y: (a.clientY + b.clientY) / 2 - r.top - r.height / 2 };
  },
  /** Magnifies so that the point under the fingers stays under them. */
  toward(z, s, m, soft) {
    const o = Zoom.get(z), k = Math.min(10, Math.max(1, s)) / o.s;
    Zoom.set(z, s, m.x - (m.x - o.x) * k, m.y - (m.y - o.y) * k, soft);
  },
  start(e) {
    const z = e.target.closest?.('.z');
    if (!z || Hold.held) return;
    const t = e.touches, o = Zoom.get(z);
    Zoom.z = z;
    if (t.length === 2) {
      Hold.cancel();
      Zoom.two = { d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), s: o.s, x: o.x, y: o.y, m: Zoom.mid(z, t[0], t[1]) };
      Zoom.moved = true;
    } else if (t.length === 1) { Zoom.two = null; Zoom.one = { ...spot(t[0]), ox: o.x, oy: o.y }; Zoom.moved = false; }
  },
  move(e) {
    const z = Zoom.z, t = e.touches;
    if (!z) return;
    if (t.length === 2 && Zoom.two) {
      e.preventDefault();
      const { d, s, x, y, m } = Zoom.two, now = Zoom.mid(z, t[0], t[1]);
      const to = Math.min(10, Math.max(1, s * Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) / d)), k = to / s;
      Zoom.set(z, to, now.x - (m.x - x) * k, now.y - (m.y - y) * k);
    } else if (t.length === 1 && Zoom.one) {
      const p = spot(t[0]), dx = p.x - Zoom.one.x, dy = p.y - Zoom.one.y;
      if (Math.hypot(dx, dy) > 8) Zoom.moved = true;
      if (Zoom.get(z).s > 1) { e.preventDefault(); Zoom.set(z, Zoom.get(z).s, Zoom.one.ox + dx, Zoom.one.oy + dy); }
    }
  },
  end(e) {
    const z = Zoom.z;
    if (!z) return;
    if (e.touches.length === 1) { const o = Zoom.get(z); Zoom.two = null; Zoom.one = { ...spot(e.touches[0]), ox: o.x, oy: o.y }; return; }
    Zoom.z = null;
    if (Zoom.moved) { if (Zoom.get(z).s > 1 && e.cancelable) e.preventDefault(); Zoom.tapped = 0; return; }
    if (!z.classList.contains('dbl')) return;
    const t = e.changedTouches[0];
    if (e.timeStamp - Zoom.tapped < 300) { Zoom.toward(z, Zoom.get(z).s > 1 ? 1 : 2.6, Zoom.mid(z, t), true); Zoom.tapped = 0; } else Zoom.tapped = e.timeStamp;
  },
};
document.addEventListener('touchstart', e => Zoom.start(e), { passive: true });
document.addEventListener('touchmove', e => Zoom.move(e), { passive: false });
document.addEventListener('touchend', e => Zoom.end(e), { passive: false });
document.addEventListener('touchcancel', () => { Zoom.z = null; });

/** Pulling a sheet down closes it. */
const Pull = { on: null };
document.addEventListener('touchstart', e => {
  const s = e.target.closest?.('#sheet');
  Pull.on = s && s.scrollTop <= 0 && !e.target.closest('input,textarea,.shots') ? { s, y: e.touches[0].clientY, x: e.touches[0].clientX, d: 0, t: e.timeStamp } : null;
}, { passive: true });
document.addEventListener('touchmove', e => {
  const p = Pull.on;
  if (!p) return;
  const d = e.touches[0].clientY - p.y;
  if (!p.d && (d < 6 || Math.abs(e.touches[0].clientX - p.x) > d)) { if (d < -4) Pull.on = null; return; }
  e.preventDefault();
  p.d = Math.max(1, d);
  p.s.style.transition = 'none';
  p.s.style.transform = `translateY(${p.d}px)`;
}, { passive: false });
document.addEventListener('touchend', e => {
  const p = Pull.on;
  Pull.on = null;
  if (!p?.d) return;
  if (e.cancelable) e.preventDefault();
  p.s.style.transition = '';
  p.s.style.transform = '';
  if (p.d > 90 || p.d / (e.timeStamp - p.t) > .6) dismiss();
}, { passive: false });
