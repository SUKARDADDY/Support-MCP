// The downloaded Windows app: bundle integrity, the download flow, the HTTPS
// polling transport, and the app/powershell modes with their aliases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Session } from '../src/session.js';
import { createHandler } from '../src/app.js';
import { buildAppDownload, buildDeviceDownload, normalizeWindowsMode, clientMode } from '../src/template.js';
import { openD1 } from './d1-fake.js';
import { sessionSql } from './session-sql.js';
import { MAC_URL, macRelease, throwawayKey } from './release-fixture.js';

const SID = 'a'.repeat(64), KEY = 'b'.repeat(64), ORIGIN = 'https://support.example.com';
const bundle = JSON.parse(await readFile(new URL('../src/app-bundle.json', import.meta.url)));

function fixture() {
  const values = new Map(), own = sessionSql();
  const ctx = { getWebSockets: () => [], storage: {
    get: async k => Array.isArray(k) ? new Map(k.map(x => [x, values.get(x)])) : values.get(k),
    put: async o => { for (const [k, v] of Object.entries(o)) values.set(k, v); },
    setAlarm: async () => {}, deleteAlarm: async () => {},
    sql: own.sql,
  } };
  const registry = { idFromName: n => n, get: () => ({ fetch: async () => Response.json({ sessions: [] }) }) };
  const session = new Session(ctx, { REGISTRY: registry });
  const req = (path, body, key = '') => session.fetch(new Request(`https://do${path}`, { method: 'POST', headers: { 'X-Attach-Key': key }, body: JSON.stringify(body) }));
  const env = { DEV_SKIP_ACCESS: '1', DB: openD1(), REGISTRY: registry, SESSION: { idFromName: () => SID, idFromString: () => SID, get: () => ({ fetch: (r, opts) => session.fetch(typeof r === 'string' ? new Request(r, opts) : r) }) } };
  return { session, values, get logs() { return own.rows('log'); }, req, env };
}

const newHandler = () => createHandler('powershell agent', bundle);

async function createVia(f, handler, args) {
  const rpc = await handler.fetch(new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'session_create', arguments: args } }) }), f.env);
  const out = (await rpc.json()).result;
  return out.isError ? { error: out.content[0].text } : JSON.parse(out.content[0].text);
}

async function statusVia(f, handler) {
  const rpc = await handler.fetch(new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'session_status', arguments: { session_id: SID } } }) }), f.env);
  return JSON.parse((await rpc.json()).result.content[0].text);
}

test('app bundle matches its source and manifest, targets the v4 CLR and x86', async () => {
  for (const [file, key] of [['agent-app.cs', 'source_sha256'], ['agent-app.manifest', 'manifest_sha256']]) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url));
    assert.equal(createHash('sha256').update(source).digest('hex'), bundle[key], `Rebuild the app bundle after changing ${file}`);
  }
  // Built against the .NET 4.5.2 reference assemblies, so it cannot bind to a method a 4.5.2 PC lacks (String.Format with a provider and three arguments is new in 4.6).
  assert.equal(bundle.reference_framework, 'net452', 'Rebuild the app bundle with scripts/build-app.ps1 -ReferenceDir <4.5.2 reference assemblies>');
  const exe = Buffer.from(bundle.exe_b64, 'base64');
  assert.equal(exe.subarray(0, 2).toString(), 'MZ');
  assert.equal(exe.readUInt16LE(exe.readUInt32LE(0x3c) + 4), 0x14c);
  assert.ok(exe.includes(Buffer.from('v4.0.30319')));
  assert.ok(exe.includes(Buffer.from('asInvoker')));
});

test('download overlay preserves the executable and session configuration; credentials never enter the URL', () => {
  const out = Buffer.from(buildAppDownload(bundle, { sid: SID, key: KEY, origin: ORIGIN, startup_expires_at: 12345 }));
  const binary = Buffer.from(bundle.exe_b64, 'base64');
  assert.deepEqual(out.subarray(0, binary.length), binary);
  const tail = Buffer.byteLength('SUPPORTMCPCFG1') + 4;
  assert.equal(out.subarray(-(tail - 4)).toString(), 'SUPPORTMCPCFG1');
  const n = out.readUInt32LE(out.length - tail);
  assert.deepEqual(JSON.parse(out.subarray(out.length - tail - n, out.length - tail)), { sid: SID, key: KEY, origin: ORIGIN, startup_expires_at: 12345 });
  assert.throws(() => buildAppDownload(bundle, { sid: SID, key: KEY, origin: ORIGIN, startup_expires_at: NaN }));
  assert.throws(() => buildAppDownload(bundle, { sid: SID, key: KEY, origin: "https://x'evil", startup_expires_at: 1 }));
});

test('the app, its page and its download carry no vendor branding', async () => {
  const brand = ['race', 'us'].join(''); // the private deployment's name, kept out of this repository
  const source = (await readFile(new URL('../src/agent-app.cs', import.meta.url), 'latin1')).toLowerCase();
  assert.ok(!source.includes(brand));
  assert.ok(!Buffer.from(bundle.exe_b64, 'base64').toString('latin1').toLowerCase().includes(brand));
  const f = fixture(), handler = newHandler();
  const created = await createVia(f, handler, {});
  const html = await (await handler.fetch(new Request(created.download_url), f.env)).text();
  assert.ok(!html.toLowerCase().includes(brand));
  assert.match(html, /<span>Remote support<\/span>/);
});

test('windows_mode defaults to the app, and legacy and standard are aliases', async () => {
  const handler = newHandler();
  const byDefault = await createVia(fixture(), handler, { label: 'default' });
  assert.equal(byDefault.windows_mode, 'app');
  assert.match(byDefault.download_url, /^http:\/\/127\.0\.0\.1\/j\/[a-z2-7]{16}\?client=app$/);
  assert.match(byDefault.one_liner, /^Start-Process 'http:\/\/127\.0\.0\.1\/j\/[a-z2-7]{16}\?client=app'$/);
  assert.ok(!JSON.stringify(byDefault).includes(KEY));

  for (const mode of ['app', 'legacy']) {
    const f = fixture();
    const created = await createVia(f, handler, { windows_mode: mode });
    assert.equal(created.windows_mode, 'app', mode);
    assert.match(created.download_url, /\?client=app$/, mode);
    assert.equal(f.values.get('windows_mode'), 'app', mode);
    assert.equal((await statusVia(f, handler)).windows_mode, 'app', mode);
  }
  for (const mode of ['powershell', 'standard']) {
    const f = fixture();
    const created = await createVia(f, handler, { windows_mode: mode });
    assert.equal(created.windows_mode, 'powershell', mode);
    assert.ok(!('download_url' in created), mode);
    assert.match(created.one_liner, /^irm http:\/\/127\.0\.0\.1\/j\/[a-z2-7]{16} \| iex$/, mode);
    assert.equal(f.values.get('windows_mode'), 'powershell', mode);
    assert.equal((await statusVia(f, handler)).windows_mode, 'powershell', mode);
  }
  for (const mode of ['macos', 'APP', '', 'constructor', '__proto__']) {
    const f = fixture();
    const created = await createVia(f, handler, { windows_mode: mode });
    assert.match(created.error, /windows_mode must be app or powershell/, JSON.stringify(mode));
    assert.equal(f.values.get('state'), undefined, 'a rejected mode creates nothing');
  }
});

test('mode helpers map aliases to the canonical names', () => {
  assert.deepEqual(['app', 'legacy', 'powershell', 'standard'].map(normalizeWindowsMode), ['app', 'app', 'powershell', 'powershell']);
  assert.throws(() => normalizeWindowsMode('toString'));
  assert.equal(clientMode('app'), 'app');
  assert.equal(clientMode('legacy'), 'app');
  for (const v of ['powershell', 'standard', 'x', '', null, 'constructor']) assert.equal(clientMode(v), null, String(v));
});

