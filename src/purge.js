// The cleanup run (a second Cron Trigger, PURGE_CRON, `scheduled` in src/app.js). It deletes what the relay
// holds about sessions, built-in agent tasks and closed queue items that ended more than KEEP_DAYS ago. The
// team log is never touched: its rows are a hash chain, so none can be removed.
//
// KEEP_DAYS is a setting of each deployment (wrangler.toml), in whole days. 0 keeps everything, and anything
// that is not a whole number counts as the default, 90.
//
// It has its own trigger because the hourly run (src/sweep.js) already budgets 48 of the 50 subrequests a free
// plan run may make. One cleanup run makes at most PURGE_SUBREQUESTS (D1 queries and Durable Object calls):
//   - one query for up to PURGE_TASKS ended tasks, oldest first, then each task object's /purge, then one
//     DELETE for the rows whose object is gone. A task row that still counts toward this month's spending cap
//     (src/agent-store.js, monthRows) waits for the month to end, so a cleanup never lowers the month's spend;
//   - one DELETE of the queue items closed before then;
//   - one query for the workspaces, then the /purge of up to PURGE_TEAMS of their Registries, taken in turn so
//     every team is reached. A Registry takes up to PURGE_LIMIT_MAX of its oldest rows and asks each Session to
//     purge itself (src/registry.js). Those calls are the Registry's own, made in its own invocation.
// A Session or a task judges itself: it deletes only when it has ended, its own cleanup is done and it ended
// before the cutoff. Any error skips to the next item, which the next run takes again.
import { PURGE_LIMIT_MAX, registryName } from './registry.js';
import { monthBounds } from './agent-models.js';

export const PURGE_CRON = '47 * * * *';
export const KEEP_DAYS_DEFAULT = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
export const PURGE_SUBREQUESTS = 40;
export const PURGE_TASKS = 15;
export const PURGE_TEAMS = 4;

// The deployment's keep time in whole days: KEEP_DAYS, 0 for forever, the default for anything unreadable.
export function keepDays(env) {
  const v = String(env?.KEEP_DAYS ?? '').trim();
  return /^\d{1,6}$/.test(v) ? Number(v) : KEEP_DAYS_DEFAULT;
}

// The most days a team may keep pictures (keep_pictures_days, src/rules.js): KEEP_DAYS, or null for no limit when
// KEEP_DAYS keeps everything.
export const keepPicturesMax = (env) => keepDays(env) || null;

// The list started at `turn` places along, wrapping round.
const rotated = (list, turn) => (list.length ? [...list.slice(turn % list.length), ...list.slice(0, turn % list.length)] : list);

// One cleanup run. Returns what it deleted: { tasks, escalations, sessions }.
export async function purge(env, now = Date.now()) {
  const out = { tasks: 0, escalations: 0, sessions: 0 };
  const days = keepDays(env);
  if (days === 0) return out;
  const before = now - days * DAY_MS;

  // Ended tasks: the object first, then the row, so a row is never left pointing at nothing it could not purge.
  if (env.AGENT_TASK) {
    try {
      const cutoff = Math.min(before, monthBounds(now)[0]);
      const { results } = await env.DB.prepare(
        'SELECT workspace, id FROM agent_tasks WHERE ended_at IS NOT NULL AND ended_at < ? ORDER BY ended_at, workspace, id LIMIT ?',
      ).bind(cutoff, PURGE_TASKS).all();
      const gone = [];
      for (const t of results) {
        try {
          const stub = env.AGENT_TASK.get(env.AGENT_TASK.idFromName(`task:${t.workspace}:${t.id}`));
          const r = await stub.fetch('https://do/purge', { method: 'POST', body: JSON.stringify({ before: cutoff }) });
          const answer = r.ok ? await r.json() : null;
          if (answer?.purged === true || answer?.reason === 'unknown') gone.push([t.workspace, t.id]);
        } catch (_) { /* this task waits for the next run */ }
      }
      if (gone.length) {
        const r = await env.DB.prepare(
          `DELETE FROM agent_tasks WHERE ended_at IS NOT NULL AND ended_at < ?
             AND (workspace, id) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`,
        ).bind(cutoff, JSON.stringify(gone)).run();
        out.tasks = r.meta?.changes ?? 0;
      }
    } catch (_) { /* the tasks wait for the next run */ }
  }

  // Closed queue items.
  try {
    const r = await env.DB.prepare('DELETE FROM escalations WHERE closed_at IS NOT NULL AND closed_at < ?').bind(before).run();
    out.escalations = r.meta?.changes ?? 0;
  } catch (_) { /* they wait for the next run */ }

  // Sessions, through each workspace's Registry. The default workspace has no row in workspaces.
  if (env.REGISTRY) {
    try {
      const { results } = await env.DB.prepare('SELECT slug FROM workspaces ORDER BY slug').all();
      const slugs = ['default', ...results.map((r) => r.slug).filter((s) => s !== 'default')];
      for (const slug of rotated(slugs, Math.floor(now / HOUR_MS) * PURGE_TEAMS).slice(0, PURGE_TEAMS)) {
        try {
          const r = await env.REGISTRY.get(env.REGISTRY.idFromName(registryName(slug))).fetch('https://do/purge', {
            method: 'POST', body: JSON.stringify({ before, limit: PURGE_LIMIT_MAX, workspace: slug }),
          });
          if (r.ok) out.sessions += (await r.json()).purged ?? 0;
        } catch (_) { /* this team waits for its next turn */ }
      }
    } catch (_) { /* the sessions wait for the next run */ }
  }
  return out;
}
