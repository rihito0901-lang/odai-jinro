import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, addPlayer, act, viewFor, skipNeed, startProblem } from '../js/game.js';
import { PAIRS } from '../js/words.js';
import { SKETCHES } from '../js/sketches.js';

const setup = (n, patch = {}) => {
  const s = createGame('ABCDE', 't1', 'P');
  for (let i = 2; i <= n; i++) addPlayer(s, 't' + i, 'P');
  act(s, 'p1', { do: 'settings', patch: { periodic: 'every' in patch ? 'skip' : 'off', voteCall: !('every' in patch), ...patch } }); act(s, 'p1', { do: 'start' });
  return s;
};
const live = s => s.players.filter(p => p.alive);
const wolves = s => live(s).filter(p => p.role === 'wolf'), citizens = s => live(s).filter(p => p.role === 'citizen');
const ready = s => live(s).forEach(p => act(s, p.id, { do: 'ready' }));
const round = (s, match) => {
  live(s).forEach(p => act(s, p.id, { do: 'answer', q: s.qId, text: 'あお' }));
  assert.equal(s.phase, 'judge'); act(s, 'p1', { do: 'judge', q: s.qId, match }); act(s, 'p1', { do: 'next' });
};
const vote = (s, pick) => { for (const p of live(s)) act(s, p.id, { do: 'vote', q: s.qId, to: pick(p) }); };
const lynch = (s, target) => vote(s, p => p === target ? live(s).find(x => x !== p).id : target.id);

