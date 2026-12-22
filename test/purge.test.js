// The cleanup of old records (src/purge.js, the Cron Trigger "47 * * * *"): what it deletes after KEEP_DAYS,
// what it leaves (a live session, a young one, a running task, a task that counts toward this month's spending
// cap), the tombstone a purged session leaves, the list rows it clears, its call budget, and how the scheduled
// handler picks the job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agentWorld, BOSS } from './agent-world.js';
import { oai } from './agent-fakes.js';
import { newCode } from '../src/device-sessions.js';
import { PURGE_CRON, PURGE_SUBREQUESTS, PURGE_TASKS, PURGE_TEAMS, keepDays } from '../src/purge.js';
import { PURGE_LIMIT_MAX } from '../src/registry.js';
import { agentStoreFromEnv } from '../src/agent-store.js';

const DAY = 24 * 3600_000;
const HOUR = 3600_000;
const cleanup = (w, env = w.env) => w.handler.scheduled({ cron: PURGE_CRON }, env, { waitUntil: () => {} });
const stub = (w, sid) => w.env.SESSION.get(w.env.SESSION.idFromString(sid));
const call = async (w, sid, path, body) => (await stub(w, sid).fetch(`https://do${path}`, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) })).json();
const rows = (w, name = 'registry') => w.registryFor(name).ctx.storage.sql.exec('SELECT code, sid, updated_at FROM sessions ORDER BY code').toArray();
const rowOf = (w, sid, name = 'registry') => rows(w, name).find((r) => r.sid === sid);
// Every list row looks as old as can be, so the cleanup offers each one to its Session and the Session must judge.
const ageRows = (w, name = 'registry') => w.registryFor(name).ctx.storage.sql.exec('UPDATE sessions SET updated_at = 0');

// A one-off session made straight on its object (it pushes its own list row), ended unless `end` is false.
async function oneOff(w, { label = 'Dana laptop', end = true, workspace = 'default' } = {}) {
  const code = newCode();
  const sid = w.env.SESSION.idFromName(code).toString();
  const made = await call(w, sid, '/create', { code, sid, label, windows_mode: 'app', workspace, driver: BOSS, actor: BOSS });
  assert.equal(made.ok, true);
  if (end) await call(w, sid, '/end', { actor: BOSS, workspace });
  return { code, sid };
}

// A saved PC's session through the real tools: connect, the PC says hello, the technician ends it.
async function pcSession(w, pc) {
  const { sid } = await w.attach(pc);
  assert.equal(w.stateOf(sid), 'attached');
  assert.deepEqual(await w.tool(BOSS, 'session_end', { session_id: sid }), { ended: true });
  assert.equal(w.stateOf(sid), 'ended');
  return sid;
}

// A task that ran and finished, its object cleaned up.
async function endedTask(w, pc = null) {
  const a = await w.startOnPc(BOSS, {}, { pc });
  w.fake.queue('openai', oai.call('screenshot', { display: null }), oai.call('finish', { outcome: 'done', summary: 'restarted the spooler' }));
  await w.drive(a.id);
  assert.notEqual(w.taskRow(a.id).ended_at, null);
  assert.equal(w.step(a.id).done, true);
  return a;
}

test('KEEP_DAYS: whole days, 90 by default, 0 keeps forever, anything unreadable counts as 90', () => {
  for (const [v, days] of [[undefined, 90], ['', 90], ['90', 90], ['0', 0], ['30', 30], [' 7 ', 7], ['abc', 90], ['-5', 90], ['1.5', 90], ['1e3', 90]]) {
    assert.equal(keepDays({ KEEP_DAYS: v }), days, String(v));
  }
});

test('wrangler.toml has the cleanup\'s own trigger next to the hourly one, and KEEP_DAYS at 90', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /^crons = \["17 \* \* \* \*", "47 \* \* \* \*"\]$/m);
  assert.equal(PURGE_CRON, '47 * * * *');
  assert.match(toml, /^KEEP_DAYS = "90"$/m);
});

