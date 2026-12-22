// What the relay holds about one saved PC, for the team API's export and erase (src/api.js,
// GET devices/<id>/export and POST devices/<id>/erase). The records sit in five places: the PC's
// row and its site and customer in D1, the built-in agent's task rows in D1 and each task's own
// object, the queue items and notifications in D1, each session's own object (found through the
// workspace's session list, src/registry.js), and the team log. Both routes work for the id of a
// PC that was removed, since removing a PC leaves its records behind.
//
// A PC's sessions are found by their label, "PC <name> (<id>)". A label can be forged on a one-off
// session, so each Session checks its own stored PC id before it exports or deletes anything.
//
// Export is paged and makes at most EXPORT_OBJECT_CALLS calls to Durable Objects a page: the queue
// items first (D1 only), then the tasks, then the session list and the sessions, then the team log rows
// that name the PC (D1 only). A page is whole or it is an error: when a task, the list or a session cannot
// be read the answer is 503, and the same cursor works again, so no export silently leaves a record out.
// A session whose log is longer than one Session answer (EXPORT_ROWS) continues on the next page:
// it appears again with the rows that follow. The pictures a session kept are listed with its first
// rows only, by number and time and never with their bytes.
//
// Erase deletes at once what the cleanup (src/purge.js) would delete later, up to ERASE_MAX tasks and
// ERASE_MAX sessions a call, and says when more is left, which includes a record whose object could not be
// asked. A task row that still counts toward this
// month's spending cap is kept with its text blanked and its link to the PC cut, so the month's spend
// does not drop, and goes with the cleanup. The team log keeps its rows, and gains device_data_erased.
import { TeamError, teamFromEnv } from './workspace.js';
import { devicesFromEnv, livePointer } from './devices.js';
import { taskOut } from './agent-store.js';
import { escalationOut } from './escalations.js';
import { monthBounds } from './agent-models.js';
import { PURGE_LIMIT_MAX, registryName } from './registry.js';
import { keepDays } from './purge.js';

export const EXPORT_OBJECT_CALLS = 20;
export const ERASE_MAX = PURGE_LIMIT_MAX;
const AUDIT_PAGE = 500;
const ESCALATIONS_PAGE = 1000;
const LIST_KEY = /^\d+:[a-z0-9]+$/;
const TASK_ID = /^[a-z2-7]{20}$/;
// A place in a list ordered by [time, id], as tasks and queue items are (their ids have one shape).
const isPlace = (v) => Array.isArray(v) && v.length === 2 && Number.isSafeInteger(v[0]) && TASK_ID.test(String(v[1]));

const b64url = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

// The cursor of the next page: opaque to the caller, checked here. Phases: e (queue items, after [opened_at, id]),
// t (tasks, after [created_at, id]),
// s (sessions, after the list key of the last finished session, and log after the row numbered `log` of the
// next one), a (the team log, after seq).
export const encodeCursor = (c) => b64url(JSON.stringify(c));
function decodeCursor(text) {
  if (text === null || text === '') return { p: 'e', e: null };
  let c;
  try { c = JSON.parse(unb64url(text)); } catch (_) { c = null; }
  const ok = c && typeof c === 'object' && (
    (c.p === 'e' && isPlace(c.e))
    || (c.p === 't' && isPlace(c.t))
    || (c.p === 's' && (c.s === null || LIST_KEY.test(String(c.s))) && Number.isSafeInteger(c.log) && c.log >= 0)
    || (c.p === 'a' && Number.isSafeInteger(c.a) && c.a >= 0));
  if (!ok) throw new TeamError(400, 'bad_request', 'cursor must be the next value of an earlier page');
  return c;
}

