// Reading kept pictures over the team API (GET sessions/<id>/pictures and .../pictures/<n>): who may, that an ended
// session still answers, that the team log is told before anything is shown, paging, the export's list, and the two
// saves of the rules that hold keep_pictures_days to KEEP_DAYS. What is kept, and for how long, is in pictures.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentWorld, BOSS, TECH, VIEW, LEAD, shot } from './agent-world.js';
import { appWorld, skip } from './app-world.js';
import { enrol, fresh, savedPc, setRules } from './rules-world.js';
import { teamStore } from '../src/workspace.js';
import { newCode } from '../src/device-sessions.js';

const DAY = 24 * 3600_000;
const HOUR = 3600_000;
const SVC = 'svc-client-id';
const pic = (word) => `/9j/${btoa(word.padEnd(18, '_'))}`;
const viewed = async (w) => (await w.log()).filter((r) => r.kind === 'session_pictures_viewed');
const FIELDS = ['action', 'actor', 'delete_at', 'h', 'mime', 'n', 'ts', 'w'];

// A saved PC's session with `count` kept pictures (P1, P2, ...), ended unless `end` is false.
async function withPictures(t, { count = 1, end = true, w = null, env, rules = { keep_pictures_days: 30 } } = {}) {
  w ??= await agentWorld(t, { env });
  await setRules(w, rules);
  let i = 0;
  const s = await savedPc(w, t, { caps: ['screen', 'lanes', 'redact'], handler: (f) => (f.type === 'screen' ? shot({ image_b64: pic(`P${++i}`) }) : null) });
  for (let k = 0; k < count; k++) {
    assert.equal((await w.tool(TECH, 'screenshot', { session_id: s.sid })).error, undefined);
    w.advance(10_000);
    await w.agent(s.sid, s.pc.key, { type: 'poll', generation: s.generation, busy_lanes: ['cmd', 'screen'] });
  }
  if (end) assert.deepEqual(await w.tool(TECH, 'session_end', { session_id: s.sid }), { ended: true });
  const ctx = w.sessionFor(s.sid).ctx;
  assert.equal(ctx.shots.length, count);
  const get = (path = '', who = BOSS, slug = 'default') => w.api(who, 'GET', `/sessions/${s.sid}/pictures${path}`, undefined, slug);
  return { w, ...s, ctx, get };
}

test('a picture of an ended session comes back byte for byte, and the list holds everything but the bytes', async (t) => {
  const { ctx, get } = await withPictures(t, { count: 2 });
  assert.equal(ctx.values.get('state'), 'ended');
  const list = await get();
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(Object.keys(list.body).sort(), ['next', 'pictures']);
  assert.equal(list.body.next, null);
  assert.deepEqual(list.body.pictures, ctx.shots.map(({ data, ...r }) => r));
  assert.deepEqual(Object.keys(list.body.pictures[0]).sort(), FIELDS);
  assert.ok(!JSON.stringify(list.body).includes('/9j/'));
  for (const [n, word] of [[1, 'P1'], [2, 'P2']]) {
    const one = await get(`/${n}`);
    assert.deepEqual([one.status, one.body.data], [200, pic(word)]);
    assert.deepEqual(one.body, { ...list.body.pictures[n - 1], data: pic(word) });
  }
});

test('a live session answers too, and one that kept nothing has an empty list and no team log row', async (t) => {
  const live = await withPictures(t, { end: false });
  assert.equal(live.ctx.values.get('state'), 'attached');
  assert.equal((await live.get()).body.pictures.length, 1);
  assert.equal((await live.get('/1')).body.data, pic('P1'));
  const none = await withPictures(t, { count: 0, rules: { keep_pictures_days: 0 } });
  assert.deepEqual((await none.get()).body, { pictures: [], next: null });
  assert.equal((await none.get('/1')).status, 404);
  assert.deepEqual(await viewed(none.w), [], 'nothing was shown');
  assert.deepEqual(none.ctx.tables(), ['log'], 'a look makes no table');
});

