// Kept pictures (the rules' keep_pictures_days): which screenshots of a saved-PC session the relay keeps, that their
// bytes are in that session's own `shots` table and nowhere else, what is never kept, the limits, that keeping never
// changes an action's answer, and that each picture is deleted on its day. Reading them is in pictures-api.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentWorld, BOSS, TECH, shot, until } from './agent-world.js';
import { appWorld, skip } from './app-world.js';
import { oneOff } from './people-world.js';
import { enrol, fresh, savedPc, setRules } from './rules-world.js';
import { oai } from './agent-fakes.js';
import { PICTURE_CHARS_MAX, Session } from '../src/session.js';

const DAY = 24 * 3600_000;
const REDACT = ['screen', 'lanes', 'redact'];
// A picture whose base64 holds `word`, so a scan of the stores can look for it.
const pic = (word) => `/9j/${btoa(word.padEnd(18, '_'))}`;
const keep = (days, extra = {}) => ({ keep_pictures_days: days, ...extra });
const ctxOf = (w, sid) => w.sessionFor(sid).ctx;
const noted = (w, sid) => ctxOf(w, sid).logs.filter((r) => r.kind === 'pictures').map((r) => r.detail);
const command = async (w, sid, action, actor = TECH) => (await w.env.SESSION.get(w.env.SESSION.idFromString(sid)).fetch('https://do/command', {
  method: 'POST', body: JSON.stringify({ workspace: 'default', actor, op: 'screen', action }),
})).json();

// A PC that answers each screen action with the next picture name in `queue` (the last one stays), or never answers
// the action named by `silent`.
function screens(...queue) {
  const say = { queue, silent: null };
  say.handler = (f) => (f.type === 'screen' && f.action.name === say.silent ? 'drop' : f.type === 'screen' ? shot({ image_b64: pic(say.queue.length > 1 ? say.queue.shift() : say.queue[0]) }) : null);
  return say;
}
// An attached saved PC under `rules`, saved before it attaches. shoot() takes a screenshot and returns the raw answer.
async function kept(t, { rules = keep(30), caps = REDACT, mac = false, words = ['PIC'], env, w = null } = {}) {
  w ??= await agentWorld(t, { env });
  if (rules) await setRules(w, rules);
  const say = screens(...words);
  const s = await savedPc(w, t, { caps, mac, handler: say.handler });
  const ctx = ctxOf(w, s.sid);
  // Time passes while the PC keeps polling, so the session stays attached.
  const pass = async (ms) => {
    for (let left = ms; left > 0; left -= 30_000) {
      w.advance(Math.min(left, 30_000));
      await w.agent(s.sid, s.pc.key, { type: 'poll', generation: s.generation, busy_lanes: ['cmd', 'screen'] });
    }
  };
  const act = async (action) => {
    const r = await command(w, s.sid, action);
    assert.equal(r.ok, true, JSON.stringify(r));
    return r;
  };
  return { w, ...s, ctx, say, pass, act, shoot: () => act({ name: 'screenshot' }), end: () => w.tool(TECH, 'session_end', { session_id: s.sid }) };
}
// The object as if its host restarted: the same storage, nothing in memory.
const restart = (w, sid) => { const o = w.sessions.get(sid); o.session = new Session(o.ctx, w.env); return o.session; };
// The alarm as Cloudflare runs it: consumed first, then the handler sets the next one.
const fire = async (w, sid) => { await ctxOf(w, sid).storage.deleteAlarm(); await w.sessionFor(sid).session.alarm(); };

// Every place that holds `needle`: each object's stored values and tables, the tasks, D1 with every statement it ran, and KV.
function holding(w, needle) {
  const hits = [];
  const look = (where, value) => { if (JSON.stringify(value).includes(needle)) hits.push(where); };
  for (const [kind, objects] of [['session', w.sessions], ['registry', w.registries]]) {
    for (const [, o] of objects) {
      look(`${kind} values`, [...o.ctx.values]);
      for (const table of o.ctx.tables()) look(`${kind} ${table}`, o.ctx.rows(table));
    }
  }
  for (const [, o] of w.objects) look('task', [...o.ctx.values]);
  for (const { name } of w.sql("SELECT name FROM sqlite_master WHERE type = 'table'")) look(`D1 ${name}`, w.sql(`SELECT * FROM ${name}`));
  look('D1 statements', w.db.seen);
  if (w.kv) look('KV', [...w.kv.rows]);
  return hits;
}
const bytes = (word) => pic(word).slice(4);

