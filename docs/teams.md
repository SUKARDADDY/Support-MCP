# Teams, sign-in and working together

This page covers teams, roles and permissions, how people sign in, and how technicians share a live session.

Back to the [README](../README.md).

## Teams

The relay holds one or more workspaces, and each has its own members, roles,
team log and sessions. The `default` workspace always exists. Until you add its
first member, it works as before: anyone Cloudflare Access lets in can use every
tool. Once it has a member, only members can use the MCP endpoint, and each tool
call is checked against the caller's role before it reaches a session. Until
then, nobody can change the team except by adding themselves as the first admin:
an attempt to edit or add a role, or to change or remove a member, gets a 409
`first_member`. This open mode is `default`'s alone.

- **More workspaces.** A deployment admin creates one with
  `POST /api/v1/w` and a body of `{"slug":"acme","name":"Acme Support"}`. The
  slug is 1 to 40 characters of `a-z`, `0-9` and `-`, and `default` is
  reserved. The caller becomes its admin in the same step, so a workspace never
  exists without one and is never open. With `DEPLOYMENT_ADMINS` empty,
  creation is refused with a 409 `no_deployment_admins`. An identity not listed
  there gets a 403 `forbidden`, and a slug already taken gets a 409
  `workspace_exists`. `GET /api/v1/w` lists the workspaces you belong to as
  `{slug, name, role_id}`, and `default` while it is open (with `role_id`
  `null`) or when you are a member of it.
- **Where a workspace lives.** Its MCP address is `/w/<slug>/mcp` (`/mcp` is
  `default`) and its team API is `/api/v1/w/<slug>/...`. A slug that was never
  created is a 404 on the API and a tool error, `workspace not found`, on its
  MCP address. `tools/list` still answers without looking anything up. Each
  workspace has its own session list, and a session answers an operator call
  from another workspace as if it did not exist. `/w/default/mcp` is a 404:
  `default` has one address.
- **Members** are identities from Cloudflare Access: a person by email, or an
  MCP client signed in with a service token by the token's client ID (the
  `CF_ACCESS_CLIENT_ID` value, which ends in `.access`). Identities ignore case
  and surrounding spaces.