export function deviceData(env, team = teamFromEnv(env)) {
  const db = env.DB;
  const q = (sql, ...params) => db.prepare(sql).bind(...params);
  const devs = devicesFromEnv(env, team);
  const registry = (slug) => env.REGISTRY.get(env.REGISTRY.idFromName(registryName(slug)));
  const session = (sid) => env.SESSION.get(env.SESSION.idFromString(sid));
  const task = (slug, id) => env.AGENT_TASK.get(env.AGENT_TASK.idFromName(`task:${slug}:${id}`));
  // An object's answer for the export, or 503. `absent` is what a 404 stands for: the object holds nothing.
  async function read(what, ask, absent = undefined) {
    let r = null;
    try {
      r = await ask();
      if (r.ok) return await r.json();
    } catch (_) { r = null; }
    if (r?.status === 404 && absent !== undefined) return absent;
    throw new TeamError(503, 'unavailable', `${what} could not be read; try again`);
  }
  const post = (stub, path, body) => stub.fetch(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) });

  // The PC and where it sits, or nulls for a PC that was removed.
  async function place(slug, id) {
    let device = null;
    try {
      device = await devs.getDevice(slug, id);
    } catch (e) {
      if (!(e instanceof TeamError && e.status === 404)) throw e;
    }
    const site = device?.site_id ? await q('SELECT * FROM sites WHERE workspace = ? AND id = ?', slug, device.site_id).first() : null;
    const customer = site?.customer_id ? await q('SELECT * FROM customers WHERE workspace = ? AND id = ?', slug, site.customer_id).first() : null;
    const record = (r) => (r ? (({ workspace, ...rest }) => ({ ...rest, fields: JSON.parse(rest.fields) }))(r) : null);
    return { device, site: record(site), customer: record(customer) };
  }

  // One page of the export. withAudit: the caller holds audit.view.
  async function exportPage(slug, id, { cursor = null, withAudit = false } = {}) {
    let cur = decodeCursor(cursor);
    let left = EXPORT_OBJECT_CALLS;
    const out = {
      ...(await place(slug, id)),
      tasks: [], escalations: [], sessions: [], audit: withAudit ? [] : null, next: null, keep_days: keepDays(env),
    };
    const stop = (next) => ({ ...out, next: encodeCursor(next) });

    if (cur.p === 'e') {
      const [at, after] = cur.e ?? [-1, ''];
      const { results } = await q(
        `SELECT * FROM escalations WHERE workspace = ? AND (device_id = ? OR task_id IN (SELECT id FROM agent_tasks WHERE workspace = ? AND device_id = ?))
           AND (opened_at > ? OR (opened_at = ? AND id > ?))
         ORDER BY opened_at, id LIMIT ?`, slug, id, slug, id, at, at, after, ESCALATIONS_PAGE + 1).all();
      const taken = results.slice(0, ESCALATIONS_PAGE);
      out.escalations = taken.map(escalationOut);
      if (results.length > taken.length) return stop({ p: 'e', e: [taken.at(-1).opened_at, taken.at(-1).id] });
      cur = { p: 't', t: null };
    }

    if (cur.p === 't') {
      const [at, after] = cur.t ?? [-1, ''];
      const { results } = await q(
        `SELECT * FROM agent_tasks WHERE workspace = ? AND device_id = ? AND (created_at > ? OR (created_at = ? AND id > ?))
         ORDER BY created_at, id LIMIT ?`, slug, id, at, at, after, left + 1).all();
      const taken = results.slice(0, left);
      for (const row of taken) {
        left -= 1;
        // A task object that was purged, or never started, answers 404: only the row is left of it.
        const own = env.AGENT_TASK ? await read('a task', () => task(slug, row.id).fetch('https://do/export'), {}) : {};
        out.tasks.push({ ...taskOut(row), instructions: own.instructions ?? null, steps: own.steps ?? [], notes: own.notes ?? [] });
      }
      if (results.length > taken.length) return stop({ p: 't', t: [taken.at(-1).created_at, taken.at(-1).id] });
      cur = { p: 's', s: null, log: 0 };
    }

    if (cur.p === 's') {
      // The list costs one call, and each session one more.
      if (left < 2) return stop(cur);
      left -= 1;
      const list = await read('the session list', () => registry(slug).fetch(
        `https://do/list?device=${id}&limit=${left}${cur.s ? `&after=${cur.s}` : ''}`,
      ));
      let done = cur.s;
      let logAfter = cur.log;
      for (const row of list.sessions ?? []) {
        if (left < 1) return stop({ p: 's', s: done, log: 0 });
        left -= 1;
        const answer = await read('a session', () => post(session(row.sid), '/export', { device_id: id, after: logAfter, workspace: slug }));
        if (answer.ok) {
          out.sessions.push(answer.session);
          if (answer.next !== null) return stop({ p: 's', s: done, log: answer.next });
        }
        done = `${row.created_at ?? 0}:${row.code}`;
        logAfter = 0;
      }
      if (list.next) return stop({ p: 's', s: done, log: 0 });
      cur = { p: 'a', a: 0 };
    }

    if (cur.p === 'a' && withAudit) {
      // Every row whose text names the PC's id: its pairing, changes, sessions, removal and erases.
      const { results } = await q(
        'SELECT seq, ts, actor, kind, detail FROM audit WHERE workspace = ? AND seq > ? AND instr(detail, ?) > 0 ORDER BY seq LIMIT ?',
        slug, cur.a, id, AUDIT_PAGE + 1).all();
      out.audit = results.slice(0, AUDIT_PAGE).map((r) => ({ ...r }));
      if (results.length > AUDIT_PAGE) return stop({ p: 'a', a: out.audit.at(-1).seq });
    }
    return out;
  }

  // Refused before the caller's code is spent: a PC with a live session, or a task that has not ended.
  async function checkErase(slug, id) {
    const row = await q('SELECT session FROM devices WHERE workspace = ? AND id = ?', slug, id).first();
    const task = await q('SELECT 1 AS live FROM agent_tasks WHERE workspace = ? AND device_id = ? AND ended_at IS NULL LIMIT 1', slug, id).first('live');
    if (livePointer(row) || task) throw new TeamError(409, 'busy', 'this PC has a live session or a task that is still running; end it, then erase');
  }

  // Erase up to ERASE_MAX of the PC's tasks and sessions, all of its queue items and notifications, and write
  // device_data_erased. The caller has checked the permission, the person, checkErase and the fresh code. A
  // session or task that started since is not erased: a live Session refuses its own purge, and a task row that
  // has not ended is skipped, so the answer then says more.
  async function erase(slug, actor, id, now = Date.now()) {
    const { results } = await q(
      'SELECT id, created_at, ended_at FROM agent_tasks WHERE workspace = ? AND device_id = ? ORDER BY created_at, id LIMIT ?',
      slug, id, ERASE_MAX + 1).all();
    // The task object goes first: a row whose object could not be purged stays, and the next call takes it again.
    const gone = [];
    for (const t of results.slice(0, ERASE_MAX)) {
      if (t.ended_at === null) continue;
      try {
        const r = env.AGENT_TASK ? await post(task(slug, t.id), '/purge', { before: null }) : null;
        const answer = r?.ok ? await r.json() : r === null ? { reason: 'unknown' } : null;
        if (answer?.purged === true || answer?.reason === 'unknown') gone.push(t.id);
      } catch (_) { /* this task stays for the next call */ }
    }
    const ids = JSON.stringify(gone);
    const [start, end] = monthBounds(now);
    // The rows that count toward this month's cap (src/agent-store.js, monthRows).
    const month = '((created_at >= ? AND created_at < ?) OR (ended_at >= ? AND ended_at < ?))';
    const { mutate, actorContext, actorHas, actorUnchanged, and } = team;
    const erased = await mutate(slug, actor, async () => {
      const ctx = await actorContext(slug, actor, 'data.manage');
      const items = await q(
        'SELECT COUNT(*) AS n FROM escalations WHERE workspace = ? AND (device_id = ? OR task_id IN (SELECT value FROM json_each(?)))', slug, id, ids,
      ).first('n');
      return {
        entries: [{ kind: 'device_data_erased', detail: id }],
        guard: and(actorHas(slug, actor, 'data.manage'), actorUnchanged(slug, ctx)),
        change: ([cond, params]) => [
          q(`DELETE FROM notifications WHERE workspace = ? AND (device_id = ? OR task_id IN (SELECT value FROM json_each(?))) AND ${cond}`, slug, id, ids, ...params),
          q(`DELETE FROM escalations WHERE workspace = ? AND (device_id = ? OR task_id IN (SELECT value FROM json_each(?))) AND ${cond}`, slug, id, ids, ...params),
          q(`DELETE FROM agent_tasks WHERE workspace = ? AND id IN (SELECT value FROM json_each(?)) AND ended_at IS NOT NULL AND NOT ${month} AND ${cond}`,
            slug, ids, start, end, start, end, ...params),
          q(`UPDATE agent_tasks SET title = '', summary = NULL, end_reason = NULL, device_id = NULL, sid = NULL
             WHERE workspace = ? AND id IN (SELECT value FROM json_each(?)) AND ended_at IS NOT NULL AND ${month} AND ${cond}`,
            slug, ids, start, end, start, end, ...params),
        ],
        result: { tasks: gone.length, escalations: items ?? 0 },
      };
    });
    // The sessions last: the log row is written by then, whatever the session list says.
    let sessions = 0;
    let more = results.length > gone.length;
    try {
      const r = await post(registry(slug), '/purge', { device_id: id, limit: ERASE_MAX, workspace: slug });
      const answer = r.ok ? await r.json() : null;
      if (!answer) more = true;
      else {
        sessions = answer.purged ?? 0;
        if (answer.left || answer.waiting) more = true;
      }
    } catch (_) {
      more = true;
    }
    return { erased: { sessions, tasks: erased.tasks, escalations: erased.escalations }, more };
  }

  return { exportPage, checkErase, erase };
}
