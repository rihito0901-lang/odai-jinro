import { createGame, addPlayer, setOnline, act, viewFor, maxWolves, defaultSettings, LIMITS, NAME_MAX, ANSWER_MAX, MAX_PLAYERS } from './game.js?v=15';
import { serve, join, newCode, canOnline, CODE_LENGTH } from './net.js?v=3';
import { HINT_MAX, WORD_MAX, saysWord, roundsOf } from './word.js?v=3';
import { covers } from './art.js?v=4';
import { svg, pad, COLORS, NAMES, INKS, LINE_NUMBERS, LINE_SECONDS } from './draw.js?v=4';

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
let peek = false, pick = null, trace = null, // trace: お絵描き人狼で、線を目立たせている人
  scene = '';
const invited = (location.hash.slice(1).toUpperCase().match(/^[A-Z0-9]+$/) || [''])[0].slice(0, CODE_LENGTH);
const GAMES = { odai: 'お題人狼', word: 'ワードウルフ', draw: 'お絵描き人狼' };
const known = k => Object.hasOwn(GAMES, k ?? '') ? k : 'odai';
const asked = new URLSearchParams(location.search).get('g'); // 招待リンクに入れてあるゲーム
let game = known(invited ? asked : local.get('game'));
const inviteUrl = () => location.origin + location.pathname + (isWord() ? '?g=' + view.settings.game : '') + '#' + view.code;

let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').className = '', 2200); }

