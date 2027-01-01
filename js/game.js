// ゲームの進行とルール。画面や通信は知らない純粋な処理だけを置く。
import { TOPICS } from './topics.js?v=12';
import { cleanDrawing } from './draw.js?v=4';
import { clean, shuffle, alive, byId, win, winsOf } from './core.js?v=2';
import { startWord, actWord, leftWord, viewWord, myPairs, mySketches } from './word.js?v=3';

export const LIMITS = { wolves: [1, 5], goal: [1, 20], every: [1, 10], rounds: [1, 10], laps: [1, 5] };
export const MIN_PLAYERS = 3, MIN_COOP = 2, MAX_PLAYERS = 12, ANSWER_MAX = 20, NAME_MAX = 10;

export const defaultSettings = () => ({
  game: 'odai',       // 'odai': お題人狼 / 'word': ワードウルフ / 'draw': お絵描き人狼
  wolfMode: true,     // false: 人狼も投票もなしで、全員で協力してクリアをめざす
  wolves: 1,          // 人狼の人数
  goal: 3,            // 市民の勝ちに必要な一致の数
  voteCall: true,     // 半数が「吊りたい」を選んだら、全員で投票する(スキップなし)
  periodic: 'force',  // 決まった問題数ごとの投票。'off': なし / 'force': 必ず投票(スキップなし) / 'skip': 半数がスキップしたら投票なし
  every: 3,           // 何問ごとに投票するか。前の投票から数える
  catchAll: true,     // true: 人狼を全員見つけたら市民の勝ち / false: 1人見つけたら勝ち
  topics: '',         // 自作のお題(1行に1つ)
  onlyMine: false,    // 自作のお題だけを使う
  // ここからワードウルフ用(人狼の人数は全部のゲームで、逆転チャンスはお絵描き人狼とも共通)
  talk: 'text',       // 'text': 文字で話す / 'voice': 通話で話す
  rounds: 3,          // 投票までに何周話すか
  comeback: true,     // 見つかった人狼が、市民の言葉を当てたら逆転勝ち
  blank: false,       // true: 人狼には近い言葉を配らず、お題なしと伝える
  words: '',          // 自作のペア(1行に2つ)
  onlyMyWords: false, // 自作のペアだけを使う
  // ここからお絵描き人狼用
  laps: 2,            // 投票までに何周描くか
  genre: true,        // お題のジャンルを全員(人狼にも)見せる
  sketches: '',       // 自作のお題(1行に1つ)
  onlyMySketches: false, // 自作のお題だけを使う
});

/** ワードウルフと、それと同じ流れで進むお絵描き人狼か */
const isWord = s => s.settings.game !== 'odai';
const myTopics = s => s.settings.topics.split('\n').map(t => clean(t, 40)).filter(Boolean);

export const maxWolves = n => Math.max(1, Math.floor((n - 1) / 2));
/** スキップや「吊りたい」が成立する人数(半数、端数は切り上げ)。4人なら2人、3人なら2人 */
export const skipNeed = n => Math.ceil(n / 2);

export function createGame(code, hostToken, hostName) {
  const s = { code, phase: 'lobby', settings: defaultSettings(), players: [], seq: 0, deck: [],
    qNo: 0, qId: 0, topic: '', clears: 0, sinceVote: 0, matched: null, votes: {}, ballot: null, outcome: null, removed: null,
    called: false, wants: [], back: null, skippable: false, word: null, usedPairs: [], usedSketches: [], wins: {} };
  addPlayer(s, hostToken, hostName); s.players[0].host = true;
  return s;
}

/** 参加または復帰。満員なら null */
export function addPlayer(s, token, rawName) {
  let p = s.players.find(x => x.token === token);
  if (p) { p.online = true; return p; }
  if (s.players.length >= MAX_PLAYERS) return null;
  const base = clean(rawName, NAME_MAX) || 'ななし'; let name = base;
  for (let i = 2; s.players.some(x => x.name === name); i++) name = base + i;
  p = { id: 'p' + (++s.seq), token, name, host: false, online: true, alive: false, role: null, ready: false, answer: null, out: null };
  s.players.push(p);
  return p;
}

export function setOnline(s, id, on) { const p = byId(s, id); if (p) p.online = on; }

