import { html, render, useState, useEffect, useRef } from './vendor/preact-htm.js';
import qrcode from './vendor/qrcode.js';
import { MIN_PLAYERS, MAX_PLAYERS, maxMafia } from './game/engine.js';
import { server, practice } from './net.js';
import { peer } from './peer.js';
import { saved, tab } from './store.js';
import { House, Mark, Sky, Poster } from './art.js';

const NAME = 'Who Dunnit';
const net = { server, practice, peer }[document.documentElement.dataset.net] ?? peer;
const solo = net.kind === 'practice';

const ROLE = {
  mafia: { name: 'Mafia', article: 'You are mafia', goal: 'Each night, pick someone to take out. By day, act innocent. You win when the mafia are at least half the town.', night: 'Choose who to take out.', button: 'Take out' },
  doctor: { name: 'Doctor', article: 'You are the doctor', goal: 'Each night, protect one person from the mafia. You can protect yourself, but never the same person two nights running.', night: 'Choose who to protect.', button: 'Protect' },
  detective: { name: 'Detective', article: 'You are the detective', goal: 'Each night, check one person and learn whether they are mafia. Share it carefully, or the mafia will come for you.', night: 'Choose who to check.', button: 'Check' },
  villager: { name: 'Villager', article: 'You are a villager', goal: 'You have no special power. Listen, spot the liars, and vote the mafia out.', night: 'Tap who you suspect.', button: 'Suspect' },
};
const OUT = { night: (r) => `Taken out on night ${r}`, vote: (r) => `Voted out on day ${r}`, left: () => 'Left the game' };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------- small pieces ----------
function Clock({ v, offset }) {
  const [, redraw] = useState(0);
  useEffect(() => { const t = setInterval(() => redraw((n) => n + 1), 250); return () => clearInterval(t); }, []);
  if (!v.deadline) return null;
  const left = Math.max(0, v.deadline - (Date.now() + offset));
  const s = Math.ceil(left / 1000);
  const share = Math.min(1, left / Math.max(1, v.deadline - v.start));
  return html`<div class=${'clock' + (s <= 10 ? ' low' : '')} role="timer" aria-label=${s + ' seconds left'}>
    <b>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b><i><i style=${{ width: share * 100 + '%' }}></i></i></div>`;
}

// The street. Every player is a house; choosing a player means tapping their house.
// While a game runs, a living player only ever sees roles of people who are out: their own role
// must never sit on screen where the person next to them can read it. Players who are out also
// see a hat on every mafia house.
function Street({ v, onPick, picked, blocked = [], tags = {}, votes = {} }) {
  const over = v.phase === 'over';
  const few = v.players.length <= (v.settings.mode === 'online' ? 6 : 9);
  return html`<ul class=${'street' + (few ? ' few' : v.players.length > 16 ? ' many' : '')}>${v.players.map((p) => {
    const can = onPick && p.alive && !blocked.includes(p.id);
    const hat = !over && !v.me.alive && p.role === 'mafia';
    const note = p.id === v.me.id ? 'You' : null;
    const role = (over || !p.alive) && p.role ? ROLE[p.role].name : null;
    const n = votes[p.id] || 0;
    const inner = html`<${House} seat=${p.seat} dead=${!p.alive}/>
      ${n > 0 && html`<span class="votes" aria-label=${plural(n, 'vote')}>${n}</span>`}
      ${hat && html`<span class="hat" role="img" aria-label="Mafia"><${Mark} role="mafia" size=${28}/></span>`}
      <span class="nm">${p.name}</span>
      <span class="tag">${tags[p.id] ?? role ?? (!p.alive ? 'Out' : !p.here ? 'Away' : note ?? '')}</span>`;
    const cls = 'plot' + (picked === p.id ? ' on' : '') + (onPick && !can ? ' no' : '') + (role === 'Mafia' && !tags[p.id] ? ' bad' : '');
    return html`<li key=${p.id}>${can
      ? html`<button class=${cls} aria-pressed=${picked === p.id} onClick=${() => onPick(p.id)}>${inner}</button>`
      : html`<div class=${cls}>${inner}</div>`}</li>`;
  })}</ul>`;
}

