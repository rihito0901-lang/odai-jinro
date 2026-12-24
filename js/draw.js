// 絵の回答。線を点の並びで持ち、SVGで見せる。1本の線は { c: 色の番号, p: [x, y, x, y, ...] }。
export const W = 600, H = 400, COLORS = ['#23201a', '#d3301f', '#1f5fd6', '#12897b', '#f0a500', '#e56aa0'], NAMES = ['黒', '赤', '青', '緑', '黄', 'ピンク'];
export const MAX_STROKES = 200, MAX_NUMBERS = 4000;

/** 届いた絵を確かめる。おかしければ null */
export function cleanDrawing(d) {
  if (!Array.isArray(d) || !d.length || d.length > MAX_STROKES) return null;
  let n = 0; const out = [];
  for (const s of d) {
    if (!s || !Array.isArray(s.p) || s.p.length < 2 || s.p.length % 2 || !(s.c in COLORS) || !Number.isInteger(s.c)) return null;
    if ((n += s.p.length) > MAX_NUMBERS) return null;
    if (!s.p.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i % 2 ? H : W))) return null;
    out.push({ c: s.c, p: [...s.p] });
  }
  return out;
}

const line = s => `<polyline points="${(s.p.length === 2 ? [...s.p, ...s.p] : s.p).map(Number).join(' ')}" stroke="${COLORS[s.c]}"/>`;
export const svg = (strokes, label) => `<svg class="pic" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}" fill="none" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">${strokes.map(line).join('')}</svg>`;

/** 描く場所を用意する。strokes を直接書きかえる */
export function pad(el, strokes, getColor, onFull) {
  const show = () => { el.innerHTML = svg(strokes, 'あなたの絵'); };
  let cur = null, id = null;
  const at = ev => { const r = el.getBoundingClientRect(), f = (v, a, size, max) => Math.min(max, Math.max(0, Math.round((v - a) / size * max)));
    return [f(ev.clientX, r.left, r.width, W), f(ev.clientY, r.top, r.height, H)]; };
  const room = () => strokes.length <= MAX_STROKES && strokes.reduce((n, s) => n + s.p.length, 0) + 2 <= MAX_NUMBERS;
  el.onpointerdown = ev => {
    if (id !== null) return; ev.preventDefault();
    if (strokes.length >= MAX_STROKES || !room()) return onFull();
    id = ev.pointerId; el.setPointerCapture(id); cur = { c: getColor(), p: at(ev) }; strokes.push(cur); show();
  };
  el.onpointermove = ev => {
    if (ev.pointerId !== id || !cur) return;
    const [x, y] = at(ev), p = cur.p; if (Math.hypot(x - p.at(-2), y - p.at(-1)) < 7) return;
    if (!room()) { cur = null; return onFull(); }
    p.push(x, y); el.querySelector('polyline:last-of-type').setAttribute('points', p.join(' '));
  };
  el.onpointerup = el.onpointercancel = ev => { if (ev.pointerId === id) { id = null; cur = null; } };
  show(); return show;
}