test('決めた数だけ一致したら市民の勝ち', () => {
  const s = setup(3, { goal: 2, every: 5 }); ready(s);
  round(s, true); round(s, false); assert.equal(s.clears, 1); round(s, true);
  assert.deepEqual(s.outcome, { side: 'citizen', reason: 'goal' });
});
test('決めた問題数ごとに投票になる', () => {
  const s = setup(4, { every: 2 }); ready(s); round(s, false); assert.equal(s.phase, 'answer'); round(s, false); assert.equal(s.phase, 'vote');
});
test('スキップは半数で成立(3人なら2人)', () => {
  assert.deepEqual([3, 4, 5, 6].map(skipNeed), [2, 2, 3, 3]);
  const s = setup(3, { every: 1 }); ready(s); round(s, false);
  act(s, 'p1', { do: 'vote', q: s.qId, to: 'skip' }); assert.equal(s.phase, 'vote');
  act(s, 'p2', { do: 'vote', q: s.qId, to: 'skip' }); assert.equal(s.ballot.kind, 'skip');
  act(s, 'p1', { do: 'next' }); assert.equal(s.phase, 'answer'); assert.equal(live(s).length, 3);
});
test('人狼が釣れたら市民の勝ち', () => {
  const s = setup(4, { every: 1 }); ready(s); round(s, false); lynch(s, wolves(s)[0]);
  assert.equal(s.phase, 'ballot'); act(s, 'p1', { do: 'next' }); assert.deepEqual(s.outcome, { side: 'citizen', reason: 'caught' });
});
test('市民が釣れたら続行、同数になれば人狼の勝ち', () => {
  const s = setup(4, { every: 1 }); ready(s); round(s, false); lynch(s, citizens(s)[0]); act(s, 'p1', { do: 'next' });
  assert.equal(s.phase, 'answer'); round(s, false); lynch(s, citizens(s)[0]); act(s, 'p1', { do: 'next' });
  assert.deepEqual(s.outcome, { side: 'wolf', reason: 'count' });
});
test('人狼2人と市民2人でも人狼の勝ち', () => {
  const s = setup(5, { every: 1, wolves: 2 }); ready(s); round(s, false); lynch(s, citizens(s)[0]); act(s, 'p1', { do: 'next' });
  assert.equal(s.outcome.side, 'wolf');
});
test('人狼が複数のときの決着は設定に従う', () => {
  for (const catchAll of [true, false]) {
    const s = setup(6, { every: 1, wolves: 2, catchAll }); ready(s); round(s, false); lynch(s, wolves(s)[0]); act(s, 'p1', { do: 'next' });
    assert.equal(s.phase, catchAll ? 'answer' : 'over');
  }
});
test('同数の投票ならだれも脱落しない', () => {
  const s = setup(4, { every: 1 }); ready(s); round(s, false); vote(s, p => ['p1', 'p2'].includes(p.id) ? 'p3' : 'p1');
  assert.equal(s.ballot.kind, 'tie'); assert.equal(live(s).length, 4);
});
test('脱落したGMも進行できる', () => {
  let s; do { s = setup(5, { every: 1 }); } while (s.players[0].role === 'wolf');
  ready(s); round(s, false); lynch(s, s.players[0]); act(s, 'p1', { do: 'next' }); assert.equal(s.phase, 'answer');
  round(s, true); assert.equal(s.clears, 1); act(s, 'p1', { do: 'vote', q: s.qId, to: 'p2' }); assert.deepEqual(s.votes, {});
});
test('他人の役職と回答は公開まで見えない', () => {
  const s = setup(4); ready(s); act(s, 'p2', { do: 'answer', q: s.qId, text: 'ひみつ' });
  const c = citizens(s).find(p => p.id !== 'p2'), json = JSON.stringify(viewFor(s, c.id));
  assert.ok(!json.includes('ひみつ')); assert.ok(!json.includes('"wolf"')); assert.ok(!json.includes('token'));
});
test('GM以外は進行できず、古いお題への回答は無視する', () => {
  const s = setup(3); ready(s); const old = s.qId;
  act(s, 'p2', { do: 'force', q: old }); assert.equal(s.phase, 'answer');
  act(s, 'p1', { do: 'topic', q: old }); act(s, 'p2', { do: 'answer', q: old, text: 'あお' });
  assert.equal(s.players[1].answer, null); assert.equal(s.qNo, 1);
});
test('抜けた人を待たずに進み、人数で決着もする', () => {
  const s = setup(5); ready(s); const [a, b, c] = citizens(s).filter(p => !p.host);
  live(s).filter(p => p !== a).forEach(p => act(s, p.id, { do: 'answer', q: s.qId, text: 'x' }));
  act(s, a.id, { do: 'leave' }); assert.equal(s.phase, 'judge');
  act(s, 'p1', { do: 'kick', id: b.id }); assert.equal(s.phase, 'judge');
  if (c) { act(s, 'p1', { do: 'kick', id: c.id }); assert.equal(s.outcome.side, 'wolf'); }
});
test('途中参加は観戦になり、次のゲームから入る', () => {
  const s = setup(3, { goal: 1 }); ready(s); const p = addPlayer(s, 'late', 'おそい'); assert.equal(p.alive, false);
  round(s, true); act(s, 'p1', { do: 'lobby' }); act(s, 'p1', { do: 'start' }); assert.equal(live(s).length, 4);
});
test('人数に対して人狼が多すぎると始められない', () => {
  const s = createGame('A', 't', 'P'); assert.ok(startProblem(s)); addPlayer(s, 'b', 'P'); addPlayer(s, 'c', 'P');
  assert.equal(startProblem(s), ''); act(s, 'p1', { do: 'settings', patch: { wolves: 2 } }); assert.ok(startProblem(s));
});
test('お題に重複がない', async () => {
  const { TOPICS } = await import('../js/topics.js');
  assert.equal(new Set(TOPICS).size, TOPICS.length);
  assert.ok(!TOPICS.some(t => t.split('？').length > 2 || t.includes('派？'))); // 選択肢で絞るお題は入れない
  assert.ok(!TOPICS.some(t => t.startsWith('好きな'))); // 選択肢が広すぎるお題は入れない
  assert.ok(TOPICS.every(t => t.length <= 40 && !t.includes('undefined'))); assert.ok(!TOPICS.some(t => t.startsWith('おばけ')));
});
test('人狼なしなら2人から遊べて、役職も投票もない', () => {
  const s = setup(2, { goal: 2, every: 1, wolfMode: false });
  assert.equal(s.phase, 'answer'); assert.equal(wolves(s).length, 0);
  round(s, false); assert.equal(s.phase, 'answer'); round(s, true); round(s, true);
  assert.deepEqual(s.outcome, { side: 'coop', reason: 'goal' }); assert.equal(s.qNo, 3);
});
test('人狼なしは途中で終えられ、1人になったら終わる', () => {
  let s = setup(2, { wolfMode: false }); live(s).forEach(p => act(s, p.id, { do: 'answer', q: s.qId, text: 'x' }));
  act(s, 'p1', { do: 'judge', q: s.qId, match: true }); act(s, 'p2', { do: 'finish' }); assert.equal(s.phase, 'result');
  act(s, 'p1', { do: 'finish' }); assert.deepEqual(s.outcome, { side: 'coop', reason: 'stop' });
  s = setup(3, { wolfMode: false }); act(s, 'p3', { do: 'leave' }); assert.equal(s.phase, 'answer');
  act(s, 'p2', { do: 'leave' }); assert.deepEqual(s.outcome, { side: 'coop', reason: 'left' });
});
test('人狼ありは2人では始められない', () => { assert.equal(setup(2).phase, 'lobby'); });
const answerAll = s => live(s).forEach(p => act(s, p.id, { do: 'answer', q: s.qId, text: 'x' }));
const call = s => live(s).slice(0, skipNeed(live(s).length)).forEach(p => act(s, p.id, { do: 'call', q: s.qId, on: true }));
test('半数の「吊りたい」で全員投票になり、スキップできず、1問に1回まで', () => {
  const s = setup(5); ready(s); act(s, 'p2', { do: 'answer', q: s.qId, text: 'あお' });
  const q = s.qId; for (const id of ['p3', 'p4']) act(s, id, { do: 'call', q, on: true }); assert.equal(s.phase, 'answer');
  act(s, 'p4', { do: 'call', q, on: false }); act(s, 'p5', { do: 'call', q, on: true }); assert.equal(s.phase, 'answer');
  act(s, 'p1', { do: 'call', q, on: true }); assert.equal(s.phase, 'vote');
  act(s, 'p1', { do: 'vote', q, to: 'skip' }); assert.deepEqual(s.votes, {});
  const target = citizens(s).find(p => p.id === 'p2') || citizens(s)[0]; lynch(s, target); assert.equal(s.ballot.out, target.id);
  act(s, 'p1', { do: 'next' }); assert.equal(s.phase, 'answer'); assert.equal(s.qId, q); assert.equal(target.answer, null);
  call(s); assert.equal(s.phase, 'answer'); assert.deepEqual(s.wants, []);
  answerAll(s); assert.equal(s.phase, 'judge');
});
test('判定の前と後にも吊れて、人狼が釣れたら市民の勝ち', () => {
  for (const at of ['judge', 'result']) {
    const s = setup(4); ready(s); answerAll(s); if (at === 'result') act(s, 'p1', { do: 'judge', q: s.qId, match: false });
    call(s); vote(s, p => ['p1', 'p2'].includes(p.id) ? 'p3' : 'p1'); assert.equal(s.ballot.kind, 'tie');
    const n = s.qNo; act(s, 'p1', { do: 'next' }); assert.equal(s.phase, at === 'judge' ? 'judge' : 'answer');
    if (at === 'judge') { act(s, 'p1', { do: 'judge', q: s.qId, match: false }); act(s, 'p1', { do: 'next' }); }
    assert.equal(s.qNo, n + 1); call(s); lynch(s, wolves(s)[0]); act(s, 'p1', { do: 'next' });
    assert.deepEqual(s.outcome, { side: 'citizen', reason: 'caught' });
  }
});
test('問題数が進んでも、自動では投票にならない', () => { const s = setup(4); ready(s); for (let i = 0; i < 5; i++) round(s, false); assert.equal(s.phase, 'answer'); });
test('絵で回答でき、おかしな絵は受け付けない', () => {
  const s = setup(3); ready(s); const q = s.qId, draw = [{ c: 1, p: [0, 0, 600, 400] }];
  for (const bad of [[], [{ c: 9, p: [1, 1] }], [{ c: 0, p: [1] }], [{ c: 0, p: ['"', 1] }], [{ c: 0, p: [601, 1] }], [{ c: 0, p: Array(4002).fill(1) }], 'x'])
    act(s, 'p2', { do: 'answer', q, draw: bad });
  assert.equal(s.players[1].answer, null); act(s, 'p2', { do: 'answer', q, draw }); assert.deepEqual(s.players[1].answer, draw);
  assert.ok(!JSON.stringify(viewFor(s, 'p3')).includes('600,400')); act(s, 'p1', { do: 'force', q }); assert.deepEqual(viewFor(s, 'p3').players[1].answer, draw);
});
test('「吊りたい」は次の問題に残り、人が抜けて半数になっても始まる', () => {
  let s; do { s = setup(5); ready(s); } while (s.players[4].role === 'wolf');
  act(s, 'p2', { do: 'call', q: s.qId, on: true }); round(s, false); act(s, 'p3', { do: 'call', q: s.qId, on: true });
  assert.equal(s.phase, 'answer'); assert.equal(viewFor(s, 'p1').call.count, 2); act(s, 'p5', { do: 'leave' }); assert.equal(s.phase, 'vote');
});
test('決まった問題数で強制投票になり、スキップできない', () => {
  const s = setup(5, { every: 2, periodic: 'force' }); ready(s); round(s, false); assert.equal(s.phase, 'answer'); round(s, false); assert.equal(s.phase, 'vote');
  act(s, 'p1', { do: 'vote', q: s.qId, to: 'skip' }); assert.deepEqual(s.votes, {});
  lynch(s, citizens(s)[0]); assert.equal(s.ballot.kind, 'out'); act(s, 'p1', { do: 'next' }); assert.equal(s.phase, 'answer');
  round(s, false); round(s, false); assert.equal(s.phase, 'vote');
});
test('強制投票と「吊りたい」は一緒に使え、数え直しになる', () => {
  const s = setup(6, { every: 2, periodic: 'force', voteCall: true }); ready(s); round(s, false); call(s); assert.equal(s.phase, 'vote');
  lynch(s, citizens(s)[0]); act(s, 'p1', { do: 'next' }); assert.equal(s.phase, 'answer');
  round(s, false); assert.equal(s.phase, 'answer'); round(s, false); assert.equal(s.phase, 'vote'); assert.equal(viewFor(s, 'p1').vote.called, false);
});
test('投票のしかたが1つもないと始められない', () => { assert.equal(setup(4, { voteCall: false, periodic: 'off' }).phase, 'lobby'); });

