// What the relay holds about one saved PC, over the team API: GET devices/<id>/export (paged, sessions confirmed by
// their own stored PC id, the team log only for audit.view) and POST devices/<id>/erase (data.manage, a person, a
// fresh authenticator code, refused while the PC is busy, the month's spend kept, the team log intact). Neither is
// reached by the technician app's sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentWorld, BOSS, TECH, VIEW, LEAD } from './agent-world.js';
import { appWorld, skip } from './app-world.js';
import { oai } from './agent-fakes.js';
import { accountStore } from '../src/accounts.js';
import { totp } from '../src/totp.js';
import { newCode } from '../src/device-sessions.js';
import { agentStoreFromEnv } from '../src/agent-store.js';
import { EXPORT_OBJECT_CALLS } from '../src/device-data.js';
import { SECRET } from './device-sessions-world.js';

const KEY = new Uint8Array(20).fill(7);
const DAY = 24 * 3600_000;
const SVC = 'svc-client-id';

async function enrol(w, email) {
  const accounts = accountStore(w.db, { secret: SECRET });
  const { user } = await accounts.userForEmail(email, async () => true);
  await accounts.saveFactor(user.id, KEY, 1, { replace: false });
}
// The code the authenticator shows now. A code works once, so each use moves the clock on to the next step.
async function fresh(w) {
  w.advance(30_000);
  return totp(KEY, w.now());
}

const stub = (w, sid) => w.env.SESSION.get(w.env.SESSION.idFromString(sid));
const call = async (w, sid, path, body) => (await stub(w, sid).fetch(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) })).json();

