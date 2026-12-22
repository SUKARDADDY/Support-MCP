// The owner message: when a saved-PC session that connected without asking ends, the relay emails the
// PC's owner contact once, through the sign-in mail provider, at most 5 a day per PC. It never says what
// was done, it never runs twice, and nothing in it can stop the session from ending cleanly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, BOSS } from './device-sessions-world.js';
import { RESEND_URL } from '../src/mail/resend.js';
import { Session } from '../src/session.js';
import { OWNER_MAILS_PER_DAY, ownerAddress, ownerMail } from '../src/owner-mail.js';
import { parseStartedDetail, startedDetail } from '../src/devices.js';
import { setRules } from './rules-world.js';

const HOUR = 3_600_000;
const MAIL_ENV = { MAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test', MAIL_FROM: 'support@relay.example.com', DEFAULT_TIME_ZONE: 'Asia/Jerusalem' };
const OWNER = 'owner@example.com';
const tick = () => new Promise((r) => setImmediate(r));
const until = async (fn, ms = 10_000) => { const end = performance.now() + ms; while (!fn() && performance.now() < end) await tick(); assert.ok(fn(), 'timed out waiting'); };

// A relay whose mail provider is Resend, with Resend's endpoint answered here. sent holds every mail as
// Resend received it. fail makes Resend answer 500, so the real provider throws.
async function mailWorld(t, { mail = true } = {}) {
  const w = await world(t, { env: mail ? MAIL_ENV : { DEFAULT_TIME_ZONE: 'Asia/Jerusalem' } });
  const sent = [];
  const out = { w, sent, fail: false };
  const prev = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (u, init) => {
    if (String(u) !== RESEND_URL) return prev(u, init);
    sent.push(JSON.parse(init.body));
    return out.fail ? new Response('provider down', { status: 500 }) : Response.json({ id: 'm1' });
  });
  return out;
}

// A saved PC set to "any time", with an owner contact.
async function anyTimePc(w, contact = OWNER, extra = {}) {
  const pc = await w.addPc({ name: 'Reception PC', access: 'any', ...extra });
  if (contact !== null) assert.equal((await w.api(BOSS, 'PATCH', `/devices/${pc.id}`, { owner_contact: contact })).status, 200);
  return pc;
}

const ownerRows = (w, sid) => w.sessionFor(sid).ctx.logs.filter((r) => r.kind === 'owner_message');
const endedRows = async (w) => (await w.log()).filter((r) => r.kind === 'device_session_ended');

// One whole session: connect as BOSS (who may connect without asking), the PC attaches, a technician ends it.
async function session(w, pc, { ask = false } = {}) {
  const started = await w.tool(BOSS, 'device_connect', { device_id: pc.id, ...(ask ? { ask: true } : {}) });
  assert.equal(started.asks, ask);
  await w.agent(started.session_id, pc.key, { type: 'hello', machine: 'M1', user: 'dana', control: 'full', caps: ['screen', 'lanes'], version: '1.0.0' });
  assert.equal(w.stateOf(started.session_id), 'attached');
  w.advance(20 * 60_000);
  assert.deepEqual(await w.tool(BOSS, 'session_end', { session_id: started.session_id }), { ended: true });
  return started.session_id;
}

test('an unattended session that ends mails the owner once: who, which team, when, and nothing about what was done', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const sid = await session(w, pc);
  assert.equal(m.sent.length, 1);
  const mail = m.sent[0];
  assert.deepEqual([mail.from, mail.to], [MAIL_ENV.MAIL_FROM, [OWNER]]);
  assert.equal(mail.subject, 'Default connected to Reception PC without asking');
  // 1_800_000_000_000 is 15 Jan 2027, 08:00 UTC: 10:00 in Jerusalem. The session lasted 20 minutes.
  assert.match(mail.text, /^boss@example\.com from Default connected to Reception PC without asking first/);
  assert.match(mail.text, /Connected: 15 Jan 2027, 10:00\nEnded: 15 Jan 2027, 10:20\nTimes are in Asia\/Jerusalem\./);
  assert.match(mail.text, /Only Default can switch it back to asking first/);
  assert.match(mail.text, /"Uninstall Support…"/);
  assert.match(mail.html, /^<p>boss@example\.com from Default/);
  // The session log says it was sent, without the address. The session ended once and cleanly.
  assert.deepEqual(ownerRows(w, sid).map((r) => r.detail), ['sent']);
  assert.ok(!JSON.stringify(w.sessionFor(sid).ctx.logs).includes(OWNER));
  assert.equal((await endedRows(w)).length, 1);
  assert.equal(w.pointer(pc.id), null);
  // Nothing in the team log names the address either, and no row was added for the mail.
  const log = await w.log();
  assert.ok(!JSON.stringify(log).includes(OWNER));
  assert.ok(!log.some((r) => /owner_message|mail/.test(r.kind)));
  // Ending again, another alarm, and the same session after an eviction (a fresh object over the same
  // storage) send nothing more.
  await w.tool(BOSS, 'session_end', { session_id: sid });
  await w.sessionFor(sid).session.alarm();
  const ctx = w.sessionFor(sid).ctx;
  const revived = new Session(ctx, w.env);
  await revived.runCleanup();
  await revived.tellOwner();
  assert.equal(m.sent.length, 1);
  assert.equal(ownerRows(w, sid).length, 1);
});

