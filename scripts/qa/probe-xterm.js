const rows = document.querySelector('.xterm-rows');
const cs = getComputedStyle(rows);
const row0 = rows.children[0];
const spans = [...row0.querySelectorAll('span')].slice(0, 12).map(s => ({ t: s.textContent.slice(0, 18), w: +s.getBoundingClientRect().width.toFixed(1), n: [...s.textContent].length, ff: getComputedStyle(s).fontFamily.slice(0, 60) }));
const meas = document.querySelector('.xterm-char-measure-element');
const out = {
  computedFontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing,
  cssFontStack: document.querySelector('.xterm').style.fontFamily || null,
  measureEl: meas && { ff: getComputedStyle(meas).fontFamily.slice(0,80), w: +meas.getBoundingClientRect().width.toFixed(2), txt: meas.textContent.length },
  rows0html: row0.innerHTML.slice(0, 700),
  spans,
  prefs: (() => { try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('cactos-ide.preferences.v1') || '{}')).filter(([k]) => /terminal|editor/i.test(k))); } catch (e) { return String(e); } })(),
  lsKeys: Object.keys(localStorage).slice(0, 20),
};
return out;