function Chat({ v, act }) {
  const [text, setText] = useState('');
  const log = useRef();
  const count = v.chat.length ? v.chat[v.chat.length - 1].id : 0;
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [count]);
  if (v.settings.mode !== 'online') return null;
  const ch = v.me.channel;
  const title = { town: 'Town chat', mafia: 'Mafia only', ghost: 'Chat with others who are out' }[ch] ?? 'Chat opens in the morning';
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    if (await act({ type: 'chat', text })) setText('');
  };
  return html`<section class="card chat">
    <h2>${title}</h2>
    <div class="log" ref=${log} role="log">${v.chat.length === 0 && html`<p class="soft">Nobody has said anything yet.</p>`}
      ${v.chat.map((c) => { const p = v.players.find((x) => x.id === c.from); return html`<p key=${c.id} class=${c.ch}><b>${p?.name ?? 'Someone'}</b> ${c.text}</p>`; })}</div>
    ${ch && html`<form onSubmit=${send}><input id="chat-text" aria-label="Message" maxlength="240" autocomplete="off" placeholder="Say something" value=${text} onInput=${(e) => setText(e.target.value)}/><button class="btn">Send</button></form>`}
  </section>`;
}

const Choice = ({ label, value, options, onChange, off }) => html`<fieldset class="choice" disabled=${off}><legend>${label}</legend><div>${options.map(([k, t]) =>
  html`<button type="button" aria-pressed=${k === value} onClick=${() => onChange(k)}>${t}</button>`)}</div></fieldset>`;

function RoleCard({ v, children }) {
  const r = ROLE[v.me.role];
  const mates = v.me.role === 'mafia' ? v.players.filter((p) => p.role === 'mafia' && p.id !== v.me.id) : [];
  return html`<div class="role"><${Mark} role=${v.me.role} size=${96}/><h2>${r.article}</h2><p>${r.goal}</p>
    ${mates.length > 0 && html`<p><b>With you: ${mates.map((p) => p.name).join(', ')}</b></p>`}
    ${v.me.notes.length > 0 && html`<ul class="notes">${v.me.notes.map((n) => html`<li>Night ${n.round}: <b>${nameOf(v, n.target)}</b> ${n.mafia ? 'is mafia' : 'is not mafia'}</li>`)}</ul>`}
    ${children}</div>`;
}
const nameOf = (v, id) => v.players.find((p) => p.id === id)?.name ?? 'someone';
const listed = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
// Only for players who are out; the server sends these roles to nobody else.
function mafiaLine(v) {
  const bad = v.players.filter((p) => p.role === 'mafia').map((p) => (p.id === v.me.id ? 'you' : p.name));
  return `The mafia ${bad.length > 1 || bad[0] === 'you' ? 'are' : 'is'} ${listed(bad)}. Keep it to yourself.`;
}
const OutNote = ({ v }) => (v.me.alive ? null : html`<p class="card outnote"><b>You are out.</b> ${mafiaLine(v)}</p>`);
const roleOf = (v, id) => { const r = v.players.find((p) => p.id === id)?.role; return r ? ROLE[r].name.toLowerCase() : null; };

function HowTo() {
  return html`<details class="card how"><summary>How to play</summary>
    <p>Most of you are honest townsfolk. A few are secretly mafia. The game deals the roles and runs everything, so nobody has to sit out as the moderator.</p>
    <dl>
      <dt>Players</dt><dd>At least ${MIN_PLAYERS} and at most ${MAX_PLAYERS}. It is best with 7 or more. Computer players can fill empty places.</dd>
      <dt>Night</dt><dd>Everyone taps a house. The mafia pick someone to take out, the doctor protects one person, the detective checks one person. Villagers mark a private hunch, so nobody can tell who has a role.</dd>
      <dt>Day</dt><dd>You find out what happened, then argue about who did it.</dd>
      <dt>Vote</dt><dd>The person with the most votes is out. A tie means nobody goes.</dd>
      <dt>Winning</dt><dd>The town wins when all the mafia are out. The mafia win when they make up half the players left.</dd>
    </dl></details>`;
}