test('a session that ended 91 days ago is purged to a tombstone and its list row goes; one that ended 89 days ago and a live one are untouched', async (t) => {
  const w = await agentWorld(t);
  const pc = await w.addPc();
  const old = await pcSession(w, pc);
  assert.ok(w.sessionFor(old).ctx.logs.length > 3);
  w.advance(2 * DAY);
  const young = await pcSession(w, pc);
  const youngEnd = w.now();
  w.advance(89 * DAY);
  const live = (await w.tool(BOSS, 'device_connect', { device_id: pc.id })).session_id;
  assert.equal(w.stateOf(live), 'waiting');
  ageRows(w);
  await cleanup(w);

  const o = w.sessionFor(old).ctx;
  assert.deepEqual([...o.values.keys()].sort(), ['purged_at', 'state', 'workspace']);
  assert.deepEqual([o.values.get('state'), o.values.get('purged_at'), o.values.get('workspace')], ['ended', w.now(), 'default']);
  assert.equal(o.logs.length, 0, 'the log table is empty');
  assert.equal(o.alarm(), null);
  assert.equal(rowOf(w, old), undefined, 'its list row is gone');

  const y = w.sessionFor(young).ctx;
  assert.equal(y.values.get('device_id'), pc.id);
  assert.ok(y.logs.length > 3);
  assert.equal(rowOf(w, young).updated_at, youngEnd, 'a young session\'s row is due by when it ended');
  assert.equal(w.stateOf(live), 'waiting');
  assert.equal(rowOf(w, live).updated_at, w.now(), 'so does a live one');
  // What the technician sees: the old session is not listed, and reads as ended with no rows.
  const listed = (await w.tool(BOSS, 'session_list')).sessions.map((s) => s.sid);
  assert.ok(!listed.includes(old) && listed.includes(young) && listed.includes(live));
  const status = await (await stub(w, old).fetch('https://do/status?workspace=default&log_tail=500')).json();
  assert.deepEqual([status.state, status.log, status.machine, status.device_id], ['ended', [], null, undefined]);
  // So being asked early does not buy it more time: it goes once its own 90 days are over.
  w.advance(DAY + HOUR);
  await cleanup(w);
  assert.equal(w.sessionFor(young).ctx.logs.length, 0);
  assert.equal(rowOf(w, young), undefined);
});

test('a session judges itself: live, young, still cleaning up and another workspace\'s all refuse, and a deadline that passed ends it first', async (t) => {
  const w = await agentWorld(t);
  const pc = await w.addPc();
  const { sid: live } = await w.attach(pc);
  assert.deepEqual(await call(w, live, '/purge', { before: w.now() + DAY }), { ok: false, reason: 'live' });
  assert.equal(w.stateOf(live), 'attached');
  // Its 24 hours pass: the purge ends it, and it is then too young.
  w.advance(25 * HOUR);
  assert.deepEqual(await call(w, live, '/purge', { before: w.now() - DAY }), { ok: false, reason: 'young', ended_at: w.now() });
  assert.deepEqual([w.stateOf(live), w.reasonOf(live)], ['ended', 'max_time']);
  // Its cleanup could not clear the PC's pointer yet: it keeps everything until that is done.
  w.sessionFor(live).ctx.values.set('cleanup_pending', true);
  assert.deepEqual(await call(w, live, '/purge', { before: null }), { ok: false, reason: 'live' });
  w.sessionFor(live).ctx.values.set('cleanup_pending', false);
  assert.deepEqual(await call(w, live, '/purge', { before: w.now() + DAY, workspace: 'other' }), { ok: false, reason: 'unknown' });
  assert.equal(w.stateOf(live), 'ended');
  assert.deepEqual(await call(w, live, '/purge', { before: w.now() + 1 }), { ok: true, purged: true });
  // Never made: unknown, and nothing is written.
  const never = w.env.SESSION.idFromName(newCode()).toString();
  assert.deepEqual(await call(w, never, '/purge', { before: null }), { ok: false, reason: 'unknown' });
  assert.equal(w.sessionFor(never).ctx.values.size, 0);
  // A body that is not a time is refused.
  assert.equal((await stub(w, never).fetch('https://do/purge', { method: 'POST', body: JSON.stringify({ before: 'soon' }) })).status, 400);
});