test('pictures.view is needed: a technician, a viewer, a lead and a stranger are refused, a role that holds it is not, and a service identity never is', async (t) => {
  const { w, get } = await withPictures(t);
  for (const who of [TECH, VIEW, LEAD, 'stranger@example.com']) {
    for (const path of ['', '/1']) {
      const r = await get(path, who);
      assert.equal(r.status, 403, `${who} ${path}`);
      assert.equal(r.body.error.code, who.startsWith('stranger') ? 'not_member' : 'permission_denied');
      assert.ok(!JSON.stringify(r.body).includes(pic('P1')));
    }
  }
  await w.team.addRole('default', BOSS, { id: 'looker', permissions: ['pictures.view'] });
  await w.team.updateMember('default', BOSS, VIEW, { role_id: 'looker' });
  assert.equal((await get('/1', VIEW)).body.data, pic('P1'));
  // A service token whose role holds the permission, as an admin does.
  w.db.sqlite.prepare("INSERT INTO members(workspace, identity, kind, name, role_id, added_at, added_by) VALUES ('default', ?, 'service', NULL, 'admin', 1, 'test')").run(SVC);
  for (const path of ['', '/1']) {
    const r = await get(path, SVC);
    assert.deepEqual([r.status, r.body.error.code], [403, 'forbidden']);
  }
  assert.deepEqual((await viewed(w)).map((r) => r.actor), [VIEW], 'no refusal left a row');
});

test('the technician app\'s token gets 404, even an admin\'s with the second factor', { skip }, async (t) => {
  const w = await appWorld(t);
  const { sid } = await withPictures(t, { w });
  const admin = await w.connect(BOSS, { app: true, factor: true });
  assert.equal((await w.appCall(admin.access, 'GET', '/api/rules')).status, 200, 'the token works');
  for (const path of [`/api/sessions/${sid}/pictures`, `/api/sessions/${sid}/pictures/1`, `/api/sessions/${sid}/pictures?limit=1`]) {
    const r = await w.appCall(admin.access, 'GET', path);
    assert.deepEqual([r.status, r.body.error.code], [404, 'not_found'], path);
  }
  assert.deepEqual(await viewed(w), []);
});

test('404 for another team, an unknown session, a malformed id or number, a purged session, and a picture that is gone or due', async (t) => {
  const { w, sid, ctx, get } = await withPictures(t, { count: 2 });
  const is404 = async (r, what) => { const got = await r; assert.deepEqual([got.status, got.body.error.code], [404, 'not_found'], what); assert.ok(!JSON.stringify(got.body).includes('/9j/'), what); };
  await teamStore(w.db, { deploymentAdmins: BOSS }).createWorkspace(BOSS, { slug: 'acme', name: 'Acme' });
  for (const path of ['', '/1']) {
    await is404(get(path, BOSS, 'acme'), 'the admin of another team');
    await is404(w.api(BOSS, 'GET', `/sessions/${w.env.SESSION.idFromName(newCode()).toString()}/pictures${path}`), 'never made');
    await is404(w.api(BOSS, 'GET', `/sessions/nope/pictures${path}`), 'not an id');
  }
  for (const path of ['/3', '/0', '/-1', '/1.5', '/x', '/', '/1/data', `/${'9'.repeat(16)}`]) await is404(get(path), path);
  assert.equal((await w.api(BOSS, 'POST', `/sessions/${sid}/pictures`, {})).status, 405);
  assert.equal((await w.api(BOSS, 'DELETE', `/sessions/${sid}/pictures/1`, {})).status, 405);
  // An id the runtime does not take as a Session's (idFromString throws) is a session that was never made.
  const real = w.env.SESSION.idFromString;
  w.env.SESSION.idFromString = () => { throw new TypeError('Invalid Durable Object ID'); };
  await is404(get());
  w.env.SESSION.idFromString = real;

  // The first is due, and no alarm has run: it is still in the table and nobody is shown it.
  w.advance(ctx.shots[0].delete_at - w.now());
  assert.equal(ctx.shots.length, 2);
  await is404(get('/1'), 'due');
  assert.deepEqual((await get()).body.pictures.map((r) => r.n), [2]);
  assert.equal((await get('/2')).status, 200, 'the other one is not due yet');
  await w.sessionFor(sid).session.fetch(new Request('https://do/purge', { method: 'POST', body: '{"before":null}' }));
  for (const path of ['', '/2']) await is404(get(path), 'purged');
  assert.deepEqual([...ctx.values.keys()].sort(), ['purged_at', 'state', 'workspace']);
});

