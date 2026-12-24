// 通信。部屋を作った人(GM)の端末が親になり、全員が親へ直接つなぐ(WebRTC)。
const PREFIX = 'odaijinro2-', ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PING = 4000, DEAD = 15000;
export const CODE_LENGTH = 5;
export const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), n => ABC[n % ABC.length]).join('');
export const canOnline = () => typeof window.Peer === 'function' && typeof RTCPeerConnection === 'function';
const wait = ms => new Promise(r => setTimeout(r, ms));

const openPeer = id => new Promise((ok, ng) => {
  const p = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
  const fail = e => { clearTimeout(t); p.destroy(); ng(e); };
  const t = setTimeout(() => fail(new Error('timeout')), 12000);
  p.once('open', () => { clearTimeout(t); p.off('error', fail); ok(p); });
  p.once('error', fail);
});

/**
 * 親として部屋を開く。
 * on.hello(token, name) は参加者のid(断るときは null)を返す。on.act(id, 操作)、on.online(id, 真偽)。
 */
export async function serve(code, on, { resume = false } = {}) {
  let peer = null, dead = false, opening = false; const conns = new Map();

  function attach(p) {
    peer = p;
    p.on('connection', c => {
      let id = null;
      c.seen = Date.now();
      const bye = () => { if (id && conns.get(id) === c) { conns.delete(id); on.online(id, false); } };
      c.on('data', m => {
        c.seen = Date.now();
        if (!m || typeof m !== 'object') return;
        if (m.t === 'ping') return void c.send({ t: 'pong' });
        if (m.t === 'hi' && !id && typeof m.token === 'string' && m.token.length <= 64) {
          id = on.hello(m.token, m.name);
          if (!id) { c.send({ t: 'bye', why: 'full' }); setTimeout(() => c.close(), 500); return; }
          const old = conns.get(id); conns.set(id, c); if (old && old !== c) old.close();
          on.online(id, true);
        } else if (m.t === 'act' && id && conns.get(id) === c) on.act(id, m.a);
      });
      c.on('close', bye); c.on('error', bye);
    });
    p.on('disconnected', () => { setTimeout(() => { if (!dead && !p.destroyed && p.disconnected) p.reconnect(); }, 2000); });
    p.on('error', () => {});
  }

  // 再読み込みの直後は、受付サーバーに前の自分が残っていて同じ番号を取れないことがある
  async function open(tries) {
    opening = true;
    try {
      for (let i = 0; !dead; i++) {
        try { return attach(await openPeer(PREFIX + code)); }
        catch (e) { if (i + 1 >= tries) throw e; await wait(4000); }
      }
    } finally { opening = false; }
  }
  await open(resume ? 20 : 1);

  const watch = setInterval(() => {
    for (const c of conns.values()) if (Date.now() - c.seen > DEAD) c.close();
    if (peer.destroyed && !opening && !dead) open(20).catch(() => {});
  }, PING);
  const wake = () => { if (!document.hidden && !dead && peer && !peer.destroyed && peer.disconnected) peer.reconnect(); };
  document.addEventListener('visibilitychange', wake);

  return {
    send(id, m) { const c = conns.get(id); if (c?.open) c.send(m); },
    drop(id, why) { const c = conns.get(id); if (!c) return; conns.delete(id); if (c.open) c.send({ t: 'bye', why }); setTimeout(() => c.close(), 500); },
    close() {
      dead = true; clearInterval(watch); document.removeEventListener('visibilitychange', wake);
      for (const c of conns.values()) if (c.open) c.send({ t: 'bye', why: 'closed' });
      setTimeout(() => peer.destroy(), 500);
    },
  };
}

/** 子として部屋に入る。切れても、close() するまで自動でつなぎ直す。on.view(画面情報)、on.status(状態)、on.bye(理由) */
export function join(code, token, name, on) {
  let dead = false, peer = null, conn = null, everOpen = false, missing = 0, retry = null;

  async function attempt() {
    if (dead) return;
    on.status(everOpen ? 'lost' : 'connecting');
    let ended = false; let timer, beat;
    const end = e => {
      if (ended) return; ended = true; clearTimeout(timer); clearInterval(beat); conn = null; peer?.destroy(); peer = null;
      if (dead) return;
      if (e?.type === 'peer-unavailable') missing++;
      if (!everOpen && missing >= 3) { dead = true; return on.bye('missing'); }
      on.status(everOpen ? 'lost' : 'connecting', e?.type || e?.message);
      retry = setTimeout(attempt, 2500);
    };
    try { peer = await openPeer(); } catch (e) { return end(e); }
    if (dead) return peer.destroy();
    peer.on('error', end);
    // 絵が入ると大きくなるので、自動で分割して送る binary を使う
    const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'binary' });
    timer = setTimeout(() => end(new Error('timeout')), 15000);
    let seen = 0;
    c.on('open', () => { clearTimeout(timer); conn = c; seen = Date.now(); c.send({ t: 'hi', token, name });
      beat = setInterval(() => { if (Date.now() - seen > DEAD) end(new Error('silent')); else if (c.open) c.send({ t: 'ping' }); }, PING); });
    c.on('data', m => {
      seen = Date.now(); if (!m || typeof m !== 'object') return;
      if (m.t === 'view') { everOpen = true; missing = 0; on.status('open'); on.view(m.view); }
      else if (m.t === 'bye') { close(); on.bye(m.why); }
    });
    c.on('close', () => end(new Error('closed'))); c.on('error', end);
  }
  function close() { dead = true; clearTimeout(retry); peer?.destroy(); }
  attempt();
  return { act: a => { if (conn?.open) conn.send({ t: 'act', a }); }, close: () => setTimeout(close, 300) };
}
