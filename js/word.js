// ワードウルフとお絵描き人狼の進行とルール。お絵描き人狼は、話すかわりに一筆ずつ描き、人狼はいつもお題を知らない。
// 画面や通信は知らない純粋な処理だけを置く。
// 場面: word(言葉の確認) → talk(順番に話す・描く) → wvote(投票) → wballot(開票) → guess(逆転チャンス) → wjudge(市民の判定) → over
import { PAIRS } from './words.js?v=1';
import { SKETCHES } from './sketches.js?v=1';
import { cleanLine } from './draw.js?v=4';
import { clean, shuffle, alive, byId, win } from './core.js?v=2';

export const HINT_MAX = 40, WORD_MAX = 20;

/** 自作のペア。1行に2つ。「、」や「/」で区切る。区切りがなければ空白で分ける。「人狼はお題なし」なら1行に1つでもよい */
export const myPairs = s => s.settings.words.split('\n').map(l => {
  const w = l.split(/[、,，/／]/.test(l) ? /[、,，/／]/ : /\s+/).map(x => clean(x, WORD_MAX)).filter(Boolean);
  if (s.settings.blank && w.length === 1) return w;
  return w.length === 2 && same(w[0]) !== same(w[1]) ? w : null;
}).filter(Boolean);

/** お絵描き人狼の自作のお題。1行に1つ。「、」のあとにジャンルも書ける */
export const mySketches = s => s.settings.sketches.split('\n').map(l => l.split(/[、,，/／]/).map(x => clean(x, WORD_MAX))).filter(w => w[0]).map(w => [w[0], w[1] || null]);

const isDraw = s => s.settings.game === 'draw';
const byVoice = s => !isDraw(s) && s.settings.talk === 'voice';
/** 投票までに何周するか */
export const roundsOf = settings => settings.game === 'draw' ? settings.laps : settings.rounds;

const same = t => t.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
/** 自分の言葉をそのまま言ってしまっているか。1文字の言葉は「上手」の「手」のように紛れるので、丸ごと同じときだけ */
export const saysWord = (text, word) => !!word && ([...word].length > 1 ? same(text).includes(same(word)) : same(text) === same(word));

const wolvesOf = s => alive(s).filter(p => p.role === 'wolf'), citizensOf = s => alive(s).filter(p => p.role === 'citizen');
const speaker = s => s.word.order[s.word.idx];
const go = (s, phase) => { s.phase = phase; s.qId++; };

function drawPair(s, rnd) {
  const mine = myPairs(s), all = s.settings.onlyMyWords ? mine : [...mine, ...PAIRS], key = p => [...p].sort().join('/');
  let left = all.filter(p => !s.usedPairs.includes(key(p)));
  if (!left.length) { s.usedPairs = []; left = all; } // ひと回りしたら最初から
  const pair = left[Math.floor(rnd() * left.length)];
  s.usedPairs.push(key(pair));
  return shuffle(pair, rnd);
}

function drawSketch(s, rnd) {
  const mine = mySketches(s), all = s.settings.onlyMySketches ? mine : [...mine, ...SKETCHES];
  let left = all.filter(w => !s.usedSketches.includes(w[0]));
  if (!left.length) { s.usedSketches = []; left = all; }
  const sketch = left[Math.floor(rnd() * left.length)];
  s.usedSketches.push(sketch[0]);
  return sketch;
}

export function startWord(s, rnd) {
  const wolves = new Set(shuffle(s.players.map(p => p.id), rnd).slice(0, s.settings.wolves));
  for (const p of s.players) Object.assign(p, { role: wolves.has(p.id) ? 'wolf' : 'citizen', alive: true, ready: false, answer: null, out: null });
  const draw = isDraw(s), blank = draw || s.settings.blank, [citizen, other] = draw ? drawSketch(s, rnd) : drawPair(s, rnd), wolf = blank ? null : other;
  const order = shuffle(s.players.map(p => p.id), rnd);
  s.word = { blank, citizen, wolf, genre: draw && s.settings.genre ? other : null, inks: Object.fromEntries(order.map((id, i) => [id, i])), order, round: 1, idx: 0, hints: [], cands: null, ballot: null, caught: null, guess: null, verdicts: {} };
  citizenFirst(s);
  Object.assign(s, { outcome: null, removed: null, votes: {}, ballot: null });
  go(s, 'word');
}

