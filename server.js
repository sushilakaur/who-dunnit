// Who Dunnit server. No dependencies: `node server.js`, then open the printed address.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, GameError } from './docs/game/engine.js';
import { runBots } from './docs/game/bots.js';

const PUBLIC = fileURLToPath(new URL('./docs', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const MAX_ROOMS = 2000;
const EMPTY_ROOM_MS = 30 * 60 * 1000;
const random = () => randomInt(2 ** 32) / 2 ** 32;   // roles are dealt with a secure shuffle

export function createServer({ clock = Date.now } = {}) {
  const rooms = new Map(); // code -> { game, tokens: Map(token -> playerId), streams: Map(playerId -> Set(res)), emptySince }

  function newRoom() {
    if (rooms.size >= MAX_ROOMS) throw new GameError('The server is full right now. Try again in a while.');
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = { game: new Game(code, { now: clock(), random }), tokens: new Map(), streams: new Map(), emptySince: clock() };
    rooms.set(code, room);
    return room;
  }
  const findRoom = (code) => {
    const room = rooms.get(String(code ?? '').toUpperCase());
    if (!room) throw new GameError('No game with that code. Check the letters and try again.');
    return room;
  };
  const seat = (room, name) => {
    const p = room.game.join(name, clock());
    const token = randomBytes(18).toString('base64url');
    room.tokens.set(token, p.id);
    return { code: room.game.code, id: p.id, token };
  };
  const push = (room) => {
    const now = clock();
    for (const [id, set] of room.streams) {
      const view = room.game.view(id, now);
      const msg = `data: ${JSON.stringify(view ?? { gone: true })}\n\n`;
      for (const res of set) { res.write(msg); if (!view) res.end(); }
    }
  };

  const timer = setInterval(() => {
    const now = clock();
    for (const [code, room] of rooms) {
      const bots = runBots(room.game, now, random);
      if (room.game.tick(now) || bots) push(room);
      if (room.streams.size) room.emptySince = now;
      else if (now - room.emptySince > EMPTY_ROOM_MS) rooms.delete(code);
    }
  }, 500);
  const beat = setInterval(() => { for (const r of rooms.values()) for (const s of r.streams.values()) for (const res of s) res.write(': hi\n\n'); }, 20000);

  // A small per-address limit so nobody can guess codes or flood the server.
  const buckets = new Map();
  const allow = (req, cost, cap = 120, perSec = 12) => {
    // Behind Render's proxy every socket looks the same, so read the visitor's address from its header.
    const forwarded = process.env.RENDER && (req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim());
    const ip = forwarded || req.socket.remoteAddress;
    const now = Date.now();
    const b = buckets.get(ip) ?? { n: cap, at: now };
    b.n = Math.min(cap, b.n + ((now - b.at) / 1000) * perSec);
    b.at = now;
    buckets.set(ip, b);
    if (buckets.size > 20000) buckets.clear();
    if (b.n < cost) return false;
    b.n -= cost;
    return true;
  };

  async function body(req) {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 4000) throw new GameError('Too long.'); }
    try { return JSON.parse(s || '{}') ?? {}; } catch { throw new GameError('Bad request.'); }
  }
  const send = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    try {
      if (url.pathname === '/healthz') return send(res, 200, { ok: true });
      if (url.pathname === '/api/events') return events(req, res, url);
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only.' });
        const b = await body(req);
        if (url.pathname === '/api/ping') return send(res, 200, { ok: true });
        if (!allow(req, url.pathname === '/api/act' ? 0.3 : 3)) return send(res, 429, { error: 'Slow down a little.' });
        if (url.pathname === '/api/create') {
          const room = newRoom();
          try { return send(res, 200, seat(room, b.name)); } catch (e) { rooms.delete(room.game.code); throw e; }
        }
        if (url.pathname === '/api/join') {
          const room = findRoom(b.code);
          const me = seat(room, b.name);
          push(room);
          return send(res, 200, me);
        }
        if (url.pathname === '/api/act') {
          const room = findRoom(b.code);
          const id = room.tokens.get(b.token);
          if (!id) return send(res, 401, { error: 'You are not in this game.' });
          room.game.act(id, b.action, clock());
          push(room);
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'Not found.' });
      }
      await file(url.pathname, res);
    } catch (e) {
      if (e instanceof GameError) return send(res, 400, { error: e.message });
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'Something broke on our side.' });
      else res.end();
    }
  });

  function events(req, res, url) {
    const room = rooms.get(url.searchParams.get('code'));
    const id = room?.tokens.get(url.searchParams.get('token'));
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
    if (!id || !room.game.get(id)) return res.end(`data: ${JSON.stringify({ gone: true })}\n\n`);
    if (!room.streams.has(id)) room.streams.set(id, new Set());
    room.streams.get(id).add(res);
    room.game.setConnected(id, true, clock());
    push(room);
    req.on('close', () => {
      const set = room.streams.get(id);
      set?.delete(res);
      if (set && !set.size) {
        room.streams.delete(id);
        room.game.setConnected(id, false, clock());
        push(room);
      }
    });
  }

  async function file(path, res) {
    if (path === '/') path = '/index.html';
    let full;
    try { full = normalize(join(PUBLIC, decodeURIComponent(path))); } catch { full = ''; }
    if (!full.startsWith(PUBLIC + sep) || !TYPES[extname(full)]) return send(res, 404, { error: 'Not found.' });
    try {
      let data = await readFile(full);
      if (path === '/index.html') data = String(data).replace('data-net="peer"', 'data-net="server"');
      res.writeHead(200, { 'content-type': TYPES[extname(full)], 'cache-control': extname(full) === '.woff2' ? 'public, max-age=31536000' : 'no-cache' });
      res.end(data);
    } catch { send(res, 404, { error: 'Not found.' }); }
  }

  server.on('close', () => { clearInterval(timer); clearInterval(beat); });
  return { server, rooms };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createServer().server.listen(port, '0.0.0.0', () => {
    console.log(`Who Dunnit is running.\n  On this computer:      http://localhost:${port}`);
    for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) console.log(`  Phones on your Wi-Fi:  http://${i.address}:${port}`);
    }
  });
}
