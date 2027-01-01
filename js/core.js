// どのゲームでも使う小さな部品。
export const clean = (v, max) => typeof v === 'string' ? [...v.replace(/\s+/g, ' ').trim()].slice(0, max).join('') : '';
export const shuffle = (a, rnd) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const alive = s => s.players.filter(p => p.alive);
export const byId = (s, id) => s.players.find(p => p.id === id);

const winKey = p => 't:' + p.token; // 抜けて入り直しても残るように、人ではなく端末ごとに数える
export const winsOf = (s, p) => s.wins[winKey(p)]?.[s.settings.game] ?? 0;

/** 決着。勝った側の全員に1勝を付ける(途中で抜けた人を除く) */
export function win(s, side, reason) {
  s.phase = 'over'; s.outcome = { side, reason };
  for (const p of s.players) if (p.role === side && p.out !== 'left') {
    const w = s.wins[winKey(p)] ??= {}, g = s.settings.game; w[g] = (w[g] ?? 0) + 1;
  }
}