test('page views and refreshes preserve pairing; only the download form consumes it', async () => {
  const f = fixture(), handler = newHandler();
  const created = await createVia(f, handler, { windows_mode: 'app', label: 'POS' });
  const url = created.download_url;
  assert.ok(!url.includes(KEY));
  assert.equal((await handler.fetch(new Request(url, { method: 'HEAD' }), f.env)).status, 405);
  assert.equal(f.values.get('state'), 'pending');
  for (let i = 0; i < 3; i++) {
    const page = await handler.fetch(new Request(url), f.env);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html/);
    // Chrome suppresses the POST Origin with no-referrer, which would reject
    // a real button click. Keep it on same-origin submissions only.
    assert.equal(page.headers.get('referrer-policy'), 'same-origin');
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(await page.text(), /<form method="post"[^>]+><button type="submit">Download the support app/);
    assert.equal(f.values.get('state'), 'pending');
  }
  // The legacy alias serves the same page, still without consuming the code.
  assert.equal((await handler.fetch(new Request(url.replace('client=app', 'client=legacy')), f.env)).status, 200);
  assert.equal(f.values.get('state'), 'pending');
  for (const origin of [null, 'https://other.example']) {
    const r = await handler.fetch(new Request(url, { method: 'POST', headers: origin ? { origin } : {} }), f.env);
    assert.equal(r.status, 403);
    assert.equal(f.values.get('state'), 'pending');
  }
  const post = () => new Request(url, { method: 'POST', headers: { origin: new URL(url).origin } });
  const download = await handler.fetch(post(), f.env);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.equal(download.headers.get('content-type'), 'application/octet-stream');
  assert.match(download.headers.get('content-disposition'), /attachment; filename="remote-support-aaaaaaaa.exe"/);
  const body = Buffer.from(await download.arrayBuffer());
  assert.equal(body.subarray(0, 2).toString(), 'MZ');
  assert.ok(body.includes(Buffer.from('"key":"')), 'the session key rides in the file, not the URL');
  assert.equal(f.values.get('state'), 'consumed');
  const repeated = await handler.fetch(post(), f.env);
  assert.equal(repeated.status, 409);
  assert.match(await repeated.text(), /This support link was already used/);
  const revisit = await handler.fetch(new Request(url), f.env);
  assert.equal(revisit.status, 409);
  assert.match(await revisit.text(), /remote-support-aaaaaaaa.exe/);
});

