'use strict';
// Works out what the letters on a document mean. The phone reads them (Reader.kt), one row to a line, tabs between pieces.

const Read = {
  /** What it is called, if the document says so itself. */
  KINDS: [
    [/^P[<KCE«‹]\s?KOR|여\s*권\s*(번호|PASSPORT)|PASSPORT/im, '여권'], [/운\s*전\s*면\s*허/, '운전면허증'], [/주\s*민\s*등\s*록\s*증/, '주민등록증'],
    [/외\s*국\s*인\s*등\s*록\s*증/, '외국인등록증'], [/주\s*민\s*등\s*록\s*표?\s*\(?\s*등\s*본/, '주민등록등본'], [/주\s*민\s*등\s*록\s*표?\s*\(?\s*초\s*본/, '주민등록초본'],
    [/가\s*족\s*관\s*계\s*증\s*명/, '가족관계증명서'], [/혼\s*인\s*관\s*계\s*증\s*명/, '혼인관계증명서'], [/기\s*본\s*증\s*명\s*서/, '기본증명서'],
    [/근\s*로\s*소\s*득\s*원\s*천\s*징\s*수/, '원천징수영수증'], [/소\s*득\s*금\s*액\s*증\s*명/, '소득금액증명'], [/재\s*직\s*증\s*명/, '재직증명서'], [/경\s*력\s*증\s*명/, '경력증명서'],
    [/장\s*애\s*인\s*증\s*명/, '장애인증명서'], [/장\s*애\s*인\s*등\s*록\s*증|복\s*지\s*카\s*드/, '장애인등록증'], [/납\s*세\s*증\s*명/, '납세증명서'], [/건\s*강\s*보\s*험.{0,8}확\s*인/, '건강보험 확인서'],
    [/졸\s*업\s*증\s*명/, '졸업증명서'], [/성\s*적\s*증\s*명/, '성적증명서'], [/사\s*업\s*자\s*등\s*록\s*증/, '사업자등록증'], [/자\s*격\s*증|자\s*격\s*번\s*호/, '자격증'],
    [/임\s*대\s*차\s*계\s*약/, '임대차계약서'], [/근\s*로\s*계\s*약/, '근로계약서'], [/등\s*기\s*사\s*항\s*전\s*부/, '등기부등본'], [/통\s*장|계\s*좌\s*번\s*호|예\s*금\s*주/, '통장사본'],
  ],
  kind: text => Read.KINDS.find(([r]) => r.test(text))?.[1] || '',

  /** [2, 3] when it says that it is page 2 of 3. */
  page: text => { const all = [...text.matchAll(/(?:^|[\s(-])(\d{1,2})\s?\/\s?(\d{1,2})(?=$|[\s)-])/gm)].map(m => [+m[1], +m[2]]).filter(([n, m]) => n && n <= m && m > 1); return all.length === 1 ? all[0] : null; },

  /** Letters that a reader takes for digits, and the other way round. */
  digits: s => s.replace(/[OQDoUo]/g, '0').replace(/[Il|!]/g, '1').replace(/[Zz]/g, '2').replace(/[Ss]/g, '5').replace(/G/g, '6').replace(/B/g, '8'),
  letters: s => s.replace(/0/g, 'O').replace(/1/g, 'I').replace(/2/g, 'Z').replace(/5/g, 'S').replace(/8/g, 'B').replace(/6/g, 'G'),

  /** The check digit of the two code lines at the foot of a passport (ICAO 9303). */
  check: s => [...s].reduce((n, c, i) => n + (c === '<' ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10,

  passport(rows) {
    const code = rows.map(r => r.toUpperCase().replace(/[«‹]/g, '<<').replace(/[\s\t.,·]/g, ''));
    let names = null, line = null;
    for (const r of code) {
      const a = r.match(/P[<KCEM]?(?:<)?K[O0]R([A-Z0-9<]{5,})/);
      if (!names && a && /<</.test(a[1])) names = a[1];
      // number, check, KOR, birth, check, sex, expiry, check
      const b = r.match(/([A-Z0-9<]{9})([0-9OQDISBZG])(K[O0QD]R)([0-9OQDISBZGL]{6})([0-9OQDISBZG])([MFX<])([0-9OQDISBZGL]{6})([0-9OQDISBZG])/);
      if (b) line = b;
    }
    if (!line) return null;
    const D = Read.digits, [, no, c1, , birth, c2, , exp, c3] = line, ok = (s, c) => Read.check(s) === +D(c);
    // Korean numbers are a letter and eight digits, or since 2021 a letter, three digits, a letter and four digits.
    const old = Read.letters(no[0]) + D(no.slice(1)), now = Read.letters(no[0]) + D(no.slice(1, 4)) + Read.letters(no[4]) + D(no.slice(5));
    const number = /\d/.test(no[4]) ? (ok(old, c1) ? old : ok(now, c1) ? now : old) : ok(now, c1) ? now : ok(old, c1) ? old : now;
    const day = (s, past) => { s = D(s); const y = +s.slice(0, 2), c = past && y > new Date().getFullYear() % 100 ? 19 : 20; return `${c}${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
    const out = [['여권번호', number, ok(number, c1)]];
    if (names) {
      const [sur, giv] = names.split(/<{2,}/), clean = s => Read.letters(s || '').replace(/</g, ' ').trim();
      // The filling at the end is often read as K, C, E or S.
      const given = clean(giv).replace(/(\s+[KCES]{1,}|[KC]{3,})+$/, '');
      // The same words stand in the upper part too. Then both were read right.
      const seen = w => !!w && rows.some(r => !r.includes('<') && r.toUpperCase().split(/[\t/]/).some(p => p.trim().endsWith(w)));
      if (clean(sur)) out.push(['영문 성', clean(sur), seen(clean(sur))]);
      if (given) out.push(['영문 이름', given, seen(given)]);
    }
    out.push(['생년월일', day(birth, true), ok(D(birth), c2)]);
    const e = day(exp);
    const issued = Read.dates(rows.join('\n')).find(d => { const n = +e.slice(0, 4) - +d.slice(0, 4); return (n === 10 || n === 5) && d.slice(5, 7) === e.slice(5, 7); });
    if (issued) out.push(['발급일', issued, false]);
    out.push(['만료일', e, ok(D(exp), c3)]);
    return out.filter(([k, v]) => !/일$/.test(k) || dateOf(v));
  },

  /** Every date in a text, in the order they stand there, as 2031-03-14. */
  dates(text) {
    const out = [], p = n => String(n).padStart(2, '0');
    const all = /((?:19|20)\d\d)\s?[-./년]\s?(\d{1,2})\s?[-./월]\s?(\d{1,2})(?!\d)|(\d{1,2})\s?\d{1,2}\s?월\s?\/?\s?([A-Z]{3})\s?((?:19|20)\d\d)/gi;
    for (const m of text.matchAll(all)) {
      const d = dateOf(m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[4]} ${m[5]} ${m[6]}`);
      if (d) out.push(`${d[0]}-${p(d[1])}-${p(d[2])}`);
    }
    return out;
  },

  /** [[label, value, sure]]. Sure means that check digits agree, or that it was read twice the same. */
  find(text) {
    if (!text) return [];
    const rows = text.split('\n'), kind = Read.kind(text), out = [];
    const add = (k, v, sure = false) => { if (v && !out.some(x => x[0] === k)) out.push([k, v, sure]); };
    if (kind === '여권' || /K[O0]R.*[MF<]\d{6}/.test(text)) (Read.passport(rows) || []).forEach(x => add(...x));
    /** The value beside a label, or under it. */
    const beside = (label, value) => {
      for (let i = 0; i < rows.length; i++) {
        const m = rows[i].match(label);
        if (!m) continue;
        const rest = rows[i].slice(m.index + m[0].length);
        const v = rest.match(value) || rows[i + 1]?.match(value);
        if (v) return v[0].trim();
      }
      return '';
    };
    const own = /주민등록증|운전면허증|외국인등록증/.test(kind);
    if (kind === '운전면허증') {
      const m = text.match(/\b(\d{2})\s?[-–.]\s?(\d{2})\s?[-–.]\s?(\d{6})\s?[-–.]\s?(\d{2})\b/);
      if (m) add('면허번호', m.slice(1).join('-'));
    }
    if (own) {
      const m = text.match(/(\d{2}[01]\d[0-3]\d)\s?[-–~.]\s?([1-8]\d{6})(?!\d)/);
      if (m) add('주민등록번호', `${m[1]}-${m[2]}`);
    }
    if (kind === '사업자등록증') {
      const m = text.match(/(\d{3})\s?[-–]\s?(\d{2})\s?[-–]\s?(\d{5})(?!\d)/);
      if (m) {
        const n = [...m.slice(1).join('')].map(Number), s = [1, 3, 7, 1, 3, 7, 1, 3, 5].reduce((a, w, i) => a + w * n[i], 0) + Math.floor(n[8] * 5 / 10);
        add('사업자번호', m.slice(1).join('-'), (10 - s % 10) % 10 === n[9]);
      }
    }
    if (kind === '통장사본') add('계좌번호', beside(/계\s*좌\s*번\s*호|계\s*좌/, /\d[\d\s]*(?:[-–]\s?\d+\s?){1,4}|\d{10,16}/).replace(/\s/g, '').replace(/–/g, '-'));
    if (kind === '자격증') add('자격번호', beside(/(자\s*격|등\s*록|발\s*급|합\s*격)\s*(증\s*)?번\s*호\s*[:：]?/, /[A-Z0-9가-힣]*\d[A-Z0-9-]{4,}[A-Z]?/i));
    if (kind !== '여권') {
      const day = /(?:19|20)\d\d\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}/;
      const when = label => Read.dates(beside(label, day))[0];
      if (kind === '운전면허증') {
        // The end of the renewal period, which stands after a wave.
        const m = text.match(/[~∼〜-]\s*((?:19|20)\d\d\s?[-./]\s?\d{1,2}\s?[-./]\s?\d{1,2})/), a = Read.dates(text), i = rows.findIndex(r => /갱신|적성/.test(r));
        const near = i < 0 ? [] : Read.dates(rows.slice(i, i + 3).join('\n')).filter(d => d.endsWith('-12-31'));
        add('만료일', m ? Read.dates(m[1])[0] : near[0]);
        const end = out.find(x => x[0] === '만료일')?.[1];
        add('발급일', a.filter(d => d !== end && !d.endsWith('-01-01') && new Date(d) <= new Date()).at(-1));
      } else {
        // Papers from an office end with the day, alone on its line.
        const alone = kind && kind !== '통장사본' ? rows.filter(r => /^\D{0,3}(?:19|20)\d\d\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}\s?[.일]?\s*$/.test(r)).map(r => Read.dates(r)[0]).filter(d => d && new Date(d) <= new Date()).at(-1) : '';
        add('발급일', when(/발\s*(급|행)\s*(연\s*월\s*)?일(자)?/) || alone || (own ? Read.dates(text).filter(d => new Date(d) <= new Date()).at(-1) : ''));
        add('만료일', when(/만\s*료\s*(연\s*월\s*)?일|유\s*효\s*기\s*(간|한)|만\s*기\s*일/));
      }
    }
    return out;
  },

  /** What was found and is neither written down yet nor refused. */
  offer: d => tips.includes('no' + d.k) ? [] : Read.find(d.x).filter(([k]) => !d.m.some(([a]) => a === k)),
};
