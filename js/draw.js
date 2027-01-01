// 絵の回答。線を点の並びで持ち、SVGで見せる。1本の線は { c: 色の番号, p: [x, y, x, y, ...] }。
export const W = 600, H = 400, COLORS = ['#23201a', '#d3301f', '#1f5fd6', '#12897b', '#f0a500', '#e56aa0'], NAMES = ['黒', '赤', '青', '緑', '黄', 'ピンク'];
export const MAX_STROKES = 200, MAX_NUMBERS = 4000, LINE_NUMBERS = 1000, LINE_SECONDS = 5; // 最後は、お絵描き人狼の一筆の長さの上限と、描き始めてからの制限時間
/** お絵描き人狼で、1人ずつに割り当てる線の色(12人分) */
export const INKS = ['#d3301f', '#1f5fd6', '#1d9a4a', '#f08a00', '#7b3fb5', '#23201a', '#f277b0', '#2fb4e6', '#8b5a2b', '#a3c614', '#8f8f8f', '#e6c200'];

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

/** 一筆だけを確かめる。点の並びを返し、おかしければ null */
export const cleanLine = p => Array.isArray(p) && p.length <= LINE_NUMBERS ? cleanDrawing([{ c: 0, p }])?.[0].p ?? null : null;

const line = (s, palette) => `<polyline points="${(s.p.length === 2 ? [...s.p, ...s.p] : s.p).map(Number).join(' ')}" stroke="${palette[s.c]}"${s.dim ? ' opacity=".13"' : ''}${s.fresh && s.p.length > 2 ? ' class="fresh" pathLength="1"' : ''}/>`;
export const svg = (strokes, label, palette = COLORS) => `<svg class="pic" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}" fill="none" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">${strokes.map(s => line(s, palette)).join('')}</svg>`;

/** 描く場所を用意する。strokes を直接書きかえる。under は下に見せておく、ほかの人の線。single なら一筆だけで、描くたびに入れかわる */
export function pad(el, strokes, getColor, onFull, { under = [], palette = COLORS, numbers = MAX_NUMBERS, single = false, begin = () => {}, locked = () => false } = {}) {
  const show = () => { el.innerHTML = svg([...under, ...strokes], 'あなたの絵', palette); };
  let cur = null, id = null;
  const at = ev => { const r = el.getBoundingClientRect(), f = (v, a, size, max) => Math.min(max, Math.max(0, Math.round((v - a) / size * max)));
    return [f(ev.clientX, r.left, r.width, W), f(ev.clientY, r.top, r.height, H)]; };
  const room = () => strokes.length <= MAX_STROKES && strokes.reduce((n, s) => n + s.p.length, 0) + 2 <= numbers;
  el.onpointerdown = ev => {
    if (id !== null || locked()) return; ev.preventDefault();
    if (single) strokes.length = 0;
    if (strokes.length >= MAX_STROKES || !room()) return onFull();
    id = ev.pointerId; el.setPointerCapture(id); cur = { c: getColor(), p: at(ev) }; strokes.push(cur); show(); begin();
  };
  el.onpointermove = ev => {
    if (ev.pointerId !== id || !cur || locked()) return;
    const [x, y] = at(ev), p = cur.p; if (Math.hypot(x - p.at(-2), y - p.at(-1)) < 7) return;
    if (!room()) { cur = null; return onFull(); }
    p.push(x, y); el.querySelector('polyline:last-of-type').setAttribute('points', p.join(' '));
  };
  el.onpointerup = el.onpointercancel = ev => { if (ev.pointerId === id) { id = null; cur = null; } };
  show(); return show;
}