/** なぜ始められないか。始められるなら空文字 */
export function startProblem(s) {
  if (isWord(s)) {
    const n = s.players.length;
    if (n < MIN_PLAYERS) return `あと${MIN_PLAYERS - n}人で始められます`;
    if (s.settings.wolves > maxWolves(n)) return `${n}人なら人狼は${maxWolves(n)}人までです`;
    if (s.settings.game === 'draw') return s.settings.onlyMySketches && !mySketches(s).length ? '自作のお題を1つ以上書いてください' : '';
    return s.settings.onlyMyWords && !myPairs(s).length ? '自作の言葉のペアを1つ以上書いてください' : '';
  }
  const n = s.players.length, coop = !s.settings.wolfMode, min = coop ? MIN_COOP : MIN_PLAYERS;
  if (n < min) return `あと${min - n}人で始められます`;
  if (!coop && s.settings.wolves > maxWolves(n)) return `${n}人なら人狼は${maxWolves(n)}人までです`;
  if (!coop && !s.settings.voteCall && s.settings.periodic === 'off') return '投票のしかたを1つは選んでください';
  if (s.settings.onlyMine && !myTopics(s).length) return '自作のお題を1つ以上書いてください';
  return '';
}

function start(s, rnd) {
  if (isWord(s)) return startWord(s, rnd);
  const order = shuffle(s.players.map(p => p.id), rnd), wolves = new Set(order.slice(0, s.settings.wolfMode ? s.settings.wolves : 0));
  for (const p of s.players) Object.assign(p, { role: wolves.has(p.id) ? 'wolf' : 'citizen', alive: true, ready: false, answer: null, out: null });
  Object.assign(s, { phase: 'roles', deck: [], qNo: 0, clears: 0, sinceVote: 0, votes: {}, ballot: null, outcome: null, removed: null, matched: null, called: false, wants: [], back: null });
  if (!s.settings.wolfMode) nextQuestion(s, rnd); // 役職がないので、すぐ1問目へ
}

function drawTopic(s, rnd) {
  if (!s.deck.length) {
    const mine = myTopics(s);
    s.deck = shuffle([...new Set(s.settings.onlyMine ? mine : [...mine, ...TOPICS])], rnd);
    if (s.deck.length > 1 && s.deck.at(-1) === s.topic) s.deck.unshift(s.deck.pop());
  }
  s.topic = s.deck.pop(); s.qId++;
  for (const p of s.players) p.answer = null;
}

function nextQuestion(s, rnd) { s.phase = 'answer'; s.qNo++; s.matched = null; s.ballot = null; s.removed = null; s.called = false; s.back = null; drawTopic(s, rnd); }

/** 人数による決着を調べる。決着したら true */
function checkCount(s) {
  if (!s.settings.wolfMode) { if (alive(s).length >= MIN_COOP) return false; win(s, 'coop', 'left'); return true; }
  const w = alive(s).filter(p => p.role === 'wolf').length, c = alive(s).length - w;
  const caught = s.players.some(p => p.role === 'wolf' && p.out === 'vote');
  if (w === 0) win(s, 'citizen', caught ? 'caught' : 'left');
  else if (!s.settings.catchAll && caught) win(s, 'citizen', 'caught');
  else if (w >= c) win(s, 'wolf', 'count');
  else return false;
  return true;
}

/** 「吊りたい」を受け付ける場面か。投票は1問につき1回まで */
const canCall = s => s.settings.wolfMode && s.settings.voteCall && !s.called
  && (['answer', 'judge'].includes(s.phase) || (s.phase === 'result' && s.clears < s.settings.goal));

/** 決まった問題数ごとの投票の番か */
const voteDue = s => s.settings.wolfMode && s.settings.periodic !== 'off' && s.sinceVote >= s.settings.every;

/** 結果発表の次。勝ち、投票、次の問題のどれか */
function advance(s, rnd) {
  if (s.clears >= s.settings.goal) win(s, s.settings.wolfMode ? 'citizen' : 'coop', 'goal');
  else if (voteDue(s)) Object.assign(s, { phase: 'vote', votes: {}, back: null, skippable: s.settings.periodic === 'skip' });
  else nextQuestion(s, rnd);
}

/** 投票結果の次。「吊りたい」で中断したときは、止めた場面に戻る */
function afterBallot(s, rnd) {
  if (s.ballot.kind === 'out' && checkCount(s)) return;
  if (!s.back || s.back === 'result') return s.back ? advance(s, rnd) : nextQuestion(s, rnd);
  const out = byId(s, s.ballot.out);
  if (s.back === 'answer' && out) out.answer = null; // 公開前に吊られた人の答えは使わない
  s.phase = s.back; s.back = null; s.ballot = null;
}

