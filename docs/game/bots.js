// Practice players. They only ever see view(), exactly like a person would.
const plans = new WeakMap();
const pick = (a, r) => a[Math.floor(r() * a.length)];

const SMALL_TALK = [
  (n) => `${n} is being very quiet.`,
  (n) => `I don't trust ${n}. Just a feeling.`,
  (n) => `${n}, where were you last night?`,
  (n) => `My money is on ${n}.`,
  () => 'I was asleep the whole time, I promise.',
  () => 'Can we not vote for me again?',
  () => 'Someone here is lying.',
];

export function runBots(game, now, random = Math.random) {
  let changed = false;
  let mem = plans.get(game);
  if (!mem) plans.set(game, (mem = {}));
  for (const bot of game.players.filter((p) => p.bot && p.alive)) {
    const key = game.phase + game.round;
    let plan = mem[bot.id];
    if (!plan || plan.key !== key) {
      const wait = { reveal: [800, 2500], night: [2500, 9000], day: [5000, 26000], vote: [2500, 11000] }[game.phase];
      if (!wait) continue;
      plan = mem[bot.id] = { key, at: now + wait[0] + random() * (wait[1] - wait[0]), talkAt: now + 2000 + random() * 18000, spoke: false };
    }
    try {
      if (game.phase === 'day' && !plan.spoke && now >= plan.talkAt && now < plan.at + 30000) {
        plan.spoke = true;
        if (speak(game, bot, now, random)) changed = true;
      }
      if (!plan.done && now >= plan.at) {
        plan.done = true;
        const a = decide(game.view(bot.id, now), random);
        if (a) { game.act(bot.id, a, now); changed = true; }
      }
    } catch { /* the phase moved on under the bot; it tries again next phase */ }
  }
  return changed;
}

function speak(game, bot, now, random) {
  const v = game.view(bot.id, now);
  if (!v.me.channel) return false;
  const found = v.me.notes.find((n) => n.mafia && v.players.find((p) => p.id === n.target)?.alive);
  const others = v.players.filter((p) => p.alive && p.id !== bot.id && p.role !== 'mafia');
  if (!others.length) return false;
  const text = found ? `I checked ${v.players.find((p) => p.id === found.target).name}. They are mafia!` : pick(SMALL_TALK, random)(pick(others, random).name);
  game.act(bot.id, { type: 'chat', text }, now);
  return true;
}

function decide(v, random) {
  const others = v.players.filter((p) => p.alive && p.id !== v.me.id);
  if (v.phase === 'reveal' || v.phase === 'day') return { type: 'ready' };
  if (v.phase === 'night') {
    let can = v.players.filter((p) => p.alive && !v.night.blocked.includes(p.id));
    if (v.me.role === 'mafia' && v.night.team[0]) return { type: 'pick', target: v.night.team[0].target, lock: true };
    if (v.me.role === 'detective') {
      const fresh = can.filter((p) => !v.me.notes.some((n) => n.target === p.id));
      if (fresh.length) can = fresh;
    }
    return can.length ? { type: 'pick', target: pick(can, random).id, lock: true } : null;
  }
  if (v.phase === 'vote') {
    const known = others.find((p) => v.me.notes.some((n) => n.mafia && n.target === p.id));
    if (known) return { type: 'vote', target: known.id };
    const cleared = (p) => v.me.notes.some((n) => !n.mafia && n.target === p.id);
    const options = others.filter((p) => p.role !== 'mafia' && !cleared(p));
    if (!options.length || random() < 0.08) return { type: 'vote', target: 'skip' };
    // Lean towards people already accused today or already collecting votes.
    const score = (p) => random() * 2.2
      + Object.values(v.votes).filter((t) => t === p.id).length * 0.7
      + v.chat.filter((c) => c.round === v.round && c.from !== p.id && c.text.includes(p.name)).length * 0.5
      + v.chat.filter((c) => c.round === v.round && c.from !== p.id && c.text.includes(p.name) && /mafia/i.test(c.text)).length * 2;
    return { type: 'vote', target: options.map((p) => [score(p), p.id]).sort((a, b) => b[0] - a[0])[0][1] };
  }
  return null;
}