test('the legacy client alias downloads the app, and other client values are refused', async () => {
  const f = fixture(), handler = newHandler();
  const created = await createVia(f, handler, {});
  const alias = created.download_url.replace('client=app', 'client=legacy');
  const r = await handler.fetch(new Request(alias, { method: 'POST', headers: { origin: new URL(alias).origin } }), f.env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  for (const client of ['standard', 'powershell', 'macos', '']) {
    const bad = created.download_url.replace('client=app', `client=${client}`);
    assert.equal((await handler.fetch(new Request(bad), f.env)).status, 404, client);
  }
});

test('a PowerShell code cannot be used up by the app page, and an app code not by irm', async () => {
  const handler = newHandler();
  const ps = fixture();
  const psCreated = await createVia(ps, handler, { windows_mode: 'powershell' });
  const asApp = psCreated.one_liner.replace(/^irm /, '').replace(/ \| iex$/, '') + '?client=app';
  const page = await handler.fetch(new Request(asApp), ps.env);
  assert.equal(page.status, 410);
  assert.equal((await handler.fetch(new Request(asApp, { method: 'POST', headers: { origin: new URL(asApp).origin } }), ps.env)).status, 410);
  assert.equal(ps.values.get('state'), 'pending');

  const app = fixture();
  const appCreated = await createVia(app, handler, {});
  const irm = new Request(appCreated.download_url.replace('?client=app', ''), { headers: { 'user-agent': 'WindowsPowerShell/5.1.19041.4648' } });
  const r = await handler.fetch(irm, app.env);
  assert.equal(r.status, 404);
  assert.equal(app.values.get('state'), 'pending');
});

test('download page is a self-contained bilingual card with the security headers intact', async () => {
  const f = fixture(), handler = newHandler();
  const created = await createVia(f, handler, {});
  const page = await handler.fetch(new Request(created.download_url), f.env);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(html, /<title>Remote support<\/title>/);
  assert.match(html, /<form method="post" action="\/j\/[a-z2-7]{16}\?client=app">/);
  for (const text of ['Download the support app.', 'Open the downloaded file.', 'More info', 'Run anyway', 'Windows protected your PC']) assert.ok(html.includes(text), text);
  // The app's own question comes before the Windows prompt.
  assert.ok(html.includes('Give support full control of this PC?&rdquo; Click <strong>Allow</strong>, then <strong>Yes</strong> when Windows asks for permission.'));
  assert.ok(html.includes('If your antivirus removes the file, tell support.'));
  assert.ok(html.includes('אם האנטי-וירוס מוחק את הקובץ, ספרו לתמיכה.'));
  // Edge holds an uncommon exe until the customer keeps it: its own step, between Download and Open.
  const edge = html.indexOf('isn&rsquo;t commonly downloaded');
  assert.ok(html.indexOf('Download the support app.') < edge && edge < html.indexOf('Open the downloaded file.'), 'Edge step sits between Download and Open');
  for (const text of ['If Microsoft Edge says the file', 'three dots', '<strong>Keep</strong>', '<strong>Show more</strong>', '<strong>Keep anyway</strong>']) assert.ok(html.includes(text), text);
  for (const text of ['אם Microsoft Edge מציג', 'שלוש הנקודות', '<bdi dir="ltr"><strong>Keep</strong></bdi>', '<bdi dir="ltr"><strong>Show more</strong></bdi>', '<bdi dir="ltr"><strong>Keep anyway</strong></bdi>']) assert.ok(html.includes(text), text);
  // The quote marks sit inside the bdi, so they stay beside the English words in right-to-left text.
  assert.ok(html.includes('<bdi dir="ltr">&ldquo;Windows protected your PC&rdquo;</bdi>'));
  assert.ok(html.includes('<bdi dir="ltr"><strong>&ldquo;isn&rsquo;t commonly downloaded&rdquo;</strong></bdi>'));
  assert.match(html, /bdi\{white-space:nowrap\}/, 'a quoted English phrase never wraps away from its quote marks');
  assert.ok((html.match(/lang="he" dir="rtl"/g) || []).length >= 7);
  // IE11 has no :focus-visible and drops a rule it cannot parse, so plain :focus is its own rule.
  assert.match(html, /button:focus\{outline:3px solid #9DB9F5;outline-offset:3px\}/);
  assert.match(html, /button:focus:not\(:focus-visible\)\{outline:none\}/);
  assert.ok(html.indexOf('button:focus{') < html.indexOf('button:focus:not(:focus-visible)'), 'plain :focus comes first');
  assert.equal((html.match(/<form/g) || []).length, 1);
  assert.ok(!/<script|https?:\/\/|src=|<link|@import|url\(/.test(html), 'no scripts or external requests');
});

test('the app link over plain http on a real host is refused and the code stays unused', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const url = 'http://support.example.com/j/abcdefghijklmnop?client=app';
  for (const method of ['GET', 'POST']) {
    const r = await handler.fetch(new Request(url, { method, headers: { origin: 'http://support.example.com' } }), f.env);
    assert.equal(r.status, 403, method);
    assert.match(await r.text(), /must use https/);
  }
  assert.equal(f.values.get('state'), 'pending');
});

test('expired app pages explain the next step without showing a PowerShell error', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  f.values.set('code_expires_at', Date.now() - 1);
  const url = `${ORIGIN}/j/abcdefghijklmnop?client=app`;
  const page = await handler.fetch(new Request(url), f.env);
  assert.equal(page.status, 410);
  assert.match(await page.text(), /This support link has expired/);
  assert.equal(f.values.get('state'), 'ended');
  assert.equal((await handler.fetch(new Request(url, { method: 'POST', headers: { origin: ORIGIN } }), f.env)).status, 410);
  const malformed = await handler.fetch(new Request(`${ORIGIN}/j/%E0%A4%A?client=app`), f.env);
  assert.equal(malformed.status, 404);
  assert.match(await malformed.text(), /This support link has expired/);
});

test('app sessions authenticate only the HTTP transport and report mode and rights', async () => {
  const f = fixture(); await f.req('/create', { sid: SID, windows_mode: 'app' });
  const { key, startup_expires_at } = await (await f.req('/consume', { windows_mode: 'app' })).json();
  assert.ok(Number.isSafeInteger(startup_expires_at));
  assert.equal((await f.req('/agent', { type: 'hello' }, 'bad')).status, 401);
  assert.equal((await f.session.fetch(new Request('https://do/ws', { headers: { 'X-Attach-Key': key } }))).status, 401);
  const hello = await (await f.req('/agent', { type: 'hello', machine: 'POS', user: 'pos', ps: '2.0-compatible', agent: 'windows-app-1' }, key)).json();
  assert.equal(hello.type, 'welcome');
  assert.ok(hello.server_time <= hello.expires_at);
  const status = await (await f.session.fetch(new Request('https://do/status'))).json();
  assert.equal(status.windows_mode, 'app'); assert.equal(status.state, 'attached');
  assert.equal(status.attached, true); assert.equal(status.ps, '2.0-compatible'); assert.equal(status.startup_expires_at, null);
  assert.deepEqual(f.logs.map(l => l.kind), ['created', 'consumed', 'attached', 'hello']);
  const command = f.req('/command', { op: 'run', command: 'whoami', actor: 'op@example.com' });
  while (!f.session.httpCommands.cmd) await new Promise(r => setImmediate(r));
  assert.equal((await (await f.req('/command', { op: 'run', command: 'second' })).json()).error, 'agent busy; wait for the current operation');
  const frame = await (await f.req('/agent', { type: 'poll', generation: hello.generation }, key)).json();
  assert.equal(frame.type, 'run');
  const result = { type: 'result', id: frame.id, generation: hello.generation, ok: true, stdout_b64: btoa('pos'), stderr_b64: '', exit_code: 0 };
  assert.equal((await (await f.req('/agent', result, key)).json()).type, 'ack');
  assert.equal((await (await f.req('/agent', result, key)).json()).type, 'ack');
  assert.equal((await (await command).json()).stdout, 'pos');
  assert.ok(f.logs.some(l => l.kind === 'run' && l.detail === '[op@example.com] whoami'));
  const next = await (await f.req('/agent', { type: 'hello' }, key)).json();
  assert.equal(next.expires_at, hello.expires_at);
  assert.equal((await f.req('/agent', { type: 'end', generation: hello.generation }, key)).status, 409);
  await f.req('/agent', { type: 'end', generation: next.generation }, key);
  assert.equal((await f.req('/agent', { type: 'hello' }, key)).status, 410);
  assert.equal(f.values.get('ended_reason'), 'customer');
});

test('app sessions bound what the client reports and what a result may carry', async () => {
  const f = fixture(); await f.req('/create', { sid: SID, windows_mode: 'app' });
  const { key } = await (await f.req('/consume', { windows_mode: 'app' })).json();
  const hello = await (await f.req('/agent', { type: 'hello', machine: 'm'.repeat(500), user: 'u'.repeat(500), ps: 'p'.repeat(500) }, key)).json();
  assert.equal(f.values.get('machine').length, 101); assert.equal(f.values.get('user').length, 101); assert.equal(f.values.get('ps').length, 41);
  const command = f.req('/command', { op: 'get_file', path: 'C:\\x' });
  while (!f.session.httpCommands.cmd) await new Promise(r => setImmediate(r));
  const frame = await (await f.req('/agent', { type: 'poll', generation: hello.generation }, key)).json();
  const bad = await f.req('/agent', { type: 'result', id: frame.id, generation: hello.generation, ok: true, data_b64: 'AA==', size: -1, eof: true }, key);
  assert.equal(bad.status, 400);
  assert.equal((await (await f.req('/agent', { type: 'result', id: frame.id, generation: hello.generation, ok: true, data_b64: 'AA==', size: 1, eof: true }, key)).json()).type, 'ack');
  assert.equal((await (await command).json()).code, 'bad_result');
  assert.equal((await f.req('/agent', { type: 'nonsense', generation: hello.generation }, key)).status, 400);
});

test('PowerShell sessions cannot attach through the app endpoint, nor app codes through /consume', async () => {
  const f = fixture(); await f.req('/create', { sid: SID });
  assert.equal(f.values.get('windows_mode'), 'powershell');
  assert.equal((await (await f.req('/consume', { windows_mode: 'app' })).json()).ok, false);
  const { key } = await (await f.req('/consume', {})).json();
  assert.equal((await f.req('/agent', { type: 'hello' }, key)).status, 401);
  assert.equal((await fixture().req('/create', { sid: SID, windows_mode: 'standard' })).status, 400, 'aliases are resolved before the session, which only stores canonical names');
});

test('app status reports administrator, normal, and unknown rights without extending expiry', async () => {
  const f = fixture(); await f.req('/create', { sid: SID, windows_mode: 'app' });
  const { key } = await (await f.req('/consume', { windows_mode: 'app' })).json();
  let expiry;
  for (const elevated of [true, false, undefined, 'true']) {
    const hello = await (await f.req('/agent', { type: 'hello', machine: 'POS', user: 'pos', elevated }, key)).json();
    assert.equal(hello.type, 'welcome');
    expiry ??= hello.expires_at;
    assert.equal(hello.expires_at, expiry);
    const status = await (await f.session.fetch(new Request('https://do/status'))).json();
    assert.equal(status.elevated, typeof elevated === 'boolean' ? elevated : null);
  }
});

test('app expiry and operator end release waiting polls and commands permanently', async () => {
  for (const expiry of [false, true]) {
    const f = fixture(); await f.req('/create', { sid: SID, windows_mode: 'app' });
    const { key } = await (await f.req('/consume', { windows_mode: 'app' })).json();
    const { generation } = await (await f.req('/agent', { type: 'hello' }, key)).json();
    const poll = f.req('/agent', { type: 'poll', generation }, key);
    while (!f.session.httpPoll) await new Promise(r => setImmediate(r));
    if (expiry) { f.values.set('expires_at', Date.now() - 1); await f.session.alarm(); } else await f.req('/end', {});
    assert.equal((await (await poll).json()).type, 'end');
    assert.equal((await f.req('/agent', { type: 'hello' }, key)).status, 410);
  }
});

// ---- the /agent route -------------------------------------------------------
const agentRequest = (url, init = {}) => new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-attach-key': KEY, ...init.headers }, body: init.body ?? '{"type":"poll"}' });

test('/agent refuses plain http on a real host, wrong methods, browsers, key-in-URL and non-JSON', async () => {
  const handler = newHandler();
  const touched = [];
  const env = { SESSION: { idFromString: () => { touched.push('idFromString'); throw new Error('Durable Object touched'); }, idFromName: () => { throw new Error('touched'); }, get: () => { throw new Error('touched'); } } };
  const base = `https://support.example.com/agent?sid=${SID}`;
  assert.equal((await handler.fetch(agentRequest(`http://support.example.com/agent?sid=${SID}`), env)).status, 403);
  assert.equal((await handler.fetch(new Request(base), env)).status, 405);
  assert.equal((await handler.fetch(agentRequest(base, { headers: { origin: 'https://evil.example' } }), env)).status, 403);
  assert.equal((await handler.fetch(agentRequest(`${base}&key=${KEY}`), env)).status, 403);
  assert.equal((await handler.fetch(agentRequest(base, { headers: { 'content-type': 'text/plain' } }), env)).status, 415);
  assert.equal((await handler.fetch(agentRequest('https://support.example.com/agent?sid=short'), env)).status, 401);
  assert.equal((await handler.fetch(agentRequest(base, { body: 'x'.repeat(750001) }), env)).status, 413);
  assert.deepEqual(touched, []);
});

test('/agent over http on loopback reaches the session, and passes the key only as a header', async () => {
  const handler = newHandler();
  const seen = [];
  const env = { SESSION: { idFromString: (s) => s, get: () => ({ fetch: async (req) => {
    seen.push([new URL(req.url).pathname, req.headers.get('x-attach-key'), await req.text()]);
    return Response.json({ type: 'idle' });
  } }) } };
  const r = await handler.fetch(agentRequest(`http://127.0.0.1:8787/agent?sid=${SID}`), env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(seen, [['/agent', KEY, '{"type":"poll"}']]);
});

// ---- inline expiry in /agent ------------------------------------------------
// These tests never call alarm(). The request itself must notice the deadline.
const HOUR = 60 * 60 * 1000;

function clocked(t) {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  return { advance: (ms) => { now += ms; }, now: () => now };
}

// Runs `hook` inside the next SHA-256 the session computes, which is where
// /agent yields to other requests between its first and second deadline check.
function duringHash(t, hook) {
  const subtle = globalThis.crypto.subtle, original = subtle.digest.bind(subtle);
  let armed = true;
  t.mock.method(subtle, 'digest', async (...args) => {
    if (armed) { armed = false; await hook(); }
    return original(...args);
  });
}

async function attached(f) {
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const { key } = await (await f.req('/consume', { windows_mode: 'app' })).json();
  return key;
}

test('/agent refuses a hello after the two-hour first-connect limit and ends the session', async (t) => {
  const clock = clocked(t);
  const f = fixture(), key = await attached(f);
  clock.advance(2 * HOUR);
  const r = await f.req('/agent', { type: 'hello', machine: 'late' }, key);
  assert.equal(r.status, 410);
  assert.equal(f.values.get('state'), 'ended');
  assert.equal(f.values.get('ended_reason'), 'consume TTL');
  assert.equal(f.values.get('machine'), null);
  assert.ok(!f.logs.some((l) => l.kind === 'attached'));
});

test('/agent refuses every call after the 24-hour expiry and ends the session', async (t) => {
  for (const message of [{ type: 'hello' }, { type: 'poll' }, { type: 'result', id: 'x' }, { type: 'end' }]) {
    const clock = clocked(t);
    const f = fixture(), key = await attached(f);
    const { generation } = await (await f.req('/agent', { type: 'hello' }, key)).json();
    clock.advance(24 * HOUR);
    const r = await f.req('/agent', { generation, ...message }, key);
    assert.equal(r.status, 410, message.type);
    assert.equal(f.values.get('state'), 'ended', message.type);
    assert.equal(f.values.get('ended_reason'), 'expired', message.type);
    t.mock.restoreAll();
  }
});

test('/agent answers an expired session before it looks at the key', async (t) => {
  const clock = clocked(t);
  const f = fixture(), key = await attached(f);
  await f.req('/agent', { type: 'hello' }, key);
  clock.advance(24 * HOUR);
  // Same order as /ws: an ended session is 410 for everyone, a live one is 401 for a wrong key.
  assert.equal((await f.req('/agent', { type: 'poll' }, 'wrong')).status, 410);
  assert.equal(f.values.get('state'), 'ended');
});

test('/agent refuses a hello whose session expires while the relay is hashing the key', async (t) => {
  const clock = clocked(t);
  const f = fixture(), key = await attached(f);
  duringHash(t, () => clock.advance(2 * HOUR));
  const r = await f.req('/agent', { type: 'hello', machine: 'racing' }, key);
  assert.equal(r.status, 410);
  assert.equal(f.values.get('state'), 'ended');
  assert.equal(f.values.get('ended_reason'), 'consume TTL');
  assert.ok(!f.logs.some((l) => l.kind === 'attached'));
});

test('/agent refuses a hello that races an operator end', async (t) => {
  const f = fixture(), key = await attached(f);
  duringHash(t, async () => { await f.req('/end', {}); });
  const r = await f.req('/agent', { type: 'hello', machine: 'racing' }, key);
  assert.equal(r.status, 410);
  assert.equal(f.values.get('state'), 'ended');
  assert.equal(f.values.get('ended_reason'), 'ended_by_operator');
  assert.ok(!f.logs.some((l) => l.kind === 'attached'));
  assert.equal((await f.req('/agent', { type: 'hello' }, key)).status, 410);
});

// ---- same-origin POST without an Origin header -------------------------------
test('the download POST accepts a matching Origin, or no Origin with a Referer from our own /j page', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const url = `${ORIGIN}/j/abcdefghijklmnop?client=app`;
  const post = (headers) => handler.fetch(new Request(url, { method: 'POST', headers }), f.env);
  const refused = [
    ['Origin present but foreign, even with a good Referer', { origin: 'https://other.example', referer: url }],
    ['Origin "null", even with a good Referer', { origin: 'null', referer: url }],
    ['no Origin and a foreign Referer', { referer: 'https://other.example/j/abcdefghijklmnop' }],
    ['no Origin and a Referer on a lookalike host', { referer: 'https://support.example.com.evil.example/j/abcdefghijklmnop' }],
    ['no Origin and a Referer outside /j/', { referer: `${ORIGIN}/healthz` }],
    ['neither Origin nor Referer', {}],
  ];
  for (const [name, headers] of refused) {
    assert.equal((await post(headers)).status, 403, name);
    assert.equal(f.values.get('state'), 'pending', name);
  }
  const ok = await post({ referer: url });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'application/octet-stream');
  assert.equal(f.values.get('state'), 'consumed');
  // Single use still holds on this path.
  assert.equal((await post({ referer: url })).status, 409);

  const g = fixture();
  await g.req('/create', { sid: SID, windows_mode: 'app' });
  const exact = await handler.fetch(new Request(url, { method: 'POST', headers: { origin: ORIGIN } }), g.env);
  assert.equal(exact.status, 200);
});

// ---- relative startup budget --------------------------------------------------
test('the download carries a relative startup budget next to the absolute deadline', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const url = `${ORIGIN}/j/abcdefghijklmnop?client=app`;
  const body = Buffer.from(await (await handler.fetch(new Request(url, { method: 'POST', headers: { origin: ORIGIN } }), f.env)).arrayBuffer());
  const tail = Buffer.byteLength('SUPPORTMCPCFG1') + 4;
  const n = body.readUInt32LE(body.length - tail);
  const config = JSON.parse(body.subarray(body.length - tail - n, body.length - tail));
  assert.ok(Number.isSafeInteger(config.startup_ms) && config.startup_ms > 2 * HOUR - 60000 && config.startup_ms <= 2 * HOUR, String(config.startup_ms));
  assert.ok(Math.abs(config.startup_expires_at - (Date.now() + config.startup_ms)) < 5000);
});

