// Registry Durable Object: one instance per workspace. Holds one row per
// session so session_list is a single read (Session DOs push snapshots on every
// state change). A row stays until /purge deletes it with its Session's storage:
// the hourly cleanup (src/purge.js) or the erase of one PC (src/device-data.js).
// The default workspace keeps idFromName("registry"), so sessions
// made before workspaces existed stay in its list. Any other workspace uses
// idFromName("registry:<slug>").
//
// It also holds the doorbell of each saved PC in the workspace: one WebSocket
// per PC, accepted with the hibernation API under the tag dev:<device id>. The
// relay rings it with the text {"type":"ring"}, which carries nothing else, so
// a fake ring can only make a PC check in early. The PC sends protocol pings
// only; this object ignores any text it gets and closes a socket that sends a
// frame over 1 KB. An idle doorbell is a hibernated socket, which Cloudflare
// does not bill, and only a ring wakes the object.
//
// It also notes when a PC's doorbell went away (the `doorbells` table, written only
// when no other socket of that PC is still open), and moves the PC's last_seen up to
// then, which is what the hourly "missing for 7 days" run counts from. A PC that connects again after 10
// minutes or more raises "came online" for the people who watch it (src/notify.js).
// The Worker tells this object which workspace it serves when it hands over a doorbell.
import { teamFromEnv } from './workspace.js';
import { notifyStore } from './notify.js';

// The Registry object name for a workspace. A session with no workspace stored
// (made before workspaces) counts as default.
export const registryName = (workspace) => (workspace && workspace !== 'default' ? `registry:${workspace}` : 'registry');

const DEVICE_ID = /^[a-z2-7]{20}$/;
const SESSION_ID = /^[0-9a-f]{64}$/;
// The most rows one /purge call takes, and one page of /list?device= holds.
export const PURGE_LIMIT_MAX = 25;
const LIST_PAGE_MAX = 100;
// The LIKE pattern for the labels of a saved PC's sessions: "PC <name> (<id>)". An id is base32, so it holds
// no LIKE wildcard.
const labelOf = (deviceId) => `%(${deviceId})`;
const WORKSPACE = /^[a-z0-9-]{1,40}$/;
const DOORBELL_TAG = 'dev:';
const WORKSPACE_TAG = 'ws:';
// A PC that was away at least this long raises "came online" when its doorbell returns.
export const ONLINE_AFTER_MS = 10 * 60 * 1000;
export const DOORBELL_FRAME_MAX = 1024; // bytes; a larger frame closes the doorbell
// The most PCs one ring call names.
export const RING_LIST_MAX = 500;
const RING = JSON.stringify({ type: 'ring' });