/** お題を知らない人狼が最初に話すことのないように、先頭の人狼を、いちばん前の市民と入れ替える */
function citizenFirst(s) {
  const o = s.word.order, i = o.findIndex(id => byId(s, id).role === 'citizen');
  if (s.word.blank && i > 0) [o[0], o[i]] = [o[i], o[0]];
}

function nextSpeaker(s, text, line = null) {
  const w = s.word; s.removed = null;
  w.hints.push({ id: speaker(s), round: w.round, text, line });
  w.idx++; wrap(s);
}
function wrap(s) {
  const w = s.word;
  if (w.idx >= w.order.length) { w.idx = 0; w.round++; }
  if (w.round > roundsOf(s.settings)) startVote(s, null); else go(s, 'talk');
}

function startVote(s, cands) { s.word.cands = cands; s.votes = {}; go(s, 'wvote'); }

/** 投票できる相手。決選投票では同票だった人だけ */
const candidates = s => {
  const live = alive(s).map(p => p.id), c = s.word.cands?.filter(id => live.includes(id));
  return c?.length > 1 ? c : live;
};

function closeVote(s) {
  const w = s.word, voters = alive(s), counts = {};
  for (const p of voters) if (s.votes[p.id]) counts[s.votes[p.id]] = (counts[s.votes[p.id]] || 0) + 1;
  const top = Math.max(0, ...Object.values(counts)), first = Object.keys(counts).filter(k => counts[k] === top);
  const b = w.ballot = { rows: voters.map(p => ({ from: p.id, to: s.votes[p.id] ?? null })), kind: '', out: null, runoff: !!w.cands };
  if (first.length === 1) {
    b.out = first[0]; const wolf = byId(s, b.out).role === 'wolf';
    b.kind = wolf ? 'wolf' : 'citizen'; if (wolf) w.caught = b.out;
  } else { b.kind = w.cands ? 'split' : 'tie'; b.tied = first.length ? first : voters.map(p => p.id); }
  go(s, 'wballot');
}

function afterBallot(s) {
  const b = s.word.ballot;
  if (b.kind === 'tie') startVote(s, b.tied);
  else if (b.kind === 'split') win(s, 'wolf', 'split');
  else if (b.kind === 'citizen') win(s, 'wolf', 'wrong');
  else if (s.settings.comeback) go(s, 'guess');
  else win(s, 'citizen', 'caught');
}

function closeJudge(s) {
  const v = Object.values(s.word.verdicts), yes = v.filter(Boolean).length;
  if (yes > v.length - yes) win(s, 'wolf', 'judged'); else win(s, 'citizen', 'missed');
}

function settle(s) {
  const live = alive(s);
  if (s.phase === 'word' && live.every(p => p.ready)) go(s, 'talk');
  else if (s.phase === 'wvote' && live.every(p => s.votes[p.id])) closeVote(s);
  else if (s.phase === 'wjudge') { // 市民の過半数が「正解」なら逆転。届かないと決まったら終わり
    const n = citizensOf(s).length, v = citizensOf(s).map(p => s.word.verdicts[p.id]).filter(x => x !== undefined), yes = v.filter(Boolean).length;
    if (yes > n / 2) win(s, 'wolf', 'judged'); else if (v.length - yes >= n / 2) win(s, 'citizen', 'missed');
  }
}