test('startup_ms is optional but validated when present', () => {
  const base = { sid: SID, key: KEY, origin: ORIGIN, startup_expires_at: 12345 };
  const config = (out) => { const b = Buffer.from(out); const tail = Buffer.byteLength('SUPPORTMCPCFG1') + 4; const n = b.readUInt32LE(b.length - tail); return JSON.parse(b.subarray(b.length - tail - n, b.length - tail)); };
  assert.ok(!('startup_ms' in config(buildAppDownload(bundle, base))));
  assert.equal(config(buildAppDownload(bundle, { ...base, startup_ms: 7200000 })).startup_ms, 7200000);
  for (const bad of [0, -1, 7200001, 1.5, NaN, '60000', null]) assert.throws(() => buildAppDownload(bundle, { ...base, startup_ms: bad }), /bad startup budget/, String(bad));
});

// ---- busy polling -------------------------------------------------------------
test('a busy poll is a sign of life: answered at once, never re-sent the frame, never parked', async () => {
  const f = fixture(); const key = await attached(f);
  const hello = await (await f.req('/agent', { type: 'hello' }, key)).json();
  const command = f.req('/command', { op: 'run', command: 'whoami' });
  while (!f.session.httpCommands.cmd) await new Promise((r) => setImmediate(r));
  const busy = await (await f.req('/agent', { type: 'poll', generation: hello.generation, busy: true }, key)).json();
  assert.deepEqual(busy, { type: 'idle' });
  assert.equal(f.session.httpPoll, null, 'a busy poll is not parked');
  const seenBefore = f.values.get('http_seen_at');
  assert.ok(seenBefore > 0, 'a busy poll still counts as a sign of life');
  const frame = await (await f.req('/agent', { type: 'poll', generation: hello.generation }, key)).json();
  assert.equal(frame.type, 'run');
  assert.equal((await (await f.req('/agent', { type: 'poll', generation: hello.generation, busy: true }, key)).json()).type, 'idle');
  const result = { type: 'result', id: frame.id, generation: hello.generation, ok: true, stdout_b64: '', stderr_b64: '', exit_code: 0 };
  await f.req('/agent', result, key);
  assert.equal((await command).status, 200);
  // After the result, an idle (not busy) poll long-polls as usual.
  const poll = f.req('/agent', { type: 'poll', generation: hello.generation }, key);
  while (!f.session.httpPoll) await new Promise((r) => setImmediate(r));
  await f.req('/end', {});
  assert.equal((await (await poll).json()).type, 'end');
});