// ---- ワードウルフ ----
const word = (n, patch = {}) => {
  const s = createGame('ABCDE', 't1', 'P'); for (let i = 2; i <= n; i++) addPlayer(s, 't' + i, 'P');
  act(s, 'p1', { do: 'settings', patch: { game: 'word', words: 'ハンバーガー、サンドイッチ', onlyMyWords: true, ...patch } }); act(s, 'p1', { do: 'start' });
  return s;
};
const go = (s, id, a) => act(s, id, { q: s.qId, ...a });
const allReady = s => { for (const p of live(s)) go(s, p.id, { do: 'ready' }); };
const speak = (s, text = 'おいしい') => go(s, s.word.order[s.word.idx], { do: 'say', text });
const talkAll = s => { allReady(s); while (s.phase === 'talk') speak(s); };
const elect = (s, target) => { const q = s.qId; for (const p of live(s)) act(s, p.id, { q, do: 'vote', to: p === target ? live(s).find(x => x !== p).id : target.id }); };
const toGuess = (n = 4, patch) => { const s = word(n, patch); talkAll(s); const w = wolves(s)[0]; elect(s, w); go(s, 'p1', { do: 'next' }); return [s, w]; };

test('ワードウルフ: 人狼だけ違う言葉で、本人にも役職を知らせない', () => {
  const s = word(4), views = s.players.map(p => viewFor(s, p.id)), odd = views.filter(v => v.word.mine === s.word.wolf);
  assert.equal(odd.length, 1); assert.notEqual(s.word.citizen, s.word.wolf);
  for (const v of views) {
    assert.equal(v.me.role, null); assert.ok(v.players.every(p => p.role === null)); assert.equal(v.word.side, null);
    assert.ok(!JSON.stringify(v).includes(v.word.mine === s.word.wolf ? s.word.citizen : s.word.wolf) || v.me.host); // GMは自作のペアを書いた本人
    assert.deepEqual(v.me.mates, []);
  }
});
test('ワードウルフ: 決めた周数を順番に話したら投票', () => {
  const s = word(4, { rounds: 2 }); allReady(s); assert.equal(s.phase, 'talk'); const first = s.word.order[0];
  go(s, s.word.order[1], { do: 'say', text: 'わりこみ' }); assert.equal(s.word.hints.length, 0);
  go(s, first, { do: 'say', text: 'これは' + s.word[s.players.find(p => p.id === first).role] }); assert.equal(s.word.hints.length, 0); // 言葉そのものは書けない
  for (let i = 0; i < 8; i++) { assert.equal(s.phase, 'talk'); speak(s); }
  assert.equal(s.phase, 'wvote'); assert.deepEqual(s.word.hints.map(h => h.id), [...s.word.order, ...s.word.order]);
});
test('ワードウルフ: 市民を選んだら人狼の勝ちで、人狼に1勝', () => {
  const s = word(4); talkAll(s); const w = wolves(s)[0]; elect(s, citizens(s)[0]); go(s, 'p1', { do: 'next' });
  assert.deepEqual(s.outcome, { side: 'wolf', reason: 'wrong' });
  for (const p of viewFor(s, 'p1').players) assert.equal(p.wins, p.id === w.id ? 1 : 0);
});
test('ワードウルフ: 逆転チャンスなしなら、見つけた時点で市民の勝ち', () => {
  const s = word(4, { comeback: false }); talkAll(s); elect(s, wolves(s)[0]); go(s, 'p1', { do: 'next' });
  assert.deepEqual(s.outcome, { side: 'citizen', reason: 'caught' });
});
test('ワードウルフ: 完全一致なら判断なしで逆転', () => {
  const [s, w] = toGuess(); assert.equal(s.phase, 'guess');
  go(s, citizens(s)[0].id, { do: 'guess', text: s.word.citizen }); assert.equal(s.phase, 'guess');
  go(s, w.id, { do: 'guess', text: ' ' + s.word.citizen }); assert.deepEqual(s.outcome, { side: 'wolf', reason: 'exact' });
});
test('ワードウルフ: 書き方が違えば市民の過半数で決める', () => {
  for (const ok of [true, false]) {
    const [s, w] = toGuess(); go(s, w.id, { do: 'guess', text: 'ばーがー' }); assert.equal(s.phase, 'wjudge');
    assert.ok(!JSON.stringify({ ...viewFor(s, w.id), settings: 0 }).includes(s.word.citizen));
    go(s, w.id, { do: 'verdict', ok: true }); assert.deepEqual(s.word.verdicts, {});
    const c = citizens(s); go(s, c[0].id, { do: 'verdict', ok }); assert.equal(s.phase, 'wjudge'); go(s, c[1].id, { do: 'verdict', ok });
    assert.equal(s.outcome.side, ok ? 'wolf' : 'citizen');
  }
});
test('ワードウルフ: 声で答えられるのは通話のときだけ', () => {
  for (const talk of ['text', 'voice']) { const [s, w] = toGuess(4, { talk }); go(s, w.id, { do: 'guess', voice: true }); assert.equal(s.phase, talk === 'voice' ? 'wjudge' : 'guess'); }
});
test('ワードウルフ: 同票なら決選投票、また割れたら人狼の勝ち', () => {
  const s = word(4); talkAll(s); const split = () => { const q = s.qId; for (const p of live(s)) act(s, p.id, { q, do: 'vote', to: ['p1', 'p3'].includes(p.id) ? 'p2' : 'p1' }); };
  split(); assert.equal(s.word.ballot.kind, 'tie'); go(s, 'p1', { do: 'next' });
  assert.deepEqual([...viewFor(s, 'p3').word.vote.cands].sort(), ['p1', 'p2']); go(s, 'p3', { do: 'vote', to: 'p4' }); assert.deepEqual(s.votes, {});
  split(); go(s, 'p1', { do: 'next' }); assert.deepEqual(s.outcome, { side: 'wolf', reason: 'split' });
});
test('ワードウルフ: だれがいつ抜けても止まらない', () => {
  for (let i = 0; i < 400; i++) {
    const s = word(3 + i % 4, { rounds: 2 }), steps = i % 23;
    allReady(s); for (let k = 0; k < steps && s.phase === 'talk'; k++) speak(s);
    const gone = s.players[1 + i % (s.players.length - 1)]; act(s, gone.id, { do: 'leave' });
    if (s.phase === 'over') { assert.equal(s.outcome.side, 'none'); continue; }
    assert.ok(!s.word.order.includes(gone.id));
    for (let k = 0; k < 40 && s.phase !== 'over'; k++) {
      s.players.forEach(p => viewFor(s, p.id));
      if (s.phase === 'talk') speak(s); else go(s, 'p1', { do: s.phase === 'wballot' ? 'next' : 'force' });
    }
    assert.equal(s.phase, 'over');
  }
});
test('ワードウルフ: 見つかった人狼が抜けたら市民の勝ち', () => {
  let s, w; do { [s, w] = toGuess(); } while (w.host); act(s, w.id, { do: 'leave' }); assert.deepEqual(s.outcome, { side: 'citizen', reason: 'caught' });
});
test('ワードウルフ: 勝利数はゲーム別で、入り直しても残る。同じペアは続けて出ない', () => {
  const s = word(4, { words: 'あ、い\nう、え', comeback: false }); const w1 = [s.word.citizen, s.word.wolf].sort().join('');
  talkAll(s); elect(s, wolves(s)[0]); go(s, 'p1', { do: 'next' }); const winner = s.players.find(p => p.role === 'citizen' && !p.host), { token } = winner;
  go(s, 'p1', { do: 'lobby' }); act(s, winner.id, { do: 'leave' }); const back = addPlayer(s, token, 'P');
  const wins = () => viewFor(s, 'p1').players.find(p => p.id === back.id).wins; assert.equal(wins(), 1);
  act(s, 'p1', { do: 'settings', patch: { game: 'odai' } }); assert.equal(wins(), 0); act(s, 'p1', { do: 'settings', patch: { game: 'word' } });
  act(s, 'p1', { do: 'start' }); assert.notEqual([s.word.citizen, s.word.wolf].sort().join(''), w1);
});
test('ワードウルフ: 用意したペアに重複や書き間違いがない', () => {
  const keys = PAIRS.map(p => { assert.equal(p.length, 2); assert.ok(p[0] && p[1] && p[0] !== p[1]); return [...p].sort().join('/'); });
  assert.equal(new Set(keys).size, keys.length);
});
test('ワードウルフ: 「お題なし」なら人狼に言葉を配らず、最初に話すのは市民', () => {
  for (let i = 0; i < 60; i++) {
    const s = word(5, { blank: true, wolves: 1 + i % 2, words: 'ラーメン', comeback: true }), w = wolves(s)[0], c = citizens(s)[0];
    assert.equal(s.word.citizen, 'ラーメン'); assert.equal(s.players.find(p => p.id === s.word.order[0]).role, 'citizen');
    const v = viewFor(s, w.id); assert.equal(v.word.none, true); assert.equal(v.word.mine, null);
    if (!w.host) assert.ok(!JSON.stringify(v).includes('ラーメン'));
    assert.equal(viewFor(s, c.id).word.none, false); assert.equal(viewFor(s, c.id).word.mine, 'ラーメン');
    const first = s.players.find(p => p.id === s.word.order[0]);
    if (!first.host && i % 2 === 0) { act(s, first.id, { do: 'leave' }); assert.equal(s.players.find(p => p.id === s.word.order[0]).role, 'citizen'); }
    talkAll(s); elect(s, w); go(s, 'p1', { do: 'next' }); go(s, w.id, { do: 'guess', text: 'ラーメン' }); assert.deepEqual(s.outcome, { side: 'wolf', reason: 'exact' });
  }
});

