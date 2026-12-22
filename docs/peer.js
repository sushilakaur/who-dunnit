// Play with no server of our own, so the game can live on a static host such as GitHub Pages.
// The phone or computer that starts the game runs it. Everyone else connects straight to it.
// Friends are only ever sent view(theirId), so nobody but the running device holds the secrets.
import { Game, GameError } from './game/engine.js';
import { runBots } from './game/bots.js';
import { saved } from './store.js';

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const PREFIX = 'who-dunnit-v1-';
const BEAT = 4000;       // friends say hello this often
const SILENT = 14000;    // no word for this long means they dropped off
const SLEPT = 5000;      // a gap this long between ticks means this device was asleep
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
const NO_LINK = 'Could not reach the connection service. Check your internet and try again.';

let library;
const loadPeer = () => (library ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = new URL('./vendor/peerjs.js', import.meta.url);
  s.onload = () => ok(self.Peer);
  s.onerror = () => { library = null; no(new Error(NO_LINK)); };
  document.head.append(s);
}));

async function openPeer(id, token) {
  const Peer = await loadPeer();
  const opts = { ...(token && { token }), ...self.WHO_DUNNIT_PEER }; // the last one lets tests or your own PeerServer step in
  return new Promise((ok, no) => {
    const peer = id ? new Peer(id, opts) : new Peer(opts);
    const late = setTimeout(() => { peer.destroy(); no(new Error(NO_LINK)); }, 15000);
    peer.once('open', () => { clearTimeout(late); ok(peer); });
    peer.once('error', (e) => { clearTimeout(late); peer.destroy(); no(Object.assign(new Error(NO_LINK), { type: e.type })); });
  });
}

// ---------- the device that runs the game ----------
let room = null; // { game, tokens, peer, peerToken, conns: Map(playerId -> { conn, heard }), show, me }

function store() {
  const { game, tokens, peerToken, me } = room;
  saved.set('wd:room', { game, tokens, peerToken, me, at: Date.now() });
}
function send(conn, msg) { try { if (conn.open) conn.send(JSON.stringify(msg)); } catch { /* it is closing */ } }
function tellAll() {
  const now = Date.now();
  for (const [id, c] of room.conns) send(c.conn, { t: 'view', v: room.game.view(id, now) ?? { gone: true } });
  room.show?.();
  store();
}

function welcome(conn) {
  let id = null;
  let budget = 40; // a small limit so nobody can flood the game
  const refill = setInterval(() => { budget = Math.min(40, budget + 8); }, 1000);
  const drop = () => {
    clearInterval(refill);
    if (id && room?.conns.get(id)?.conn === conn) { room.conns.delete(id); room.game.setConnected(id, false, Date.now()); tellAll(); }
  };
  conn.on('close', drop);
  conn.on('error', drop);
  conn.on('data', (raw) => {
    if (!room || typeof raw !== 'string' || raw.length > 4000 || budget-- <= 0) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const now = Date.now();
    try {
      if (m?.t === 'join') {
        if (id) return;
        const p = room.game.join(m.name, now);
        const token = secret();
        room.tokens[token] = p.id;
        send(conn, { t: 'seat', id: p.id, token });
        tellAll();
      } else if (m?.t === 'hello') {
        const who = Object.hasOwn(room.tokens, m.token) ? room.tokens[m.token] : null;
        if (!who || !room.game.get(who)) { send(conn, { t: 'view', v: { gone: true } }); return; }
        id = who;
        room.conns.set(id, { conn, heard: now });
        room.game.setConnected(id, true, now);
        tellAll();
      } else if (id && m?.t === 'beat') {
        const c = room.conns.get(id);
        if (c) c.heard = now;
        send(conn, { t: 'beat' });
      } else if (id && m?.t === 'act') {
        try { room.game.act(id, m.a, now); send(conn, { t: 'ack', n: m.n }); tellAll(); } catch (e) {
          if (!(e instanceof GameError)) throw e;
          send(conn, { t: 'ack', n: m.n, error: e.message });
        }
      }
    } catch (e) { send(conn, { t: 'no', error: e instanceof GameError ? e.message : 'Something went wrong. Try again.' }); }
  });
}

function listen(peer) {
  room.peer = peer;
  peer.on('connection', welcome);
  peer.on('error', () => {});
  // The connection service only introduces players. Losing it does not stop a running game,
  // but new or returning players need it, so keep trying to get it back.
  peer.on('disconnected', () => setTimeout(() => { if (room?.peer === peer && !peer.destroyed) peer.reconnect(); }, 3000));
}

async function hostCreate(name) {
  for (let i = 0; i < 5; i++) {
    const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join('');
    const game = new Game(code, { random });
    const me = game.join(name, Date.now()); // refuses a bad name before anything is opened
    const peerToken = secret();
    let peer;
    try { peer = await openPeer(PREFIX + code, peerToken); } catch (e) { if (e.type === 'unavailable-id') continue; throw e; }
    room = { game, tokens: {}, peerToken, me: me.id, conns: new Map() };
    listen(peer);
    return { code, id: me.id, token: 'host', host: true };
  }
  throw new Error('Could not find a free game code. Try again.');
}