// ---- /agent body size ---------------------------------------------------------
test('/agent refuses a declared oversize body before reading any of it', async () => {
  const handler = newHandler();
  let pulled = false;
  const env = { SESSION: { idFromString: () => { throw new Error('Durable Object touched'); }, get: () => { throw new Error('touched'); } } };
  const body = new ReadableStream({ pull(controller) { pulled = true; controller.enqueue(new TextEncoder().encode('{}')); controller.close(); } }, { highWaterMark: 0 });
  const r = await handler.fetch(new Request(`https://support.example.com/agent?sid=${SID}`, {
    method: 'POST', duplex: 'half', body,
    headers: { 'content-type': 'application/json', 'x-attach-key': KEY, 'content-length': '750001' },
  }), env);
  assert.equal(r.status, 413);
  assert.equal(pulled, false, 'the body stream was never read');
  // A body with no Content-Length is still checked after it is read.
  const unsized = await handler.fetch(agentRequest(`https://support.example.com/agent?sid=${SID}`, { body: 'x'.repeat(750001) }), env);
  assert.equal(unsized.status, 413);
});

// ---- /install: the saved PC's setup download ------------------------------------
const INSTALL = `${ORIGIN}/install`;
const footerOf = (buf) => {
  const tail = Buffer.byteLength('SUPPORTMCPCFG1') + 4;
  const n = buf.readUInt32LE(buf.length - tail);
  return { config: JSON.parse(buf.subarray(buf.length - tail - n, buf.length - tail)), exe: buf.subarray(0, buf.length - tail - n) };
};

test('/install shows a self-contained bilingual setup page that downloads nothing and posts the same query back', async () => {
  const handler = newHandler();
  const page = await handler.fetch(new Request(`${INSTALL}?code=abcdefgh23`), {});
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  assert.match(html, /<title>Remote support<\/title>/);
  assert.match(html, /<span>Remote support<\/span>/);
  assert.match(html, /<h1>Set up Support on this PC<\/h1>/);
  // The code is normalised to the form the technician sees, ABCDE-FGH23.
  assert.match(html, /<form method="post" action="\/install\?code=ABCDE-FGH23"><button type="submit">Download Support/);
  // Windows asks for permission, except for the install that needs no administrator. In both languages.
  assert.match(html, /Windows asks once for permission, except when you choose &ldquo;only for me&rdquo;/);
  assert.match(html, /If you choose <strong>Limited support, only for me<\/strong>, Windows does not ask/);
  assert.match(html, /אם בוחרים <bdi dir="ltr"><strong>Limited support, only for me<\/strong><\/bdi>, Windows לא מבקש אישור/);
  assert.match(html, /אלא אם בוחרים <bdi dir="ltr">&ldquo;only for me&rdquo;<\/bdi>/);
  assert.equal((html.match(/<form/g) || []).length, 1);
  assert.ok(html.includes('This link carries a setup code that works once, for 10 minutes.'));
  assert.ok(html.includes('Support stays on this PC until you uninstall it from Windows Settings (Control Panel on Windows 7 and 8.1).'));
  assert.ok((html.match(/lang="he" dir="rtl"/g) || []).length >= 7);
  assert.ok(!/<script|https?:\/\/|src=|<link|@import|url\(/.test(html), 'no scripts or external requests');
  // A team's link for an owner-started install, and a plain link, carry no code note.
  const team = await (await handler.fetch(new Request(`${INSTALL}?workspace=acme-1`), {})).text();
  assert.match(team, /action="\/install\?workspace=acme-1"/);
  assert.ok(!team.includes('setup code'));
  const plain = await handler.fetch(new Request(INSTALL), {});
  assert.equal(plain.status, 200);
  assert.match(await plain.text(), /action="\/install">/);
  // The page never checks the code: an unknown one shows the same page, and nothing is read or used up.
  assert.equal((await handler.fetch(new Request(`${INSTALL}?code=ZZZZZ-ZZZZZ`), {})).status, 200);
});

test('/install refuses both values, bad values, other or repeated parameters, plain http and other methods', async () => {
  const handler = newHandler();
  for (const q of ['?code=ABCDE-FGH23&workspace=acme', '?code=ABCDE-FGH2', '?code=ABCDE-FGH234', '?code=ABCDE-FGH0I', '?code=ABC-DEFGH23', '?code=', '?code=ABCDE-FGH23&code=ABCDE-FGH23',
    '?workspace=Acme', '?workspace=', `?workspace=${'a'.repeat(41)}`, '?workspace=a/b', '?client=app', '?sid=x', '?code=ABCDE-FGH23&x=1']) {
    for (const method of ['GET', 'POST']) {
      const r = await handler.fetch(new Request(`${INSTALL}${q}`, { method, headers: { origin: ORIGIN } }), {});
      assert.equal(r.status, 400, `${method} ${q}`);
      assert.match(await r.text(), /not valid/);
    }
  }
  for (const method of ['GET', 'POST']) {
    const r = await handler.fetch(new Request('http://support.example.com/install?code=ABCDE-FGH23', { method, headers: { origin: 'http://support.example.com' } }), {});
    assert.equal(r.status, 403, method);
    assert.match(await r.text(), /must use https/);
  }
  for (const method of ['HEAD', 'PUT', 'DELETE']) {
    const r = await handler.fetch(new Request(INSTALL, { method }), {});
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get('allow'), 'GET, POST');
  }
  // Without the app bundle there is nothing to download.
  assert.equal((await createHandler('powershell agent').fetch(new Request(INSTALL), {})).status, 404);
  // Only /install itself: a path below it is not a route.
  assert.equal((await handler.fetch(new Request(`${INSTALL}/x`), {})).status, 404);
});