test('with the setting off no picture bytes are stored anywhere: one client that is kept while it is on, then 0, then absent', async (t) => {
  const s = await kept(t, { words: ['ON', 'ZERO', 'ABSENT'] });
  await s.shoot();
  assert.deepEqual(s.ctx.shots.map((r) => r.data), [pic('ON')], 'this client can be kept');
  await setRules(s.w, keep(0));
  await s.pass(20_000);
  await s.shoot();
  await setRules(s.w, {});
  await s.pass(20_000);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 1, 'no row was added');
  assert.deepEqual([...holding(s.w, bytes('ZERO')), ...holding(s.w, bytes('ABSENT'))], []);
  await s.end();
  // The same client in a session that starts while the setting is 0, and in one of a team that never saved it.
  for (const rules of [keep(0), null]) {
    const off = await kept(t, { rules, words: ['WHOLE'] });
    await off.shoot();
    await off.pass(20_000);
    await off.act({ name: 'click', x: 1, y: 1 });
    assert.equal(off.session().frame.data, pic('WHOLE'), 'the picture did flow through the session');
    assert.deepEqual(holding(off.w, bytes('WHOLE')), []);
    await off.end();
    assert.deepEqual(holding(off.w, bytes('WHOLE')), []);
    assert.deepEqual([off.ctx.tables(), off.ctx.alarm(), noted(off.w, off.sid)], [['log'], null, []], 'not even the table was made');
  }
});

test('with it on the bytes are in that session\'s shots table only: not D1, KV, a Registry, the log or a task', { skip }, async (t) => {
  const w = await appWorld(t);
  await w.ready();
  await setRules(w, keep(30));
  // The built-in agent drives, so its task holds the picture too.
  const a = await w.startOnPc(BOSS, {}, { join: false });
  const sid = w.pointer(a.pc.id).id;
  const welcome = await w.agent(sid, a.pc.key, { type: 'hello', machine: 'M1', user: 'dana', control: 'full', caps: REDACT, version: '1.1.0' });
  const p = w.pump({ sid, key: a.pc.key, generation: welcome.body.generation, handler: screens('NEEDLE').handler });
  t.after(() => p.stop());
  w.fake.queue('openai', oai.call('screenshot', { display: null }), oai.call('finish', { outcome: 'done', summary: 'looked' }));
  await w.alarm(a.id);
  assert.equal(w.taskObject(a.id).task.frame.data, pic('NEEDLE'), 'the task had it in memory');
  assert.deepEqual(holding(w, bytes('NEEDLE')), ['session shots']);
  await w.drive(a.id);
  assert.equal(w.stateOf(sid), 'ended');
  assert.deepEqual(holding(w, bytes('NEEDLE')), ['session shots'], 'and after both ended');
  assert.deepEqual(ctxOf(w, sid).shots.map((r) => [r.actor, r.action]), [[`${BOSS} via agent`, 'screenshot']]);
});

test('a kept row is the picture as the PC sent it, with who, what, when and its own delete time; the log says so once', async (t) => {
  const s = await kept(t);
  const at = s.w.now();
  await s.shoot();
  await s.pass(10_000);
  await s.act({ name: 'click', x: 5, y: 5 });
  assert.deepEqual(s.ctx.shots, [
    { n: 1, ts: at, delete_at: at + 30 * DAY, actor: TECH, action: 'screenshot', mime: 'image/jpeg', w: 1280, h: 800, data: pic('PIC') },
    { n: 2, ts: at + 10_000, delete_at: at + 10_000 + 30 * DAY, actor: TECH, action: 'click', mime: 'image/jpeg', w: 1280, h: 800, data: pic('PIC') },
  ]);
  assert.deepEqual(noted(s.w, s.sid), ['kept for 30 days']);
  assert.equal(s.ctx.values.get('kept_chars'), 2 * pic('PIC').length);
  assert.ok(s.ctx.alarm() <= at + DAY, 'the alarm of a live session is its own deadline');
  // Neither the status nor the watch answer knows of the pictures, apart from the log row.
  const status = await (await s.w.env.SESSION.get(s.w.env.SESSION.idFromString(s.sid)).fetch('https://do/status?workspace=default&log_tail=500')).text();
  assert.ok(!status.includes(pic('PIC')));
});

