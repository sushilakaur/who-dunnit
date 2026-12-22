import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';

test('players join, get only their own view, and strangers get nothing', async (t) => {
  const { server, rooms } = createServer();
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  const first = async (s) => {
    const r = await fetch(`${base}/api/events?code=${s.code}&token=${s.token}`);
    const { value } = await r.body.getReader().read();
    return JSON.parse(new TextDecoder().decode(value).split('data: ')[1].split('\n')[0]);
  };
  const a = await post('/api/create', { name: '<b>Asha</b>' });
  assert.match(a.code, /^[A-Z]{4}$/);
  const rest = [];
  for (const n of ['Ben', 'Chitra', 'Dan']) rest.push(await post('/api/join', { code: a.code.toLowerCase(), name: n }));
  assert.equal((await post('/api/join', { code: a.code, name: 'ben' })).status, 400);
  assert.equal((await post('/api/act', { code: a.code, token: 'nope', action: { type: 'start' } })).status, 401);
  assert.equal((await post('/api/act', { code: a.code, token: rest[0].token, action: { type: 'start' } })).status, 400);
  assert.equal((await post('/api/act', { code: a.code, token: a.token, action: { type: 'start' } })).status, 200);
  assert.equal((await post('/api/act', { code: a.code, token: a.token, action: null })).status, 400);
  for (const s of [a, ...rest]) {
    const v = await first(s);
    assert.equal(v.me.id, s.id);
    assert.deepEqual(v.players.filter((p) => p.role).map((p) => p.id), [s.id]);
    assert.ok(!JSON.stringify(v).includes(s.token));
  }
  assert.deepEqual(await first({ code: a.code, token: 'guess' }), { gone: true });
  for (const p of ['/../server.js', '/..%2fserver.js', '/%2e%2e/package.json', '/%']) assert.notEqual((await fetch(base + p)).status, 200);
  assert.equal(rooms.size, 1);
});