test('/install downloads only from its own page: a matching Origin, or no Origin with a Referer from /install', async () => {
  const handler = newHandler();
  const url = `${INSTALL}?code=ABCDE-FGH23`;
  const post = (headers) => handler.fetch(new Request(url, { method: 'POST', headers }), {});
  const refused = [
    ['Origin present but foreign, even with a good Referer', { origin: 'https://other.example', referer: url }],
    ['Origin "null", even with a good Referer', { origin: 'null', referer: url }],
    ['no Origin and a foreign Referer', { referer: 'https://other.example/install?code=ABCDE-FGH23' }],
    ['no Origin and a Referer on a lookalike host', { referer: 'https://support.example.com.evil.example/install' }],
    ['no Origin and a Referer outside /install', { referer: `${ORIGIN}/healthz` }],
    ['neither Origin nor Referer', {}],
  ];
  for (const [name, headers] of refused) {
    const r = await post(headers);
    assert.equal(r.status, 403, name);
    assert.notEqual(r.headers.get('content-type'), 'application/octet-stream', name);
  }
  for (const headers of [{ origin: ORIGIN }, { referer: url }]) {
    const r = await post(headers);
    assert.equal(r.status, 200, JSON.stringify(headers));
    assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  }
});

test('the /install download is the same app with a device footer: origin and at most one of code and workspace, no session and no key', async () => {
  const handler = newHandler();
  const binary = Buffer.from(bundle.exe_b64, 'base64');
  const cases = [
    ['?code=abcde-fgh23', { kind: 'device', origin: ORIGIN, code: 'ABCDE-FGH23' }],
    ['?workspace=acme-1', { kind: 'device', origin: ORIGIN, workspace: 'acme-1' }],
    ['', { kind: 'device', origin: ORIGIN }],
  ];
  for (const [q, want] of cases) {
    const r = await handler.fetch(new Request(`${INSTALL}${q}`, { method: 'POST', headers: { origin: ORIGIN } }), {});
    assert.equal(r.status, 200, q);
    assert.equal(r.headers.get('content-disposition'), 'attachment; filename="support-setup.exe"');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const body = Buffer.from(await r.arrayBuffer());
    const { config, exe } = footerOf(body);
    assert.deepEqual(exe, binary, q);
    assert.deepEqual(config, want, q);
    assert.equal(Object.keys(config)[0], 'kind', 'the kind comes first');
  }
  // Loopback dev keeps http, like /j/.
  const local = await handler.fetch(new Request('http://127.0.0.1:8787/install?workspace=acme', { method: 'POST', headers: { origin: 'http://127.0.0.1:8787' } }), {});
  assert.deepEqual(footerOf(Buffer.from(await local.arrayBuffer())).config, { kind: 'device', origin: 'http://127.0.0.1:8787', workspace: 'acme' });
  assert.throws(() => buildDeviceDownload(bundle, { origin: ORIGIN, code: 'ABCDE-FGH23', workspace: 'acme' }));
  assert.throws(() => buildDeviceDownload(bundle, { origin: ORIGIN, code: 'abcde-fgh23' }));
  assert.throws(() => buildDeviceDownload(bundle, { origin: "https://x'evil" }));
});

test('/install shows an "On a Mac" section only when a Mac release is set, and the Windows page and download stay as they were', async () => {
  const handler = newHandler();
  const mac = macRelease(throwawayKey()).env;
  const page = async (env, query = '') => handler.fetch(new Request(`${INSTALL}${query}`), env);
  const bare = await (await page({})).text();
  assert.ok(!bare.includes('On a Mac') && !bare.includes('github.com'), 'no Mac release, no Mac section');
  // Missing, half-set or malformed Mac settings are no release.
  for (const env of [{ MAC_RELEASE_NOTE: mac.MAC_RELEASE_NOTE }, { MAC_RELEASE_SIGNATURE: mac.MAC_RELEASE_SIGNATURE }, { ...mac, MAC_RELEASE_NOTE: 'bm90IGEgbm90ZQ==' }, { ...mac, MAC_RELEASE_SIGNATURE: 'abc' }]) {
    assert.equal(await (await page(env)).text(), bare, JSON.stringify(Object.keys(env)));
  }
  const res = await page(mac, '?code=abcdefgh23');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  assert.ok(html.includes('On a Mac'));
  assert.ok(html.includes('ב-Mac'), 'in Hebrew too');
  assert.ok(html.includes(`<a href="${MAC_URL}"`));
  assert.match(html, /Download Support for Mac<\/a>/);
  assert.equal((html.match(/<a /g) || []).length, 1, 'one link');
  assert.equal((html.match(/<form/g) || []).length, 1, 'the Windows form is still the only form');
  assert.match(html, /<form method="post" action="\/install\?code=ABCDE-FGH23"><button type="submit">Download Support/);
  assert.ok(!/<script|src=|<link|@import|url\(/.test(html), 'no scripts or external requests');
  // Everything of the Windows page is still there, in the same order, ahead of the Mac section.
  const head = html.slice(0, html.indexOf('<h2'));
  assert.ok(head.includes('Download Support on the computer your support team looks after.'));
  assert.ok(html.indexOf('If your antivirus removes the file') < html.indexOf('On a Mac'));
  // The Windows POST serves the same bytes with and without the Mac settings.
  const post = async (env) => Buffer.from(await (await handler.fetch(new Request(`${INSTALL}?workspace=acme-1`, { method: 'POST', headers: { origin: ORIGIN } }), env)).arrayBuffer());
  assert.deepEqual(await post(mac), await post({}));
  // The link of the Mac note is escaped into the page, and a note whose link is not GitHub's is no release.
  const odd = await (await page(macRelease(throwawayKey(), { url: 'https://github.com/a/b/x&y"z<.pkg' }).env)).text();
  assert.ok(odd.includes('href="https://github.com/a/b/x&amp;y&quot;z&lt;.pkg"'));
  const key = throwawayKey();
  const foreign = macRelease(key).note.replace('https://github.com/', 'https://example.com/');
  assert.equal(await (await page({ MAC_RELEASE_NOTE: Buffer.from(foreign).toString('base64'), MAC_RELEASE_SIGNATURE: macRelease(key).signature })).text(), bare);
});

test('/install with a Mac release and no Windows app still shows the page, with only the Mac section; with neither it is 404', async () => {
  const noWindows = createHandler('powershell agent', null);
  const mac = macRelease(throwawayKey()).env;
  const page = await noWindows.fetch(new Request(`${INSTALL}?workspace=acme-1`), mac);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.ok(html.includes('On a Mac') && html.includes(`<a href="${MAC_URL}"`));
  assert.ok(!html.includes('<form') && !html.includes('Windows'), 'nothing to download for Windows');
  assert.equal((await noWindows.fetch(new Request(`${INSTALL}?workspace=acme-1`), {})).status, 404, 'no Windows app and no Mac release');
  // There is no Windows exe to POST for.
  assert.equal((await noWindows.fetch(new Request(`${INSTALL}?workspace=acme-1`, { method: 'POST', headers: { origin: ORIGIN } }), mac)).status, 404);
  // The checks that come first still do.
  assert.equal((await noWindows.fetch(new Request(`${INSTALL}?code=bad`), mac)).status, 400);
  assert.equal((await noWindows.fetch(new Request('http://support.example.com/install'), mac)).status, 403);
});

test('the setup page and its download carry no vendor branding', async () => {
  const brand = ['race', 'us'].join('');
  const handler = newHandler();
  const html = await (await handler.fetch(new Request(`${INSTALL}?code=ABCDE-FGH23`), {})).text();
  assert.ok(!html.toLowerCase().includes(brand));
  const body = Buffer.from(await (await handler.fetch(new Request(`${INSTALL}?code=ABCDE-FGH23`, { method: 'POST', headers: { origin: ORIGIN } }), {})).arrayBuffer());
  assert.ok(!body.toString('latin1').toLowerCase().includes(brand));
});

// ---- one-off links for Macs: POST /j/<code>/redeem ------------------------------------------------------------------
const CODE16 = 'abcdefghijklmnop';
const REDEEM = `${ORIGIN}/j/${CODE16}/redeem`;
const MAC_HEADERS = { 'content-type': 'application/json', 'x-support-client': 'macos-app-1' };
const macPost = (handler, f, { url = REDEEM, headers = MAC_HEADERS, body = '{}', method = 'POST' } = {}) =>
  handler.fetch(new Request(url, { method, headers, ...(method === 'POST' ? { body } : {}) }), f.env);
const macHello = (extra = {}) => ({ type: 'hello', machine: 'Neo', user: 'ariel', ps: '', agent: 'macos-app-1', os: 'macOS 26.1 (25B78)', caps: ['screen', 'uia', 'lanes'], control: 'normal', ...extra });

test('redeem gives the session and its key once, as JSON that is never stored, and a repeat is not-pending', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const r = await macPost(handler, f);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-type'), /application\/json/);
  const out = await r.json();
  assert.deepEqual(Object.keys(out).sort(), ['key', 'ok', 'origin', 'sid', 'startup_expires_at', 'startup_ms']);
  assert.equal(out.ok, true);
  assert.equal(out.sid, SID);
  assert.match(out.key, /^[0-9a-f]{64}$/);
  assert.equal(out.origin, ORIGIN);
  assert.ok(Number.isSafeInteger(out.startup_ms) && out.startup_ms > 2 * HOUR - 60000 && out.startup_ms <= 2 * HOUR);
  assert.ok(Math.abs(out.startup_expires_at - (Date.now() + out.startup_ms)) < 5000);
  assert.equal(f.values.get('state'), 'consumed');
  assert.equal(f.values.get('key_hash').length, 64);
  assert.notEqual(f.values.get('key_hash'), out.key);
  // The key opens the session as it does for the exe.
  assert.equal((await f.req('/agent', macHello(), out.key)).status, 200);
  const again = await macPost(handler, f);
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { ok: false, reason: 'not-pending' });
});

