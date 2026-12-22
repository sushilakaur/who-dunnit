// Two ways to play the same game: against the server, or practice inside this page.
const store = (area) => ({
  get(k) { try { return JSON.parse(area().getItem(k)); } catch { return null; } },
  set(k, v) { try { v === null ? area().removeItem(k) : area().setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
});
export const saved = store(() => localStorage);
export const tab = store(() => sessionStorage);

async function post(path, body) {
  let r;
  try {
    r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

export const online = {
  practice: false,
  create: (name) => post('/api/create', { name }),
  join: (code, name) => post('/api/join', { code, name }),
  connect(s, onView, onStatus) {
    const url = `/api/events?code=${encodeURIComponent(s.code)}&token=${encodeURIComponent(s.token)}`;
    let es, retry, closed = false;
    const open = () => {
      clearTimeout(retry);
      es?.close();
      es = new EventSource(url);
      es.onopen = () => onStatus(true);
      es.onmessage = (e) => onView(JSON.parse(e.data));
      es.onerror = () => { onStatus(false); if (es.readyState === 2 && !closed) retry = setTimeout(open, 2000); };
    };
    // Phones cut the connection when the screen locks; reopen the moment they return.
    const wake = () => { if (document.visibilityState === 'visible' && es.readyState !== 1) open(); };
    document.addEventListener('visibilitychange', wake);
    const ping = setInterval(() => post('/api/ping', {}).catch(() => {}), 4 * 60000); // keeps free hosts awake
    open();
    return {
      act: (action) => post('/api/act', { code: s.code, token: s.token, action }),
      close() { closed = true; clearTimeout(retry); clearInterval(ping); es.close(); document.removeEventListener('visibilitychange', wake); },
    };
  },
};

export const practice = {
  practice: true,
  async create(name) {
    const [{ Game }, { runBots }] = await Promise.all([import('./game/engine.js'), import('./game/bots.js')]);
    const game = new Game('SOLO');
    const me = game.join(name, Date.now());
    game.setConnected(me.id, true, Date.now());
    game.settings.mode = 'online';
    game.settings.talk = 2;
    for (let i = 0; i < 7; i++) game.act(me.id, { type: 'addBot' }, Date.now());
    this.room = { game, runBots };
    return { code: 'SOLO', id: me.id, token: 'solo' };
  },
  join: async () => { throw new Error('This is the practice version, so friends cannot join yet.'); },
  connect(s, onView, onStatus) {
    const { game, runBots } = this.room;
    const show = () => onView(structuredClone(game.view(s.id, Date.now()) ?? { gone: true }));
    const timer = setInterval(() => {
      const now = Date.now();
      const bots = runBots(game, now);
      if (game.tick(now) || bots) show();
    }, 400);
    onStatus(true);
    show();
    return { act: async (a) => { game.act(s.id, a, Date.now()); show(); }, close: () => clearInterval(timer) };
  },
};
