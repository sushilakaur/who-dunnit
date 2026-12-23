import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, autoMafia, GameError } from '../docs/game/engine.js';
import { runBots } from '../docs/game/bots.js';

const rng = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function setup(roles, settings = {}) {
  const g = new Game('TEST', { now: 0, random: rng(1) });
  Object.assign(g.settings, settings);
  const ps = roles.map((_, i) => g.join('P' + i, 0));
  ps.forEach((p) => g.setConnected(p.id, true, 0));
  g.start(0);
  ps.forEach((p, i) => { p.role = roles[i]; });
  g.advance(1000); // skip the role reveal
  return { g, ps };
}
const lock = (g, p, t, now = 2000) => g.act(p.id, { type: 'pick', target: t.id, lock: true }, now);

// Every secret a view may not contain, checked against the true state.
function assertNoLeak(g, now) {
  if (g.phase === 'over' || g.phase === 'lobby') return;
  for (const me of g.players) {
    const v = g.view(me.id, now);
    for (const p of v.players) {
      const truth = g.get(p.id);
      const allowed = p.id === me.id || (me.role === 'mafia' && truth.role === 'mafia') || (!truth.alive && g.settings.reveal) || (!me.alive && truth.role === 'mafia');
      if (!allowed) assert.equal(p.role, null, `${me.role} sees ${truth.role} in ${g.phase}`);
    }
    if (me.role !== 'mafia') { assert.ok(!v.night?.team); assert.ok(!v.chat.some((c) => c.ch === 'mafia')); }
    if (me.alive) assert.ok(!v.chat.some((c) => c.ch === 'ghost'));
    if (me.role !== 'detective') assert.equal(v.me.notes.length, 0);
    assert.ok(!('history' in v) && !('over' in v) && !JSON.stringify(v).includes('lastGuard') && !JSON.stringify(v).includes('hunches'));
  }
}

test('mafia count scales', () => assert.deepEqual([4, 6, 7, 10, 11, 14, 15, 19, 23, 25].map(autoMafia), [1, 1, 2, 2, 3, 3, 4, 5, 6, 6]));

test('mafia kill, doctor save, detective result', () => {
  const { g, ps: [m, d, c, v1, v2, v3] } = setup(['mafia', 'doctor', 'detective', 'villager', 'villager', 'villager']);
  lock(g, m, v1); lock(g, d, v1); lock(g, c, m); lock(g, v1, v2); lock(g, v2, m); lock(g, v3, m);
  assert.deepEqual(g.view(c.id, 0).me.notes, [{ round: 1, target: m.id, mafia: true }]);
  assert.equal(g.phase, 'night');
  g.tick(8000);
  assert.equal(g.phase, 'dawn');
  assert.deepEqual(g.dawn, { killed: null, saved: true });
  g.tick(20000); assert.equal(g.phase, 'day');
  g.advance(20000); g.advance(20000); g.advance(20000);
  assert.equal(g.phase, 'night');
  assert.throws(() => lock(g, d, v1), GameError, 'doctor cannot guard the same person twice running');
  lock(g, m, v1); lock(g, d, d);
  g.advance(21000);
  assert.equal(g.dawn.killed, v1.id);
  assert.equal(v1.alive, false);
  assert.throws(() => g.act(v1.id, { type: 'ready' }, 21000), GameError);
});

test('a player who is out learns the mafia, and nobody else does', () => {
  const { g, ps: [m, d, c, v1, v2, v3] } = setup(['mafia', 'doctor', 'detective', 'villager', 'villager', 'villager'], { reveal: false });
  const seen = (p) => g.view(p.id, 0).players.filter((x) => x.role && x.id !== p.id).map((x) => x.id);
  assert.deepEqual(seen(v1), []);
  lock(g, m, v1); g.advance(1);
  assert.equal(v1.alive, false);
  assert.deepEqual(seen(v1), [m.id]);
  for (const p of [m, d, c, v2, v3]) assert.deepEqual(seen(p), []);
});

test('illegal picks are refused', () => {
  const { g, ps: [m1, m2, d, c, v] } = setup(['mafia', 'mafia', 'doctor', 'detective', 'villager', 'villager', 'villager']);
  assert.throws(() => lock(g, m1, m2), GameError);
  assert.throws(() => lock(g, v, v), GameError);
  assert.throws(() => g.act(v.id, { type: 'vote', target: m1.id }, 0), GameError);
  assert.throws(() => g.act(v.id, { type: 'next', phase: 'night' }, 0), GameError);
  lock(g, c, v);
  assert.throws(() => lock(g, c, m1), GameError, 'one investigation a night');
  assert.ok(d);
});