// ---------- before a game ----------
function Home({ enter, say }) {
  const asked = solo ? '' : (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);
  const old = asked && saved.get('wd:' + asked);
  const [name, setName] = useState(saved.get('wd:name') || '');
  const [code, setCode] = useState(asked);
  const [mode, setMode] = useState(asked ? 'join' : null);
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e?.preventDefault();
    if (!name.trim()) { say('Type your name first.'); document.getElementById('name').focus(); return; }
    if (mode === 'join' && code.length !== 4) { say('The game code is 4 letters.'); document.getElementById('code').focus(); return; }
    setBusy(true);
    try {
      const s = mode === 'join' ? await net.join(code, name) : await net.create(name);
      saved.set('wd:name', name.trim());
      enter(s);
    } catch (err) { say(err.message); setBusy(false); }
  };
  return html`<main class="home">
    <header><h1>${NAME}</h1><p>Mafia, with no god needed.</p><p>${MIN_PLAYERS} to ${MAX_PLAYERS} players.</p></header>
    <${Poster}/>
    <div class="under"><form class="card" onSubmit=${go}>
      ${old && html`<button type="button" class="btn big" onClick=${() => enter(old)}>Rejoin as ${old.name}</button><p class="soft or">or join as someone new</p>`}
      <label for="name">Your name</label>
      <input id="name" maxlength="14" autocomplete="nickname" placeholder="What friends call you" value=${name} onInput=${(e) => setName(e.target.value)}/>
      ${mode === 'join' && html`<label for="code">Game code</label>
        <input id="code" class="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" value=${code} onInput=${(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}/>`}
      ${solo
        ? html`<button class="btn big" disabled=${busy}>Play a practice game</button><p class="soft">You play with 7 computer players. Inviting friends comes with the online version.</p>`
        : mode === 'join'
          ? html`<button class="btn big" disabled=${busy}>Join game</button><button type="button" class="btn quiet" onClick=${() => setMode(null)}>Start a new game instead</button>`
          : html`<button class="btn big" disabled=${busy}>Start a new game</button><button type="button" class="btn quiet" onClick=${() => setMode('join')}>I have a game code</button>`}
    </form><${HowTo}/></div>
  </main>`;
}