test('a session the person at the PC was asked about sends nothing, on an ask-first PC or with ask:true', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const askFirst = await w.addPc({ name: 'Asks', access: 'ask' });
  await w.api(BOSS, 'PATCH', `/devices/${askFirst.id}`, { owner_contact: OWNER });
  const a = await session(w, askFirst, { ask: true });
  const anyTime = await anyTimePc(w);
  const b = await session(w, anyTime, { ask: true });
  assert.equal(m.sent.length, 0);
  assert.deepEqual([...ownerRows(w, a), ...ownerRows(w, b)], []);
  assert.equal((await endedRows(w)).length, 2);
});

test('a contact that is not exactly one email address gets nothing, and nothing fails', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  for (const contact of [null, 'Dana 050-1234567', '0501234567', 'a@example.com, b@example.com', 'a@example.com;b@example.com', 'a@example.com b@example.com', 'Dana <dana@example.com>', 'dana@localhost', 'mail dana@example.com']) {
    const pc = await anyTimePc(w, contact);
    const sid = await session(w, pc);
    assert.equal(w.stateOf(sid), 'ended');
    assert.equal(w.pointer(pc.id), null);
    assert.deepEqual(ownerRows(w, sid), [], `no row for ${contact}`);
  }
  assert.equal(m.sent.length, 0);
  assert.equal((await endedRows(w)).length, 9);
  // Surrounding spaces are not part of the address.
  assert.equal(ownerAddress('  dana@example.com '), 'dana@example.com');
  assert.equal(ownerAddress('dana@example.com'), 'dana@example.com');
});

test('a deployment with no mail provider sends nothing and the session still ends cleanly', async (t) => {
  const m = await mailWorld(t, { mail: false });
  const { w } = m;
  const pc = await anyTimePc(w);
  const sid = await session(w, pc);
  assert.equal(m.sent.length, 0);
  assert.deepEqual(ownerRows(w, sid), []);
  assert.equal(w.pointer(pc.id), null);
  assert.equal((await endedRows(w)).length, 1);
  assert.equal(w.sessionFor(sid).ctx.alarm(), null);
});

test('at most 5 owner mails a day for one PC: the sixth unattended session in 24 hours is capped', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const other = await anyTimePc(w, 'other@example.com');
  const sids = [];
  for (let i = 0; i < OWNER_MAILS_PER_DAY + 1; i++) {
    sids.push(await session(w, pc));
    // An asked session between them is not counted.
    await session(w, pc, { ask: true });
    w.advance(HOUR);
  }
  assert.deepEqual(sids.map((sid) => ownerRows(w, sid).map((r) => r.detail).join()), ['sent', 'sent', 'sent', 'sent', 'sent', 'capped']);
  assert.equal(m.sent.length, OWNER_MAILS_PER_DAY);
  // The cap is per PC: another PC still gets its mail.
  await session(w, other);
  assert.equal(m.sent.length, OWNER_MAILS_PER_DAY + 1);
  assert.deepEqual(m.sent.at(-1).to, ['other@example.com']);
  // A day after the first one started, the count has dropped below the cap again.
  w.advance(24 * HOUR);
  const later = await session(w, pc);
  assert.deepEqual(ownerRows(w, later).map((r) => r.detail), ['sent']);
  assert.equal(m.sent.length, OWNER_MAILS_PER_DAY + 2);
});

test('a mailer that throws is logged as failed: the pointer is cleared, one end row, no retry alarm, no second try', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  m.fail = true;
  const pc = await anyTimePc(w);
  const sid = await session(w, pc);
  assert.equal(m.sent.length, 1, 'the provider was called once');
  assert.deepEqual(ownerRows(w, sid).map((r) => r.detail), ['failed']);
  assert.equal(w.stateOf(sid), 'ended');
  assert.equal(w.pointer(pc.id), null);
  assert.equal((await endedRows(w)).length, 1);
  const ctx = w.sessionFor(sid).ctx;
  assert.equal(ctx.values.get('cleanup_pending'), false);
  assert.equal(ctx.alarm(), null, 'the mail does not arm the cleanup retry');
  m.fail = false;
  await w.sessionFor(sid).session.alarm();
  assert.equal(m.sent.length, 1, 'a failed mail is not sent again');
  assert.equal((await endedRows(w)).length, 1);
});