export class Registry {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS sessions(
         code TEXT PRIMARY KEY,
         sid TEXT,
         label TEXT,
         state TEXT,
         machine TEXT,
         user TEXT,
         expires_at INTEGER,
         created_at INTEGER,
         updated_at INTEGER
       )`,
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS doorbells(device_id TEXT PRIMARY KEY, gone_at INTEGER NOT NULL)');
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/update') {
      const b = await request.json();
      this.sql.exec(
        `INSERT INTO sessions(code,sid,label,state,machine,user,expires_at,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(code) DO UPDATE SET
           sid=excluded.sid, label=excluded.label, state=excluded.state,
           machine=excluded.machine, user=excluded.user,
           expires_at=excluded.expires_at, updated_at=excluded.updated_at`,
        b.code, b.sid ?? null, b.label ?? null, b.state ?? null,
        b.machine ?? null, b.user ?? null, b.expires_at ?? null,
        b.created_at ?? null, Date.now(),
      );
      return Response.json({ ok: true });
    }
    if (url.pathname === '/doorbell') return this.doorbell(request, url);
    if (request.method === 'POST' && url.pathname === '/ring') return this.ring(await request.json().catch(() => ({})));
    if (url.pathname === '/online') return Response.json({ online: this.online() });
    if (request.method === 'POST' && url.pathname === '/purge') return this.purge(await request.json().catch(() => ({})));
    if (url.pathname === '/list') {
      // With device=<id>, the rows whose label names that PC, oldest first, a page at a time (the export of one PC).
      const device = url.searchParams.get('device');
      if (device !== null) {
        if (!DEVICE_ID.test(device)) return new Response('bad device', { status: 400 });
        const limit = Math.max(1, Math.min(LIST_PAGE_MAX, Number(url.searchParams.get('limit')) || LIST_PAGE_MAX));
        const after = /^\d+:[a-z0-9]+$/.test(url.searchParams.get('after') ?? '') ? url.searchParams.get('after').split(':') : ['-1', ''];
        const rows = this.sql
          .exec(
            `SELECT code,sid,label,state,machine,user,expires_at,created_at
             FROM sessions WHERE label LIKE ? AND (COALESCE(created_at, 0) > ? OR (COALESCE(created_at, 0) = ? AND code > ?))
             ORDER BY COALESCE(created_at, 0), code LIMIT ?`,
            labelOf(device), Number(after[0]), Number(after[0]), after[1], limit + 1,
          )
          .toArray();
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return Response.json({ sessions: page, next: rows.length > limit ? `${last.created_at ?? 0}:${last.code}` : null });
      }
      const rows = this.sql
        .exec(
          `SELECT code,sid,label,state,machine,user,expires_at,created_at
           FROM sessions ORDER BY created_at DESC`,
        )
        .toArray();
      return Response.json({ sessions: rows });
    }
    return new Response('not found', { status: 404 });
  }

  // ---- keeping and erasing ---------------------------------------------------
  // POST /purge. { before, limit } (the hourly cleanup, src/purge.js) picks the rows not updated since `before`,
  // whatever their state, oldest first: each Session judges itself, and one that is live or too young pushes its
  // state, which moves its row back (a young one to the time it ended, so it is taken when its keep time is over). { device_id, limit } (the erase of one PC, src/device-data.js) picks
  // the rows whose label ends with "(<device_id>)", the label a saved PC's session gets (src/device-sessions.js);
  // the Session then checks its own stored PC id, so a one-off session with a label that names the PC is kept.
  // For each row it calls that Session's /purge and deletes the row when the Session answers purged (a tombstone
  // does, every time) or unknown. A Session that cannot be reached keeps its row for the next run. Answers
  // { purged, left, kept, waiting }: rows deleted, whether more rows matched than this call took, rows the Sessions
  // refused (live, young, another PC's), and rows that still hold records this call was for: a Session that could not
  // be asked, or one that is live or too young. An erase is not over while any wait. At most PURGE_LIMIT_MAX rows a
  // call, one Session call each.
  async purge(b) {
    const limit = Number.isInteger(b?.limit) ? Math.max(1, Math.min(PURGE_LIMIT_MAX, b.limit)) : PURGE_LIMIT_MAX;
    let rows;
    let body;
    if (typeof b?.device_id === 'string') {
      if (!DEVICE_ID.test(b.device_id)) return new Response('bad device', { status: 400 });
      rows = this.sql.exec('SELECT code, sid FROM sessions WHERE label LIKE ? ORDER BY COALESCE(created_at, 0), code LIMIT ?', labelOf(b.device_id), limit + 1).toArray();
      body = { before: null, device_id: b.device_id };
    } else if (Number.isFinite(b?.before)) {
      rows = this.sql.exec('SELECT code, sid FROM sessions WHERE COALESCE(updated_at, 0) < ? ORDER BY COALESCE(updated_at, 0), code LIMIT ?', b.before, limit + 1).toArray();
      body = { before: b.before };
    } else {
      return new Response('send before or device_id', { status: 400 });
    }
    if (WORKSPACE.test(String(b.workspace ?? ''))) body.workspace = b.workspace;
    let purged = 0;
    let kept = 0;
    let waiting = 0;
    for (const row of rows.slice(0, limit)) {
      // A row that names no Session object can never be read or cleared: it goes.
      let gone = !SESSION_ID.test(String(row.sid));
      let other = false;
      if (!gone) {
        try {
          const r = await this.env.SESSION.get(this.env.SESSION.idFromString(row.sid)).fetch('https://do/purge', { method: 'POST', body: JSON.stringify(body) });
          const out = r.ok ? await r.json() : null;
          gone = out?.purged === true || out?.reason === 'unknown';
          other = out?.reason === 'other_device';
          // Its push just made the row new. It is due by when the session ended, not by when it was asked.
          if (out?.reason === 'young' && Number.isFinite(out.ended_at)) this.sql.exec('UPDATE sessions SET updated_at = ? WHERE code = ?', out.ended_at, row.code);
          if (!gone && out) kept++;
        } catch (_) { /* this row waits for the next run */ }
      }
      if (gone) {
        this.sql.exec('DELETE FROM sessions WHERE code = ?', row.code);
        purged++;
      } else if (!other) waiting++;
    }
    return Response.json({ purged, left: rows.length > limit, kept, waiting });
  }

  // ---- the doorbell ----------------------------------------------------------
  // The Worker has already checked the PC's key. A new socket for the same PC
  // closes the older one, so a PC that reconnects never has two. `workspace` is the
  // team this object serves, for the "came online" notification.
  async doorbell(request, url) {
    const id = url.searchParams.get('device') || '';
    if (!DEVICE_ID.test(id)) return new Response('bad device', { status: 400 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const tag = DOORBELL_TAG + id;
    for (const old of this.ctx.getWebSockets(tag)) {
      try { old.close(1000, 'replaced'); } catch (_) { /* already closed */ }
    }
    const workspace = url.searchParams.get('workspace') || '';
    const pair = new WebSocketPair();
    // The workspace rides on the socket (a tag lasts through hibernation), so a doorbell that
    // closes can still say whose PC it was.
    this.ctx.acceptWebSocket(pair[1], WORKSPACE.test(workspace) ? [tag, WORKSPACE_TAG + workspace] : [tag]);
    // A doorbell is back: if the PC was away long enough, tell its watchers.
    const gone = this.sql.exec('SELECT gone_at FROM doorbells WHERE device_id = ?', id).toArray()[0];
    if (gone) {
      this.sql.exec('DELETE FROM doorbells WHERE device_id = ?', id);
      if (WORKSPACE.test(workspace) && Date.now() - gone.gone_at >= ONLINE_AFTER_MS) {
        // Off the connect path: a slow or failing database never delays the doorbell.
        this.later(this.announceOnline(workspace, id, gone.gone_at));
      }
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // "Came online" for the PC's watchers. Best effort: a database that cannot be reached
  // must never stop the doorbell from connecting.
  async announceOnline(workspace, id, goneAt) {
    try {
      const name = await this.env.DB.prepare("SELECT name FROM devices WHERE workspace = ? AND id = ? AND status = 'active'").bind(workspace, id).first('name');
      if (name === null || name === undefined) return;
      const notify = notifyStore(this.env.DB, teamFromEnv(this.env));
      await notify.write(workspace, await notify.rows(workspace, 'device_online', { watching: id }, {
        device_id: id, title: 'A PC is online', body: name, dedupe: `online:${id}:${goneAt}`,
      }));
    } catch (_) { /* the watchers miss one notification */ }
  }

  // A doorbell closed. When no other socket of that PC is open, it is away from now.
  // A socket replaced by a newer one, and one closed because the PC was removed, do not count.
  noteGone(ws, reason) {
    if (reason === 'removed') return;
    let tags;
    try { tags = this.ctx.getTags(ws); } catch (_) { return; }
    for (const tag of tags) {
      if (!tag.startsWith(DOORBELL_TAG)) continue;
      const stillOpen = this.ctx.getWebSockets(tag).some((other) => other !== ws && (other.readyState === undefined || other.readyState === 1));
      if (!stillOpen) {
        const id = tag.slice(DOORBELL_TAG.length);
        const now = Date.now();
        this.sql.exec('INSERT INTO doorbells(device_id, gone_at) VALUES (?, ?) ON CONFLICT(device_id) DO UPDATE SET gone_at = excluded.gone_at', id, now);
        const workspace = tags.find((t) => t.startsWith(WORKSPACE_TAG))?.slice(WORKSPACE_TAG.length);
        if (workspace) this.later(this.touchSeen(workspace, id, now));
      }
    }
  }

  // The PC was in contact until its doorbell closed: move its last_seen up to then, so the
  // hourly run counts its 7 days from the drop and not from its last check-in, which can be
  // months back on a PC whose doorbell stayed connected. Best effort.
  async touchSeen(workspace, id, at) {
    try {
      await this.env.DB.prepare("UPDATE devices SET last_seen = ? WHERE workspace = ? AND id = ? AND status = 'active' AND last_seen < ?").bind(at, workspace, id, at).run();
    } catch (_) { /* the PC looks as quiet as it was */ }
  }

  // Work that is not on the connection's path. Its failures are its own.
  later(promise) {
    const quiet = promise.catch(() => {});
    if (typeof this.ctx.waitUntil === 'function') this.ctx.waitUntil(quiet);
  }

  // The ids of the PCs whose doorbell is connected.
  online() {
    const ids = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      for (const tag of this.ctx.getTags(ws)) if (tag.startsWith(DOORBELL_TAG)) ids.add(tag.slice(DOORBELL_TAG.length));
    }
    return [...ids].sort();
  }

  // Ring one PC ({device_id}), a list of PCs ({device_ids}, up to RING_LIST_MAX, each rung if its doorbell
  // is connected, and at most `max` of them when given) or every PC ({all: true}). close: true closes the doorbell after the ring, for a PC that
  // was just removed. Best effort. A list also answers `count`, how many PCs were rung (a PC with two doorbells
  // open, an old connection not yet noticed gone, counts once).
  ring({ device_id: id, device_ids: ids, max, all, close }) {
    let rang = 0;
    const rungPcs = new Set();
    const owner = new Map(); // socket -> the PC it belongs to, for the list
    let sockets = [];
    if (all === true) sockets = this.ctx.getWebSockets();
    else if (Array.isArray(ids)) {
      // In the order given, until `max` PCs (when given) have a doorbell to ring.
      let pcs = 0;
      for (const x of new Set(ids.slice(0, RING_LIST_MAX).filter((v) => DEVICE_ID.test(String(v))))) {
        if (Number.isInteger(max) && pcs >= max) break;
        const open = this.ctx.getWebSockets(DOORBELL_TAG + x);
        if (open.length) pcs++;
        for (const ws of open) owner.set(ws, x);
        sockets.push(...open);
      }
    } else if (DEVICE_ID.test(String(id))) sockets = this.ctx.getWebSockets(DOORBELL_TAG + id);
    for (const ws of sockets) {
      try {
        ws.send(RING);
        rang++;
        if (owner.has(ws)) rungPcs.add(owner.get(ws));
        if (close === true) ws.close(1000, 'removed');
      } catch (_) { /* a dead socket is simply not rung */ }
    }
    return Response.json({ rang: rang > 0, ...(Array.isArray(ids) ? { count: rungPcs.size } : {}) });
  }

  async webSocketMessage(ws, data) {
    // Nothing a PC sends is read. A frame over the limit is a protocol error.
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength;
    if (bytes > DOORBELL_FRAME_MAX) {
      try { ws.close(1009, 'frame too large'); } catch (_) { /* already closed */ }
    }
  }

  async webSocketClose(ws, code, reason) {
    this.noteGone(ws, reason);
    try { ws.close(1000, 'bye'); } catch (_) { /* already closed */ }
  }

  async webSocketError(ws) {
    this.noteGone(ws, '');
  }
}