test('redeem refuses what a web page could send, and what is not the Mac app, before the code is used', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const refused = [
    ['a form body type', 415, { headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-support-client': 'macos-app-1' } }],
    ['text/plain', 415, { headers: { 'content-type': 'text/plain', 'x-support-client': 'macos-app-1' } }],
    ['no content type', 415, { headers: { 'x-support-client': 'macos-app-1' } }],
    ['no client header', 403, { headers: { 'content-type': 'application/json' } }],
    ['another client header', 403, { headers: { ...MAC_HEADERS, 'x-support-client': 'windows-app-1' } }],
    ['the same origin', 403, { headers: { ...MAC_HEADERS, origin: ORIGIN } }],
    ['a foreign origin', 403, { headers: { ...MAC_HEADERS, origin: 'https://other.example' } }],
    ['origin null', 403, { headers: { ...MAC_HEADERS, origin: 'null' } }],
    ['a body that is not JSON', 400, { body: 'nope' }],
    ['a JSON array', 400, { body: '[]' }],
    ['a JSON string', 400, { body: '"x"' }],
    ['GET', 405, { method: 'GET' }],
    ['PUT', 405, { method: 'PUT' }],
  ];
  for (const [name, status, opts] of refused) {
    const r = await macPost(handler, f, opts);
    assert.equal(r.status, status, name);
    assert.equal(r.headers.get('cache-control'), 'no-store', name);
    assert.equal((await r.json()).ok, false, name);
    assert.equal(f.values.get('state'), 'pending', `${name} leaves the code unused`);
  }
  // A code that is not 16 characters of a-z2-7, or percent-encoded, never reaches the Session.
  for (const bad of ['short', 'ABCDEFGHIJKLMNOP', 'abcdefghijklmno1', '%61bcdefghijklmnop']) {
    const r = await macPost(handler, f, { url: `${ORIGIN}/j/${bad}/redeem` });
    assert.equal(r.status, 404, bad);
    assert.equal(f.values.get('state'), 'pending');
  }
  // Plain http on a real host is refused, loopback is not.
  const http = await macPost(handler, f, { url: `http://support.example.com/j/${CODE16}/redeem` });
  assert.equal(http.status, 403);
  assert.equal(f.values.get('state'), 'pending');
  assert.equal((await macPost(handler, f, { url: `http://127.0.0.1:8787/j/${CODE16}/redeem` })).status, 200);
});

test('redeem refuses a code made for powershell, and a used or expired one, with the Session\'s reasons', async () => {
  const handler = newHandler();
  const ps = fixture();
  await ps.req('/create', { sid: SID, windows_mode: 'powershell' });
  const wrong = await macPost(handler, ps);
  assert.equal(wrong.status, 409);
  assert.deepEqual(await wrong.json(), { ok: false, reason: 'wrong-client' });
  assert.equal(ps.values.get('state'), 'pending');
  const old = fixture();
  await old.req('/create', { sid: SID, windows_mode: 'app' });
  old.values.set('code_expires_at', Date.now() - 1);
  const expired = await macPost(handler, old);
  assert.equal(expired.status, 410);
  assert.deepEqual(await expired.json(), { ok: false, reason: 'expired' });
  // A session that does not exist (never created) is not pending either.
  const none = fixture();
  assert.equal((await macPost(handler, none)).status, 409);
});

test('redeem uses the code up for the Windows button too: one code, one client, whichever comes first', async () => {
  const handler = newHandler();
  const a = fixture();
  await a.req('/create', { sid: SID, windows_mode: 'app' });
  assert.equal((await macPost(handler, a)).status, 200);
  const page = await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`, { method: 'POST', headers: { origin: ORIGIN } }), a.env);
  assert.equal(page.status, 409, 'a code used by redeem cannot also download the exe');
  assert.match(await page.text(), /already used/);

  const b = fixture();
  await b.req('/create', { sid: SID, windows_mode: 'app' });
  const exe = await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`, { method: 'POST', headers: { origin: ORIGIN } }), b.env);
  assert.equal(exe.status, 200);
  assert.equal(exe.headers.get('content-type'), 'application/octet-stream');
  const second = await macPost(handler, b);
  assert.equal(second.status, 409, 'a code used by the button cannot also be redeemed');
  assert.equal((await second.json()).reason, 'not-pending');
});

test('redeem with preview shows the label and uses nothing up', async () => {
  const f = fixture(), handler = newHandler();
  await f.req('/create', { sid: SID, windows_mode: 'app', label: 'Mrs Cohen laptop' });
  for (let i = 0; i < 3; i++) {
    const r = await macPost(handler, f, { body: '{"preview":true}' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, label: 'Mrs Cohen laptop', origin: ORIGIN });
    assert.equal(f.values.get('state'), 'pending');
  }
  // Same guards as the redeem itself.
  assert.equal((await macPost(handler, f, { body: '{"preview":true}', headers: { ...MAC_HEADERS, origin: ORIGIN } })).status, 403);
  const used = await macPost(handler, f);
  assert.equal(used.status, 200);
  const after = await macPost(handler, f, { body: '{"preview":true}' });
  assert.equal(after.status, 409);
  const ps = fixture();
  await ps.req('/create', { sid: SID, windows_mode: 'powershell', label: 'x' });
  assert.equal((await macPost(handler, ps, { body: '{"preview":true}' })).status, 409);
});