function closeVote(s) {
  const forced = !s.skippable, voters = alive(s), counts = {}; let skips = 0;
  for (const p of voters) { const v = s.votes[p.id] ?? 'skip'; if (v === 'skip') skips++; else counts[v] = (counts[v] || 0) + 1; }
  const result = { skips, need: skipNeed(voters.length), skippable: s.skippable, rows: voters.map(p => ({ from: p.id, to: s.votes[p.id] ?? 'skip' })), kind: 'skip', out: null };
  if (forced && skips === voters.length) result.kind = 'tie';
  else if (forced || skips < result.need) {
    const top = Math.max(...Object.values(counts)), first = Object.keys(counts).filter(k => counts[k] === top);
    if (first.length > 1) result.kind = 'tie';
    else { result.kind = 'out'; result.out = first[0]; const p = byId(s, first[0]); p.alive = false; p.out = 'vote'; }
  }
  s.ballot = result; s.sinceVote = 0; s.phase = 'ballot';
}

/** いま「吊りたい」を選んでいる、生きている人。次の問題になっても残る */
const wanting = s => alive(s).filter(p => s.wants.includes(p.id));

/** 全員がそろったら次の場面へ進める */
function settle(s, rnd) {
  const live = alive(s);
  if (canCall(s) && wanting(s).length >= skipNeed(live.length)) { // 半数が「吊りたい」なら強制投票
    Object.assign(s, { back: s.phase, phase: 'vote', votes: {}, called: true, wants: [], skippable: false }); return;
  }
  if (s.phase === 'roles' && live.every(p => p.ready)) nextQuestion(s, rnd);
  else if (s.phase === 'answer' && live.every(p => p.answer !== null)) s.phase = 'judge';
  else if (s.phase === 'vote') {
    const v = live.map(p => s.votes[p.id]);
    if (v.every(Boolean) || s.skippable && v.filter(x => x === 'skip').length >= skipNeed(live.length)) closeVote(s);
  }
}

const inRange = (v, [a, b]) => Number.isInteger(v) && v >= a && v <= b;

function setSettings(s, patch) {
  if (!patch || typeof patch !== 'object') return;
  for (const k of ['wolves', 'goal', 'every', 'rounds', 'laps']) if (inRange(patch[k], LIMITS[k])) s.settings[k] = patch[k];
  for (const k of ['wolfMode', 'voteCall', 'catchAll', 'onlyMine', 'comeback', 'blank', 'onlyMyWords', 'genre', 'onlyMySketches']) if (typeof patch[k] === 'boolean') s.settings[k] = patch[k];
  if (['off', 'force', 'skip'].includes(patch.periodic)) s.settings.periodic = patch.periodic;
  if (['odai', 'word', 'draw'].includes(patch.game)) s.settings.game = patch.game;
  if (['text', 'voice'].includes(patch.talk)) s.settings.talk = patch.talk;
  if (typeof patch.words === 'string') s.settings.words = patch.words.slice(0, 4000);
  if (typeof patch.sketches === 'string') s.settings.sketches = patch.sketches.slice(0, 4000);
  if (typeof patch.topics === 'string') s.settings.topics = patch.topics.slice(0, 4000);
}

/** 1人の操作を反映する。受け付けない操作は何も変えない */
export function act(s, pid, a, rnd = Math.random) {
  const me = byId(s, pid); if (!me || !a || typeof a !== 'object') return;
  const gm = me.host;
  if (isWord(s) && !['lobby', 'over'].includes(s.phase) && !['leave', 'kick'].includes(a.do)) return actWord(s, me, a, rnd);
  switch (a.do) {
    case 'ready': if (s.phase === 'roles' && me.alive) me.ready = true; break;
    case 'answer': {
      const value = a.draw ? cleanDrawing(a.draw) : clean(a.text, ANSWER_MAX); // 文字なら文字列、絵なら線の配列
      if (s.phase === 'answer' && me.alive && me.answer === null && a.q === s.qId && value) me.answer = value;
      break;
    }
    case 'call':
      if (a.q === s.qId && me.alive && canCall(s) && typeof a.on === 'boolean') s.wants = s.wants.filter(id => id !== pid).concat(a.on ? pid : []);
      break;
    case 'vote':
      if (s.phase === 'vote' && me.alive && a.q === s.qId && !s.votes[pid] && ((a.to === 'skip' && s.skippable) || (a.to !== pid && byId(s, a.to)?.alive))) s.votes[pid] = a.to;
      break;
    case 'leave': if (!gm) return remove(s, pid, rnd); break;
  }
  if (gm) switch (a.do) {
    case 'settings': if (s.phase === 'lobby') setSettings(s, a.patch); break;
    case 'start': if (s.phase === 'lobby' && !startProblem(s)) start(s, rnd); break;
    case 'topic': if (s.phase === 'answer' && a.q === s.qId) drawTopic(s, rnd); break;
    case 'force': // 待たずに進める
      if (s.phase === 'roles') alive(s).forEach(p => p.ready = true);
      else if (s.phase === 'answer' && a.q === s.qId) s.phase = 'judge';
      else if (s.phase === 'vote') closeVote(s);
      break;
    case 'judge':
      if (s.phase !== 'judge' || a.q !== s.qId || typeof a.match !== 'boolean') break;
      s.matched = a.match; s.sinceVote++; if (a.match) s.clears++;
      s.phase = 'result';
      break;
    case 'next':
      if (s.phase === 'result') advance(s, rnd);
      else if (s.phase === 'ballot') afterBallot(s, rnd);
      break;
    case 'finish': if (s.phase === 'result' && !s.settings.wolfMode) win(s, 'coop', s.clears >= s.settings.goal ? 'goal' : 'stop'); break;
    case 'kick': if (a.id !== pid) return remove(s, a.id, rnd); break;
    case 'lobby':
      if (s.phase !== 'over') break;
      s.phase = 'lobby'; s.outcome = null; s.word = null; s.removed = null;
      s.players = s.players.filter(p => p.online);
      for (const p of s.players) Object.assign(p, { role: null, alive: false, answer: null, out: null });
      break;
  }
  settle(s, rnd);
}