// Every page of the export, followed to the end.
async function exportAll(w, who, id) {
  const pages = [];
  let cursor = null;
  do {
    const r = await w.api(who, 'GET', `/devices/${id}/export${cursor ? `?cursor=${cursor}` : ''}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    pages.push(r.body);
    cursor = r.body.next;
  } while (cursor && pages.length < 50);
  return pages;
}
// The log of each session across pages, by session id.
const logsBySid = (pages) => {
  const out = new Map();
  for (const p of pages) for (const s of p.sessions) out.set(s.sid, [...(out.get(s.sid) ?? []), ...s.log]);
  return out;
};

// A session on a saved PC through the real tools: connect, hello, end.
async function pcSession(w, pc) {
  const { sid } = await w.attach(pc);
  assert.deepEqual(await w.tool(BOSS, 'session_end', { session_id: sid }), { ended: true });
  return sid;
}
// A one-off session whose label names the PC, as anyone who makes a link may write it.
async function forged(w, pc) {
  const code = newCode();
  const sid = w.env.SESSION.idFromName(code).toString();
  assert.equal((await call(w, sid, '/create', { code, sid, label: `PC Till (${pc.id})`, windows_mode: 'app', workspace: 'default', driver: BOSS, actor: BOSS })).ok, true);
  await call(w, sid, '/end', { actor: BOSS, workspace: 'default' });
  return sid;
}
async function endedTask(w, pc) {
  const a = await w.startOnPc(BOSS, {}, { pc });
  w.fake.queue('openai', oai.call('screenshot', { display: null }), oai.call('note', { text: 'spooler stuck' }), oai.call('finish', { outcome: 'done', summary: 'restarted the spooler' }));
  await w.drive(a.id);
  assert.equal(w.step(a.id).done, true);
  return a;
}

// Makes the objects of one binding that `match` picks fail, by a throw or an HTTP status. Returns the way back.
function breakObjects(w, binding, match, bad) {
  const ns = w.env[binding];
  const real = ns.get;
  ns.get = (id) => (match(id) ? { fetch: async () => { if (bad === 'throw') throw new Error('object is overloaded'); return new Response('{}', { status: bad }); } } : real(id));
  return () => { ns.get = real; };
}

// A PC with an ended task (and the session it opened), a session of its own with 600 extra log rows, and a forged one.
async function pcWithRecords(t, opts) {
  const w = await agentWorld(t, opts);
  await w.ready();
  await enrol(w, BOSS);
  const pc = await w.addPc({ access: 'any' });
  const task = await endedTask(w, pc);
  const own = await pcSession(w, pc);
  const sql = w.sessionFor(own).ctx.storage.sql;
  for (let i = 0; i < 600; i++) sql.exec('INSERT INTO log(ts,kind,detail) VALUES(?,?,?)', w.now(), 'run', `row ${i}`);
  const fake = await forged(w, pc);
  return { w, pc, task, own, fake };
}

test('export returns the PC, its tasks with steps and notes, and every log row of its sessions, in pages; a forged label is left out', async (t) => {
  const { w, pc, task, own, fake } = await pcWithRecords(t);
  const pages = await exportAll(w, BOSS, pc.id);
  assert.ok(pages.length >= 2, 'a 600-row log does not fit one page');
  const [first] = pages;
  assert.equal(first.device.id, pc.id);
  assert.equal(first.device.name, 'Till');
  assert.equal(first.keep_days, 90);
  assert.equal(first.tasks.length, 1);
  assert.equal(first.tasks[0].id, task.id);
  assert.equal(first.tasks[0].instructions, 'The printer stopped printing.');
  assert.ok(first.tasks[0].steps.length >= 2, 'its steps');
  assert.ok(first.tasks[0].notes.some((n) => n.text === 'spooler stuck'), 'its notes');
  assert.equal(first.tasks[0].summary, 'restarted the spooler');
  const logs = logsBySid(pages);
  const taskSid = w.taskRow(task.id).sid;
  assert.deepEqual([...logs.keys()].sort(), [own, taskSid].sort(), 'the forged one-off session is not among them');
  assert.ok(!logs.has(fake));
  const rows = logs.get(own);
  assert.equal(rows.filter((r) => r.kind === 'run' && r.detail.startsWith('row ')).length, 600, 'all 600 rows, across pages');
  assert.equal(rows.length, w.sessionFor(own).ctx.logs.length, 'and nothing else is missing or repeated');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['detail', 'kind', 'ts']);
  const s = pages.flatMap((p) => p.sessions).find((x) => x.sid === own);
  assert.deepEqual([s.state, s.machine, s.user, s.people.driver], ['ended', 'M1', 'dana', BOSS]);
  assert.equal(pages.at(-1).next, null);
  // An admin holds audit.view: the team log rows that name the PC, from its pairing on.
  const audit = pages.flatMap((p) => p.audit);
  assert.ok(audit.some((r) => r.kind === 'device_paired' && r.detail.includes(pc.id)));
  assert.ok(audit.some((r) => r.kind === 'device_session_started'));
  assert.ok(audit.every((r) => r.detail.includes(pc.id)));
});

test('export needs devices.view and sessions.view, and carries the team log only for audit.view', async (t) => {
  const { w, pc } = await pcWithRecords(t);
  await w.team.addRole('default', BOSS, { id: 'pcs-only', permissions: ['devices.view'] });
  await w.team.addMember('default', BOSS, { identity: 'pcs@example.com', role_id: 'pcs-only' });
  await w.team.addRole('default', BOSS, { id: 'sessions-only', permissions: ['sessions.view'] });
  await w.team.addMember('default', BOSS, { identity: 'ses@example.com', role_id: 'sessions-only' });
  for (const who of ['pcs@example.com', 'ses@example.com', 'stranger@example.com']) {
    const r = await w.api(who, 'GET', `/devices/${pc.id}/export`);
    assert.equal(r.status, 403, who);
    assert.equal(r.body.tasks, undefined);
  }
  assert.equal((await w.api(TECH, 'GET', `/devices/${pc.id}/export`)).body.audit, null, 'a technician has no audit.view');
  assert.ok(Array.isArray((await w.api(VIEW, 'GET', `/devices/${pc.id}/export`)).body.audit), 'a viewer has it');
  assert.equal((await w.api(BOSS, 'POST', `/devices/${pc.id}/export`, {})).status, 405);
  const bad = await w.api(BOSS, 'GET', `/devices/${pc.id}/export?cursor=nonsense`);
  assert.deepEqual([bad.status, bad.body.error.code], [400, 'bad_request']);
  assert.equal((await w.api(BOSS, 'GET', '/devices/not-an-id/export')).status, 404);
});

test('a page makes at most 20 calls to session and task objects: tasks first, then the list and the sessions', async (t) => {
  const { w, pc } = await pcWithRecords(t);
  const insert = w.db.sqlite.prepare(`INSERT INTO agent_tasks(workspace, id, device_id, started_by, title, provider, model, state, created_at, ended_at)
    VALUES ('default', ?, ?, ?, 'old', 'openai', 'gpt', 'done', ?, ?)`);
  for (let i = 0; i < EXPORT_OBJECT_CALLS + 3; i++) insert.run(`${'b'.repeat(18)}${'abcdefghijklmnopqrstuvwxyz'[i]}b`, pc.id, BOSS, 1000 + i, 2000 + i);
  const tasks = [];
  const realTask = w.env.AGENT_TASK.get;
  w.env.AGENT_TASK.get = (id) => { const s = realTask(id); return { fetch: (...a) => { tasks.push(1); return s.fetch(...a); } }; };
  const counted = () => tasks.length + w.sessionCalls.length + w.registryCalls.length;
  let before = counted();
  const pages = [];
  let cursor = null;
  do {
    const r = await w.api(BOSS, 'GET', `/devices/${pc.id}/export${cursor ? `?cursor=${cursor}` : ''}`);
    assert.equal(r.status, 200);
    assert.ok(counted() - before <= EXPORT_OBJECT_CALLS, `page ${pages.length + 1} made ${counted() - before} object calls`);
    before = counted();
    pages.push(r.body);
    cursor = r.body.next;
  } while (cursor);
  assert.equal(pages[0].tasks.length, EXPORT_OBJECT_CALLS);
  assert.equal(pages[0].sessions.length, 0);
  assert.equal(pages.flatMap((p) => p.tasks).length, EXPORT_OBJECT_CALLS + 4, 'every task once');
  assert.equal(new Set(pages.flatMap((p) => p.tasks).map((x) => x.id)).size, EXPORT_OBJECT_CALLS + 4);
  assert.equal(pages[1].escalations.length, 0, 'the queue items are not repeated');
});

test('export returns every queue item, 1,000 a page, each once and before the tasks', async (t) => {
  const { w, pc } = await pcWithRecords(t);
  const insert = w.db.sqlite.prepare("INSERT INTO escalations(workspace, id, kind, device_id, summary, opened_by, opened_at) VALUES ('default', ?, 'technician', ?, 'x', ?, ?)");
  const letters = 'abcdefghijklmnopqrstuvwxyz234567';
  // Many share one opened_at, so the page break falls inside a run of equal times.
  for (let i = 0; i < 2001; i++) insert.run(`${'q'.repeat(17)}${letters[i >> 10]}${letters[(i >> 5) & 31]}${letters[i & 31]}`, pc.id, BOSS, 1000 + Math.floor(i / 700));
  const pages = await exportAll(w, BOSS, pc.id);
  assert.deepEqual(pages.slice(0, 3).map((p) => p.escalations.length), [1000, 1000, 1]);
  assert.deepEqual(pages.slice(0, 3).map((p) => p.tasks.length), [0, 0, 1], 'the tasks start once the items are done');
  assert.equal(new Set(pages.flatMap((p) => p.escalations).map((x) => x.id)).size, 2001);
});

test('a task, a session list or a session that cannot be read makes the page 503, never a page without it; the same call works once it is back', async (t) => {
  const { w, pc, task } = await pcWithRecords(t);
  const url = `/devices/${pc.id}/export`;
  for (const [name, bad] of [['AGENT_TASK', 'throw'], ['AGENT_TASK', 500], ['REGISTRY', 'throw'], ['REGISTRY', 500], ['SESSION', 'throw'], ['SESSION', 500]]) {
    const back = breakObjects(w, name, () => true, bad);
    const r = await w.api(BOSS, 'GET', url);
    back();
    assert.deepEqual([r.status, r.body.error?.code], [503, 'unavailable'], `${name} ${bad}`);
  }
  const pages = await exportAll(w, BOSS, pc.id);
  assert.equal(pages[0].tasks[0].instructions, 'The printer stopped printing.');
  // A task whose object is gone (404) is no error: its row is all that is left.
  const back = breakObjects(w, 'AGENT_TASK', () => true, 404);
  const gone = await w.api(BOSS, 'GET', url);
  back();
  assert.equal(gone.status, 200);
  assert.deepEqual([gone.body.tasks[0].id, gone.body.tasks[0].instructions, gone.body.tasks[0].steps], [task.id, null, []]);
});

test('erase needs data.manage, a person and a fresh code; the technician, a lead and a viewer are refused', async (t) => {
  const { w, pc, own } = await pcWithRecords(t);
  for (const who of [TECH, LEAD, VIEW]) {
    const r = await w.api(who, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
    assert.deepEqual([r.status, r.body.error.code], [403, 'permission_denied'], who);
  }
  w.db.sqlite.prepare("INSERT INTO members(workspace, identity, kind, name, role_id, added_at, added_by) VALUES ('default', ?, 'service', NULL, 'admin', 1, 'test')").run(SVC);
  assert.deepEqual((await w.api(SVC, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) })).body.error.code, 'forbidden');
  const none = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, {});
  assert.deepEqual([none.status, none.body.error.code], [400, 'bad_request']);
  const wrong = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: '000000' });
  assert.deepEqual([wrong.status, wrong.body.error.code], [403, 'second_factor']);
  assert.equal((await w.api(BOSS, 'GET', `/devices/${pc.id}/erase`)).status, 405);
  assert.equal(w.sessionFor(own).ctx.values.get('purged_at'), undefined, 'nothing was erased');
  assert.ok(!(await w.kinds()).includes('device_data_erased'));
  // A role made with data.manage alone can erase: it is a permission like any other.
  await w.team.addRole('default', BOSS, { id: 'eraser', permissions: ['devices.view', 'data.manage'] });
  await w.team.updateMember('default', BOSS, LEAD, { role_id: 'eraser' });
  await enrol(w, LEAD);
  assert.equal((await w.api(LEAD, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) })).status, 200);
});

test('erase refuses a PC with a live session or a running task with 409 busy, before the code is spent', async (t) => {
  const w = await agentWorld(t);
  await w.ready();
  await enrol(w, BOSS);
  const pc = await w.addPc({ access: 'any' });
  const { sid } = await w.attach(pc);
  const code = await fresh(w);
  const live = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code });
  assert.deepEqual([live.status, live.body.error.code], [409, 'busy']);
  await w.tool(BOSS, 'session_end', { session_id: sid });
  const task = await w.startOnPc(BOSS, {}, { pc });
  assert.equal(w.taskRow(task.id).ended_at, null);
  const running = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code });
  assert.deepEqual([running.status, running.body.error.code], [409, 'busy']);
  await w.tool(BOSS, 'agent_control', { task_id: task.id, action: 'stop' });
  await w.drive(task.id);
  const r = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code });
  assert.equal(r.status, 200, 'the code was not spent on the refusals');
});

test('after an erase the export is empty, the team log has device_data_erased and still verifies, a forged label is untouched, and the month\'s spend is the same', async (t) => {
  const { w, pc, task, own, fake } = await pcWithRecords(t);
  // A task that ended last month, and one from this month that costs money.
  w.db.sqlite.prepare(`INSERT INTO agent_tasks(workspace, id, device_id, sid, started_by, title, provider, model, state, cost_microusd, created_at, ended_at, summary)
    VALUES ('default', ?, ?, NULL, ?, 'December', 'openai', 'gpt', 'done', 5, ?, ?, 'old summary')`).run('c'.repeat(20), pc.id, BOSS, w.now() - 40 * DAY, w.now() - 39 * DAY);
  w.db.sqlite.prepare('UPDATE agent_tasks SET cost_microusd = 1234567 WHERE id = ?').run(task.id);
  w.db.sqlite.prepare("INSERT INTO escalations(workspace, id, kind, device_id, task_id, summary, opened_by, opened_at) VALUES ('default', ?, 'agent', ?, ?, 'needs a person', ?, ?)").run('e'.repeat(20), pc.id, task.id, BOSS, w.now());
  w.db.sqlite.prepare("INSERT INTO notifications(workspace, recipient, event, created_at, device_id, title, body, dedupe) VALUES ('default', ?, 'x', ?, ?, 't', 'b', 'n1')").run(TECH, w.now(), pc.id);
  const store = agentStoreFromEnv(w.env);
  const spend = await store.monthSpend('default');
  assert.ok(spend >= 1234567);
  const fakeBefore = [...w.sessionFor(fake).ctx.values.entries()];
  const taskSid = w.taskRow(task.id).sid;

  const r = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { erased: { sessions: 2, tasks: 2, escalations: 1 }, more: false });

  const pages = await exportAll(w, BOSS, pc.id);
  assert.equal(pages.length, 1);
  assert.deepEqual([pages[0].tasks, pages[0].sessions, pages[0].escalations], [[], [], []]);
  assert.equal(pages[0].device.id, pc.id, 'the PC itself stays until it is removed');
  // The sessions are tombstones, and their list rows are gone; the forged one is exactly as it was.
  for (const sid of [own, taskSid]) assert.deepEqual([...w.sessionFor(sid).ctx.values.keys()].sort(), ['purged_at', 'state', 'workspace']);
  assert.deepEqual([...w.sessionFor(fake).ctx.values.entries()], fakeBefore);
  assert.ok(w.sessionFor(fake).ctx.logs.length > 0);
  const listed = (await w.tool(BOSS, 'session_list')).sessions.map((s) => s.sid);
  assert.ok(listed.includes(fake) && !listed.includes(own) && !listed.includes(taskSid));
  // The task objects are empty. This month's task keeps its row with no text and no link to the PC, so the spend stays.
  assert.equal(w.taskObject(task.id).ctx.values.size, 0);
  assert.deepEqual(w.sql('SELECT id, title, summary, end_reason, device_id, sid FROM agent_tasks ORDER BY id').map((r) => ({ ...r })),
    [{ id: task.id, title: '', summary: null, end_reason: null, device_id: null, sid: null }]);
  assert.equal(await store.monthSpend('default'), spend);
  assert.equal(w.sql('SELECT COUNT(*) AS n FROM notifications WHERE device_id = ? OR task_id = ?', pc.id, task.id)[0].n, 0);
  assert.equal(w.sql('SELECT COUNT(*) AS n FROM escalations')[0].n, 0);
  // The team log: one row with the PC's id only, and the chain still holds.
  const erased = (await w.log()).filter((x) => x.kind === 'device_data_erased');
  assert.deepEqual(erased.map((x) => [x.actor, x.detail]), [[BOSS, pc.id]]);
  const full = await w.api(BOSS, 'GET', '/audit?verify=full&limit=500');
  assert.equal(full.body.verified, true);
  assert.ok(full.body.rows.some((x) => x.kind === 'device_session_started'), 'no team log row was removed');
});

test('erase works for a removed PC\'s id, and takes 25 sessions a call, saying when more is left', async (t) => {
  const w = await agentWorld(t);
  await w.ready();
  await enrol(w, BOSS);
  const pc = await w.addPc();
  const sids = [];
  for (let i = 0; i < 27; i++) sids.push(await pcSession(w, pc));
  assert.equal((await w.api(BOSS, 'DELETE', `/devices/${pc.id}`)).status, 200);
  const first = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
  assert.deepEqual(first.body, { erased: { sessions: 25, tasks: 0, escalations: 0 }, more: true });
  const exported = await exportAll(w, BOSS, pc.id);
  assert.equal(exported[0].device, null);
  assert.equal(exported.flatMap((p) => p.sessions).length, 2);
  const second = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
  assert.deepEqual(second.body, { erased: { sessions: 2, tasks: 0, escalations: 0 }, more: false });
  assert.ok(sids.every((sid) => w.sessionFor(sid).ctx.values.get('purged_at') !== undefined));
  assert.equal((await w.kinds()).filter((k) => k === 'device_data_erased').length, 2);
});

test('an erase says more while a session or a task could not be reached, and the next call takes it', async (t) => {
  for (const bad of ['throw', 500]) {
    const { w, pc, own, fake } = await pcWithRecords(t);
    const back = breakObjects(w, 'SESSION', (id) => id.toString() === own, bad);
    const first = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
    back();
    assert.deepEqual(first.body, { erased: { sessions: 1, tasks: 1, escalations: 0 }, more: true }, 'the forged session alone would not say more');
    assert.ok(w.sessionFor(own).ctx.logs.length > 0, 'its log is still there');
    const second = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
    assert.deepEqual(second.body, { erased: { sessions: 1, tasks: 0, escalations: 0 }, more: false });
    assert.notEqual(w.sessionFor(own).ctx.values.get('purged_at'), undefined);
    assert.equal(w.sessionFor(fake).ctx.values.get('purged_at'), undefined);
  }
  const { w, pc } = await pcWithRecords(t);
  const back = breakObjects(w, 'AGENT_TASK', () => true, 'throw');
  const r = await w.api(BOSS, 'POST', `/devices/${pc.id}/erase`, { code: await fresh(w) });
  back();
  assert.deepEqual(r.body, { erased: { sessions: 2, tasks: 0, escalations: 0 }, more: true });
});

test('the technician app\'s sign-in gets 404 on export and on erase, even for an admin', { skip }, async (t) => {
  const w = await appWorld(t);
  const pc = await w.addPc();
  const admin = await w.connect(BOSS, { app: true });
  assert.equal((await w.appCall(admin.access, 'GET', `/api/devices/${pc.id}`)).status, 200, 'the PC itself is the app\'s');
  for (const [method, path, body] of [['GET', 'export'], ['POST', 'erase', { code: '123456' }], ['GET', 'anything'], ['DELETE', 'erase']]) {
    const r = await w.appCall(admin.access, method, `/api/devices/${pc.id}/${path}`, body);
    assert.equal(r.status, 404, `${method} ${path}`);
  }
});