test('the days are the fewer of those at the attach and those now, fixed when the picture is kept', async (t) => {
  const s = await kept(t, { rules: keep(30) });
  const daysOf = () => { const r = s.ctx.shots.at(-1); return (r.delete_at - r.ts) / DAY; };
  await setRules(s.w, keep(60));
  await s.shoot();
  assert.equal(daysOf(), 30, 'raised since: the days at the attach');
  await setRules(s.w, keep(7));
  await s.pass(10_000);
  await s.shoot();
  assert.equal(daysOf(), 7, 'lowered since: the days now');
  assert.equal((s.ctx.shots[0].delete_at - s.ctx.shots[0].ts) / DAY, 30, 'the earlier picture keeps its own');
  assert.equal(s.ctx.values.get('kept_days_max'), 30);
  // A hello again (the app restarted) does not change the days of the attach.
  await setRules(s.w, keep(90));
  const again = await s.w.agent(s.sid, s.pc.key, { type: 'hello', machine: 'M1', user: 'dana', control: 'full', caps: REDACT, version: '1.0.0' });
  assert.equal(again.status, 200);
  assert.equal(s.ctx.values.get('keep_days'), 30);
});

test('never kept: a zoom, the picture of type_secret, and any picture within 60 seconds after one', async (t) => {
  const s = await kept(t);
  await s.act({ name: 'zoom', x1: 0, y1: 0, x2: 10, y2: 10 });
  assert.equal(s.ctx.shots.length, 0, 'a zoom');
  await s.act({ name: 'type_secret', text: 'hunter2' });
  assert.equal(s.ctx.shots.length, 0, 'the secret\'s own picture');
  await s.shoot();
  await s.pass(59_999);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 0, 'just under 60 seconds');
  await s.pass(1);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 1, '60 seconds later');
  assert.ok(!JSON.stringify([...s.ctx.values, s.ctx.logs]).includes('hunter2'));
});

test('an object that restarts remembers the secret, also one that never came back', async (t) => {
  const s = await kept(t);
  await s.act({ name: 'type_secret', text: 'hunter2' });
  const again = () => {
    restart(s.w, s.sid);
    const p = s.w.pump({ sid: s.sid, key: s.pc.key, generation: s.generation, handler: s.say.handler });
    t.after(() => p.stop());
  };
  again();
  await s.pass(30_000);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 0, 'the stored time holds after a restart');
  // A second secret goes out, and the object restarts before the PC answers it.
  await s.pass(60_000);
  const old = s.session();
  const sent = s.w.now();
  s.say.silent = 'type_secret';
  const lost = command(s.w, s.sid, { name: 'type_secret', text: 'hunter2' });
  await until(() => old.httpCommands.screen?.sent_at);
  assert.equal(s.ctx.values.get('secret_at'), sent, 'stored while the PC has not answered');
  again();
  old.failPending(() => true, 'the object restarted');
  await lost;
  assert.equal(s.ctx.values.get('secret_at'), sent);
  await s.pass(30_000);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 0, 'the time was stored before the secret was sent');
  // Two stand-ins for the PC polled at once: let go of the poll the relay parked, or the test waits out its 25 seconds.
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setImmediate(r));
    for (const o of [old, s.session()]) o.replyToPoll({ type: 'idle' });
  }
});