// ---- お絵描き人狼 ----
const sketch = (n, patch = {}) => word(n, { game: 'draw', sketches: 'ネコ、動物', onlyMySketches: true, ...patch });
const stroke = (s, line = [10, 10, 50, 60]) => go(s, s.word.order[s.word.idx], { do: 'say', line });
const sketchAll = s => { allReady(s); while (s.phase === 'talk') stroke(s); };

test('お絵描き人狼: 人狼だけお題を知らず、ジャンルは設定に従う。最初は市民', () => {
  for (let i = 0; i < 60; i++) {
    const genre = i % 2 === 0, s = sketch(5, { genre, wolves: 1 + i % 2 }), w = wolves(s)[0], v = viewFor(s, w.id);
    assert.equal(s.players.find(p => p.id === s.word.order[0]).role, 'citizen');
    assert.equal(v.word.none, true); assert.equal(v.word.mine, null); assert.equal(v.word.genre, genre ? '動物' : null);
    if (!w.host) assert.ok(!JSON.stringify(v).includes('ネコ'));
    assert.equal(viewFor(s, citizens(s)[0].id).word.mine, 'ネコ');
  }
});
test('お絵描き人狼: 自分の番に一筆だけ描け、決めた周数で投票', () => {
  const s = sketch(3, { laps: 2 }); allReady(s);
  const [first, second] = s.word.order; go(s, second, { do: 'say', line: [1, 1] }); assert.equal(s.word.hints.length, 0);
  for (const bad of [undefined, [], [1], [1, 9999], [1.5, 2], ['<b>', 2], [[1, 2], [3, 4]], Array(1002).fill(1)]) go(s, first, { do: 'say', line: bad, text: 'ネコ' });
  assert.equal(s.word.hints.length, 0); stroke(s); assert.deepEqual(viewFor(s, second).word.hints, [{ id: first, round: 1, text: null, line: [10, 10, 50, 60] }]);
  const q = s.qId - 1; act(s, first, { q, do: 'say', line: [1, 1] }); assert.equal(s.word.hints.length, 1);
  for (let i = 0; i < 5; i++) { assert.equal(s.phase, 'talk'); stroke(s); } assert.equal(s.phase, 'wvote');
});
test('お絵描き人狼: お題を当てたら逆転、声では答えられず、勝利数は別に数える', () => {
  const s = sketch(4, { talk: 'voice' }); s.wins['t:t1'] = { odai: 2, word: 0 }; sketchAll(s); const w = wolves(s)[0]; elect(s, w); go(s, 'p1', { do: 'next' });
  go(s, w.id, { do: 'guess', voice: true }); assert.equal(s.phase, 'guess'); go(s, w.id, { do: 'guess', text: 'ネコ' });
  assert.deepEqual(s.outcome, { side: 'wolf', reason: 'exact' }); assert.equal(viewFor(s, 'p1').players.find(p => p.id === w.id).wins, 1);
});
test('お絵描き人狼: 描いている途中で人が抜けても最後まで進む', () => {
  for (let i = 0; i < 100; i++) {
    const s = sketch(4 + i % 3); allReady(s); for (let k = 0; k < i % 8; k++) stroke(s);
    act(s, s.players[1 + i % (s.players.length - 1)].id, { do: 'leave' });
    for (let k = 0; k < 40 && s.phase !== 'over'; k++) { if (s.phase === 'talk') stroke(s); else go(s, 'p1', { do: s.phase === 'wballot' ? 'next' : 'force' }); }
    assert.equal(s.phase, 'over');
  }
});
test('お絵描き人狼: 用意したお題に重複や書き間違いがない', () => {
  for (const [w, g] of SKETCHES) assert.ok(w && g && [...w].length <= 20, w);
  assert.equal(new Set(SKETCHES.map(x => x[0])).size, SKETCHES.length);
});