test('a failed read of the team log is logged as failed, and the session still ends once and cleanly', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const prepare = w.db.prepare;
  w.db.prepare = (sql) => {
    if (sql.includes("kind = 'device_session_started' AND ts >=")) throw new Error('D1 is down');
    return prepare(sql);
  };
  const sid = await session(w, pc);
  w.db.prepare = prepare;
  assert.equal(m.sent.length, 0);
  assert.deepEqual(ownerRows(w, sid).map((r) => r.detail), ['failed']);
  assert.equal(w.pointer(pc.id), null);
  assert.equal((await endedRows(w)).length, 1);
  assert.equal(w.sessionFor(sid).ctx.alarm(), null);
});

test('a cleanup that retries after a failed database write still mails exactly once, after the end is recorded', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const started = await w.tool(BOSS, 'device_connect', { device_id: pc.id });
  const sid = started.session_id;
  await w.agent(sid, pc.key, { type: 'hello', machine: 'M1', user: 'dana', control: 'full', caps: ['screen', 'lanes'], version: '1.0.0' });
  const batch = w.db.batch;
  w.db.batch = async () => { throw new Error('D1 is down'); };
  await w.tool(BOSS, 'session_end', { session_id: sid });
  const ctx = w.sessionFor(sid).ctx;
  assert.equal(ctx.values.get('cleanup_pending'), true);
  assert.equal(m.sent.length, 0, 'no mail before the end is recorded');
  assert.equal(ctx.values.get('owner_told'), undefined);
  await w.sessionFor(sid).session.alarm();
  assert.equal(m.sent.length, 0);
  w.db.batch = batch;
  w.advance(30_000);
  await w.sessionFor(sid).session.alarm();
  assert.equal(ctx.values.get('cleanup_pending'), false);
  assert.equal(m.sent.length, 1);
  await w.sessionFor(sid).session.alarm();
  await w.sessionFor(sid).session.alarm();
  assert.equal(m.sent.length, 1);
  assert.deepEqual(ownerRows(w, sid).map((r) => r.detail), ['sent']);
  assert.equal((await endedRows(w)).length, 1);
});

test('the mail holds no command, path or other session log text', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const started = await w.tool(BOSS, 'device_connect', { device_id: pc.id });
  const sid = started.session_id;
  const welcome = await w.agent(sid, pc.key, { type: 'hello', machine: 'M1', user: 'dana', control: 'full', caps: ['screen', 'lanes'], version: '1.0.0' });
  const generation = welcome.body.generation;
  const command = 'Get-Content C:\\Users\\dana\\Documents\\payroll-2027.xlsx';
  const running = w.tool(BOSS, 'run', { session_id: sid, command });
  const session = w.sessionFor(sid).session;
  await until(() => session.httpCommands.cmd !== null);
  const frame = await w.agent(sid, pc.key, { type: 'poll', generation, busy_lanes: [] });
  await w.agent(sid, pc.key, { type: 'result', generation, id: frame.body.id, ok: true, exit_code: 0, stdout_b64: btoa('salary data'), stderr_b64: '' });
  await running;
  await w.tool(BOSS, 'session_end', { session_id: sid });
  assert.equal(m.sent.length, 1);
  const body = `${m.sent[0].subject}\n${m.sent[0].text}\n${m.sent[0].html}`;
  const rows = w.sessionFor(sid).ctx.logs;
  assert.ok(rows.some((r) => r.detail.includes('payroll-2027')), 'the session log holds the command');
  for (const needle of ['payroll', 'Get-Content', 'C:\\', 'Documents', 'salary', 'dana', 'M1']) assert.ok(!body.includes(needle), `the mail holds ${needle}`);
  for (const r of rows) {
    const detail = r.detail.replace(/^\[[^\]]*\] /, '');
    if (detail.length >= 6) assert.ok(!body.includes(detail), `the mail holds the log text ${detail}`);
  }
});