test('never kept: a one-off session, a Windows client that cannot hide, a Mac while a program is hidden, and a session that attached while it was off', async (t) => {
  const w = await agentWorld(t);
  await setRules(w, keep(30));
  // A one-off link session whose app can hide.
  const link = await oneOff(w, { driver: TECH });
  const { key } = await (await w.env.SESSION.get(w.env.SESSION.idFromString(link)).fetch('https://do/consume', { method: 'POST', body: '{"windows_mode":"app"}' })).json();
  const hello = await w.agent(link, null, { type: 'hello', machine: 'M2', user: 'sam', control: 'full', caps: REDACT, version: '1.1.0' }, { 'x-attach-key': key });
  const p = w.pump({ sid: link, key: null, generation: hello.body.generation, headers: { 'x-attach-key': key }, handler: screens('LINK').handler });
  t.after(() => p.stop());
  assert.equal((await command(w, link, { name: 'screenshot' })).ok, true);
  assert.deepEqual(holding(w, bytes('LINK')), []);
  assert.equal(ctxOf(w, link).values.get('keep_days'), undefined);

  const old = await kept(t, { w, caps: ['screen', 'lanes'], words: ['OLDAPP'] });
  await old.shoot();
  assert.deepEqual(holding(w, bytes('OLDAPP')), [], 'a Windows app without redact, though nothing is hidden');

  const mac = await kept(t, { w, rules: keep(30, { hidden_programs: ['KeePass.exe'] }), caps: ['screen', 'lanes'], mac: true, words: ['MACHIDE', 'MACFREE'] });
  await mac.shoot();
  assert.deepEqual(holding(w, bytes('MACHIDE')), [], 'a Mac shows the program the team hides');
  await setRules(w, keep(30));
  await mac.shoot();
  assert.deepEqual(holding(w, bytes('MACFREE')), ['session shots'], 'a Mac with an empty hide list is kept');

  const early = await kept(t, { w, rules: keep(0), words: ['EARLY'] });
  await setRules(w, keep(30));
  await early.shoot();
  assert.deepEqual(holding(w, bytes('EARLY')), [], 'the setting reaches the sessions that start after it');
});

test('never kept when the rules cannot be read, for the action or at the attach, and neither fails', async (t) => {
  const breakRules = (w) => {
    const prepare = w.db.prepare;
    w.db.prepare = (sql) => { if (/^SELECT d\.id AS id, /.test(sql)) throw new Error('D1 is down'); return prepare(sql); };
    return () => { w.db.prepare = prepare; };
  };
  const s = await kept(t);
  const back = breakRules(s.w);
  await s.shoot();
  back();
  assert.equal(s.ctx.shots.length, 0);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 1, 'readable again');

  const w = await agentWorld(t);
  await setRules(w, keep(30));
  const down = breakRules(w);
  const attached = await kept(t, { w, rules: null }); // savedPc asserts that the attach was welcomed
  down();
  assert.equal(attached.ctx.values.get('keep_days'), 0);
  await attached.shoot();
  assert.equal(attached.ctx.shots.length, 0);
});

test('at most one picture in 10 seconds, also after a restart', async (t) => {
  const s = await kept(t, { words: ['A', 'B', 'C', 'D'] });
  await s.shoot();
  await s.pass(9_999);
  await s.shoot();
  restart(s.w, s.sid);
  const p = s.w.pump({ sid: s.sid, key: s.pc.key, generation: s.generation, handler: s.say.handler });
  t.after(() => p.stop());
  await s.shoot();
  assert.deepEqual(s.ctx.shots.map((r) => r.data), [pic('A')]);
  await s.pass(1);
  await s.shoot();
  assert.deepEqual(s.ctx.shots.map((r) => r.data), [pic('A'), pic('D')]);
});

test('at most 60,000,000 characters a session, this picture included; the log says full once', async (t) => {
  assert.equal(PICTURE_CHARS_MAX, 60_000_000);
  const s = await kept(t);
  s.ctx.values.set('kept_chars', PICTURE_CHARS_MAX - pic('PIC').length);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 1, 'exactly the limit still fits');
  assert.equal(s.ctx.values.get('kept_chars'), PICTURE_CHARS_MAX);
  for (let i = 0; i < 2; i++) {
    await s.pass(10_000);
    await s.shoot();
  }
  assert.equal(s.ctx.shots.length, 1);
  assert.deepEqual(noted(s.w, s.sid), ['kept for 30 days', 'full']);
});