test('a purged name answers 409 to create, and every route reads the tombstone as an ended session with no rows', async (t) => {
  const w = await agentWorld(t);
  const { code, sid } = await oneOff(w);
  w.advance(91 * DAY);
  await cleanup(w);
  assert.equal(w.sessionFor(sid).ctx.values.get('purged_at'), w.now());
  const again = await stub(w, sid).fetch('https://do/create', { method: 'POST', body: JSON.stringify({ code, sid, label: 'x', windows_mode: 'app', workspace: 'default' }) });
  assert.equal(again.status, 409);
  assert.equal(w.sessionFor(sid).ctx.values.get('label'), undefined, 'nothing was written');
  const status = await (await stub(w, sid).fetch('https://do/status?workspace=default&log_tail=20')).json();
  assert.deepEqual([status.state, status.log, status.attached], ['ended', [], false]);
  assert.equal((await call(w, sid, '/watch?workspace=default')).state, 'ended');
  assert.deepEqual(await call(w, sid, '/end', { workspace: 'default' }), { ended: true });
  assert.equal((await stub(w, sid).fetch('https://do/agent', { method: 'POST', body: '{"type":"poll"}' })).status, 410);
  assert.deepEqual(await call(w, sid, '/command', { workspace: 'default', actor: BOSS, type: 'run', command: 'x' }), { ok: false, error: 'session ended' });
  assert.deepEqual(await call(w, sid, '/export', { device_id: 'a'.repeat(20) }), { ok: false, reason: 'purged' });
  // A tombstone answers purged to every later purge, whatever the body.
  for (const body of [{ before: 0 }, { before: null, device_id: 'b'.repeat(20) }, {}]) assert.deepEqual(await call(w, sid, '/purge', body), { ok: true, purged: true });
  assert.equal(w.sessionFor(sid).ctx.logs.length, 0, 'no route wrote a row');
});

test('a purged session whose list row survived is cleared on the next run, and 25 such rows do not stall the queue', async (t) => {
  const w = await agentWorld(t);
  const stones = [];
  for (let i = 0; i < PURGE_LIMIT_MAX + 1; i++) stones.push((await oneOff(w)).sid);
  w.advance(HOUR);
  const behind = (await oneOff(w)).sid;
  w.advance(91 * DAY);
  // Purged straight on the object, as an erase does when the list cannot be reached: the rows stay behind.
  for (const sid of stones) assert.deepEqual(await call(w, sid, '/purge', { before: null }), { ok: true, purged: true });
  assert.equal(rows(w).length, PURGE_LIMIT_MAX + 2);
  await cleanup(w);
  assert.deepEqual(rows(w).map((r) => r.sid).sort(), [stones.find((s) => rowOf(w, s)), behind].sort(), 'the 25 oldest rows went');
  assert.equal(w.sessionFor(behind).ctx.values.get('purged_at'), undefined);
  w.advance(HOUR);
  await cleanup(w);
  assert.deepEqual(rows(w), []);
  assert.equal(w.sessionFor(behind).ctx.values.get('purged_at'), w.now(), 'the session behind them was reached');
});