function Invite({ code, say }) {
  const link = `${location.origin}${location.pathname}?room=${code}`;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: NAME, text: `Join my ${NAME} game. Code: ${code}`, url: link }); } catch { /* closed */ } return; }
    try { await navigator.clipboard.writeText(link); say('Link copied. Send it to your friends.'); } catch {
      const box = document.getElementById('link'); box.focus(); box.select();
      try { document.execCommand('copy'); say('Link copied. Send it to your friends.'); } catch { say('Copy the link in the box.'); }
    }
  };
  return html`<section class="card invite">
    <svg viewBox=${`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="QR code to join" shape-rendering="crispEdges"><path d=${`M-2-2h${n + 4}v${n + 4}h-${n + 4}z`} fill="#fff"/><path d=${d} fill="#0b2229"/></svg>
    <div><p class="soft">Game code</p><p class="bigcode">${code}</p>
      <input id="link" readonly aria-label="Invite link" value=${link} onFocus=${(e) => e.target.select()}/>
      <button class="btn" onClick=${share}>Send invite link</button></div>
    ${local && html`<p class="warn">Friends cannot open a localhost link. Open this page at the Wi-Fi address shown where you started the server, then invite them.</p>`}
  </section>`;
}

function Lobby({ v, act, say }) {
  const host = v.hostId === v.me.id;
  const s = v.settings;
  const n = v.players.length;
  const set = (o) => act({ type: 'settings', ...o });
  const [removing, setRemoving] = useState(false);
  return html`<main>
    <header><h1>${solo ? 'Practice game' : 'Gather the town'}</h1>
      <p>${n < MIN_PLAYERS ? `${plural(n, 'player')} here. You need at least ${MIN_PLAYERS}, and can have up to ${MAX_PLAYERS}.` : n >= MAX_PLAYERS ? `${n} players, ${v.mafiaCount} of them mafia. The town is full.` : `${n} players, ${v.mafiaCount} of them mafia. Room for ${MAX_PLAYERS - n} more.`}</p></header>
    ${!solo && html`<${Invite} code=${v.code} say=${say}/>`}
    ${net.kind === 'peer' && host && html`<p class="card soft"><b>This device runs the game.</b> Keep this page open and your screen on. If you leave, the game ends for everyone.</p>`}
    <${Street} v=${v} onPick=${host && removing ? (id) => act({ type: 'kick', target: id }) : null} blocked=${[v.me.id]} tags=${Object.fromEntries(v.players.map((p) => [p.id, removing && p.id !== v.me.id ? 'Tap to remove' : p.id === v.me.id ? 'You' : p.id === v.hostId ? 'Host' : p.bot ? 'Computer' : p.here ? '' : 'Away']))}/>
    ${host && html`<div class="pair"><button class="btn quiet" disabled=${n >= MAX_PLAYERS} onClick=${() => act({ type: 'addBot' })}>Add computer player</button>
      <button class="btn quiet" disabled=${n < 2} aria-pressed=${removing} onClick=${() => setRemoving(!removing)}>${removing ? 'Done removing' : 'Remove a player'}</button></div>`}
    <section class="card">
      <h2>${host ? 'Set up the game' : 'Game setup'}</h2>
      <${Choice} off=${!host} label="Where is everyone?" value=${s.mode} onChange=${(mode) => set({ mode })} options=${[['room', 'Same room'], ['online', 'Different places']]}/>
      <p class="soft">${s.mode === 'room' ? 'You talk out loud, so chat is off. News pops up on every phone. To hear it read aloud, turn on voice in Settings.' : 'Chat is on, with a private one for the mafia at night. A group call makes it even better.'}</p>
      <${Choice} off=${!host} label="Time to talk each day" value=${s.talk} onChange=${(talk) => set({ talk })} options=${[[1, '1 min'], [2, '2 min'], [3, '3 min'], [5, '5 min'], [8, '8 min']]}/>
      <${Choice} off=${!host} label="Number of mafia" value=${s.mafia} onChange=${(mafia) => set({ mafia })} options=${[[0, 'Auto'], ...Array.from({ length: maxMafia(n) }, (_, i) => [i + 1, String(i + 1)])]}/>
      <${Choice} off=${!host} label="When someone is out" value=${s.reveal} onChange=${(reveal) => set({ reveal })} options=${[[true, 'Show their role'], [false, 'Keep it secret']]}/>
    </section>
    <${Chat} v=${v} act=${act}/>
    <${HowTo}/>
    <div class="bar">${host ? html`<button class="btn big" disabled=${n < MIN_PLAYERS} onClick=${() => act({ type: 'start' })}>${n < MIN_PLAYERS ? `Waiting for ${plural(MIN_PLAYERS - n, 'more player')}` : 'Start the game'}</button>` : html`<p>Waiting for ${nameOf(v, v.hostId)} to start.</p>`}</div>
  </main>`;
}

// ---------- during a game ----------
function Reveal({ v, act }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  return html`<main class="narrow">
    <header><h1>Your secret role</h1><p>Make sure nobody can see your screen.</p></header>
    <button class=${'card flip' + (open ? ' open' : '')} aria-expanded=${open} onClick=${() => { setOpen(!open); setSeen(true); }}>
      ${open ? html`<${RoleCard} v=${v}><span class="soft">Tap to hide</span><//>` : html`<div class="role back"><${House} seat=${v.players.find((p) => p.id === v.me.id).seat}/><h2>${seen ? 'Tap to look again' : 'Tap to see your role'}</h2></div>`}
    </button>
    <div class="bar">${v.ready.me ? html`<p>Waiting for the others. ${v.ready.count} of ${v.ready.of} ready.</p>` : html`<button class="btn big" disabled=${!seen} onClick=${() => act({ type: 'ready' })}>I know my role</button>`}</div>
  </main>`;
}

function Night({ v, act }) {
  const { me, night } = v;
  const [mine, setMine] = useState(null);
  const pick = night.locked ? night.pick : mine;
  const r = ROLE[me.role];
  const choose = (id) => { setMine(id); act({ type: 'pick', target: id }); };
  const tags = {};
  for (const t of night.team ?? []) tags[t.target] = [tags[t.target], nameOf(v, t.id)].filter(Boolean).join(', ') + ' picked';
  if (me.role === 'doctor') for (const id of night.blocked) tags[id] = 'Safe last night';
  const last = me.notes.find((n) => n.round === v.round);
  // Every role gets the same screen with small text, so a glance across the room gives nothing away.
  let line = r.night;
  if (!me.alive) line = 'You are out. The town is making its moves.';
  else if (night.locked) line = me.role === 'detective' && last ? `${nameOf(v, last.target)} is ${last.mafia ? '' : 'not '}mafia.` : `You chose ${nameOf(v, night.pick)}.`;
  else if (me.role === 'mafia' && v.players.filter((p) => p.role === 'mafia' && p.alive).length > 1) line += ' Agree on one person. A split is settled by chance.';
  return html`<main>
    <header><h1>Night ${v.round}</h1><p aria-live="polite">${line}</p></header>
    <${OutNote} v=${v}/>
    <${Street} v=${v} onPick=${me.alive && !night.locked ? choose : null} picked=${pick} blocked=${night.blocked} tags=${tags}/>
    ${(me.role === 'mafia' || !me.alive) && html`<${Chat} v=${v} act=${act}/>`}
    <div class="bar">${!me.alive || night.locked ? html`<p>${night.count} of ${night.of} have chosen.</p>`
      : html`<button class="btn big" disabled=${!pick} onClick=${() => act({ type: 'pick', target: pick, lock: true })}>${pick ? `${r.button} ${nameOf(v, pick)}` : 'Tap a house'}</button>`}</div>
  </main>`;
}

const dawnText = (v) => {
  if (!v.dawn) return ['Morning', ''];
  if (v.dawn.killed) {
    const role = v.settings.reveal && roleOf(v, v.dawn.killed);
    return [`${nameOf(v, v.dawn.killed)} is out`, `The mafia got to them in the night.${role ? ` They were ${role === 'mafia' ? 'mafia' : 'the ' + role}.`.replace('the villager', 'a villager') : ''}`];
  }
  return v.dawn.saved ? ['Everyone is safe', 'The mafia struck, but the doctor got there in time.'] : ['A quiet night', 'Nobody was hurt.'];
};
const verdictText = (v) => {
  const { out, tie } = v.verdict;
  if (!out) return tie ? ['It is a tie', 'Nobody leaves today.'] : ['Nobody goes', 'The town could not decide.'];
  const role = v.settings.reveal && roleOf(v, out);
  return [`${nameOf(v, out)} is voted out`, role ? `They were ${role === 'mafia' ? 'mafia' : role === 'villager' ? 'a villager' : 'the ' + role}.` : 'Their role stays secret.'];
};

function News({ v, text, id }) {
  const p = v.players.find((x) => x.id === id);
  return html`<main class="narrow news"><header><h1>${text[0]}</h1><p>${text[1]}</p></header>
    ${p ? html`<div class="solo"><${House} seat=${p.seat} dead/></div>` : html`<${Street} v=${v}/>`}
    ${p?.id === v.me.id && html`<${OutNote} v=${v}/>`}</main>`;
}

function Day({ v, act }) {
  const [title, sub] = dawnText(v);
  const online = v.settings.mode === 'online';
  return html`<main>
    <header><h1>Day ${v.round}</h1><p>${title}. ${online ? 'Talk it over in the chat.' : 'Talk it over out loud.'} Who did it?</p></header>
    <${OutNote} v=${v}/>
    <${Street} v=${v}/>
    <${Chat} v=${v} act=${act}/>
    <div class="bar">${v.me.alive
      ? html`<button class=${'btn big' + (v.ready.me ? ' quiet' : '')} onClick=${() => act({ type: 'ready', on: !v.ready.me })}>${v.ready.me ? 'Wait, I want to talk more' : 'Ready to vote'}</button><p class="soft">${v.ready.count} of ${v.ready.of} needed to vote early</p>`
      : html`<p>You are out. Watch how it unfolds.</p>`}</div>
  </main>`;
}

function Vote({ v, act }) {
  const mine = v.votes[v.me.id];
  const tally = {};
  for (const t of Object.values(v.votes)) tally[t] = (tally[t] || 0) + 1;
  const tags = {};
  for (const [who, t] of Object.entries(v.votes)) if (t !== 'skip') tags[who] = `Votes ${nameOf(v, t)}`; else tags[who] = 'Skips';
  const left = v.players.filter((p) => p.alive && !v.votes[p.id]).length;
  return html`<main>
    <header><h1>Who dunnit?</h1><p aria-live="polite">${!v.me.alive ? 'You are out, so you cannot vote.' : mine ? `You voted ${mine === 'skip' ? 'to skip' : 'for ' + nameOf(v, mine)}. Tap another house to change it.` : 'Tap a house to vote. Everyone can see the votes.'}</p></header>
    <${OutNote} v=${v}/>
    <${Street} v=${v} onPick=${v.me.alive ? (id) => act({ type: 'vote', target: id }) : null} picked=${mine} blocked=${[v.me.id]} tags=${tags} votes=${tally}/>
    <${Chat} v=${v} act=${act}/>
    <div class="bar">${v.me.alive && html`<button class="btn quiet big" aria-pressed=${mine === 'skip'} onClick=${() => act({ type: 'vote', target: 'skip' })}>Vote for nobody${tally.skip ? ` (${tally.skip})` : ''}</button>`}
      <p class="soft">${left ? `Waiting for ${plural(left, 'vote')}` : 'All votes are in'}</p></div>
  </main>`;
}

function Over({ v, act }) {
  const { winner, hunch } = v.over;
  const host = v.hostId === v.me.id;
  const won = (v.me.role === 'mafia') === (winner === 'mafia');
  const line = (h) => h.kind === 'night'
    ? `Night ${h.round}: ${!h.target ? 'nobody was hurt' : h.saved ? `the doctor saved ${nameOf(v, h.target)}` : `the mafia took out ${nameOf(v, h.target)}`}`
    : `Day ${h.round}: ${h.target ? `the town voted out ${nameOf(v, h.target)} (${roleOf(v, h.target)})` : h.tie ? 'the vote was tied' : 'nobody was voted out'}`;
  return html`<main>
    <header><h1>${winner === 'town' ? 'The town wins' : 'The mafia win'}</h1><p>${won ? 'You won.' : 'You lost this one.'} Here is who everyone really was.</p></header>
    <${Street} v=${v}/>
    <section class="card"><h2>What happened</h2><ol class="tale">${v.history.map((h) => html`<li>${line(h)}</li>`)}</ol>
      ${hunch && html`<p><b>Sharpest hunch: ${nameOf(v, hunch.id)}.</b> They suspected the mafia on ${hunch.right} of ${plural(hunch.of, 'night')}.</p>`}</section>
    <${Chat} v=${v} act=${act}/>
    <div class="bar">${host ? html`<button class="btn big" onClick=${() => act({ type: 'again' })}>Play again</button>` : html`<p>Waiting for ${nameOf(v, v.hostId)} to start another round.</p>`}</div>
  </main>`;
}

// ---------- announcements: a pop-up on each phone, or read aloud when voice is on ----------
// personal: worded for this player. Spoken news is heard by the whole room, so it never is.
function news(v, personal) {
  const out = personal && !v.me.alive;
  switch (v.phase) {
    case 'reveal': return ['Welcome to ' + NAME, 'Look at your secret role. Do not show anyone.'];
    case 'night': return ['Night falls', out ? 'The town is making its moves.' : 'Look only at your own phone, and tap a house.'];
    case 'dawn': return dawnText(v);
    case 'day': return ['Talk it over', out ? 'Watch how it unfolds.' : 'Who did it?'];
    case 'vote': return ['Time to vote', out ? 'You are out, so just watch.' : 'Tap the person you think is mafia.'];
    case 'verdict': return verdictText(v);
    case 'over': return [v.over.winner === 'town' ? 'The town wins' : 'The mafia win', 'Now you can see who everyone really was.'];
  }
}
const speak = (text) => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-IN'; u.rate = 0.95; speechSynthesis.speak(u); } catch { /* no voice here */ } };
const hush = () => { try { speechSynthesis.cancel(); } catch { /* no voice here */ } };

function Dialog({ close, children, label, cls }) {
  const box = useRef();
  useEffect(() => { box.current.showModal(); }, []);
  return html`<dialog ref=${box} class=${cls} aria-label=${label} onClose=${close} onClick=${(e) => e.target === box.current && box.current.close()}><div>${children}</div></dialog>`;
}

const Notice = ({ lines, close }) => html`<${Dialog} close=${close} label="Announcement" cls="notice">
  ${lines.map(([title, text], i) => html`<div key=${i}><h2>${title}</h2><p>${text}</p></div>`)}
  <button class="btn big" autofocus onClick=${close}>OK</button><//>`;