test('a failed insert, and a failed log row or store after it, leave the action\'s answer as it was', async (t) => {
  const s = await kept(t);
  const good = await s.shoot();
  assert.equal(good.image_b64, pic('PIC'));
  const { sql, put } = s.ctx.storage;
  const exec = sql.exec;
  const failing = (match) => { sql.exec = (query, ...a) => { if (match(query, a)) throw new Error('database or disk is full: SQLITE_FULL'); return exec(query, ...a); }; };
  const shots = (q) => q.startsWith('INSERT INTO shots');
  const picturesRow = (q, a) => q.startsWith('INSERT INTO log') && a[1] === 'pictures';

  // The insert and the log row that would tell of it.
  failing((q, a) => shots(q) || picturesRow(q, a));
  await s.pass(10_000);
  assert.deepEqual(await s.shoot(), good);
  assert.equal(s.ctx.shots.length, 1);
  assert.deepEqual(noted(s.w, s.sid), ['kept for 30 days']);
  sql.exec = exec;

  // The insert alone, on another PC: one row for however many fail.
  const b = await kept(t);
  const bExec = b.ctx.storage.sql.exec;
  b.ctx.storage.sql.exec = (query, ...a) => { if (shots(query)) throw new Error('SQLITE_FULL'); return bExec(query, ...a); };
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await b.shoot(), good);
    await b.pass(10_000);
  }
  assert.deepEqual([b.ctx.shots.length, noted(b.w, b.sid)], [0, ['not kept']]);

  // The counters cannot be stored: the row they belong to goes again, so no picture escapes the limits.
  s.ctx.storage.put = async (o) => { if ('kept_chars' in o || 'pictures_noted' in o) throw new Error('SQLITE_FULL'); return put(o); };
  await s.pass(10_000);
  assert.deepEqual(await s.shoot(), good);
  assert.equal(s.ctx.shots.length, 1);
  s.ctx.storage.put = put;
  await s.pass(10_000);
  await s.shoot();
  assert.equal(s.ctx.shots.length, 2, 'and keeping goes on once storage does');
});

test('on an ended session each picture goes on its day, and the alarm moves to the next one', async (t) => {
  const s = await kept(t, { words: ['A', 'B', 'C'] });
  for (let i = 0; i < 3; i++) {
    await s.shoot();
    await s.pass(3600_000);
  }
  await s.end();
  const due = s.ctx.shots.map((r) => r.delete_at);
  assert.equal(s.ctx.alarm(), due[0], 'set by the end');
  assert.equal(s.ctx.values.get('cleanup_pending'), false);
  s.w.advance(due[0] - s.w.now() - 1);
  await fire(s.w, s.sid);
  assert.equal(s.ctx.shots.length, 3, 'a moment early: nothing goes');
  assert.equal(s.ctx.alarm(), due[0]);
  s.w.advance(1);
  restart(s.w, s.sid);
  await fire(s.w, s.sid);
  assert.deepEqual(s.ctx.shots.map((r) => r.data), [pic('B'), pic('C')]);
  assert.deepEqual(holding(s.w, bytes('A')), []);
  assert.equal(s.ctx.alarm(), due[1], 'the next picture\'s time');
  s.w.advance(due[2] - s.w.now());
  await fire(s.w, s.sid);
  assert.deepEqual([s.ctx.shots, s.ctx.alarm()], [[], null], 'none left, nothing to wake for');
  assert.equal((await s.w.kinds()).filter((k) => k === 'device_session_ended').length, 1);
});

test('pictures kept for longer than an alarm can be set for do not break the end of a session', async (t) => {
  const s = await kept(t, { rules: keep(999_999), env: { KEEP_DAYS: '0' } });
  await s.shoot();
  assert.equal(s.ctx.shots[0].delete_at - s.ctx.shots[0].ts, 999_999 * DAY);
  assert.deepEqual(await s.end(), { ended: true });
  assert.equal(s.w.pointer(s.pc.id), null);
  const wake = s.ctx.alarm();
  assert.equal(wake, s.w.now() + 3650 * DAY);
  s.w.advance(wake - s.w.now());
  await fire(s.w, s.sid);
  assert.equal(s.ctx.shots.length, 1, 'not due: it stays');
  assert.equal(s.ctx.alarm(), s.w.now() + 3650 * DAY, 'and the alarm is set again');
});