test('a Mac\'s saved session is mailed the same way, with no change to the Mac client', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w, OWNER, { os: 'macOS 15.1' });
  const started = await w.tool(BOSS, 'device_connect', { device_id: pc.id });
  await w.agent(started.session_id, pc.key, { type: 'hello', machine: 'Mac', user: 'dana', control: 'full', caps: ['screen', 'lanes'], version: '1.1.0', agent: 'macos-app-1', os: 'macOS 15.1' });
  assert.equal(w.stateOf(started.session_id), 'attached');
  await w.tool(BOSS, 'session_end', { session_id: started.session_id });
  assert.equal(m.sent.length, 1);
  assert.match(m.sent[0].text, /in the menu bar on a Mac/);
});

test('the mail says that pictures were kept, and for how long, only when at least one was', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const IMAGE = '/9j/4AAQ';
  const run = async (days, { shoot = true } = {}) => {
    await setRules(w, { keep_pictures_days: days });
    const pc = await anyTimePc(w);
    const { sid, welcome } = await w.attach(pc, BOSS, { caps: ['screen', 'lanes', 'redact'] });
    if (shoot) {
      const taking = w.tool(BOSS, 'screenshot', { session_id: sid });
      await until(() => w.sessionFor(sid).session.httpCommands.screen !== null);
      const generation = welcome.body.generation;
      const frame = (await w.agent(sid, pc.key, { type: 'poll', generation, busy_lanes: [] })).body;
      await w.agent(sid, pc.key, { type: 'result', generation, id: frame.id, ok: true, image_b64: IMAGE, mime: 'image/jpeg', width: 1280, height: 800 });
      await taking;
    }
    await w.tool(BOSS, 'session_end', { session_id: sid });
    return m.sent.at(-1);
  };
  const kept = await run(30);
  assert.match(kept.text, /\n\nPictures of the screen were kept during this connection\. They are deleted within 30 days\.\n\n/);
  assert.match(kept.html, /<p>Pictures of the screen were kept during this connection\. They are deleted within 30 days\.<\/p>/);
  assert.ok(!JSON.stringify(kept).includes(IMAGE));
  assert.match((await run(1)).text, /deleted within 1 day\./);
  // On, and none was taken; and off.
  for (const mail of [await run(30, { shoot: false }), await run(0)]) assert.ok(!/[Pp]ictures/.test(mail.text + mail.html));
  assert.equal(m.sent.length, 4);
});

test('a PC whose name holds a Unicode line break is mailed like any other, with the name on one line', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  for (const mark of ['\u2028', '\u2029', '\u0085']) {
    const pc = await anyTimePc(w, OWNER, { name: `Reception${mark}PC` });
    const sid = await session(w, pc);
    assert.deepEqual(ownerRows(w, sid).map((r) => r.detail), ['sent']);
    assert.equal(m.sent.at(-1).subject, 'Default connected to Reception PC without asking');
  }
  assert.equal(m.sent.length, 3);
});

test('a session the PC never attached to sends nothing', async (t) => {
  const m = await mailWorld(t);
  const { w } = m;
  const pc = await anyTimePc(w);
  const started = await w.tool(BOSS, 'device_connect', { device_id: pc.id });
  await w.tool(BOSS, 'session_end', { session_id: started.session_id });
  assert.equal(w.stateOf(started.session_id), 'ended');
  assert.equal(m.sent.length, 0);
  assert.deepEqual(ownerRows(w, started.session_id), []);
});

test('the started row is written and read by one helper, and a name cannot pass for its words', () => {
  const sid = 'abcdef0123456789'.repeat(4);
  const id = 'a'.repeat(20);
  for (const [name, ask] of [['Till', true], ['Till', false], ['x" 12345678 asks', false], ['a "does not ask"', true], ['', false]]) {
    const detail = startedDetail({ deviceId: id, name, sid, ask });
    assert.deepEqual(parseStartedDetail(detail), { deviceId: id, sid8: 'abcdef01', ask });
  }
  assert.equal(parseStartedDetail('something else'), null);
  assert.equal(startedDetail({ deviceId: id, name: 'Till', sid, ask: false }), `${id} "Till" abcdef01 does not ask`);
});

test('the mail text escapes names in HTML, keeps the subject to one line and falls back to UTC for an unknown zone', () => {
  const mail = ownerMail({ pcName: 'PC <b>\n1</b>', teamName: 'A & B', by: 'x@example.com', startedAt: 1_800_000_000_000, endedAt: 1_800_000_600_000, timeZone: 'Not/AZone' });
  assert.equal(mail.subject, 'A & B connected to PC <b> 1</b> without asking');
  assert.ok(mail.html.includes('PC &lt;b&gt; 1&lt;/b&gt;') && mail.html.includes('A &amp; B'));
  assert.ok(!mail.html.includes('<b>'));
  assert.match(mail.text, /Connected: 15 Jan 2027, 08:00\nEnded: 15 Jan 2027, 08:10\nTimes are in UTC\./);
});