test('one cleanup run makes at most 40 calls, counted by the fake, with every queue full', async (t) => {
  const w = await agentWorld(t);
  const old = w.now() - 100 * DAY;
  const insertTask = w.db.sqlite.prepare(`INSERT INTO agent_tasks(workspace, id, started_by, title, provider, model, state, created_at, ended_at)
    VALUES ('default', ?, ?, 'old', 'openai', 'gpt', 'done', ?, ?)`);
  for (let i = 0; i < PURGE_TASKS + 5; i++) insertTask.run(`${'a'.repeat(18)}${'abcdefghijklmnopqrstuvwxyz'[i]}a`, BOSS, old, old + i);
  const slugs = ['t1', 't2', 't3', 't4', 't5'];
  for (const slug of slugs) w.db.sqlite.prepare("INSERT INTO workspaces(slug, name, created_by, created_at) VALUES (?, ?, ?, 1)").run(slug, slug, BOSS);
  // Each team's list is full of rows whose Session is long gone.
  for (const name of ['registry', ...slugs.map((s) => `registry:${s}`)]) {
    for (let i = 0; i < PURGE_LIMIT_MAX + 5; i++) {
      const code = newCode();
      await w.env.REGISTRY.get(name).fetch('https://do/update', { method: 'POST', body: JSON.stringify({ code, sid: w.env.SESSION.idFromName(code).toString(), state: 'ended', created_at: old }) });
    }
    ageRows(w, name);
  }
  // The Worker's own calls: every D1 query, and every call to a Durable Object it makes. The objects' own calls are theirs.
  const calls = [];
  const db = w.env.DB;
  const countedDb = {
    ...db,
    prepare: (sql) => {
      const wrap = (st) => ({
        ...st,
        bind: (...p) => wrap(st.bind(...p)),
        run: () => { calls.push(['d1', sql]); return st.run(); },
        all: () => { calls.push(['d1', sql]); return st.all(); },
        first: (c) => { calls.push(['d1', sql]); return st.first(c); },
      });
      return wrap(db.prepare(sql));
    },
    batch: (list) => { calls.push(['d1', 'batch']); return db.batch(list); },
  };
  const counted = (kind, ns) => ({ ...ns, get: (id) => { const s = ns.get(id); return { fetch: (...a) => { calls.push([kind]); return s.fetch(...a); } }; } });
  const env = { ...w.env, DB: countedDb, REGISTRY: counted('registry', w.env.REGISTRY), AGENT_TASK: counted('task', w.env.AGENT_TASK), SESSION: counted('session', w.env.SESSION) };
  await cleanup(w, env);
  const count = (kind) => calls.filter((c) => c[0] === kind).length;
  assert.equal(count('task'), PURGE_TASKS, 'it took the most tasks it may');
  assert.equal(count('registry'), PURGE_TEAMS, 'and the most teams');
  assert.equal(count('session'), 0, 'the Registries call the Sessions, not the Worker');
  assert.ok(calls.length <= PURGE_SUBREQUESTS, `${calls.length} calls`);
  assert.equal(calls.length, 23, 'tasks 1 + 15 + 1, queue items 1, teams 1 + 4');
  assert.equal(w.sql('SELECT COUNT(*) AS n FROM agent_tasks')[0].n, 5);
  // Four of the six lists lost their 25 oldest rows; the next run starts at the next team.
  const sizes = ['registry', ...slugs.map((s) => `registry:${s}`)].map((n) => rows(w, n).length);
  assert.deepEqual(sizes.filter((n) => n === 5).length, 4);
  assert.deepEqual(sizes.filter((n) => n === 30).length, 2);
});