test('a pending cleanup retry still fires 30 seconds later, and the pictures\' alarm follows it', async (t) => {
  const s = await kept(t, { rules: keep(1) });
  await s.shoot();
  const due = s.ctx.shots[0].delete_at;
  const batch = s.w.db.batch;
  s.w.db.batch = async () => { throw new Error('D1 is down'); };
  await s.end();
  const ended = s.w.now();
  assert.equal(s.ctx.values.get('cleanup_pending'), true);
  assert.equal(s.ctx.alarm(), ended + 30_000, 'the retry comes before the picture');
  s.w.advance(30_000);
  await fire(s.w, s.sid);
  assert.equal(s.ctx.alarm(), ended + 60_000, 'and again while the database is away');
  // The picture's time comes before the next retry: the alarm is the earlier one, and it runs the cleanup first.
  s.w.advance(due - s.w.now() - 10_000);
  await fire(s.w, s.sid);
  assert.equal(s.ctx.alarm(), due, 'ten seconds away, against thirty for the retry');
  s.w.advance(10_000);
  await fire(s.w, s.sid);
  assert.equal(s.ctx.shots.length, 0, 'deleted on time, whatever the database does');
  assert.equal(s.ctx.alarm(), due + 30_000);
  s.w.db.batch = batch;
  s.w.advance(30_000);
  await fire(s.w, s.sid);
  assert.deepEqual([s.ctx.values.get('cleanup_pending'), s.ctx.alarm(), s.w.pointer(s.pc.id)], [false, null, null]);
  assert.equal((await s.w.kinds()).filter((k) => k === 'device_session_ended').length, 1);
});

test('an alarm that fires while the end\'s own cleanup runs does not write the end twice', async (t) => {
  const s = await kept(t);
  await s.shoot();
  let go;
  const gate = new Promise((r) => { go = r; });
  const batch = s.w.db.batch;
  s.w.db.batch = async (list) => { await gate; return batch(list); };
  const ending = s.end();
  await until(() => s.session().cleaning !== null);
  const alarm = s.session().alarm();
  go();
  await Promise.all([ending, alarm]);
  s.w.db.batch = batch;
  assert.equal((await s.w.kinds()).filter((k) => k === 'device_session_ended').length, 1);
  assert.equal(s.ctx.alarm(), s.ctx.shots[0].delete_at);
});

test('a delete that fails is tried again in 30 seconds, not at once and for ever', async (t) => {
  const s = await kept(t, { rules: keep(1) });
  await s.shoot();
  await s.end();
  s.w.advance(2 * DAY);
  const { sql } = s.ctx.storage;
  const exec = sql.exec;
  sql.exec = (query, ...a) => { if (query.startsWith('DELETE FROM shots')) throw new Error('disk I/O error'); return exec(query, ...a); };
  await fire(s.w, s.sid);
  assert.equal(s.ctx.alarm(), s.w.now() + 30_000);
  sql.exec = exec;
  s.w.advance(30_000);
  await fire(s.w, s.sid);
  assert.deepEqual([s.ctx.shots, s.ctx.alarm()], [[], null]);
});

test('purge and erase leave no shots table and no alarm', async (t) => {
  const purged = await kept(t);
  await purged.shoot();
  await purged.end();
  assert.deepEqual(purged.ctx.tables(), ['log', 'shots']);
  assert.notEqual(purged.ctx.alarm(), null);
  const r = await (await purged.w.env.SESSION.get(purged.w.env.SESSION.idFromString(purged.sid)).fetch('https://do/purge', { method: 'POST', body: JSON.stringify({ before: null }) })).json();
  assert.deepEqual(r, { ok: true, purged: true });
  assert.deepEqual([purged.ctx.tables(), purged.ctx.alarm()], [['log'], null]);
  assert.equal(purged.session().hasShots(), false, 'the object no longer thinks it has the table');
  assert.deepEqual([...purged.ctx.values.keys()].sort(), ['purged_at', 'state', 'workspace']);
  await fire(purged.w, purged.sid);
  assert.deepEqual([purged.ctx.tables(), purged.ctx.alarm()], [['log'], null], 'a late alarm brings nothing back');

  const erased = await kept(t, { words: ['ERASED'] });
  await enrol(erased.w, BOSS);
  await erased.shoot();
  await erased.end();
  const out = await erased.w.api(BOSS, 'POST', `/devices/${erased.pc.id}/erase`, { code: await fresh(erased.w) });
  assert.deepEqual([out.status, out.body.erased.sessions], [200, 1], JSON.stringify(out.body));
  assert.deepEqual([erased.ctx.tables(), erased.ctx.alarm()], [['log'], null]);
  assert.deepEqual(holding(erased.w, bytes('ERASED')), []);
});
