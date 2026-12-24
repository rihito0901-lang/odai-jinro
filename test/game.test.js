import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, addPlayer, act, viewFor, skipNeed, startProblem } from '../js/game.js';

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
