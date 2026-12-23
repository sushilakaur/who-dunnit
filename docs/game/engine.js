// The moderator. Pure game rules: no network, no DOM, no timers of its own.
// The server (or the in-browser practice mode) calls act() and tick(), then
// sends each player view(playerId), which is the ONLY thing a player may see.

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 25;
export const MAX_MAFIA = 6;
export const ROLES = ['mafia', 'doctor', 'detective', 'villager'];

const SEC = 1000;
export const TIMES = { reveal: 40 * SEC, night: 45 * SEC, dawn: 9 * SEC, vote: 45 * SEC, verdict: 9 * SEC };
const MIN_NIGHT = 6 * SEC;     // a night never flashes past
const LAST_CALL = 4 * SEC;     // time to change your mind once everyone has voted
const AWAY_GRACE = 20 * SEC;   // how long the game waits for someone who dropped off
const HOST_GRACE = { lobby: 120 * SEC, game: 30 * SEC };
const LOBBY_GONE = 10 * 60 * SEC;

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

// 1 up to 6 players, then one more for every 4.
export const autoMafia = (n) => Math.min(MAX_MAFIA, Math.max(1, Math.floor((n + 1) / 4)));
export const maxMafia = (n) => Math.min(MAX_MAFIA, Math.max(1, Math.floor((n - 1) / 2)));

export const cleanName = (s) =>
  String(s ?? '').normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 14).trim();

export class Game {
  constructor(code, { now = Date.now(), random = Math.random } = {}) {
    this.code = code;
    this.random = random;
    this.players = [];
    this.creatorId = null;
    this.hostId = null;
    this.settings = { mode: 'room', talk: 3, mafia: 0, reveal: true };
    this.nextId = 1;
    this.toLobby(now);
  }