// After a refresh: pick the same game back up from this browser's own storage.
async function hostResume(s) {
  const old = saved.get('wd:room');
  if (!old || old.game.code !== s.code || old.me !== s.id) return false;
  const now = Date.now();
  const game = Object.assign(new Game(s.code, { random }), old.game, { random });
  for (const p of game.players) if (!p.bot) p.connected = false;
  game.pause(now - old.at);
  for (const p of game.players) if (!p.bot && !p.left) p.awaySince = now;
  room = { game, tokens: old.tokens, peerToken: old.peerToken, me: old.me, conns: new Map() };
  const mine = room;
  const reopen = async () => {
    while (room === mine) {
      try { const peer = await openPeer(PREFIX + s.code, mine.peerToken); if (room === mine) listen(peer); else peer.destroy(); return; } catch { await new Promise((r) => setTimeout(r, 3000)); }
    }
  };
  reopen();
  return true;
}

function hostConnect(s, onView, onStatus) {
  let timer, closed = false;
  const begin = () => {
    const { game } = room;
    room.show = () => onView(structuredClone(game.view(s.id, Date.now()) ?? { gone: true }));
    game.setConnected(s.id, true, Date.now());
    let last = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      const slept = now - last > SLEPT;
      if (slept) { game.pause(now - last); for (const c of room.conns.values()) c.heard = now; }
      last = now;
      let changed = slept;
      for (const [id, c] of room.conns) if (now - c.heard > SILENT) { room.conns.delete(id); game.setConnected(id, false, now); c.conn.close(); changed = true; }
      if (runBots(game, now, random)) changed = true;
      if (game.tick(now)) changed = true;
      if (changed) tellAll();
    }, 500);
    onStatus(true);
    tellAll();
  };
  if (room?.game.code === s.code) begin();
  else hostResume(s).then((ok) => { if (closed) return; if (ok) begin(); else onView({ gone: true }); });
  return {
    async act(a) {
      if (a.type === 'leave') { // the game runs here, so leaving ends it for everyone
        for (const c of room.conns.values()) send(c.conn, { t: 'view', v: { gone: true } });
        await new Promise((r) => setTimeout(r, 400));
        room.peer?.destroy();
        room = null;
        clearInterval(timer);
        saved.set('wd:room', null);
        return;
      }
      room.game.act(s.id, a, Date.now());
      tellAll();
    },
    close() { closed = true; clearInterval(timer); },
  };
}

// ---------- everyone else ----------
let line = null; // the connection made while joining, handed on to connect()

async function dial(code) {
  const peer = await openPeer();
  return new Promise((ok, no) => {
    const stop = (msg) => { clearTimeout(late); peer.destroy(); no(new Error(msg)); };
    const late = setTimeout(() => stop('Could not connect to the host. Ask them to keep the game open, or try another network.'), 15000);
    peer.on('error', (e) => stop(e.type === 'peer-unavailable' ? 'No game with that code. Check the letters, and that the host has the game open.' : NO_LINK));
    const conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on('open', () => { clearTimeout(late); ok({ peer, conn }); });
  });
}

async function guestJoin(code, name) {
  const l = await dial(code);
  return new Promise((ok, no) => {
    const fail = (msg) => { clearTimeout(late); l.peer.destroy(); no(new Error(msg)); };
    const late = setTimeout(() => fail('The host did not answer. Try again.'), 10000);
    l.conn.on('data', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 'no') fail(m.error);
      if (m.t === 'seat') { clearTimeout(late); line = { ...l, token: m.token }; ok({ code, id: m.id, token: m.token }); }
    });
    send(l.conn, { t: 'join', name });
  });
}

function guestConnect(s, onView, onStatus) {
  let l = null, closed = false, trying = false, heard = 0, n = 0;
  const waiting = new Map();
  const lost = () => { if (!closed) { onStatus(false); setTimeout(start, 1500); } };
  const attach = (x) => {
    l = x;
    heard = Date.now();
    x.conn.on('data', (raw) => {
      const m = JSON.parse(raw);
      heard = Date.now();
      if (m.t === 'view') onView(m.v);
      if (m.t === 'ack') { const w = waiting.get(m.n); waiting.delete(m.n); w?.(m.error); }
    });
    x.conn.on('close', () => { if (l === x) { l = null; x.peer.destroy(); lost(); } });
    onStatus(true);
    send(x.conn, { t: 'hello', token: s.token });
  };
  async function start() {
    if (closed || trying || l) return;
    trying = true;
    try {
      const x = line?.token === s.token ? line : await dial(s.code);
      line = null;
      if (closed) x.peer.destroy(); else attach(x);
    } catch { trying = false; lost(); return; }
    trying = false;
  }
  const beat = setInterval(() => {
    if (!l) return;
    if (Date.now() - heard > SILENT) { const x = l; l = null; x.peer.destroy(); lost(); } else send(l.conn, { t: 'beat' });
  }, BEAT);
  start();
  return {
    act: (a) => new Promise((ok, no) => {
      if (!l) { no(new Error('Not connected right now. Trying again.')); return; }
      const k = ++n;
      const late = setTimeout(() => { waiting.delete(k); no(new Error('The host did not answer. Try again.')); }, 6000);
      waiting.set(k, (error) => { clearTimeout(late); if (error) no(new Error(error)); else ok(); });
      send(l.conn, { t: 'act', n: k, a });
    }),
    close() { closed = true; clearInterval(beat); l?.peer.destroy(); },
  };
}

export const peer = {
  kind: 'peer',
  create: hostCreate,
  join: (code, name) => guestJoin(code.toUpperCase(), name),
  connect: (s, onView, onStatus) => (s.host ? hostConnect : guestConnect)(s, onView, onStatus),
};