function setView(v) {
  if (!view || v.phase !== view.phase || v.qId !== view.qId) { pick = trace = null; if (!(v.phase === 'talk' && view?.phase === 'talk')) peek = false; } // 話す番が回っても、開いた言葉は閉じない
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
function createRoom(name) { const s = createGame(newCode(), 'host-' + crypto.randomUUID(), name); s.settings.game = game; return openRoom(s, false); }
function resumeRoom(state) { state.wants ??= []; state.usedPairs ??= []; state.usedSketches ??= []; state.wins ??= {}; if (!state.settings.periodic) state.settings.periodic = state.settings.voteCall === false ? 'skip' : 'off'; state.settings = { ...defaultSettings(), ...state.settings }; for (const p of state.players) p.online = p.host; return openRoom(state, true); }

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

const isWord = () => view.settings.game !== 'odai', isDraw = () => view.settings.game === 'draw'; // お絵描き人狼は、ワードウルフと同じ流れで進む
const byVoice = () => view.settings.game === 'word' && view.settings.talk === 'voice';
const wordName = () => isDraw() ? 'お題' : '言葉';
const coop = () => !isWord() && view.settings.wolfMode === false;
const nameOf = id => view.players.find(p => p.id === id)?.name ?? '退出した人';
const FACE = {
  citizen: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="#ffe9d2"/><path d="M8 32C7 13 18 6 32 6s25 7 24 26c-6-4-9-9-10-14-9 6-25 7-32 6-1 3-3 6-6 8z" fill="#23201a"/><circle cx="24" cy="35" r="3" fill="#23201a"/><circle cx="40" cy="35" r="3" fill="#23201a"/><path d="M26 45q6 5 12 0" fill="none" stroke="#23201a" stroke-width="3" stroke-linecap="round"/></svg>',
  wolf: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M9 34 7 4l18 11h14L57 4l-2 30a23 23 0 0 1-46 0z" fill="#23201a"/><path d="M18 42c4-7 24-7 28 0 1 10-7 15-14 15s-15-5-14-15z" fill="#f3ece0"/><path d="M27 43h10l-5 5z" fill="#23201a"/><circle cx="23" cy="31" r="3.5" fill="#ffd52e"/><circle cx="41" cy="31" r="3.5" fill="#ffd52e"/></svg>',
};
const roleName = r => r === 'wolf' ? '人狼' : '市民';

const WORD_RULES = `
      <li>3人から${MAX_PLAYERS}人で遊びます。部屋を作った人がGM（進行役）で、GMもいっしょに遊びます。</li>
      <li>全員に言葉が1つ配られます。人狼だけ、みんなとちょっと違う言葉です。自分が人狼かどうかは、だれにも知らされません。</li>
      <li>部屋の設定で「お題なし」にすると、人狼には言葉が配られません。人狼は、みんなの話を聞いて知っているふりをします。最初に話すのは必ず市民です。</li>
      <li>ランダムに決まった順番で、自分の言葉について一言ずつ話します。文字か通話かは、部屋の設定で選べます。</li>
      <li>決まった周数（最初は3周）を話したら、人狼だと思う人に投票します。同じ票数なら、その人たちだけで決選投票をします。</li>
      <li>人狼に票が集まれば市民の勝ち。市民に集まるか、決選投票でも票が割れたら人狼の勝ちです。</li>
      <li>見つかった人狼には逆転チャンスがあります。市民の言葉を当てたら人狼の逆転勝ちです。書き方が違うときは、市民が正解かどうかを決めます。設定でなしにもできます。</li>`;

const DRAW_RULES = `
      <li>3人から${MAX_PLAYERS}人で遊びます。部屋を作った人がGM（進行役）で、GMもいっしょに遊びます。</li>
      <li>全員に同じお題が配られます。人狼だけはお題を知らず、ジャンル（「動物」など）だけが見えます。ジャンルは、設定で見せないこともできます。</li>
      <li>ランダムに決まった順番で、1枚の絵に線を描き足していきます。1回に描けるのは一筆だけ。描き始めてから${LINE_SECONDS}秒たつと、自動で次の人に進みます。最初に描くのは必ず市民です。</li>
      <li>線の色は人ごとに違います。文字や数字は書かないでください。</li>
      <li>市民は、知っていることが仲間に伝わり、人狼にはお題がばれないように描きます。人狼は、みんなの線を見て知っているふりをします。</li>
      <li>決まった周数（最初は2周）を描いたら、人狼だと思う人に投票します。同じ票数なら、その人たちだけで決選投票をします。</li>
      <li>人狼に票が集まれば市民の勝ち。市民に集まるか、決選投票でも票が割れたら人狼の勝ちです。</li>
      <li>見つかった人狼には逆転チャンスがあります。お題を当てたら人狼の逆転勝ちです。設定でなしにもできます。</li>`;
const LEADS = {
  odai: 'みんなで同じ答えを書けたら1クリア。でも、わざとずらす人狼がまぎれています。',
  word: '1人だけ、みんなとちょっと違う言葉を持っています。話しながら、だれなのか見つけよう。',
  draw: '順番に一筆ずつ描いて、1枚の絵を完成させよう。でも1人だけ、お題を知りません。',
};

function home() {
  const old = savedHost();
  setBar(''); setScene('home');
  paint([
    ['title', `${invited ? '' : `<div class="seg three" role="group" aria-label="遊ぶゲーム">${Object.entries(GAMES).map(([k, t]) => `<button data-act="home" data-v="${k}" aria-pressed="${game === k}">${t}</button>`).join('')}</div>`}<h1 class="${game}">${GAMES[game]}</h1>${covers[game]}<p class="lead">${LEADS[game]}</p>`],
    ['error', error ? `<p class="net" role="alert">${e(error)}</p>` : ''],
    ['name', `<label for="name">あなたの名前</label><input id="name" maxlength="${NAME_MAX}" autocomplete="nickname" placeholder="例：たろう">`],
    ['go', invited
      ? `<button class="main" data-act="join">部屋 ${e(invited)} に入る</button><input type="hidden" id="code" value="${e(invited)}"><button class="text" data-act="create">自分で新しい部屋を作る</button>`
      : `<button class="main" data-act="create">部屋を作る</button><label for="code">友達の部屋に入る</label><div class="pair"><input id="code" class="code-in" maxlength="${CODE_LENGTH}" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="コード"><button data-act="join">入る</button></div>`],
    old && ['old', `<button data-act="resume">作った部屋 ${e(old.code)} に戻る</button>`],
    ['rules', `<details><summary>遊びかた</summary><ul class="rules">${game === 'word' ? WORD_RULES : game === 'draw' ? DRAW_RULES : `
      <li>3人から${MAX_PLAYERS}人で遊びます（人狼なしなら2人から）。部屋を作った人がGM（進行役）で、GMも役職をもらって回答します。</li>
      <li>お題に合う答えを、文字か絵で1つ書きます。全員がそろうと一斉に公開されます。</li>
      <li>全員同じだとGMが認めたら1クリア。1人でも違えばノーカンです。</li>
      <li>人狼は、怪しまれないくらいに答えをずらして、一致をじゃまします。</li>
      <li>怪しい人がいたら、「吊りたい！」を押します。半数が押したら話し合いなしで、全員がいま怪しいと思う人に投票します（1問に1回まで）。決まった問題数ごとの強制投票もあります。どちらも部屋の設定で変えられます。</li>
      <li>目標の数だけクリアするか、人狼を見つけたら市民の勝ち。市民と人狼が同じ人数になったら人狼の勝ちです。</li>
      <li>部屋の設定で「人狼なし」にすると、2人から遊べます。人狼も投票もなしで、全員で答えをそろえて目標のクリア数をめざします。</li>`}</ul></details>`],
  ]);
  const n = $('name'); if (n && !n.dataset.ready) { n.dataset.ready = 1; n.value = local.get('name') || ''; }
}

// お題が言葉の途中で改行されないように、文節の切れ目だけに<wbr>を入れる(iPhoneはCSSのauto-phraseに未対応)
const words = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
function phrases(text) {
  if (!words) return e(text);
  let out = '', before = '', prev = '', quoted = false;
  for (const { segment: w } of words.segment(text)) {
    const cut = !quoted && prev && !/^[ー」、。？！]/.test(w) && (
      /、$/.test(prev) || (/」$/.test(prev) && /^(の$|[^ぁ-ん])/.test(w)) // 「〇〇時計」|の〇〇に
      || (/[ぁ-ん]$/.test(prev) && prev !== 'お' && /^(?!焼き)[^ぁ-ん〇方]/.test(w)) // 有名な|食べ物
      || (/^[をにでがは]$/.test(prev) && before !== 'お' && /^(?!っ)[ぁ-ん]{2}/.test(w)) || w === 'お'); // 坂道で|ころがって
    out += (cut ? '<wbr>' : '') + e(w);
    if (w.includes('「')) quoted = true;
    if (w.includes('」')) quoted = false;
    before = prev; prev = w;
  }
  return out.replace(/(といえば？)$/, '<wbr>$1');
}

function topBar() {
  const v = view, s = v.settings; let h = '';
  if (isWord()) {
    if (v.phase !== 'lobby') h = `<b>${GAMES[s.game]}</b><div class="meta">${v.phase === 'talk' ? `${roundsOf(s)}周中${v.word.round}周目` : ''}</div>${(v.word.mine || v.word.none) && ['talk', 'wvote', 'wballot'].includes(v.phase) ? `<button data-act="peek" aria-expanded="${peek}">自分の${wordName()}</button>` : '<span></span>'}`;
  } else if (v.phase !== 'lobby') {
    h += `<div class="score" role="img" aria-label="目標${s.goal}回のうち${v.clears}回一致">一致 <b>${v.clears}/${s.goal}</b></div>`;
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
  const choice = (k, val, label) => `<button data-act="choose" data-k="${k}" data-v="${val}" aria-pressed="${s[k] === val}">${label}</button>`;
  const wolvesStep = step('wolves', '人狼の人数', '人', Math.max(s.wolves, Math.min(LIMITS.wolves[1], maxWolves(n))));
  setScene('home');
  paint([
    ['room', `<h2>部屋コード</h2><div class="room"><b>${e(v.code)}</b><button data-act="share">友達を招待</button></div>`],
    ['people', `<h2>参加者 ${n}人</h2>` + people(v.players, p => [p.wins && `<b class="wins">${p.wins}勝</b>`, p.host ? 'GM' : p.online ? '' : '接続切れ'].filter(Boolean).join('　'))
      + (v.players.some(p => p.wins) ? `<p class="note">${GAMES[s.game]}で勝った数です。部屋を閉じると消えます。</p>` : '')],
    ['game', `<h2>遊ぶゲーム</h2>${gm ? `<div class="seg three">${Object.entries(GAMES).map(([k, t]) => choice('game', k, t)).join('')}</div>` : `<b>${GAMES[s.game]}</b>`}`],
    isDraw() ? ['set', `<h2>部屋の設定</h2><div class="set">${step('laps', '投票までに何周描くか', '周', LIMITS.laps[1])}${wolvesStep}</div>
        <p>お題のジャンル（「動物」など）</p>${gm ? seg('genre', '人狼にも見せる', '見せない') : `<b>${s.genre ? '人狼にも見せる' : '見せない'}</b>`}
        <p>見つかった人狼の逆転チャンス</p>${gm ? seg('comeback', 'あり', 'なし') : `<b>${s.comeback ? 'あり' : 'なし'}</b>`}${s.wolves > 1 ? '<p class="note">人狼が複数でも投票は1回です。1人見つけたら市民の勝ちです。</p>' : ''}`]
    : isWord() ? ['set', `<h2>部屋の設定</h2><p>話しかた</p>${gm ? `<div class="seg">${choice('talk', 'text', '文字で話す')}${choice('talk', 'voice', '通話で話す')}</div>` : `<b>${s.talk === 'text' ? '文字' : '通話'}で話す</b>`}
        <p class="note">${s.talk === 'text' ? '自分の番に、一言を書いて送ります。' : 'LINE通話などをつないで声で話します。このページでは、だれの番かを案内します。'}</p>
        <div class="set">${step('rounds', '投票までに何周話すか', '周', LIMITS.rounds[1])}${wolvesStep}</div>
        <p>人狼の言葉</p>${gm ? `<div class="seg"><button data-act="flag" data-k="blank" data-v="" aria-pressed="${!s.blank}">ちょっと違う言葉</button><button data-act="flag" data-k="blank" data-v="1" aria-pressed="${s.blank}">お題なし</button></div>` : `<b>${s.blank ? 'お題なし' : 'ちょっと違う言葉'}</b>`}
        ${s.blank ? '<p class="note">人狼は言葉を知らされず、みんなの話を聞いて合わせます。最初に話すのは必ず市民です。</p>' : ''}<p>見つかった人狼の逆転チャンス</p>${gm ? seg('comeback', 'あり', 'なし') : `<b>${s.comeback ? 'あり' : 'なし'}</b>`}${s.wolves > 1 ? '<p class="note">人狼が複数でも投票は1回です。1人見つけたら市民の勝ちです。</p>' : ''}`]
    : ['set', `<h2>部屋の設定</h2>${gm ? seg('wolfMode', '人狼あり（3人から）', '人狼なし（2人から）') : ''}`
      + (coop() ? `<p>${gm ? '' : '人狼なしで遊びます。'}人狼も投票もなしで、全員で答えをそろえてクリアをめざします。</p><div class="set">${step('goal', '目標のクリア数', '回', LIMITS.goal[1])}</div>`
      : `<div class="set">${wolvesStep}${step('goal', '市民が勝つクリア数', '回', LIMITS.goal[1])}</div><p>半数が「吊りたい」を選んだら投票</p>${gm ? seg('voteCall', 'あり', 'なし') : `<b>${s.voteCall ? 'あり' : 'なし'}</b>`}
        <p>決まった問題数ごとの投票</p>${gm ? `<div class="seg three">${Object.entries(PERIODIC).map(([k, t]) => `<button data-act="periodic" data-v="${k}" aria-pressed="${s.periodic === k}">${t}</button>`).join('')}</div>` : `<b>${PERIODIC[s.periodic]}</b>`}${s.periodic === 'off' ? '' : `<div class="set">${step('every', '何問ごとに投票するか', '問', LIMITS.every[1])}</div><p class="note">${s.periodic === 'force' ? `${s.every}問ごとに、全員が必ずだれかに投票します。` : `${s.every}問ごとに投票します。半数がスキップしたら投票なしです。`}</p>`}`)
      + (!coop() && s.wolves > 1 ? `<p>人狼が複数のときの市民の勝ち</p>${gm ? seg('catchAll', '全員見つける', '1人見つける') : `<b>人狼を${s.catchAll ? '全員' : '1人'}見つける</b>`}` : '')],
    gm && isDraw() && ['sketches', `<details><summary>お題を自分で足す</summary><textarea id="sketches" aria-label="自作のお題" placeholder="1行に1つ書きます&#10;例：ネコ&#10;例：ネコ、動物"></textarea><p class="note">「、」のあとにジャンルも書けます。書いた人はお題を知っているので、少し有利になります。</p></details>`],
    gm && isDraw() && ['onlysketches', v.mySketchCount ? `<p>自作のお題：${v.mySketchCount}個</p>${seg('onlyMySketches', '自作だけ使う', '用意されたお題も使う')}` : ''],
    gm && s.game === 'word' && ['words', `<details><summary>言葉のペアを自分で足す</summary><textarea id="words" aria-label="自作の言葉のペア" placeholder="1行に2つ書きます&#10;例：ハンバーガー、サンドイッチ"></textarea><p class="note">「人狼はお題なし」のときは、1行に1つでも使えます。書いた人は言葉を知っているので、少し有利になります。</p></details>`],
    gm && s.game === 'word' && ['onlywords', v.myPairCount ? `<p>自作のペア：${v.myPairCount}組</p>${seg('onlyMyWords', '自作だけ使う', '用意された言葉も使う')}` : ''],
    gm && !isWord() && ['topics', `<details><summary>お題を自分で足す</summary><textarea id="topics" aria-label="自作のお題" placeholder="1行に1つ書きます&#10;例：うちのクラスといえば？"></textarea></details>`],
    gm && !isWord() && ['only', v.myTopicCount ? `<p>自作のお題：${v.myTopicCount}個</p>${seg('onlyMine', '自作だけ使う', '用意されたお題も使う')}` : ''],
    ['start', gm ? `${v.problem ? `<p class="wait">${e(v.problem)}</p>` : ''}<button class="main" data-act="start" ${v.problem ? 'disabled' : ''}>ゲームを始める</button><button class="text" data-act="leave" data-confirm="もう一度押すと部屋を閉じます">部屋を閉じる</button>`
      : `<p class="wait">GMが始めるのを待っています</p><button class="text" data-act="leave" data-confirm="もう一度押すと抜けます">部屋を抜ける</button>`, 'push'],
  ]);
  for (const k of ['topics', 'words', 'sketches']) { const t = $(k); if (t && !t.dataset.ready) { t.dataset.ready = 1; t.value = s[k]; } }
}

const roleCard = () => {
  const m = view.me, wolf = m.role === 'wolf';
  return `<div class="role ${m.role}">${FACE[m.role]}<strong>${roleName(m.role)}</strong><p>${wolf ? '怪しまれないくらいに答えをずらして、全員一致をじゃましよう。' : 'みんなが書きそうな答えを書いて、全員一致をめざそう。'}</p>${wolf && m.mates.length ? `<p>仲間の人狼：${m.mates.map(e).join('、')}</p>` : ''}</div>`;
};
const watching = () => view.me.alive ? '' : isWord() ? '<p class="wait">観戦中です。次のゲームから参加できます</p>' : `<p class="wait">${view.me.role ? '脱落したので、結果を見守っています' : '観戦中です。次のゲームから参加できます'}</p>`;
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
    ['topic', `<p class="topic">${phrases(v.topic)}</p>`],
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
    ['topic', `<p class="topic">${phrases(v.topic)}</p>`],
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
  if (isWord()) return wordOver();
  if (o.side === 'coop') return coopOver();
  setScene(o.side);
  const why = { goal: `${v.settings.goal}回クリアしました`, caught: '人狼を見つけました', left: '人狼が抜けたので決着です', count: '市民と人狼が同じ人数になりました' }[o.reason];
  paint([
    ['head', `<div style="width:120px">${FACE[o.side]}</div><p class="big">${roleName(o.side)}の勝ち！</p><p>${why}</p>`, 'center'],
    ['roles', `<h2>みんなの役職</h2><ul class="reveal">${v.players.filter(p => p.role).map(p => `<li><span>${e(p.name)}${p.out ? `<small>（${p.out === 'vote' ? '投票で脱落' : '途中で退出'}）</small>` : ''}</span><span class="tag ${p.role}">${roleName(p.role)}</span></li>`).join('')}</ul>`],
    ...overButtons(),
  ]);
}

// ---- ワードウルフとお絵描き人狼の画面 ----
const you = id => `${e(nameOf(id))}${id === view.me.id ? '（あなた）' : ''}`;
const genreLine = () => view.word.genre ? `<p>ジャンル：${e(view.word.genre)}</p>` : '';
const wordCard = () => view.word.none ? `<div class="role word"><p>あなたは人狼</p><strong>お題なし</strong>${genreLine()}<p>${isDraw() ? 'みんなの線を見て' : 'みんなの話を聞いて'}、知っているふりをしよう。</p></div>`
  : `<div class="role word"><p>あなたの${wordName()}</p><strong class="${[...view.word.mine].length > 6 ? 'long' : ''}">${e(view.word.mine)}</strong>${genreLine()}</div>`;
const wordPeek = () => ['peek', peek && (view.word.mine || view.word.none) ? wordCard() + `<button data-act="peek">${wordName()}をかくす</button>` : ''];
const saidBy = id => view.word.hints.filter(h => h.id === id && h.text).map(h => `<li>${e(h.text)}</li>`).join('');
const inkOf = id => view.word.inks[id] ?? 0, swatch = id => `<i class="sw" style="--c:${INKS[inkOf(id)]}"></i>`;
/** いままでの線。だれかを選んでいるときは、ほかの人の線をうすくする */
const lines = (only = null, fresh = false) => { const all = view.word.hints.filter(h => h.line); return all.map((h, i) => ({ c: inkOf(h.id), p: h.line, dim: !!only && h.id !== only, fresh: fresh && i === all.length - 1 })); };
const picture = (only, fresh) => `<div class="canvas">${svg(lines(only, fresh), 'みんなで描いている絵', INKS)}</div>`;
/** 名前を押すと、その人の線だけが目立つ */
const painters = () => { const ids = [...new Set(view.word.hints.filter(h => h.line).map(h => h.id))]; return ids.length ? `<div class="painters">${ids.map(id => `<button data-act="trace" data-id="${id}" aria-pressed="${trace === id}">${swatch(id)}${you(id)}</button>`).join('')}</div><p class="note">名前を押すと、その人の線だけが目立ちます</p>` : ''; };
/** 新しい周から順に、だれが何と言ったか。お絵描き人狼なら、みんなの絵 */
function hintLog() {
  if (isDraw()) return picture(trace) + painters();
  if (byVoice()) return '';
  const rounds = [...new Set(view.word.hints.map(h => h.round))].reverse();
  return rounds.map(r => `<h2>${r}周目</h2><ul class="hints">${view.word.hints.filter(h => h.round === r).map(h => `<li><small>${you(h.id)}</small><span class="${h.text ? '' : 'none'}">${h.text ? e(h.text) : 'とばしました'}</span></li>`).join('')}</ul>`).join('');
}

function wordShow() {
  const m = view.me;
  setScene('home');
  paint([
    removedPart(),
    ['role', !m.alive ? watching() : peek ? wordCard() : '<button class="role" data-act="peek"><strong>あなたの' + wordName() + '</strong><p>まわりに見られないように、押して確認してください</p></button>'],
    ['tip', m.alive ? `<p>${isDraw() ? '人狼だけ、お題を知りません。順番に一筆ずつ描いて、1枚の絵にします。市民は、人狼にお題がばれないように描こう。' : view.word.blank ? '人狼だけ、お題を知りません。市民は、人狼にお題がばれないように話そう。' : '人狼だけ、みんなとちょっと違う言葉です。自分が人狼かどうかは、みんなの話から考えよう。'}</p>` : ''],
    ['ok', m.alive ? m.ready ? '<p class="wait">ほかの人の確認を待っています</p>' : `<button class="main" data-act="ready" ${peek ? '' : 'disabled'}>覚えた</button>` : ''],
    ['wait', waiting() + force('待たずに始める') + gmOnly('<button class="text" data-act="topic" data-confirm="もう一度押すと、全員に配り直します">' + wordName() + 'を配り直す</button>')],
  ]);
}

/** 描き始めてからの残り時間。0になったら、そこまでの線で決定する */
let clock = null; // { q, end, timer }
function showClock() {
  const left = clock?.q === view?.qId ? Math.max(0, clock.end - performance.now()) : LINE_SECONDS * 1000;
  if ($('left')) { $('left').style.width = left / LINE_SECONDS / 10 + '%'; $('sec').textContent = `${Math.ceil(left / 1000)}秒`; }
  return left;
}
function startClock() {
  if (clock?.q === view.qId) return;
  clearInterval(clock?.timer);
  const q = view.qId;
  clock = { q, end: performance.now() + LINE_SECONDS * 1000, timer: setInterval(() => {
    if (view?.qId !== q) return clearInterval(clock.timer);
    if (showClock() > 0) return;
    clearInterval(clock.timer); send({ do: 'say', line: draft.strokes[0].p }); // 通信が切れていたら、つながってから決定ボタンで送れる
  }, 50) };
}
const timeUp = () => clock?.q === view.qId && performance.now() >= clock.end;

function drawTurn() {
  const w = view.word, mine = w.turn === view.me.id, at = w.order.indexOf(w.turn);
  setScene('home');
  paint([
    removedPart(), wordPeek(),
    ['turn', mine ? `<p class="big">あなたの番です</p><p>一筆だけ描き足してください。描き始めてから${LINE_SECONDS}秒で、自動で次の人に進みます。</p>` : `<p class="big">${e(nameOf(w.turn))}さんが描いています</p>${watching()}`],
    ['canvas-' + (mine ? view.qId : 0), mine
      ? '<form class="canvas" data-form="line"><div class="timer"><i id="left"></i><b id="sec"></b></div><div id="linepad"></div><p class="note">時間内なら、もう一度描くと前の線と入れかわります。</p><button class="main">この線で決定</button></form>'
      : picture(trace, !trace)],
    ['order', `<h2>描く順番</h2><ol class="order taps">${w.order.map((id, i) => `<li class="${i === at ? 'now' : i < at ? 'past' : ''}" ${i === at ? 'aria-current="step"' : ''}>${mine ? swatch(id) + you(id) : `<button data-act="trace" data-id="${id}" aria-pressed="${trace === id}">${swatch(id)}${you(id)}</button>`}</li>`).join('')}</ol>${mine || !w.hints.some(h => h.line) ? '' : '<p class="note">名前を押すと、その人の線だけが目立ちます</p>'}`],
    ['gm', gmOnly(`${mine ? '' : `<button class="text" data-act="force" data-confirm="もう一度押すと次の人へ進みます">${e(nameOf(w.turn))}さんをとばす</button>`}<button class="text" data-act="tovote" data-confirm="もう一度押すと投票に進みます">ここで投票へ進む</button>`)],
  ]);
  const pd = $('linepad');
  if (pd && !pd.dataset.ready) {
    pd.dataset.ready = 1;
    redraw = pad(pd, draft.strokes, () => inkOf(view.me.id), () => {}, { under: lines(), palette: INKS, numbers: LINE_NUMBERS, single: true, begin: startClock, locked: timeUp });
    showClock();
  }
}

function talk() {
  if (isDraw()) return drawTurn();
  const w = view.word, voice = byVoice(), mine = w.turn === view.me.id, at = w.order.indexOf(w.turn);
  setScene('home');
  paint([
    removedPart(), wordPeek(),
    ['turn-' + (mine ? view.qId : 0), mine
      ? voice ? '<p class="big">あなたの番です</p><p>自分の言葉について、声で一言どうぞ。</p><button class="main" data-act="spoke">話し終わった</button>'
        : `<p class="big">あなたの番です</p><form class="board" data-form="say"><input id="line" maxlength="${HINT_MAX}" aria-label="言葉についての一言" placeholder="言葉について一言" autocomplete="off" enterkeyhint="send"><button class="main">これで話す</button></form>`
      : `<p class="big">${e(nameOf(w.turn))}さんの番です</p>${watching()}`],
    ['order', `<ol class="order" aria-label="話す順番">${w.order.map((id, i) => `<li class="${i === at ? 'now' : i < at ? 'past' : ''}" ${i === at ? 'aria-current="step"' : ''}>${you(id)}</li>`).join('')}</ol>`],
    ['log', hintLog()],
    ['gm', gmOnly(`${mine ? '' : `<button class="text" data-act="force" data-confirm="もう一度押すと次の人へ進みます">${voice ? '次の人へ進める' : `${e(nameOf(w.turn))}さんをとばす`}</button>`}<button class="text" data-act="tovote" data-confirm="もう一度押すと投票に進みます">ここで投票へ進む</button>`)],
  ]);
}

function wordVote() {
  const v = view, t = v.word.vote, can = v.me.alive && !t.mine;
  setScene('vote');
  paint([
    removedPart(), wordPeek(),
    ['head', `<p class="big">${t.runoff ? '決選投票です' : '人狼だと思うのはだれ？'}</p><p>${t.runoff ? '票が割れました。次の人の中から選んでください。' : isDraw() ? '名前を押すと、その人の線だけが目立ちます。' : byVoice() ? '話し合いながら、1人選んでください。' : 'みんなの話を見返して、1人選んでください。'}</p>`],
    ['pic', isDraw() ? picture(can ? pick : trace) + (can ? '' : painters()) : ''],
    ['cands', !v.me.alive ? watching() : t.mine ? `<p class="big">${e(nameOf(t.mine))}さんに投票しました</p>`
      : `<div class="cands">${t.cands.filter(id => id !== v.me.id).map(id => `<button data-act="pick" data-id="${id}" aria-pressed="${pick === id}"><span>${isDraw() ? swatch(id) : ''}${e(nameOf(id))}</span>${saidBy(id) ? `<ul>${saidBy(id)}</ul>` : ''}</button>`).join('')}</div>`],
    ['send', can ? `<button class="main" data-act="vote" ${pick ? '' : 'disabled'}>${pick ? `${e(nameOf(pick))}さんに投票する` : '選んでください'}</button>` : ''],
    ['wait', `<p class="wait">投票 ${t.done}/${t.total}人</p>` + waiting() + force('待たずに締め切る（まだの人は投票なし）')],
  ]);
}

const wordRows = b => `<ul class="votes">${b.rows.map(r => `<li><span>${e(nameOf(r.from))}</span><span>→</span><span>${r.to ? e(nameOf(r.to)) : '投票なし'}</span></li>`).join('')}</ul>`;

function wordBallot() {
  const b = view.word.ballot, name = b.out && e(nameOf(b.out)), chance = view.settings.comeback;
  setScene('vote');
  const [big, sub, next] = {
    tie: ['票が割れました', '決選投票をします。', '決選投票へ'],
    split: ['また票が割れました', '人狼を決められませんでした。', '結果発表へ'],
    citizen: [`${name}さんは市民でした`, '人狼は逃げきりました。', '結果発表へ'],
    wolf: [`${name}さんは人狼でした`, chance ? 'でも、まだ逆転チャンスがあります。' : '人狼を見つけました！', chance ? '逆転チャンスへ' : '結果発表へ'],
  }[b.kind];
  paint([
    removedPart(), wordPeek(),
    ['head', `<p class="big">${big}</p><p>${sub}</p>`, 'center'],
    ['pic', isDraw() ? picture(b.out) : ''],
    ['rows', '<h2>みんなの投票</h2>' + wordRows(b)],
    ['next', view.me.host ? `<button class="main" data-act="next">${next}</button>` : '<p class="wait">GMが進めるのを待っています</p>', 'push'],
  ]);
}

const wolfHead = (big, sub) => ['head', `<div style="width:110px">${FACE.wolf}</div><p class="big">${big}</p><p>${sub}</p>`, 'center'];
function guess() {
  const v = view, me = v.word.caught === v.me.id, voice = byVoice(), it = isDraw() ? 'お題' : '市民の言葉';
  setScene('wolf');
  paint([
    removedPart(),
    wolfHead('逆転チャンス', me ? `${it}を当てたら、逆転勝ちです。` : `${e(nameOf(v.word.caught))}さんが${it}を当てたら、人狼の逆転勝ちです。`),
    ['guess-' + v.qId, me ? `${v.word.none ? v.word.genre ? `<p class="wait">ジャンルは「${e(v.word.genre)}」です</p>` : '' : `<p class="wait">あなたの言葉は「${e(v.word.mine)}」でした</p>`}<form class="board" data-form="guess"><input id="line" maxlength="${WORD_MAX}" aria-label="${it}" placeholder="${it}は？" autocomplete="off" enterkeyhint="send"><button class="main">これで答える</button></form>${voice ? '<button class="text" data-act="spokeguess">声で答えた</button>' : ''}`
      : `<p class="wait">${e(nameOf(v.word.caught))}さんが考えています</p>`],
    ['log', hintLog()],
    ['gm', me ? '' : force('待たずに終わる（人狼は不正解）')],
  ]);
}

function wordJudge() {
  const v = view, w = v.word, j = w.judge, me = w.caught === v.me.id;
  setScene('wolf');
  paint([
    removedPart(),
    wolfHead(w.guess.text ? `「${e(w.guess.text)}」` : '声で答えました', `${me ? 'あなた' : `${e(nameOf(w.caught))}さん`}の答えです。`),
    ['judge', j.can ? `<p class="topic">${isDraw() ? 'お題' : '市民の言葉'}：<wbr>${phrases(w.mine)}</p>` + (j.mine === null
      ? '<h2 class="wait">' + (isDraw() ? '正解だと' : '同じ言葉だと') + '認めますか？</h2><div class="verdict"><button class="yes" data-act="verdict" data-v="1">正解</button><button data-act="verdict" data-v="">ちがう</button></div><p class="note wait">ひらがなとカタカナや、「スマホ」と「スマートフォン」のような違いは、市民で決めてください。</p>'
      : `<p class="wait">「${j.mine ? '正解' : 'ちがう'}」を選びました</p>`) : '<p class="wait">市民が正解かどうかを決めています</p>'],
    ['count', `<p class="wait">正解 ${j.yes}人　ちがう ${j.no}人　（市民${j.total}人）</p><p class="wait note">市民の半分より多くが「正解」にしたら逆転です</p>${force('待たずに決める（多い方にする）')}`],
  ]);
}

function wordOver() {
  const v = view, w = v.word, o = v.outcome, rolesPart = ['roles', `<h2>みんなの役職と勝利数</h2><ul class="reveal wins3">${v.players.filter(p => p.role).map(p => `<li><span>${e(p.name)}${p.out ? '<small>（途中で退出）</small>' : ''}</span><b>${p.wins}勝</b><span class="tag ${p.role}">${roleName(p.role)}</span></li>`).join('')}</ul>`], logPart = ['log', hintLog()], caught = w.caught && e(nameOf(w.caught)), g = w.guess?.text ? `「${e(w.guess.text)}」` : '';
  setScene(o.side === 'none' ? 'home' : o.side);
  const why = { caught: '人狼を見つけました', missed: g ? `${caught}さんの答え${g}は、はずれでした` : `人狼は${isDraw() ? 'お題' : '市民の言葉'}を当てられませんでした`,
    exact: `${caught}さんが${g}を当てて、逆転しました`, judged: `${caught}さんの答え${g}が正解になり、逆転しました`,
    wrong: `${w.ballot?.out ? `${e(nameOf(w.ballot.out))}さんは市民でした。` : ''}人狼は見つかりませんでした`, split: '票が割れて、人狼を決められませんでした', left: '人が抜けて続けられなくなりました。勝ち負けはなしです' }[o.reason];
  paint([
    ['head', `${o.side === 'none' ? '' : `<div style="width:110px">${FACE[o.side]}</div>`}<p class="big">${o.side === 'none' ? 'ここで終わりです' : `${roleName(o.side)}の${v.word.guess && o.side === 'wolf' ? '逆転' : ''}勝ち！`}</p><p>${why}</p>`, 'center'],
    ['words', isDraw() ? `<p class="topic">お題：<wbr>${phrases(w.citizen)}</p>` : `<dl class="answer"><div><dt>市民の言葉</dt><dd>${e(w.citizen)}</dd></div><div class="wolf"><dt>人狼の言葉</dt><dd>${w.blank ? 'お題なし' : e(w.wolf)}</dd></div></dl>`],
    ...(isDraw() ? [logPart, rolesPart] : [rolesPart, logPart]),
    ...overButtons(),
  ]);
}

function setScene(s) {
  document.body.dataset.scene = s;
  document.querySelector('meta[name=theme-color]').content = { home: '#ffd52e', vote: '#c62a1a', citizen: '#1f5fd6', wolf: '#26222a' }[s];
}
function render() {
  if (busy) { setBar(''); setScene('home'); paint([['title', `<h1 class="${game}">${GAMES[game]}</h1>${covers[game]}`], ['busy', `<p class="wait" role="status">${e(busy)}</p>`], ['cancel', session ? '<button class="text" data-act="leave">やめる</button>' : '']]); return; }
  if (!view) return home();
  topBar();
  ({ lobby, roles, answer, judge, result: judge, vote, ballot, word: wordShow, talk, wvote: wordVote, wballot: wordBallot, guess, wjudge: wordJudge, over })[view.phase]();
  const now = view.phase + (view.phase === 'talk' ? view.word.turn === view.me.id : view.qId); // 話す場面では、自分の番が来たときと終わったときだけ上に戻す
  if (now !== scene) { scene = now; scrollTo(0, 0); }
}

// ---- 操作 ----
function readName() {
  const name = $('name').value.trim(); if (!name) { $('name').focus(); toast('名前を入れてください'); return null; }
  local.set('name', name); return name;
}
async function share() {
  const url = inviteUrl(), text = `${GAMES[view.settings.game]}で遊ぼう！ 部屋コード：${view.code}`;
  try { if (navigator.share) return await navigator.share({ title: GAMES[view.settings.game], text, url }); } catch (x) { if (x.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('招待リンクをコピーしました'); } catch { toast(`コード ${view.code} を友達に伝えてください`); }
}
const send = a => { if (status !== 'open') return toast('つなぎ直しています。少し待ってください'); session.act({ q: view.qId, ...a }); };
const actions = {
  create() { const n = readName(); if (n) createRoom(n); },
  join() { const n = readName(); if (!n) return; const c = $('code').value.trim().toUpperCase(); if (c.length !== CODE_LENGTH) return toast(`${CODE_LENGTH}文字のコードを入れてください`); enterRoom(c, n); },
  resume() { const s = savedHost(); if (s) resumeRoom(s); },
  share,
  home(d) { game = d.v; local.set('game', game); render(); },
  choose(d) { send({ do: 'settings', patch: { [d.k]: d.v } }); },
  leave() { session?.leave(); error = ''; reset(); history.replaceState(null, '', location.pathname); render(); },
  step(d) { send({ do: 'settings', patch: { [d.k]: view.settings[d.k] + Number(d.d) } }); },
  flag(d) { send({ do: 'settings', patch: { [d.k]: !!d.v } }); },
  peek() { peek = !peek; render(); if (peek) scrollTo(0, 0); },
  call(d) { send({ do: 'call', on: !!d.on }); },
  periodic(d) { send({ do: 'settings', patch: { periodic: d.v } }); },
  mode(d) { mode = d.v; local.set('mode', mode); render(); },
  color(d, b) { color = Number(d.c); for (const x of document.querySelectorAll('.ink')) x.setAttribute('aria-pressed', x === b); },
  undo() { draft.strokes.pop(); redraw?.(); },
  trace(d) { trace = trace === d.id ? null : d.id; render(); },
  clear() { draft.strokes.length = 0; redraw?.(); },
  zoom(d, b) { b.parentElement.classList.toggle('wide'); },
  pick(d) { pick = d.id; render(); },
  vote() { if (pick) send({ do: 'vote', to: pick }); },
  judge(d) { send({ do: 'judge', match: !!d.v }); },
  spoke() { send({ do: 'say' }); },
  spokeguess() { send({ do: 'guess', voice: true }); },
  verdict(d) { send({ do: 'verdict', ok: !!d.v }); },
  kick(d) { send({ do: 'kick', id: d.id }); },
};
for (const k of ['start', 'ready', 'force', 'topic', 'next', 'finish', 'lobby', 'tovote']) actions[k] = () => send({ do: k });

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
  const form = ev.target.dataset.form;
  if (form === 'line') return draft.strokes.length ? send({ do: 'say', line: draft.strokes[0].p }) : toast('線を1本かいてください');
  if (form === 'say' || form === 'guess') {
    const text = $('line').value.trim();
    if (!text) return toast(form === 'say' ? '一言を書いてください' : '答えを書いてください');
    if (form === 'say' && saysWord(text, view.word.mine)) return toast('自分の言葉そのものは書けません');
    return send({ do: form, text });
  }
  if (mode === 'draw') return draft.strokes.length ? send({ do: 'answer', draw: draft.strokes }) : toast('絵をかいてください');
  const text = $('answer').value.trim();
  if (!text) return toast('答えを書いてください');
  send({ do: 'answer', text });
});
document.addEventListener('input', ev => { if (ev.target.id === 'answer') draft.text = ev.target.value; if (['topics', 'words', 'sketches'].includes(ev.target.id)) send({ do: 'settings', patch: { [ev.target.id]: ev.target.value } }); });

// ---- 開始 ----
const was = tab.get('room'), kept = savedHost();
if (!canOnline()) { error = netError({ type: 'browser-incompatible' }); render(); }
else if (was?.host && kept?.code === was.code) resumeRoom(kept);
else if (was && !was.host && (!invited || invited === was.code)) enterRoom(was.code, was.name);
else render();