  // ---------- helpers ----------
  get(id) { return this.players.find((p) => p.id === id); }
  alive() { return this.players.filter((p) => p.alive); }
  shuffle(a) {
    a = [...a];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  inGame() { return !['lobby', 'over'].includes(this.phase); }
  enter(phase, now, duration) {
    this.phase = phase;
    this.phaseStart = now;
    this.deadline = duration ? now + duration : null;
  }
  // Someone the game should wait for: here, or only just dropped off.
  waitingOn(p, now) { return p.bot || p.connected || now - p.awaySince < AWAY_GRACE; }

  // ---------- people ----------
  join(name, now, bot = false) {
    name = cleanName(name);
    if (!name) fail('Type a name first.');
    if (this.phase !== 'lobby') fail('That game has already started. You can join when it ends.');
    if (this.players.length >= MAX_PLAYERS) fail(`This town is full (${MAX_PLAYERS} players).`);
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail('Someone here already has that name.');
    const used = new Set(this.players.map((p) => p.seat));
    let seat = 0;
    while (used.has(seat)) seat++;
    const p = { id: 'p' + this.nextId++, name, seat, bot, connected: bot, awaySince: now, alive: true, role: null, notes: [], lastGuard: null, hunches: [] };
    this.players.push(p);
    if (!bot && !this.hostId) this.hostId = this.creatorId = p.id;
    return p;
  }
  setConnected(id, on, now) {
    const p = this.get(id);
    if (!p || p.connected === on) return;
    p.connected = on;
    p.awaySince = now;
    if (on && id === this.creatorId) this.hostId = id;
  }
  remove(id, now) {
    const p = this.get(id);
    if (!p) return;
    if (this.inGame()) {
      p.left = true;
      p.connected = false;
      p.awaySince = 0;
      if (p.alive) {
        p.alive = false;
        p.out = { how: 'left', round: this.round };
        this.dropPicks(id);
        if (!this.checkWin(now)) this.tick(now);
      }
    } else {
      this.players = this.players.filter((x) => x.id !== id);
    }
    if (this.creatorId === id) this.creatorId = null;
    if (this.hostId === id) this.passHost();
  }
  dropPicks(id) {
    delete this.picks[id];
    delete this.votes[id];
    for (const m of [this.picks, this.votes]) for (const k of Object.keys(m)) if (m[k].target === id) delete m[k];
  }
  passHost() {
    const next = this.players.find((p) => !p.bot && p.connected && !p.left);
    if (next) this.hostId = next.id;
    else if (!this.get(this.hostId) || this.get(this.hostId).left) this.hostId = null;
  }

  // ---------- phases ----------
  toLobby(now) {
    this.players = this.players.filter((p) => !p.left);
    for (const p of this.players) Object.assign(p, { alive: true, role: null, notes: [], lastGuard: null, hunches: [], out: null });
    this.round = 0;
    this.picks = {};       // night: { playerId: { target, locked } }
    this.votes = {};       // vote: { playerId: { target } }, target 'skip' allowed
    this.ready = {};
    this.dawn = null;
    this.verdict = null;
    this.over = null;
    this.chat = [];
    this.history = [];
    this.enter('lobby', now);
  }
  start(now) {
    const n = this.players.length;
    if (n < MIN_PLAYERS) fail(`You need at least ${MIN_PLAYERS} players.`);
    const m = Math.min(this.settings.mafia || autoMafia(n), maxMafia(n));
    const deck = [...Array(m).fill('mafia'), 'doctor', 'detective'];
    while (deck.length < n) deck.push('villager');
    const roles = this.shuffle(deck.slice(0, n));
    this.players.forEach((p, i) => { p.role = roles[i]; });
    this.ready = {};
    this.enter('reveal', now, TIMES.reveal);
  }
  toNight(now) {
    this.round++;
    this.picks = {};
    this.enter('night', now, TIMES.night);
  }
  endNight(now) {
    const pickOf = (p) => this.picks[p.id]?.target;
    const tally = {};
    for (const p of this.alive()) {
      const t = pickOf(p);
      if (!t) continue;
      if (p.role === 'mafia') tally[t] = (tally[t] || 0) + 1;
      if (p.role === 'detective') this.investigate(p, t);
      if (p.role === 'villager') p.hunches.push({ round: this.round, target: t });
    }
    const doctor = this.alive().find((p) => p.role === 'doctor');
    const guarded = (doctor && pickOf(doctor)) || null;
    if (doctor) doctor.lastGuard = guarded;
    const top = Math.max(0, ...Object.values(tally));
    const tied = Object.keys(tally).filter((id) => tally[id] === top);
    const target = tied.length ? tied[Math.floor(this.random() * tied.length)] : null;
    const saved = !!target && target === guarded;
    this.dawn = { killed: target && !saved ? target : null, saved };
    if (this.dawn.killed) {
      const v = this.get(target);
      v.alive = false;
      v.out = { how: 'night', round: this.round };
    }
    this.history.push({ kind: 'night', round: this.round, target, saved });
    this.enter('dawn', now, TIMES.dawn);
  }
  investigate(p, target) {
    if (!p.notes.some((n) => n.round === this.round)) p.notes.push({ round: this.round, target, mafia: this.get(target).role === 'mafia' });
  }
  toDay(now) {
    this.ready = {};
    this.enter('day', now, this.settings.talk * 60 * SEC);
  }
  toVote(now) {
    this.votes = {};
    this.lastCall = false;
    this.enter('vote', now, TIMES.vote);
  }
  endVote(now) {
    const tally = {};
    for (const p of this.alive()) {
      const t = this.votes[p.id]?.target;
      if (t) tally[t] = (tally[t] || 0) + 1;
    }
    const top = Math.max(0, ...Object.values(tally));
    const tied = Object.keys(tally).filter((id) => tally[id] === top);
    const out = tied.length === 1 && tied[0] !== 'skip' ? tied[0] : null;
    this.verdict = { out, tie: tied.length > 1, count: out ? top : 0 };
    if (out) {
      const p = this.get(out);
      p.alive = false;
      p.out = { how: 'vote', round: this.round };
    }
    this.history.push({ kind: 'vote', round: this.round, target: out, tie: this.verdict.tie });
    this.enter('verdict', now, TIMES.verdict);
  }
  checkWin(now) {
    const bad = this.alive().filter((p) => p.role === 'mafia').length;
    const good = this.alive().length - bad;
    const winner = bad === 0 ? 'town' : bad >= good ? 'mafia' : null;
    if (!winner) return false;
    // The sharpest villager is whoever's private night hunches were right most often.
    let hunch = null;
    for (const p of this.players) {
      const right = p.hunches.filter((h) => this.get(h.target)?.role === 'mafia').length;
      if (right && (!hunch || right > hunch.right)) hunch = { id: p.id, right, of: p.hunches.length };
    }
    this.over = { winner, hunch };
    this.enter('over', now);
    return true;
  }
  advance(now) {
    switch (this.phase) {
      case 'reveal': return this.toNight(now);
      case 'night': return this.endNight(now);
      case 'dawn': return this.checkWin(now) || this.toDay(now);
      case 'day': return this.toVote(now);
      case 'vote': return this.endVote(now);
      case 'verdict': return this.checkWin(now) || this.toNight(now);
    }
  }

  // The device running the game was asleep for a while: carry on where it stopped.
  pause(ms) {
    if (!(ms > 0)) return;
    this.phaseStart += ms;
    if (this.deadline) this.deadline += ms;
    for (const p of this.players) p.awaySince += ms;
  }

  // Called about twice a second. Returns true when something changed.
  tick(now) {
    let changed = false;
    const host = this.get(this.hostId);
    if (!host || (!host.connected && now - host.awaySince > (this.phase === 'lobby' ? HOST_GRACE.lobby : HOST_GRACE.game))) {
      const before = this.hostId;
      this.passHost();
      changed = before !== this.hostId;
    }
    if (this.phase === 'lobby') {
      for (const p of this.players.filter((x) => !x.bot && !x.connected && now - x.awaySince > LOBBY_GONE)) { this.remove(p.id, now); changed = true; }
      return changed;
    }
    if (!this.deadline) return changed;
    const live = this.alive();
    const done = (has) => live.every((p) => has(p) || !this.waitingOn(p, now)) && live.some(has);
    if (this.phase === 'reveal' && done((p) => this.ready[p.id])) this.deadline = now;
    if (this.phase === 'night' && now - this.phaseStart >= MIN_NIGHT && done((p) => this.picks[p.id]?.locked)) this.deadline = now;
    if (this.phase === 'day' && Object.keys(this.ready).filter((id) => this.get(id)?.alive).length >= this.readyNeeded()) this.deadline = now;
    if (this.phase === 'vote' && !this.lastCall && done((p) => this.votes[p.id])) {
      this.lastCall = true;
      if (this.deadline > now + LAST_CALL) { this.deadline = now + LAST_CALL; changed = true; }
    }
    if (now >= this.deadline) { this.advance(now); changed = true; }
    return changed;
  }
  readyNeeded() { return Math.floor(this.alive().length / 2) + 1; }

  // ---------- what a player may do ----------
  act(id, a, now) {
    const me = this.get(id);
    if (!me || me.left) fail('You are not in this game.');
    const hostOnly = () => { if (id !== this.hostId) fail('Only the host can do that.'); };
    const during = (...ph) => { if (!ph.includes(this.phase)) fail('Too late for that.'); };
    const living = () => { if (!me.alive) fail('You are out of the game.'); };
    switch (a?.type) {
      case 'settings': {
        hostOnly(); during('lobby');
        const s = this.settings;
        if (['room', 'online'].includes(a.mode)) s.mode = a.mode;
        if ([1, 2, 3, 5, 8].includes(a.talk)) s.talk = a.talk;
        if (Number.isInteger(a.mafia) && a.mafia >= 0 && a.mafia <= MAX_MAFIA) s.mafia = a.mafia;
        if (typeof a.reveal === 'boolean') s.reveal = a.reveal;
        return;
      }
      case 'addBot': {
        hostOnly(); during('lobby');
        const free = BOT_NAMES.filter((n) => !this.players.some((p) => p.name.toLowerCase() === n.toLowerCase()));
        this.join(free[Math.floor(this.random() * free.length)] ?? 'Bot ' + this.nextId, now, true);
        return;
      }
      case 'kick': hostOnly(); during('lobby'); if (a.target !== id) this.remove(a.target, now); return;
      case 'start': hostOnly(); during('lobby'); this.start(now); return;
      case 'again': hostOnly(); during('over'); this.toLobby(now); return;
      case 'next': hostOnly(); if (!this.inGame()) fail('Nothing to skip.'); if (a.phase !== this.phase) return; this.advance(now); return;
      case 'leave': this.remove(id, now); return;
      case 'ready': during('reveal', 'day'); living(); if (a.on === false) delete this.ready[id]; else this.ready[id] = true; this.tick(now); return;
      case 'pick': {
        during('night'); living();
        if (this.picks[id]?.locked) fail('You already locked that in.');
        const t = this.get(a.target);
        const why = !t ? 'Pick someone.' : this.cannotPick(me, t);
        if (why) fail(why);
        this.picks[id] = { target: t.id, locked: !!a.lock };
        if (a.lock && me.role === 'detective') this.investigate(me, t.id);
        this.tick(now);
        return;
      }
      case 'vote': {
        during('vote'); living();
        if (a.target !== 'skip') {
          const t = this.get(a.target);
          if (!t?.alive) fail('Pick someone still in the game.');
          if (t.id === id) fail('You cannot vote for yourself.');
        }
        this.votes[id] = { target: a.target };
        this.tick(now);
        return;
      }
      case 'chat': {
        const ch = this.channelFor(me);
        if (!ch) fail('Chat is closed right now.');
        const text = String(a.text ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 240);
        if (!text) return;
        this.chat.push({ id: (this.chatId = (this.chatId || 0) + 1), from: id, ch, text, round: this.round });
        if (this.chat.length > 400) this.chat.shift();
        return;
      }
      default: fail('Unknown action.');
    }
  }
  cannotPick(me, t) {
    if (!t.alive) return 'They are already out.';
    if (me.role === 'mafia' && t.role === 'mafia') return 'They are on your side.';
    if (me.role !== 'doctor' && t.id === me.id) return 'Pick someone else.';
    if (me.role === 'doctor' && t.id === me.lastGuard) return 'You protected them last night. Pick someone new.';
    return null;
  }
  // Which chat a player can write to right now. Same-room games talk out loud.
  channelFor(p) {
    if (this.settings.mode !== 'online') return null;
    if (this.phase === 'lobby' || this.phase === 'over') return 'town';
    if (!p.alive) return 'ghost';
    if (this.phase === 'night') return p.role === 'mafia' ? 'mafia' : null;
    if (this.phase === 'reveal') return null;
    return 'town';
  }

  // ---------- what a player may see ----------
  view(id, now) {
    const me = this.get(id);
    if (!me) return null;
    const over = this.phase === 'over';
    const mate = (p) => me.role === 'mafia' && p.role === 'mafia';
    // Once you are out you learn who the mafia are; the living still see nothing new.
    const canSeeRole = (p) => over || p.id === id || mate(p) || (!me.alive && p.role === 'mafia') || (!!p.role && !p.alive && this.settings.reveal);
    const v = {
      code: this.code, phase: this.phase, round: this.round, now, start: this.phaseStart, deadline: this.deadline,
      settings: { ...this.settings }, hostId: this.hostId,
      me: { id, name: me.name, role: me.role, alive: me.alive, notes: me.notes.map((n) => ({ ...n })), channel: this.channelFor(me) },
      players: this.players.map((p) => ({
        id: p.id, name: p.name, seat: p.seat, bot: p.bot, alive: p.alive, here: p.bot || p.connected,
        out: p.out ? { ...p.out } : null, role: p.role && canSeeRole(p) ? p.role : null,
      })),
      chat: this.chat.filter((c) => over || c.ch === 'town' || (c.ch === 'ghost' && !me.alive) || (c.ch === 'mafia' && me.role === 'mafia')),
    };
    const live = this.alive();
    if (this.phase === 'lobby') v.mafiaCount = Math.min(this.settings.mafia || autoMafia(this.players.length), maxMafia(this.players.length));
    if (this.phase === 'reveal') v.ready = { me: !!this.ready[id], count: live.filter((p) => this.ready[p.id]).length, of: live.length };
    if (this.phase === 'night') {
      v.night = {
        pick: this.picks[id]?.target ?? null, locked: !!this.picks[id]?.locked,
        count: live.filter((p) => this.picks[p.id]?.locked).length, of: live.length,
        blocked: me.alive ? live.filter((p) => this.cannotPick(me, p)).map((p) => p.id) : [],
      };
      if (me.role === 'mafia') v.night.team = live.filter((p) => p.role === 'mafia' && p.id !== id && this.picks[p.id]).map((p) => ({ id: p.id, ...this.picks[p.id] }));
    }
    if (['dawn', 'day'].includes(this.phase)) v.dawn = this.dawn && { ...this.dawn };
    if (this.phase === 'day') v.ready = { me: !!this.ready[id], count: live.filter((p) => this.ready[p.id]).length, of: this.readyNeeded() };
    if (this.phase === 'vote' || this.phase === 'verdict') v.votes = Object.fromEntries(Object.entries(this.votes).map(([k, x]) => [k, x.target]));
    if (this.phase === 'verdict') v.verdict = { ...this.verdict };
    if (over) { v.over = this.over; v.history = this.history; }
    return v;
  }
}

const BOT_NAMES = ['Bruno', 'Mira', 'Otto', 'Pari', 'Gus', 'Noor', 'Felix', 'Juhi', 'Hugo', 'Lola', 'Kabir', 'Wren', 'Zoya', 'Milo', 'Tara', 'Dev', 'Anya', 'Rohan', 'Nina', 'Leo', 'Isha', 'Theo', 'Maya', 'Arjun', 'Cleo', 'Sami'];