test('the team log gets one row an hour for each viewer and session, with the session id only, and still verifies', async (t) => {
  const { w, sid, ctx, get } = await withPictures(t);
  await w.team.addRole('default', BOSS, { id: 'looker', permissions: ['pictures.view'] });
  await w.team.updateMember('default', BOSS, LEAD, { role_id: 'looker' });
  // A screen that opens asks for the list and the pictures at once.
  const all = await Promise.all([get(), get('/1'), get('/1')]);
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200]);
  assert.deepEqual((await viewed(w)).map((r) => [r.actor, r.detail]), [[BOSS, sid]]);
  // Two people at once each get their row, and the session remembers both.
  w.sessionFor(sid).ctx.values.delete('pictures_viewed');
  w.advance(HOUR);
  await Promise.all([get(), get('/1', LEAD)]);
  assert.deepEqual(Object.keys(ctx.values.get('pictures_viewed')).sort(), [BOSS, LEAD]);
  assert.deepEqual((await viewed(w)).map((r) => r.actor).sort(), [BOSS, BOSS, LEAD]);
  await get('', LEAD);
  w.advance(HOUR - 1);
  await get('/1');
  assert.equal((await viewed(w)).length, 3, 'within the hour');
  w.advance(1);
  await get('/1');
  assert.deepEqual((await viewed(w)).slice(3).map((r) => r.actor), [BOSS], 'an hour later');
  // What the session remembers of it stays small.
  const times = ctx.values.get('pictures_viewed');
  assert.deepEqual(times, { [BOSS]: w.now() }, 'a time that no longer matters is dropped');
  ctx.values.set('pictures_viewed', Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}@example.com`, w.now() - 1000 + i])));
  await get('/1');
  assert.equal(Object.keys(ctx.values.get('pictures_viewed')).length, 20);
  assert.ok(Object.hasOwn(ctx.values.get('pictures_viewed'), BOSS) && !Object.hasOwn(ctx.values.get('pictures_viewed'), 'p0@example.com'));
  assert.equal((await w.api(BOSS, 'GET', '/audit?verify=full&limit=500')).body.verified, true);
});

test('when the row cannot be written the answer is 503 with no picture, and the next look writes it', async (t) => {
  const { w, ctx, get } = await withPictures(t);
  const batch = w.db.batch;
  w.db.batch = async () => { throw new Error('D1 is down'); };
  for (const path of ['', '/1']) {
    const r = await get(path);
    assert.deepEqual([r.status, r.body.error.code], [503, 'unavailable']);
    assert.ok(!JSON.stringify(r.body).includes('/9j/') && r.body.pictures === undefined);
  }
  assert.equal(ctx.values.get('pictures_viewed'), undefined, 'the time was not stored');
  // The row is written before the answer, not after it.
  let go;
  const gate = new Promise((r) => { go = r; });
  w.db.batch = async (list) => { await gate; return batch(list); };
  let answered = false;
  const waiting = get('/1').then((r) => { answered = true; return r; });
  for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
  assert.equal(answered, false, 'no answer while the row is not in');
  go();
  assert.equal((await waiting).body.data, pic('P1'));
  w.db.batch = batch;
  assert.equal((await viewed(w)).length, 1);
  // A session that cannot be reached is 503 as well, never an empty list.
  const real = w.env.SESSION.get;
  w.env.SESSION.get = () => ({ fetch: async () => { throw new Error('object is overloaded'); } });
  assert.equal((await get()).status, 503);
  w.env.SESSION.get = real;
});

test('the list pages by number, 1 to 100 a page', async (t) => {
  const { get } = await withPictures(t, { count: 5 });
  const numbers = (r) => r.body.pictures.map((p) => p.n);
  const first = await get('?limit=2');
  assert.deepEqual([numbers(first), first.body.next], [[1, 2], 2]);
  const second = await get('?after=2&limit=2');
  assert.deepEqual([numbers(second), second.body.next], [[3, 4], 4]);
  const last = await get('?after=4&limit=2');
  assert.deepEqual([numbers(last), last.body.next], [[5], null]);
  assert.deepEqual([numbers(await get('?after=5')), numbers(await get('?limit=5')), (await get('?limit=5')).body.next], [[], [1, 2, 3, 4, 5], null]);
  for (const q of ['?limit=0', '?limit=101', '?limit=x', '?after=-1', '?after=1.5']) assert.equal((await get(q)).status, 400, q);
});

test('the export lists the pictures once, without their bytes, and not the ones that are due', async (t) => {
  const { w, pc, sid, ctx } = await withPictures(t, { count: 2 });
  for (let i = 0; i < 600; i++) ctx.storage.sql.exec('INSERT INTO log(ts,kind,detail) VALUES(?,?,?)', w.now(), 'run', `row ${i}`);
  const pages = async () => {
    const out = [];
    let cursor = null;
    do {
      const r = await w.api(BOSS, 'GET', `/devices/${pc.id}/export${cursor ? `?cursor=${cursor}` : ''}`);
      assert.equal(r.status, 200);
      out.push(...r.body.sessions);
      cursor = r.body.next;
    } while (cursor);
    return out;
  };
  const parts = await pages();
  assert.ok(parts.length >= 2 && parts.every((s) => s.sid === sid), 'the log takes two pages');
  assert.deepEqual(parts[0].pictures, ctx.shots.map(({ data, ...r }) => r));
  assert.ok(parts.slice(1).every((s) => !Object.hasOwn(s, 'pictures')));
  assert.ok(!JSON.stringify(parts).includes('/9j/'));
  w.advance(ctx.shots[0].delete_at - w.now());
  assert.deepEqual((await pages())[0].pictures.map((p) => p.n), [2]);
});

// ---- the limit of the setting ------------------------------------------------------------------------------------
test('a value above KEEP_DAYS is refused for the team and for a customer, before the code is spent', async (t) => {
  const w = await agentWorld(t, { env: { KEEP_DAYS: '30' } });
  await enrol(w, BOSS);
  const customer = (await w.api(BOSS, 'POST', '/customers', { name: 'Acme' })).body.customer.id;
  const code = await fresh(w);
  for (const path of ['/rules', `/rules/${customer}`]) {
    const r = await w.api(BOSS, 'PATCH', path, { doc: { keep_pictures_days: 31 }, rev: 0, code });
    assert.deepEqual([r.status, r.body.error.code], [400, 'bad_request'], path);
    assert.match(r.body.error.message, /keep_pictures_days must be at most 30/);
  }
  assert.equal((await w.api(BOSS, 'PATCH', '/rules', { doc: { keep_pictures_days: 30 }, rev: 0, code })).status, 200, 'the code was not spent');
  assert.equal((await w.api(BOSS, 'PATCH', `/rules/${customer}`, { doc: { keep_pictures_days: 0 }, rev: 0, code: await fresh(w) })).status, 200);
  const read = (await w.api(BOSS, 'GET', `/rules/${customer}`)).body;
  assert.deepEqual([read.keep_pictures_max, read.doc, read.effective.keep_pictures_days], [30, { keep_pictures_days: 0 }, 0], 'off for this customer');
  assert.equal((await w.api(BOSS, 'GET', '/rules')).body.keep_pictures_max, 30);
});

test('lowering KEEP_DAYS below a saved value lowers the days in force everywhere and keeps every other rule', async (t) => {
  const w = await agentWorld(t, { env: { KEEP_DAYS: '90' } });
  await enrol(w, BOSS);
  const customer = (await w.api(BOSS, 'POST', '/customers', { name: 'Acme' })).body.customer.id;
  const doc = { keep_pictures_days: 90, restart: 'never', protected_folders: ['C:\\Data'], hidden_programs: ['KeePass.exe'] };
  await setRules(w, doc);
  const pc = await w.addPc();
  const before = (await w.hello(pc.key)).body;
  assert.equal(before.rules.keep_pictures_days, 90);
  w.env.KEEP_DAYS = '30';
  const after = (await w.hello(pc.key)).body;
  assert.deepEqual(after.rules, { ...before.rules, keep_pictures_days: 30 });
  assert.deepEqual([after.rules.restart, after.rules.protected_folders, after.rules.hidden_programs], ['never', ['C:\\Data'], ['KeePass.exe']]);
  assert.notEqual(after.rules_tag, before.rules_tag);
  const read = (await w.api(BOSS, 'GET', `/rules/${customer}`)).body;
  assert.equal(read.effective.keep_pictures_days, 30);
  const team = (await w.api(BOSS, 'GET', '/rules')).body;
  assert.deepEqual([team.keep_pictures_max, team.rules.doc.keep_pictures_days, team.rules.doc.restart], [30, 90, 'never'], 'the document is shown as it was saved');
  // The Session reads the same rules as the PC, so the tag it sends is the one the PC has.
  const s = await savedPc(w, t, { caps: ['screen', 'lanes', 'redact'] });
  await w.tool(TECH, 'screenshot', { session_id: s.sid });
  const ctx = w.sessionFor(s.sid).ctx;
  assert.equal(s.frames[0].rules_tag, after.rules_tag);
  assert.equal(ctx.values.get('keep_days'), 30);
  assert.equal(ctx.shots[0].delete_at - ctx.shots[0].ts, 30 * DAY);
});

test('KEEP_DAYS=0 has no limit, and says so with null', async (t) => {
  const w = await agentWorld(t, { env: { KEEP_DAYS: '0' } });
  await enrol(w, BOSS);
  const r = await w.api(BOSS, 'PATCH', '/rules', { doc: { keep_pictures_days: 999999 }, rev: 0, code: await fresh(w) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await w.api(BOSS, 'GET', '/rules')).body.keep_pictures_max, null);
  const customer = (await w.api(BOSS, 'POST', '/customers', { name: 'Acme' })).body.customer.id;
  const read = (await w.api(BOSS, 'GET', `/rules/${customer}`)).body;
  assert.deepEqual([read.keep_pictures_max, read.effective.keep_pictures_days], [null, 999999]);
});