/** 1人の操作を反映する。受け付けない操作は何も変えない */
export function actWord(s, me, a, rnd) {
  const w = s.word; if (a.q !== s.qId) return; // 場面が変わる前の操作は捨てる
  if (me.alive) switch (a.do) {
    case 'ready': if (s.phase === 'word') me.ready = true; break;
    case 'say': {
      if (s.phase !== 'talk' || speaker(s) !== me.id) break;
      if (isDraw(s)) { const line = cleanLine(a.line); if (line) nextSpeaker(s, null, line); break; }
      if (byVoice(s)) { nextSpeaker(s, null); break; }
      const text = clean(a.text, HINT_MAX);
      if (text && !saysWord(text, w[me.role])) nextSpeaker(s, text);
      break;
    }
    case 'vote': if (s.phase === 'wvote' && !s.votes[me.id] && a.to !== me.id && candidates(s).includes(a.to)) s.votes[me.id] = a.to; break;
    case 'guess': {
      if (s.phase !== 'guess' || w.caught !== me.id) break;
      const text = clean(a.text, WORD_MAX);
      if (!text && !(a.voice === true && byVoice(s))) break;
      w.guess = { text: text || null }; w.verdicts = {};
      if (text && same(text) === same(w.citizen)) win(s, 'wolf', 'exact'); else go(s, 'wjudge');
      break;
    }
    case 'verdict': if (s.phase === 'wjudge' && me.role === 'citizen' && typeof a.ok === 'boolean') w.verdicts[me.id] ??= a.ok; break;
  }
  if (me.host) switch (a.do) {
    case 'topic': if (s.phase === 'word') startWord(s, rnd); break;
    case 'tovote': if (s.phase === 'talk') startVote(s, null); break;
    case 'next': if (s.phase === 'wballot') { s.removed = null; afterBallot(s); } break;
    case 'force': // 待たずに進める
      if (s.phase === 'word') alive(s).forEach(p => p.ready = true);
      else if (s.phase === 'talk') nextSpeaker(s, null);
      else if (s.phase === 'wvote') closeVote(s);
      else if (s.phase === 'guess') win(s, 'citizen', 'missed');
      else if (s.phase === 'wjudge') closeJudge(s);
      break;
  }
  settle(s);
}

/** 途中で抜けた人のあと始末。p はもう alive ではない */
export function leftWord(s, p) {
  const w = s.word, i = w.order.indexOf(p.id);
  delete s.votes[p.id];
  for (const k in s.votes) if (s.votes[k] === p.id) delete s.votes[k]; // その人への票は入れ直し
  delete w.verdicts[p.id];
  if (w.caught) { // 人狼を見つけたあと。その人狼が抜けたら市民の勝ち
    if (w.caught === p.id || !citizensOf(s).length) win(s, 'citizen', 'caught'); else settle(s);
    return;
  }
  if (s.phase === 'wballot' && w.ballot.kind !== 'tie') return; // もう結果は出ている
  if (alive(s).length < 3 || !wolvesOf(s).length || wolvesOf(s).length >= citizensOf(s).length) return win(s, 'none', 'left');
  w.order.splice(i, 1);
  if (!w.hints.length) citizenFirst(s);
  if (s.phase === 'talk') { if (i < w.idx) w.idx--; else if (i === w.idx) wrap(s); }
  else settle(s);
}

/** その人に見せてよい情報だけを取り出す。自分が人狼かどうかは、本人にもまだ知らせない(「人狼はお題なし」なら、お題がない人は自分で分かる) */
export function viewWord(s, me) {
  const w = s.word, over = s.phase === 'over', late = ['guess', 'wjudge'].includes(s.phase), v = Object.values(w.verdicts);
  return {
    mine: me.role ? w[me.role] : null, blank: !!w.blank, none: !!w.blank && me.role === 'wolf', // none: 自分はお題を知らない人狼
    genre: w.genre ?? null, inks: w.inks ?? {}, order: w.order, round: w.round, turn: s.phase === 'talk' ? speaker(s) : null, hints: w.hints,
    vote: s.phase === 'wvote' ? { cands: candidates(s), runoff: !!w.cands, mine: s.votes[me.id] || null, done: Object.keys(s.votes).length, total: alive(s).length } : null,
    ballot: ['wballot', 'over'].includes(s.phase) ? w.ballot : null,
    caught: w.caught, guess: w.guess,
    judge: s.phase === 'wjudge' ? { can: me.alive && me.role === 'citizen', mine: w.verdicts[me.id] ?? null, yes: v.filter(Boolean).length, no: v.filter(x => !x).length, total: citizensOf(s).length } : null,
    side: late ? me.role : null,
    citizen: over ? w.citizen : null, wolf: over ? w.wolf : null,
  };
}