test('a task goes with its object after KEEP_DAYS, waits while it counts toward this month\'s cap, and a running task is never touched', async (t) => {
  const w = await agentWorld(t, { env: { KEEP_DAYS: '1' } });
  await w.ready();
  const a = await endedTask(w);
  const b = await w.startOnPc(BOSS); // runs on another PC and is never driven to an end
  assert.equal(w.taskRow(b.id).ended_at, null);
  w.db.sqlite.prepare('UPDATE agent_tasks SET cost_microusd = 1234567 WHERE id = ?').run(a.id);
  const store = agentStoreFromEnv(w.env);
  w.advance(2 * DAY); // still January
  const spend = await store.monthSpend('default');
  assert.ok(spend > 0);
  await cleanup(w);
  assert.ok(w.taskRow(a.id), 'a task that ended this month still counts toward the cap, so it stays');
  assert.ok(w.taskObject(a.id).ctx.values.get('cfg'));
  assert.equal(await store.monthSpend('default'), spend);
  // February: it no longer counts, and goes with everything its object held.
  w.advance(Date.UTC(2027, 1, 1, 1) - w.now());
  await cleanup(w);
  assert.equal(w.taskRow(a.id), undefined);
  assert.equal(w.taskObject(a.id).ctx.values.size, 0);
  assert.equal(w.taskObject(a.id).ctx.alarm(), null);
  assert.equal((await w.env.AGENT_TASK.get(w.env.AGENT_TASK.idFromName(`task:default:${a.id}`)).fetch('https://do/status')).status, 404);
  assert.ok(w.taskRow(b.id), 'the running task keeps its row');
  assert.ok(w.taskObject(b.id).ctx.values.get('cfg'), 'and its object');
  // Asked straight, a running task refuses.
  const r = await w.env.AGENT_TASK.get(w.env.AGENT_TASK.idFromName(`task:default:${b.id}`)).fetch('https://do/purge', { method: 'POST', body: '{"before":null}' });
  assert.deepEqual(await r.json(), { ok: false, reason: 'live' });
});

test('closed queue items older than KEEP_DAYS go; open and young ones stay', async (t) => {
  const w = await agentWorld(t);
  const insert = w.db.sqlite.prepare("INSERT INTO escalations(workspace, id, kind, opened_by, opened_at, closed_at) VALUES ('default', ?, 'technician', ?, ?, ?)");
  insert.run('a'.repeat(20), BOSS, w.now(), w.now());
  insert.run('b'.repeat(20), BOSS, w.now(), null);
  w.advance(89 * DAY);
  insert.run('c'.repeat(20), BOSS, w.now(), w.now());
  w.advance(2 * DAY);
  await cleanup(w);
  assert.deepEqual(w.sql('SELECT id FROM escalations ORDER BY id').map((r) => r.id), ['b'.repeat(20), 'c'.repeat(20)]);
});

test('KEEP_DAYS = 0 keeps everything, and a call with no cron name or an unknown one runs the hourly job, never the cleanup', async (t) => {
  const setUp = async (env) => {
    const w = await agentWorld(t, { env });
    const { sid } = await oneOff(w);
    w.db.sqlite.prepare("INSERT INTO escalations(workspace, id, kind, opened_by, opened_at, closed_at) VALUES ('default', ?, 'technician', ?, ?, ?)").run('a'.repeat(20), BOSS, w.now(), w.now());
    w.advance(400 * DAY);
    const note = () => w.db.sqlite.prepare("INSERT INTO notifications(workspace, recipient, event, created_at, title, body, dedupe) VALUES ('default', ?, 'x', ?, 't', 'b', ?)").run(BOSS, w.now() - 40 * DAY, newCode());
    const kept = () => [w.sessionFor(sid).ctx.values.get('purged_at') === undefined, w.sql('SELECT COUNT(*) AS n FROM escalations')[0].n, w.sql('SELECT COUNT(*) AS n FROM notifications')[0].n];
    return { w, note, kept };
  };
  const forever = await setUp({ KEEP_DAYS: '0' });
  await cleanup(forever.w);
  assert.deepEqual(forever.kept(), [true, 1, 0]);

  const w = await setUp({});
  for (const event of [{}, { cron: '5 4 * * *' }, { cron: '17 * * * *' }]) {
    w.note();
    await w.w.handler.scheduled(event, w.w.env, { waitUntil: () => {} });
    assert.deepEqual(w.kept(), [true, 1, 0], `${JSON.stringify(event)}: the hourly job pruned the old notification and purged nothing`);
  }
  w.note();
  await cleanup(w.w);
  assert.deepEqual(w.kept(), [false, 0, 1], 'the cleanup purged the session and the item, and left the hourly job\'s notifications alone');
});