function Settings({ v, act, prefs, setPref, quit, close }) {
  const [sure, setSure] = useState(false);
  const playing = v && !['lobby', 'over'].includes(v.phase);
  const ends = v && net.kind === 'peer' && v.hostId === v.me.id; // the game runs on this device
  const onOff = [[false, 'Off'], [true, 'On']];
  return html`<${Dialog} close=${close} label="Settings">
    <h2>Settings</h2>
    <${Choice} label="Voice" value=${prefs.voice} onChange=${(on) => { setPref('voice', on); if (on) speak('Voice is on.'); else hush(); }} options=${onOff}/>
    <p class="soft">${prefs.voice ? 'This phone reads each announcement aloud.' : 'Each announcement pops up on this phone with an OK button.'}</p>
    ${navigator.vibrate && html`<${Choice} label="Vibrate when something happens" value=${prefs.buzz} onChange=${(on) => setPref('buzz', on)} options=${onOff}/>`}
    ${playing && v.hostId === v.me.id && html`<button class="btn quiet" onClick=${() => { act({ type: 'next', phase: v.phase }); close(); }}>Skip ahead to the next part</button>`}
    ${v && html`<button class="btn quiet" onClick=${() => (sure || (!playing && !ends) ? quit() : setSure(true))}>${!sure ? 'Leave game' : ends ? 'Yes, end it for everyone' : 'Yes, leave for good'}</button>`}
    <button class="btn" onClick=${close}>Done</button><//>`;
}
const Gear = ({ open }) => html`<button class="btn quiet gear" aria-label="Settings" onClick=${open}><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/></svg></button>`;