test('voting: majority goes, tie and skip keep everyone', () => {
  const vote = (targets) => {
    const { g, ps } = setup(['mafia', 'doctor', 'detective', 'villager', 'villager']);
    g.advance(2000); g.advance(2000); g.advance(2000);
    assert.equal(g.phase, 'vote');
    targets.forEach((t, i) => t !== null && g.act(ps[i].id, { type: 'vote', target: t === 's' ? 'skip' : ps[t].id }, 3000));
    g.tick(3500);
    g.tick(99000);
    assert.equal(g.phase, 'verdict');
    return { g, ps };
  };
  let r = vote([1, 0, 0, 0, 's']);
  assert.equal(r.g.verdict.out, r.ps[0].id);
  r.g.tick(200000); assert.equal(r.g.over.winner, 'town');
  assert.equal(vote([1, 0, null, null, null]).g.verdict.out, null);
  assert.equal(vote(['s', 's', 0, null, null]).g.verdict.out, null);
});

test('mafia win at parity', () => {
  const { g, ps: [m, , , v] } = setup(['mafia', 'doctor', 'detective', 'villager']);
  lock(g, m, v); g.advance(1); g.advance(1); g.advance(1);
  g.act(m.id, { type: 'vote', target: g.players[1].id }, 2); g.act(g.players[2].id, { type: 'vote', target: g.players[1].id }, 2);
  g.advance(3); g.advance(4);
  assert.equal(g.over?.winner, 'mafia');
});

test('leaving mid-game counts as out and can end it', () => {
  const { g, ps } = setup(['mafia', 'doctor', 'detective', 'villager']);
  g.remove(ps[0].id, 1);
  assert.equal(g.over.winner, 'town');
});

test('a dropped player does not hold up the town for long, and the host seat moves', () => {
  const { g, ps } = setup(['mafia', 'doctor', 'detective', 'villager', 'villager']);
  g.setConnected(ps[0].id, false, 2000);
  for (const p of ps.slice(1)) lock(g, p, p === ps[2] ? ps[1] : ps[2]);
  g.tick(9000); assert.equal(g.phase, 'night');
  g.tick(23000); assert.equal(g.phase, 'dawn');
  g.tick(33000); assert.equal(g.hostId, ps[1].id);
  g.setConnected(ps[0].id, true, 34000); assert.equal(g.hostId, ps[0].id);
});

test('300 full bot games finish, never leak, and are winnable by both sides', () => {
  const wins = { town: 0, mafia: 0 };
  for (let s = 0; s < 300; s++) {
    const r = rng(s * 7919 + 3);
    const g = new Game('SIMS', { now: 0, random: r });
    g.settings.mode = s % 2 ? 'online' : 'room';
    g.settings.reveal = s % 3 !== 0;
    const host = g.join('Host', 0); g.setConnected(host.id, true, 0);
    const n = 4 + (s % 22);
    for (let i = 1; i < n; i++) g.act(host.id, { type: 'addBot' }, 0);
    host.bot = true;
    g.act(host.id, { type: 'start' }, 0);
    let now = 0;
    while (g.phase !== 'over' && now < 4e6) { now += 1000; const b = runBots(g, now, r); if (g.tick(now) || b) assertNoLeak(g, now); }
    assert.equal(g.phase, 'over', 'game ' + s + ' did not finish');
    wins[g.over.winner]++;
    g.act(g.hostId, { type: 'again' }, now); assert.equal(g.phase, 'lobby');
  }
  console.log('wins', wins);
  assert.ok(wins.town > 30 && wins.mafia > 30);
});

test('a paused or reloaded game carries on where it stopped', () => {
  const { g, ps: [m, , , v1] } = setup(['mafia', 'doctor', 'detective', 'villager', 'villager']);
  lock(g, m, v1);
  const left = g.deadline - 2000;
  const back = Object.assign(new Game('TEST', { now: 0 }), JSON.parse(JSON.stringify(g)), { random: g.random });
  back.pause(600000);
  back.tick(602000);
  assert.equal(back.phase, 'night');
  assert.equal(back.deadline - 602000, left);
  back.advance(603000);
  assert.equal(back.dawn.killed, v1.id);
  assert.equal(back.get(v1.id).alive, false);
});

test('25 players fit and a 26th is turned away', () => {
  const g = new Game('FULL', { now: 0, random: rng(5) });
  const host = g.join('Host', 0);
  for (let i = 1; i < 25; i++) g.act(host.id, { type: 'addBot' }, 0);
  assert.equal(g.players.length, 25);
  assert.equal(new Set(g.players.map((p) => p.name)).size, 25);
  assert.throws(() => g.join('Late', 0), /full \(25 players\)/);
  g.act(host.id, { type: 'settings', mafia: 6 }, 0);
  g.act(host.id, { type: 'start' }, 0);
  assert.equal(g.players.filter((p) => p.role === 'mafia').length, 6);
});