/** 退出。ゲーム中なら脱落として扱い、人数の決着も調べる */
function remove(s, id, rnd) {
  const p = byId(s, id); if (!p || p.host) return;
  if (s.phase === 'lobby' || !p.role) { s.players = s.players.filter(x => x !== p); return; }
  if (s.phase === 'over') { p.online = false; return; }
  if (!p.alive) return;
  p.alive = false; p.out = 'left'; s.removed = p.id;
  if (isWord(s)) return leftWord(s, p);
  delete s.votes[id];
  for (const k in s.votes) if (s.votes[k] === id) delete s.votes[k]; // その人への票は入れ直し
  if (s.phase === 'ballot' && s.ballot.kind === 'out') return;       // 投票結果を見せてから決着を調べる
  if (!checkCount(s)) settle(s, rnd);
}

/** その人に見せてよい情報だけを取り出す */
export function viewFor(s, pid) {
  const me = byId(s, pid); if (!me) return null;
  const word = isWord(s), over = s.phase === 'over', shown = ['judge', 'result'].includes(s.phase), n = alive(s).length;
  return {
    code: s.code, phase: s.phase, qNo: s.qNo, qId: s.qId, topic: s.topic, clears: s.clears, matched: s.matched, removed: s.removed,
    settings: me.host ? s.settings : { ...s.settings, topics: '', words: '', sketches: '' },
    myTopicCount: myTopics(s).length, myPairCount: myPairs(s).length, mySketchCount: mySketches(s).length, word: s.word ? viewWord(s, me) : null,
    untilVote: s.settings.wolfMode && s.settings.periodic !== 'off' ? Math.max(0, s.settings.every - s.sinceVote) : null, // null: 決まった投票はない
    problem: s.phase === 'lobby' ? startProblem(s) : '',
    outcome: s.outcome,
    call: canCall(s) ? { count: wanting(s).length, need: skipNeed(n), mine: s.wants.includes(pid) } : null, called: s.called,
    ballot: ['ballot', 'over'].includes(s.phase) ? s.ballot : null,
    vote: s.phase === 'vote' ? { skippable: s.skippable, called: !!s.back, done: Object.keys(s.votes).length, total: n, skips: Object.values(s.votes).filter(v => v === 'skip').length, need: skipNeed(n), mine: s.votes[pid] || null } : null,
    me: { id: me.id, name: me.name, host: me.host, alive: me.alive, role: word && !over ? null : me.role, ready: me.ready, answer: me.answer,
      mates: !word && me.role === 'wolf' ? s.players.filter(p => p.role === 'wolf' && p !== me).map(p => p.name) : [] },
    players: s.players.map(p => ({
      id: p.id, name: p.name, wins: winsOf(s, p), host: p.host, online: p.online, alive: p.alive, out: p.out, playing: !!p.role,
      done: s.phase === 'answer' ? p.answer !== null : ['roles', 'word'].includes(s.phase) ? p.ready : s.phase === 'wjudge' ? p.id in s.word.verdicts : ['vote', 'wvote'].includes(s.phase) ? !!s.votes[p.id] : false,
      role: over || p.out === 'vote' || word && s.word?.caught === p.id ? p.role : null,
      answer: shown ? p.answer : null,
    })),
  };
}