// ---------- the app ----------
function App() {
  const [session, setSession] = useState(() => {
    if (solo) return null;
    const cur = tab.get('wd:cur');
    const room = new URLSearchParams(location.search).get('room')?.toUpperCase();
    return cur && (!room || room === cur) ? saved.get('wd:' + cur) : null;
  });
  const [v, setV] = useState(null);
  const [up, setUp] = useState(true);
  const [toast, setToast] = useState(null);
  const [open, setOpen] = useState(null); // 'settings' or 'role'
  const [notice, setNotice] = useState(null);
  const [prefs, setPrefs] = useState(() => ({ voice: false, buzz: true, ...saved.get('wd:prefs') }));
  const setPref = (k, x) => { const next = { ...prefs, [k]: x }; setPrefs(next); saved.set('wd:prefs', next); };
  const offset = useRef(0);
  const link = useRef();
  const say = (text) => setToast({ text, at: Date.now() });

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);

  const forget = () => {
    if (session) saved.set('wd:' + session.code, null);
    tab.set('wd:cur', null);
    if (!solo) history.replaceState(null, '', location.pathname);
    setOpen(null); setNotice(null); setV(null); setSession(null);
  };
  useEffect(() => {
    if (!session) return;
    link.current = net.connect(session, (view) => {
      if (view.gone) { forget(); say('That game has ended, or you were removed.'); return; }
      offset.current = view.now - Date.now();
      setV(view);
    }, setUp);
    return () => link.current.close();
  }, [session]);

  const enter = (s) => {
    const name = s.name ?? saved.get('wd:name');
    if (!solo) { saved.set('wd:' + s.code, { ...s, name }); tab.set('wd:cur', s.code); history.replaceState(null, '', '?room=' + s.code); }
    setSession(s);
  };
  const act = async (a) => { try { await link.current.act(a); return true; } catch (e) { say(e.message); return false; } };
  const quit = async () => { await act({ type: 'leave' }); forget(); };

  const phase = v?.phase;
  useEffect(() => {
    if (!v) { document.body.dataset.sky = 'dusk'; return; }
    document.body.dataset.sky = { lobby: 'dusk', reveal: 'dusk', night: 'night', dawn: 'dawn', day: 'day', vote: 'vote', verdict: 'vote', over: v.over?.winner === 'mafia' ? 'blood' : 'day' }[phase];
    window.scrollTo(0, 0);
    if (open === 'role') setOpen(null);
    if (phase === 'lobby') { setNotice(null); return; }
    if (prefs.buzz && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(60);
    if (prefs.voice) { setNotice(null); speak(news(v).join('. ')); return; }
    const line = news(v, true);
    const meOut = (phase === 'dawn' && v.dawn.killed === v.me.id) || (phase === 'verdict' && v.verdict.out === v.me.id);
    if (meOut) line.splice(0, 2, 'You are out', `${phase === 'dawn' ? 'The mafia got to you in the night.' : 'The town voted you out.'} ${mafiaLine(v)}`);
    // A result nobody has pressed OK on yet stays on top of the next announcement, so it is never missed.
    setNotice((old) => ({ phase, lines: [...(old && ['dawn', 'verdict'].includes(old.phase) ? old.lines.slice(-1) : []), line] }));
  }, [phase, v?.round]);
  // Keep the screen on while a game is running, where the browser allows it.
  const playing = v && !['lobby', 'over'].includes(phase);
  useEffect(() => {
    if (!playing || !navigator.wakeLock) return;
    let lock;
    const hold = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { lock = l; }, () => {}); };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => { document.removeEventListener('visibilitychange', hold); lock?.release(); };
  }, [!!playing]);

  const P = { v, act, say };
  const key = phase + (v?.round ?? '');
  return html`<${Sky}/>
    ${v && html`<nav><span>${solo ? NAME : v.code}</span><${Clock} v=${v} offset=${offset.current}/><div>${playing && html`<button class="btn quiet" onClick=${() => setOpen('role')}>My role</button>`}<${Gear} open=${() => setOpen('settings')}/></div></nav>`}
    ${!v && html`<div class="corner"><${Gear} open=${() => setOpen('settings')}/></div>`}
    ${!session ? html`<${Home} enter=${enter} say=${say}/>`
      : !v ? html`<p class="boot">Finding your seat…</p>`
      : phase === 'lobby' ? html`<${Lobby} key=${key} ...${P}/>`
      : phase === 'reveal' ? html`<${Reveal} key=${key} ...${P}/>`
      : phase === 'night' ? html`<${Night} key=${key} ...${P}/>`
      : phase === 'dawn' ? html`<${News} key=${key} v=${v} text=${dawnText(v)} id=${v.dawn.killed}/>`
      : phase === 'day' ? html`<${Day} key=${key} ...${P}/>`
      : phase === 'vote' ? html`<${Vote} key=${key} ...${P}/>`
      : phase === 'verdict' ? html`<${News} key=${key} v=${v} text=${verdictText(v)} id=${v.verdict.out}/>`
      : html`<${Over} key=${key} ...${P}/>`}
${open === 'settings' && html`<${Settings} v=${v} act=${act} prefs=${prefs} setPref=${setPref} quit=${quit} close=${() => setOpen(null)}/>`}
    ${open === 'role' && playing && html`<${Dialog} label="Your role" close=${() => setOpen(null)}><${RoleCard} v=${v}/><button class="btn" onClick=${() => setOpen(null)}>Hide</button><//>`}
    ${notice && v && html`<${Notice} key=${key} lines=${notice.lines} close=${() => setNotice(null)}/>`}
    <div class="toast" role="status" aria-live="polite">${!up && session ? html`<p>${net.kind === 'peer' ? 'Lost the host. Trying to reconnect…' : 'Reconnecting…'}</p>` : toast && html`<p>${toast.text}</p>`}</div>`;
}

const root = document.getElementById('app');
root.textContent = '';
render(html`<${App}/>`, root);