test('a Mac link session can decline, before and after its hello, and a Windows link session cannot', async () => {
  const handler = newHandler();
  // Redeemed, then declined before any hello.
  const a = fixture();
  await a.req('/create', { sid: SID, windows_mode: 'app' });
  const { key } = await (await macPost(handler, a)).json();
  assert.equal((await a.req('/agent', { type: 'decline', reason: 'nobody' }, key)).status, 400, 'only declined');
  assert.equal(a.values.get('state'), 'consumed');
  const done = await a.req('/agent', { type: 'decline', reason: 'declined' }, key);
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { type: 'end' });
  assert.equal(a.values.get('state'), 'ended');
  assert.equal(a.values.get('ended_reason'), 'declined');
  assert.ok(a.logs.some((l) => l.kind === 'declined'));
  assert.equal((await a.req('/agent', macHello(), key)).status, 410);

  // Attached with a macos- hello, then declined.
  const b = fixture();
  await b.req('/create', { sid: SID, windows_mode: 'app' });
  const consumed = await (await b.req('/consume', { windows_mode: 'app' })).json();
  assert.equal((await b.req('/agent', { type: 'decline', reason: 'declined' }, consumed.key)).status, 400, 'the button path has no Mac signal before the hello');
  assert.equal((await b.req('/agent', macHello(), consumed.key)).status, 200);
  assert.equal((await b.req('/agent', { type: 'decline', reason: 'declined' }, consumed.key)).status, 200);
  assert.equal(b.values.get('ended_reason'), 'declined');

  // A Windows link session: refused in consumed and in attached, and the session carries on.
  const w = fixture();
  await w.req('/create', { sid: SID, windows_mode: 'app' });
  const win = await (await w.req('/consume', { windows_mode: 'app' })).json();
  assert.equal((await w.req('/agent', { type: 'decline', reason: 'declined' }, win.key)).status, 400);
  assert.equal((await w.req('/agent', { type: 'hello', machine: 'POS', user: 'pos', ps: '5.1', agent: 'windows-app-1' }, win.key)).status, 200);
  for (const reason of ['declined', 'nobody', 'busy']) assert.equal((await w.req('/agent', { type: 'decline', reason }, win.key)).status, 400, reason);
  assert.equal(w.values.get('state'), 'attached');
  assert.equal(w.values.get('ended_reason'), undefined);
});

test('a hello must agree with itself: macos- goes with a macOS os, and nothing else does', async () => {
  const f = fixture();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const { key } = await (await f.req('/consume', { windows_mode: 'app' })).json();
  const bad = [
    ['macos- with no os', macHello({ os: undefined })],
    ['macos- with a Windows os', macHello({ os: 'Windows 11 Pro' })],
    ['macos- with a lookalike', macHello({ os: 'macOS' })],
    ['macos- with a number as os', macHello({ os: 12 })],
    ['a Windows agent that says macOS', { type: 'hello', agent: 'windows-app-1', os: 'macOS 26.1 (25B78)' }],
    ['no agent that says macOS', { type: 'hello', os: 'macOS 14.0 (23A344)' }],
  ];
  for (const [name, hello] of bad) {
    const r = await f.req('/agent', hello, key);
    assert.equal(r.status, 400, name);
    assert.equal(f.values.get('state'), 'consumed', `${name} attaches nothing`);
  }
  assert.equal((await f.req('/agent', { type: 'hello', agent: 'windows-app-1', os: 'Windows 11 Pro' }, key)).status, 200);
  const g = fixture();
  await g.req('/create', { sid: SID, windows_mode: 'app' });
  const mac = await (await g.req('/consume', { windows_mode: 'app' })).json();
  assert.equal((await g.req('/agent', macHello(), mac.key)).status, 200);
  assert.equal(g.values.get('agent'), 'macos-app-1');
});

test('the one-off page has an On a Mac section in both languages, and the Windows part is unchanged', async () => {
  const handler = newHandler();
  const f = fixture();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const url = `${ORIGIN}/j/${CODE16}?client=app`;
  const without = await (await handler.fetch(new Request(url), f.env)).text();
  assert.ok(!without.includes('.zip'), 'no Mac release, no download link');
  assert.ok(without.includes(`href="supportmcp://join?code=${CODE16}"`));
  const key = throwawayKey();
  const env = { ...f.env, ...macRelease(key).env };
  const page = await handler.fetch(new Request(url), env);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(`href="${MAC_URL.replace(/\.pkg$/, '.zip')}"`), 'the .zip link');
  assert.ok(!html.includes(MAC_URL), 'never the .pkg');
  assert.ok(html.includes('On a Mac') && html.includes('ב-Mac'));
  assert.ok(html.includes('Needs an Apple silicon Mac with macOS 14 or later.'));
  assert.ok(html.includes('נדרש Mac עם שבב Apple ו-macOS 14 ומעלה.'));
  assert.ok(html.includes('abcd efgh ijkl mnop'), 'the code in large type');
  assert.ok(html.includes(`href="supportmcp://join?code=${CODE16}"`));
  // Everything the Windows page said is still there, byte for byte, ahead of the Mac part.
  const windowsPart = html.slice(0, html.indexOf('<h2 style="margin-top:28px">On a Mac'));
  assert.ok(windowsPart.includes('<form method="post" action="/j/abcdefghijklmnop?client=app">'));
  assert.ok(windowsPart.includes('If your antivirus removes the file, tell support.'));
  assert.equal((html.match(/<form/g) || []).length, 1);
  assert.ok(!/<script|src=|<link|@import|url\(/.test(html));
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  // The page never consumes the code, with or without a Mac release.
  assert.equal(f.values.get('state'), 'pending');
});

test('a Mac release whose url is not a .pkg gives no download link, and only a pending page offers the Mac section', async () => {
  const handler = newHandler();
  const f = fixture();
  await f.req('/create', { sid: SID, windows_mode: 'app' });
  const odd = macRelease(throwawayKey(), { url: 'https://github.com/example/support-mcp/releases/download/v1.1.0/Support.dmg' });
  const html = await (await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`), { ...f.env, ...odd.env })).text();
  assert.ok(!html.includes('.dmg') && !html.includes('.zip'));
  assert.ok(html.includes('On a Mac'));
  await macPost(handler, f);
  const used = await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`), { ...f.env, ...macRelease(throwawayKey()).env });
  assert.equal(used.status, 409);
  assert.ok(!(await used.text()).includes('supportmcp://'));
});

test('the used-code page fits a Windows PC and a Mac, in both languages', async () => {
  const handler = newHandler();
  for (const how of ['exe', 'redeem']) {
    const f = fixture();
    await f.req('/create', { sid: SID, windows_mode: 'app' });
    if (how === 'exe') await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`, { method: 'POST', headers: { origin: ORIGIN } }), f.env);
    else await macPost(handler, f);
    const page = await handler.fetch(new Request(`${ORIGIN}/j/${CODE16}?client=app`), f.env);
    assert.equal(page.status, 409, how);
    const html = await page.text();
    assert.ok(html.includes('This support link was already used'), how);
    assert.ok(html.includes('remote-support-aaaaaaaa.exe'), how);
    assert.ok(html.includes('Support Join'), how);
    assert.ok(html.includes('הקישור כבר נוצל'), how);
    assert.ok(!html.includes('<form'), how);
  }
});

test('session_create and session_status say what a Mac needs to know', async () => {
  const f = fixture(), handler = newHandler();
  const list = await (await handler.fetch(new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }), f.env)).json();
  const text = (name) => list.result.tools.find((t) => t.name === name).description;
  assert.match(text('session_create'), /A Mac uses the same link/);
  assert.match(text('session_create'), /Support Join/);
  assert.match(text('session_status'), /client_agent[^.]*macos-[^.]*Mac/);
});