- **Roles.** `admin` can do everything and can't be changed. `technician` can
  create, view, control and end sessions, and view and manage customers, sites
  and saved PCs. `viewer` can view sessions, read the team log and view customers,
  sites and saved PCs. Admins can edit `technician` and `viewer`, delete them
  while no member holds them, and add roles of their own from these permissions:
  `members.manage`, `roles.manage`, `audit.view`, `devices.view`,
  `devices.manage`, `fields.manage`, `sessions.create`, `sessions.view`,
  `sessions.control`, `sessions.end`, `sessions.unattended`, `rules.manage`,
  `data.manage`, `pictures.view`. Only `admin` holds `sessions.unattended` ("connect to a PC
  without asking the person at it, switch a PC to any time, and approve actions
  the rules hold"), `rules.manage` ("change the team's rules"), `data.manage`
  ("erase what the relay holds about a PC", see
  [What the relay keeps](security-model.md#what-the-relay-keeps-and-for-how-long)) and
  `pictures.view` ("see the pictures a session kept", see
  [Kept pictures](saved-pcs.md#kept-pictures))
  by default, and open mode never grants any of them. A workspace that edited `technician` or
  `viewer` before the device permissions existed keeps its edit, without them
  (admins hold every permission). Because `technician` and `viewer` now hold
  more, a custom role with `members.manage` but no device permissions can no
  longer add or change people in those roles, under the rule below.
- **Who can give what.** Having `members.manage` or `roles.manage` does not let
  a member reach admin. Only an admin can add a member as admin, move anyone to
  or from admin, or remove an admin. Everyone else can give a member only a role
  whose permissions they hold themselves, and can create or edit a role only so
  that it holds permissions they hold. Everyone else can also rename, demote or
  remove only a member whose role holds nothing they lack, so a member manager
  can't touch an admin or anyone stronger than themselves. They can also edit
  (a rename counts) or delete only a role whose current permissions they hold,
  so a role manager can't narrow or delete a stronger role. Nobody can change
  their own role or edit or delete the role they hold. An admin can demote
  themselves only while another admin remains. A refused change is a 403 with
  the code `forbidden` and a plain reason. A member whose role no longer exists
  can be given a role that does, and an admin can remove them. Any other change
  to them is a 409 `role_missing`.
- **Which tool needs what.** `session_create` needs `sessions.create`,
  `session_list` and `session_status` need `sessions.view`, `session_end` needs
  `sessions.end`, `device_list` needs `devices.view`, and every other tool needs
  `sessions.control` (`device_connect` also needs `sessions.unattended` to connect
  without asking or to take over). That includes the six restart and program
  tools: the role lets a person call them, and the team's rules decide what
  happens next. Controlling a
  full-control session is administrator-level on the customer's PC, so give
  `sessions.control` only to people you would trust with that.
- **A refused call** is a tool error: `you are not a member of this team`, or
  `your role does not allow sessions.control`. Removing a member takes effect on
  their next call.
- **The first member of `default` must be you, as admin.** If `DEPLOYMENT_ADMINS` is set,
  you must be listed in it. Add your MCP client's service token as a member at
  the same time, or it loses access. While the team has no members,
  `GET /api/v1/w/default` lists who has been calling, service tokens included.
- **The team log** records every change to members and roles. Each entry seals
  the one before it, so an edit, removal or reordering of an entry shows, unless
  it is among the newest entries: deleting the last few rows leaves a log that
  still verifies. The log API returns the latest seal as `head` (number and
  hash). Note it somewhere outside the relay now and then. That catches a
  truncated log, and one rewritten from some point onward. A normal read of
  `GET /api/v1/w/default/audit` checks only the rows it returns, and the row
  just before and just after them, and says so with `verified_scope: "page"`.
  Add `?verify=full` to check the whole chain.

Teams are managed through a small HTTP API, never through MCP tools, so text on
a customer's screen can't make an agent add a member. It is behind the same
Access app as `/mcp`. Send writes as JSON from a command-line client; the API
refuses any request with an `Origin` header, which a browser adds. For example,
with [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/applications/non-http/cloudflared-authentication/):

```sh
api=https://support.example.com/api/v1/w/default
cloudflared access login "$api"
cloudflared access curl "$api"                                  # you, your role, recent callers
cloudflared access curl "$api/members" -X POST -H 'content-type: application/json' \
  -d '{"identity":"you@example.com","role_id":"admin"}'          # the first member: you
cloudflared access curl "$api/members" -X POST -H 'content-type: application/json' \
  -d '{"identity":"<CF_ACCESS_CLIENT_ID>","name":"Claude Code","role_id":"technician"}'
cloudflared access curl "$api/members/tech%40example.com" -X DELETE -H 'content-type: application/json'
cloudflared access curl "$api/audit?limit=100"                 # checks the rows shown
cloudflared access curl "$api/audit?limit=100&verify=full"      # checks the whole chain
cloudflared access curl https://support.example.com/api/v1/w -X POST -H 'content-type: application/json' \
  -d '{"slug":"acme","name":"Acme Support"}'                     # a new workspace, you as its admin
cloudflared access curl https://support.example.com/api/v1/w     # the workspaces you belong to
```

The routes, bodies and errors are in
[docs/relay-v1-spec.md](relay-v1-spec.md#team-api-apiv1wslug).

## Working together

A technician, or their AI client, can bring a colleague into a live session, hand control over, and send a
session they cannot finish to a shared queue. It works on a saved PC's session and on a one-off link's, through four
tools (`people_list`, `session_participants`, `session_handover` and `escalation`) that the technician app calls too.
They are for members only. Details for MCP clients are in [docs/mcp-clients.md](mcp-clients.md#working-together-people_list-session_participants-session_handover-and-escalation).

- **Invite and watch.** The driver invites a colleague, who gets a notification and joins. A watcher sees the last
  full screenshot the driver or the agent took, with its age, and sends no commands. The people on a session, a pending offer and
  the last handover live in the session itself and end with it.
- **Hand over.** The driver offers control to a watcher for 2 minutes. They accept, and the old driver watches. On a saved
  PC the corner window shows the new driver. The session, its history and the owner's single approval carry over.
  Control never moves while the session is still waiting for the PC (`not_attached`).
- **The queue.** A technician puts a session or a PC in the queue with a note. Whoever is free claims it: a live
  session moves to them as the driver, anything else becomes theirs as a ticket naming the PC. A built-in agent task that
  finishes with "needs a person" puts its summary in the queue too. Notes and summaries are untrusted text.
- **No new access.** Watching and driving take `sessions.control` and its second factor. On a saved PC that was
  connected without asking the person at it, they also take `sessions.unattended` and its factor, else the error is
  `needs_unattended`. An invite checks the person's role, and their factor is checked when they join, see the
  picture or accept.
- **One-off links have a driver.** The member who makes a link drives its session until they hand it over or an admin
  takes it over, and a command from anyone else is refused. The person at the PC is never told who drives. Sessions made
  before 0.8.1 stay open until they end, at most 24 hours.
- **A watcher can still end the session.** A member holding `sessions.end` can end any session through MCP or the API,
  as before. The app shows a watcher Leave, not End session, but this is not an enforced boundary.

The design and the checks are in the [security model](security-model.md) and the
[spec](relay-v1-spec.md#people-on-a-session-and-the-escalation-queue).

## Sign-in

People sign in as themselves at `/auth/signin`, with Google, Microsoft or an
emailed link, and manage their account at `/account`. Sign-in is by invitation:
only a person who is a member of a workspace, or listed in `DEPLOYMENT_ADMINS`,
can sign in. Anyone whose role can control sessions or manage the team must also
set up an authenticator app (6-digit codes, with ten recovery codes), and enters
a code at each sign-in. Removing someone from the team, or their choosing
**Sign out everywhere**, ends their browser sign-ins on the next request.

A sign-in opens the account page: your email, your workspaces and roles, your
second factor, and sign out. It is also what lets an MCP client act as you: the
client sends you to the consent page at `/oauth/authorize`, which needs this
sign-in (see [MCP clients](mcp-clients.md)). The team API still admits only
Cloudflare Access logins and service tokens, and a sign-in cookie alone is not
accepted there or on the MCP addresses.

| Route | What it does |
|---|---|
| `GET /auth/signin` | the sign-in page; shows only the methods you configured |
| `GET /auth/google`, `/auth/microsoft` | start the provider sign-in; the provider returns to `.../callback` |
| `POST /auth/email`, `GET` and `POST /auth/email/confirm` | ask for an emailed link; open it; press the button to use it |
| `GET` and `POST /auth/factor` | set up, verify or replace the authenticator |
| `GET /account` | your account; `POST /auth/signout` and `POST /account/signout-everywhere` (which also ends every MCP client you approved) |

Setup for Google, Microsoft, email and the settings are in
[docs/sign-in-setup.md](sign-in-setup.md). Without `AUTH_SECRET`, or with no
`PUBLIC_ORIGIN` on a real host, the sign-in pages answer 503.
