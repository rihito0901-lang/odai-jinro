import { createGame, addPlayer, setOnline, act, viewFor, maxWolves, defaultSettings, LIMITS, NAME_MAX, ANSWER_MAX, MAX_PLAYERS } from './game.js?v=11';
import { serve, join, newCode, canOnline, CODE_LENGTH } from './net.js?v=3';
import { cover } from './art.js';
import { svg, pad, COLORS, NAMES } from './draw.js?v=3';

const $ = id => document.getElementById(id), app = $('app'), bar = $('bar');
const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---- 端末への保存(プライベートブラウズなどで使えないときは無視) ----
const box = store => ({
  get(k) { try { return JSON.parse(store().getItem('oj.' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? store().removeItem('oj.' + k) : store().setItem('oj.' + k, JSON.stringify(v)); } catch { /* 保存できなくても遊べる */ } },
});
const local = box(() => localStorage), tab = box(() => sessionStorage);
const token = local.get('token') || crypto.randomUUID(); local.set('token', token);
const HOST_KEEP = 6 * 3600e3;
const savedHost = () => { const h = local.get('host2'); return h && Date.now() - h.at < HOST_KEEP ? h.state : null; };

// ---- 状態 ----
let view = null, status = '', busy = '', error = '', session = null; // session: { act, leave }
let draft = { q: 0, text: '', strokes: [] }, mode = local.get('mode') === 'draw' ? 'draw' : 'text', color = 0, redraw = null;
let peek = false, pick = null, scene = '';
const invited = (location.hash.slice(1).toUpperCase().match(/^[A-Z0-9]+$/) || [''])[0].slice(0, CODE_LENGTH);
const inviteUrl = () => location.origin + location.pathname + '#' + view.code;

let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').className = '', 2200); }

function setView(v) {
  if (!view || v.phase !== view.phase || v.qId !== view.qId) { peek = false; pick = null; }
  if (draft.q !== v.qId) draft = { q: v.qId, text: '', strokes: [] };
  view = v; render();
}

// ---- 部屋を開く・入る ----
async function openRoom(state, resume) {
  busy = resume ? '部屋を開き直しています。最大1分ほどかかります' : '部屋を作っています'; error = ''; render();
  const hostId = state.players.find(p => p.host).id; let room = null, closed = false; const sent = new Map();
  const publish = () => {
    if (closed) return;
    local.set('host2', { at: Date.now(), state });
    for (const p of state.players) if (!p.host && p.online && room) {
      const v = viewFor(state, p.id), key = JSON.stringify(v);
      if (sent.get(p.id) !== key) { sent.set(p.id, key); room.send(p.id, { t: 'view', view: v }); } // 同じ画面は送り直さない
    }
    setView(viewFor(state, hostId));
  };
  const apply = (id, a) => {
    const before = state.players.map(p => p.id); act(state, id, a);
    for (const old of before) if (!state.players.some(p => p.id === old)) room?.drop(old, old === id ? 'left' : 'kicked');
    publish();
  };
  try {
    room = await serve(state.code, {
      hello: (t, name) => addPlayer(state, t, name)?.id ?? null,
      act: apply,
      online: (id, on) => { sent.delete(id); setOnline(state, id, on); publish(); },
    }, { resume });
  } catch (x) { busy = ''; error = netError(x); return render(); }
  busy = ''; status = 'open'; tab.set('room', { code: state.code, host: true });
  session = { act: a => apply(hostId, a), leave() { closed = true; room.close(); local.set('host2', null); } };
  publish();
}
function createRoom(name) { const s = createGame(newCode(), 'host-' + crypto.randomUUID(), name); return openRoom(s, false); }
function resumeRoom(state) { state.wants ??= []; if (!state.settings.periodic) state.settings.periodic = state.settings.voteCall === false ? 'skip' : 'off'; state.settings = { ...defaultSettings(), ...state.settings }; for (const p of state.players) p.online = p.host; return openRoom(state, true); }

function enterRoom(code, name) {
  busy = '部屋につないでいます'; error = ''; render();
  let tries = 0;
  const link = join(code, token, name, {
    view(v) { busy = ''; tab.set('room', { code, name }); setView(v); },
    status(st, why) { status = st; if (st === 'connecting' && why && ++tries >= 2) busy = 'つながりにくいようです。もう一度試しています'; render(); },
    bye(why) {
      reset(); error = { missing: '部屋が見つかりません。コードを確認してください。', full: `この部屋は満員です（${MAX_PLAYERS}人まで）。`, closed: 'GMが部屋を閉じました。', kicked: '部屋から外されました。' }[why] || ''; render();
    },
  });
  session = { act: link.act, leave() { link.act({ do: 'leave' }); link.close(); } };
}
const netError = x => x?.type === 'browser-incompatible' ? 'このブラウザでは遊べません。SafariかChromeで開いてください。' : '通信の準備ができませんでした。電波を確認して、もう一度試してください。';
function reset() { session = null; view = null; busy = ''; status = ''; tab.set('room', null); }

// ---- 描画。区画ごとに中身が変わったときだけ書きかえる(入力中の文字を守るため) ----
const cache = new Map();
function paint(parts) {
  parts = parts.filter(Boolean);
  const ids = parts.map(p => p[0]).join();
  if (app.dataset.ids !== ids) {
    app.dataset.ids = ids; cache.clear(); app.textContent = '';
    for (const [id, , cls] of parts) { const s = document.createElement('section'); s.id = 's-' + id; if (cls) s.className = cls; app.append(s); }
  }
  for (const [id, html] of parts) if (cache.get(id) !== html) { cache.set(id, html); $('s-' + id).innerHTML = html; }
}
function setBar(html) { bar.className = html ? 'on' : ''; if (cache.bar !== html) { cache.bar = html; bar.innerHTML = html; } }

const coop = () => view.settings.wolfMode === false;
const nameOf = id => view.players.find(p => p.id === id)?.name ?? '退出した人';
const FACE = {
  citizen: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="#ffe9d2"/><path d="M8 32C7 13 18 6 32 6s25 7 24 26c-6-4-9-9-10-14-9 6-25 7-32 6-1 3-3 6-6 8z" fill="#23201a"/><circle cx="24" cy="35" r="3" fill="#23201a"/><circle cx="40" cy="35" r="3" fill="#23201a"/><path d="M26 45q6 5 12 0" fill="none" stroke="#23201a" stroke-width="3" stroke-linecap="round"/></svg>',
  wolf: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M9 34 7 4l18 11h14L57 4l-2 30a23 23 0 0 1-46 0z" fill="#23201a"/><path d="M18 42c4-7 24-7 28 0 1 10-7 15-14 15s-15-5-14-15z" fill="#f3ece0"/><path d="M27 43h10l-5 5z" fill="#23201a"/><circle cx="23" cy="31" r="3.5" fill="#ffd52e"/><circle cx="41" cy="31" r="3.5" fill="#ffd52e"/></svg>',
};
const roleName = r => r === 'wolf' ? '人狼' : '市民';

function home() {
  const old = savedHost();
  setBar(''); setScene('home');
  paint([
    ['title', `<h1>お題人狼</h1>${cover}<p class="lead">みんなで同じ答えを書けたら1クリア。でも、わざとずらす人狼がまぎれています。</p>`],
    ['error', error ? `<p class="net" role="alert">${e(error)}</p>` : ''],
    ['name', `<label for="name">あなたの名前</label><input id="name" maxlength="${NAME_MAX}" autocomplete="nickname" placeholder="例：たろう">`],
    ['go', invited
      ? `<button class="main" data-act="join">部屋 ${e(invited)} に入る</button><input type="hidden" id="code" value="${e(invited)}"><button class="text" data-act="create">自分で新しい部屋を作る</button>`
      : `<button class="main" data-act="create">部屋を作る</button><label for="code">友達の部屋に入る</label><div class="pair"><input id="code" class="code-in" maxlength="${CODE_LENGTH}" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="コード"><button data-act="join">入る</button></div>`],
    old && ['old', `<button data-act="resume">作った部屋 ${e(old.code)} に戻る</button>`],
    ['rules', `<details><summary>遊びかた</summary><ul class="rules">
      <li>3人から${MAX_PLAYERS}人で遊びます（人狼なしなら2人から）。部屋を作った人がGM（進行役）で、GMも役職をもらって回答します。</li>
      <li>お題に合う答えを、文字か絵で1つ書きます。全員がそろうと一斉に公開されます。</li>
      <li>全員同じだとGMが認めたら1クリア。1人でも違えばノーカンです。</li>
      <li>人狼は、怪しまれないくらいに答えをずらして、一致をじゃまします。</li>
      <li>怪しい人がいたら、「吊りたい！」を押します。半数が押したら話し合いなしで、全員がいま怪しいと思う人に投票します（1問に1回まで）。決まった問題数ごとの強制投票もあります。どちらも部屋の設定で変えられます。</li>
      <li>目標の数だけクリアするか、人狼を見つけたら市民の勝ち。市民と人狼が同じ人数になったら人狼の勝ちです。</li>
      <li>部屋の設定で「人狼なし」にすると、2人から遊べます。人狼も投票もなしで、全員で答えをそろえて目標のクリア数をめざします。</li></ul></details>`],
  ]);
  const n = $('name'); if (n && !n.dataset.ready) { n.dataset.ready = 1; n.value = local.get('name') || ''; }
}

function topBar() {
  const v = view, s = v.settings; let h = '';
  if (v.phase !== 'lobby') {
    h += `<div class="stamps" role="img" aria-label="${s.goal}クリア中${v.clears}クリア">${Array.from({ length: s.goal }, (_, i) => `<i class="${i < v.clears ? 'on' : ''}"></i>`).join('')}</div>`;
    h += `<div class="meta">${['answer', 'judge', 'result'].includes(v.phase) ? `第${v.qNo}問・${coop() ? '人狼なし' : v.untilVote === null ? '半数で吊り' : v.untilVote > 1 ? `投票まで${v.untilVote}問` : v.untilVote === 1 ? 'このあと投票' : '次は投票'}` : ''}</div>`;
    h += v.me.role && !coop() && !['roles', 'over'].includes(v.phase) ? '<button data-act="peek">役職</button>' : '<span></span>';
  }
  if (status !== 'open') h += '<p class="net" role="status">通信が切れました。つなぎ直しています。GMがほかのアプリを開いていると、戻るまで待つことがあります。</p>';
  setBar(h);
}

const kickBtn = p => view.me.host && !p.host ? `<button data-act="kick" data-id="${p.id}" data-confirm="本当に外す">外す</button>` : '<span></span>';
const people = (list, note) => `<ul class="people">${list.map(p => `<li class="${p.online ? '' : 'off'}"><span>${e(p.name)}${p.id === view.me.id ? '（あなた）' : ''}</span><small>${note(p)}</small>${kickBtn(p)}</li>`).join('')}</ul>`;
const waiting = () => { // まだの人の一覧
  const live = view.players.filter(p => p.alive), left = live.filter(p => !p.done).length;
  return `<h2>${left ? `あと${left}人` : '全員そろいました'}</h2>` + people(live, p => p.done ? '<span class="ok">完了</span>' : p.online ? '考え中' : '接続切れ');
};
const gmOnly = html => view.me.host ? html : '';
const force = label => gmOnly(`<button class="text" data-act="force" data-confirm="もう一度押すと締め切ります">${label}</button>`);

const PERIODIC = { off: 'なし', force: '強制', skip: 'スキップあり' };
function lobby() {
  const v = view, s = v.settings, n = v.players.length, gm = v.me.host;
  const step = (k, label, unit, max) => `<div><span>${label}</span>${gm ? `<div class="step"><button data-act="step" data-k="${k}" data-d="-1" aria-label="${label}を減らす" ${s[k] <= LIMITS[k][0] ? 'disabled' : ''}>−</button><span>${s[k]}</span><button data-act="step" data-k="${k}" data-d="1" aria-label="${label}を増やす" ${s[k] >= max ? 'disabled' : ''}>＋</button></div>` : `<b>${s[k]}${unit}</b>`}</div>`;
  const seg = (k, on, off) => `<div class="seg"><button data-act="flag" data-k="${k}" data-v="1" aria-pressed="${s[k]}">${on}</button><button data-act="flag" data-k="${k}" data-v="" aria-pressed="${!s[k]}">${off}</button></div>`;
  setScene('home');
  paint([
    ['room', `<h2>部屋コード</h2><div class="room"><b>${e(v.code)}</b><button data-act="share">友達を招待</button></div>`],
    ['people', `<h2>参加者 ${n}人</h2>` + people(v.players, p => p.host ? 'GM' : p.online ? '' : '接続切れ')],
    ['set', `<h2>部屋の設定</h2>${gm ? seg('wolfMode', '人狼あり（3人から）', '人狼なし（2人から）') : ''}`
      + (coop() ? `<p>${gm ? '' : '人狼なしで遊びます。'}人狼も投票もなしで、全員で答えをそろえてクリアをめざします。</p><div class="set">${step('goal', '目標のクリア数', '回', LIMITS.goal[1])}</div>`
      : `<div class="set">${step('wolves', '人狼の人数', '人', Math.max(s.wolves, Math.min(LIMITS.wolves[1], maxWolves(n))))}${step('goal', '市民が勝つクリア数', '回', LIMITS.goal[1])}</div><p>半数が「吊りたい」を選んだら投票</p>${gm ? seg('voteCall', 'あり', 'なし') : `<b>${s.voteCall ? 'あり' : 'なし'}</b>`}
        <p>決まった問題数ごとの投票</p>${gm ? `<div class="seg three">${Object.entries(PERIODIC).map(([k, t]) => `<button data-act="periodic" data-v="${k}" aria-pressed="${s.periodic === k}">${t}</button>`).join('')}</div>` : `<b>${PERIODIC[s.periodic]}</b>`}${s.periodic === 'off' ? '' : `<div class="set">${step('every', '何問ごとに投票するか', '問', LIMITS.every[1])}</div><p class="note">${s.periodic === 'force' ? `${s.every}問ごとに、全員が必ずだれかに投票します。` : `${s.every}問ごとに投票します。半数がスキップしたら投票なしです。`}</p>`}`)
      + (!coop() && s.wolves > 1 ? `<p>人狼が複数のときの市民の勝ち</p>${gm ? seg('catchAll', '全員見つける', '1人見つける') : `<b>人狼を${s.catchAll ? '全員' : '1人'}見つける</b>`}` : '')],
    gm && ['topics', `<details><summary>お題を自分で足す</summary><textarea id="topics" aria-label="自作のお題" placeholder="1行に1つ書きます&#10;例：うちのクラスといえば？"></textarea></details>`],
    gm && ['only', v.myTopicCount ? `<p>自作のお題：${v.myTopicCount}個</p>${seg('onlyMine', '自作だけ使う', '用意されたお題も使う')}` : ''],
    ['start', gm ? `${v.problem ? `<p class="wait">${e(v.problem)}</p>` : ''}<button class="main" data-act="start" ${v.problem ? 'disabled' : ''}>ゲームを始める</button><button class="text" data-act="leave" data-confirm="もう一度押すと部屋を閉じます">部屋を閉じる</button>`
      : `<p class="wait">GMが始めるのを待っています</p><button class="text" data-act="leave" data-confirm="もう一度押すと抜けます">部屋を抜ける</button>`, 'push'],
  ]);
  const t = $('topics'); if (t && !t.dataset.ready) { t.dataset.ready = 1; t.value = s.topics; }
}

const roleCard = () => {
  const m = view.me, wolf = m.role === 'wolf';
  return `<div class="role ${m.role}">${FACE[m.role]}<strong>${roleName(m.role)}</strong><p>${wolf ? '怪しまれないくらいに答えをずらして、全員一致をじゃましよう。' : 'みんなが書きそうな答えを書いて、全員一致をめざそう。'}</p>${wolf && m.mates.length ? `<p>仲間の人狼：${m.mates.map(e).join('、')}</p>` : ''}</div>`;
};
const watching = () => view.me.alive ? '' : `<p class="wait">${view.me.role ? '脱落したので、結果を見守っています' : '観戦中です。次のゲームから参加できます'}</p>`;
const peekPart = () => ['peek', peek && view.me.role ? roleCard() + '<button data-act="peek">役職をかくす</button>' : ''];
const removedPart = () => ['removed', view.removed ? `<p class="net">${e(nameOf(view.removed))}さんが抜けました</p>` : ''];

function roles() {
  const m = view.me;
  setScene('home');
  paint([
    ['role', !m.role ? watching() : peek ? roleCard() : `<button class="role" data-act="peek"><strong>あなたの役職</strong><p>まわりに見られないように、押して確認してください</p></button>`],
    ['ok', m.alive ? m.ready ? '<p class="wait">ほかの人の確認を待っています</p>' : `<button class="main" data-act="ready" ${peek ? '' : 'disabled'}>確認した</button>` : ''],
    ['wait', waiting() + force('待たずに始める')],
  ]);
}

function answer() {
  const v = view, m = v.me;
  setScene('home');
  paint([
    removedPart(), peekPart(),
    ['topic', `<p class="topic">${e(v.topic)}</p>`],
    ['mine-' + v.qId, !m.alive ? watching() : m.answer !== null
      ? `<div class="board">${face(m.answer, 'あなたの答え', 'mine')}</div>`
      : `<div class="seg"><button data-act="mode" data-v="text" aria-pressed="${mode === 'text'}">文字で答える</button><button data-act="mode" data-v="draw" aria-pressed="${mode === 'draw'}">絵で答える</button></div>
        <form class="board" data-form="answer">${mode === 'text'
          ? `<input id="answer" maxlength="${ANSWER_MAX}" aria-label="あなたの答え" placeholder="答えを書く" autocomplete="off" enterkeyhint="send">`
          : `<div id="pad"></div><div class="tools">${COLORS.map((c, i) => `<button type="button" class="ink" data-act="color" data-c="${i}" style="--c:${c}" aria-label="${NAMES[i]}" aria-pressed="${i === color}"></button>`).join('')}<button type="button" data-act="undo">1つ戻す</button><button type="button" data-act="clear" data-confirm="本当に消す">全部消す</button></div>`}<button class="main">この答えで出す</button></form>`],
    callPart(),
    ['wait', waiting() + force('待たずに公開する') + gmOnly('<button class="text" data-act="topic" data-confirm="もう一度押すと、回答を消してお題を変えます">お題を変える</button>')],
  ]);
  const i = $('answer'), pd = $('pad');
  if (i && !i.dataset.ready) { i.dataset.ready = 1; i.value = draft.text; }
  if (pd && !pd.dataset.ready) { pd.dataset.ready = 1; redraw = pad(pd, draft.strokes, () => color, () => toast('これ以上はかけません')); }
}

// 回答1つ分。文字なら文字列、絵なら線の配列
const face = (a, who, cls = '') => typeof a === 'string' ? `<p class="${cls}">${e(a)}</p>` : svg(a, `${e(who)}の絵`);
const callPart = () => {
  const c = view.call; let h = '';
  if (c && view.me.alive) h = `<button class="hang" data-act="call" data-on="${c.mine ? '' : 1}" aria-pressed="${c.mine}" ${!c.mine && c.count + 1 >= c.need ? 'data-confirm="もう一度押すと、投票が始まります"' : ''}>${c.mine ? '「吊りたい」を取り消す' : '吊りたい！'}</button>`;
  else if (view.called && view.me.alive) h = '<p class="wait note">この問題での吊りは終わりました</p>';
  if (c) h += `<p class="wait note">吊りたい人 ${c.count}/${c.need}人　${c.need}人になったら全員で投票します</p>`;
  return ['call', h];
};

const flips = () => `<div class="flips">${view.players.filter(p => p.alive || p.answer !== null).map((p, i) => { const a = p.answer, pic = a !== null && typeof a !== 'string'; return `<div class="flip"><b style="--i:${i}" class="${a === null ? 'none' : pic ? 'draw' : [...a].length > 7 ? 'long' : ''}" ${pic ? 'data-act="zoom"' : ''}>${a === null ? '無回答' : pic ? svg(a, `${e(p.name)}の絵`) : e(a)}</b><span>${e(p.name)}</span></div>`; }).join('')}</div>`;

function judge() {
  const v = view, done = v.phase === 'result';
  setScene('home');
  const last = v.clears >= v.settings.goal, toVote = v.untilVote === 0;
  paint([
    removedPart(), peekPart(),
    ['topic', `<p class="topic">${e(v.topic)}</p>`],
    ['flips', flips()],
    ['verdict', !done
      ? v.me.host ? '<h2>全員同じ答えですか？</h2><div class="verdict"><button class="yes" data-act="judge" data-v="1">一致</button><button data-act="judge" data-v="">ちがう</button></div>' : '<p class="wait">GMが判定しています</p>'
      : `<p class="stampbig ${v.matched ? '' : 'no'}">${v.matched ? '一致！' : 'ノーカン'}</p><p class="wait">${v.matched ? `${v.settings.goal}クリア中${v.clears}クリア` : 'そろわなかったので、クリア数はそのままです'}</p>`
        + (v.me.host ? `<button class="main" data-act="next">${last ? '結果発表へ' : toVote ? '投票へ進む' : '次のお題へ'}</button>${coop() && !last ? '<button class="text" data-act="finish" data-confirm="もう一度押すと終わります">ここで終わる</button>' : ''}` : `<p class="wait">${last ? 'まもなく結果発表です' : toVote ? '次は人狼投票です' : '次のお題を待っています'}</p>`)],
    callPart(),
  ]);
}

function vote() {
  const v = view, t = v.vote, forced = !t.skippable, can = v.me.alive && !t.mine;
  setScene('vote');
  const cands = v.players.filter(p => p.alive && p.id !== v.me.id);
  paint([
    removedPart(), peekPart(),
    ['head', `<p class="big">人狼だと思うのはだれ？</p>${forced ? `<p>${t.called ? '半数が「吊りたい」を選びました。' : '強制投票の時間です。'}いま一番怪しいと思う人を選んでください。</p>` : `<p>${t.need}人がスキップすると、投票なしで続きます。</p>`}`],
    ['cands', !v.me.alive ? watching() : t.mine
      ? `<p class="big">${t.mine === 'skip' ? 'スキップしました' : `${e(nameOf(t.mine))}さんに投票しました`}</p>`
      : `<div class="cands">${cands.map(p => `<button data-act="pick" data-id="${p.id}" aria-pressed="${pick === p.id}">${e(p.name)}</button>`).join('')}</div>${forced ? '' : `<button class="skip" data-act="pick" data-id="skip" aria-pressed="${pick === 'skip'}">スキップする</button>`}`],
    ['send', can ? `<button class="main" data-act="vote" ${pick ? '' : 'disabled'}>${!pick ? '選んでください' : pick === 'skip' ? 'スキップで決定' : `${e(nameOf(pick))}さんに投票する`}</button>` : ''],
    ['wait', `<p class="wait">投票 ${t.done}/${t.total}人${forced ? '' : `　スキップ ${t.skips}/${t.need}人`}</p>` + waiting() + force(`待たずに締め切る（まだの人は${forced ? '投票なし' : 'スキップ扱い'}）`)],
  ]);
}

const voteRows = b => `<ul class="votes">${b.rows.map(r => `<li><span>${e(nameOf(r.from))}</span><span>→</span><span>${r.to === 'skip' ? (b.skippable ? 'スキップ' : '投票なし') : e(nameOf(r.to))}</span></li>`).join('')}</ul>`;

function ballot() {
  const v = view, b = v.ballot, out = b.out && v.players.find(p => p.id === b.out);
  setScene('vote');
  const text = b.kind === 'skip' ? `${b.skips}人がスキップしたので、投票はありません` : b.kind === 'tie' ? '票が割れたので、だれも脱落しません' : `${e(out.name)}さんは${roleName(out.role)}でした`;
  paint([
    removedPart(), peekPart(),
    ['head', `<p class="big">${text}</p>${b.kind === 'out' ? `<p>${out.role === 'wolf' ? '人狼を見つけました！' : '市民が脱落しました。'}</p>` : ''}`, 'center'],
    ['rows', '<h2>みんなの投票</h2>' + voteRows(b)],
    ['next', v.me.host ? '<button class="main" data-act="next">次へ進む</button>' : '<p class="wait">GMが進めるのを待っています</p>', 'push'],
  ]);
}

function coopOver() {
  const v = view, o = v.outcome;
  setScene('citizen');
  paint([
    ['head', `<div class="pals">${FACE.citizen}${FACE.citizen}</div><p class="big">${o.reason === 'goal' ? '目標クリア！' : 'おつかれさま！'}</p><p>${v.qNo}問のうち${v.clears}問で、全員の答えがそろいました</p>${o.reason === 'left' ? '<p>人数が足りなくなったので、ここで終わりです</p>' : ''}`, 'center'],
    ...overButtons(),
  ]);
}

const overButtons = () => [
  ['again', view.me.host ? '<button class="main" data-act="lobby">同じメンバーでもう一度</button>' : '<p class="wait">GMがもう一度始めるのを待っています</p>', 'push'],
  ['leave', `<button class="text" data-act="leave" data-confirm="もう一度押すと${view.me.host ? '部屋を閉じます' : '抜けます'}">${view.me.host ? '部屋を閉じる' : '部屋を抜ける'}</button>`],
];

function over() {
  const v = view, o = v.outcome;
  if (o.side === 'coop') return coopOver();
  setScene(o.side);
  const why = { goal: `${v.settings.goal}回クリアしました`, caught: '人狼を見つけました', left: '人狼が抜けたので決着です', count: '市民と人狼が同じ人数になりました' }[o.reason];
  paint([
    ['head', `<div style="width:120px">${FACE[o.side]}</div><p class="big">${roleName(o.side)}の勝ち！</p><p>${why}</p>`, 'center'],
    ['roles', `<h2>みんなの役職</h2><ul class="reveal">${v.players.filter(p => p.role).map(p => `<li><span>${e(p.name)}${p.out ? `<small>（${p.out === 'vote' ? '投票で脱落' : '途中で退出'}）</small>` : ''}</span><span class="tag ${p.role}">${roleName(p.role)}</span></li>`).join('')}</ul>`],
    ...overButtons(),
  ]);
}

function setScene(s) {
  document.body.dataset.scene = s;
  document.querySelector('meta[name=theme-color]').content = { home: '#ffd52e', vote: '#c62a1a', citizen: '#1f5fd6', wolf: '#26222a' }[s];
}
function render() {
  if (busy) { setBar(''); setScene('home'); paint([['title', `<h1>お題人狼</h1>${cover}`], ['busy', `<p class="wait" role="status">${e(busy)}</p>`], ['cancel', session ? '<button class="text" data-act="leave">やめる</button>' : '']]); return; }
  if (!view) return home();
  topBar();
  ({ lobby, roles, answer, judge, result: judge, vote, ballot, over })[view.phase]();
  const now = view.phase + view.qId; if (now !== scene) { scene = now; scrollTo(0, 0); }
}

// ---- 操作 ----
function readName() {
  const name = $('name').value.trim(); if (!name) { $('name').focus(); toast('名前を入れてください'); return null; }
  local.set('name', name); return name;
}
async function share() {
  const url = inviteUrl(), text = `お題人狼で遊ぼう！ 部屋コード：${view.code}`;
  try { if (navigator.share) return await navigator.share({ title: 'お題人狼', text, url }); } catch (x) { if (x.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('招待リンクをコピーしました'); } catch { toast(`コード ${view.code} を友達に伝えてください`); }
}
const send = a => { if (status !== 'open') return toast('つなぎ直しています。少し待ってください'); session.act({ q: view.qId, ...a }); };
const actions = {
  create() { const n = readName(); if (n) createRoom(n); },
  join() { const n = readName(); if (!n) return; const c = $('code').value.trim().toUpperCase(); if (c.length !== CODE_LENGTH) return toast(`${CODE_LENGTH}文字のコードを入れてください`); enterRoom(c, n); },
  resume() { const s = savedHost(); if (s) resumeRoom(s); },
  share,
  leave() { session?.leave(); error = ''; reset(); history.replaceState(null, '', location.pathname); render(); },
  step(d) { send({ do: 'settings', patch: { [d.k]: view.settings[d.k] + Number(d.d) } }); },
  flag(d) { send({ do: 'settings', patch: { [d.k]: !!d.v } }); },
  peek() { peek = !peek; render(); if (peek) scrollTo(0, 0); },
  call(d) { send({ do: 'call', on: !!d.on }); },
  periodic(d) { send({ do: 'settings', patch: { periodic: d.v } }); },
  mode(d) { mode = d.v; local.set('mode', mode); render(); },
  color(d, b) { color = Number(d.c); for (const x of document.querySelectorAll('.ink')) x.setAttribute('aria-pressed', x === b); },
  undo() { draft.strokes.pop(); redraw?.(); },
  clear() { draft.strokes.length = 0; redraw?.(); },
  zoom(d, b) { b.parentElement.classList.toggle('wide'); },
  pick(d) { pick = d.id; render(); },
  vote() { if (pick) send({ do: 'vote', to: pick }); },
  judge(d) { send({ do: 'judge', match: !!d.v }); },
  kick(d) { send({ do: 'kick', id: d.id }); },
};
for (const k of ['start', 'ready', 'force', 'topic', 'next', 'finish', 'lobby']) actions[k] = () => send({ do: k });

document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
  if (b.dataset.confirm && !b.dataset.armed) { // 2回押しで実行
    const label = b.textContent; b.dataset.armed = 1; b.textContent = b.dataset.confirm;
    setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = label; } }, 3000); return;
  }
  actions[b.dataset.act]?.(b.dataset, b);
});
document.addEventListener('submit', ev => {
  ev.preventDefault();
  if (mode === 'draw') return draft.strokes.length ? send({ do: 'answer', draw: draft.strokes }) : toast('絵をかいてください');
  const text = $('answer').value.trim();
  if (!text) return toast('答えを書いてください');
  send({ do: 'answer', text });
});
document.addEventListener('input', ev => { if (ev.target.id === 'answer') draft.text = ev.target.value; if (ev.target.id === 'topics') send({ do: 'settings', patch: { topics: ev.target.value } }); });

// ---- 開始 ----
const was = tab.get('room'), kept = savedHost();
if (!canOnline()) { error = netError({ type: 'browser-incompatible' }); render(); }
else if (was?.host && kept?.code === was.code) resumeRoom(kept);
else if (was && !was.host && (!invited || invited === was.code)) enterRoom(was.code, was.name);
else render();
