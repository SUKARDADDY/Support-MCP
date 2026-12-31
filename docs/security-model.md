# Security model

This is the full security design. The README's [Security](../README.md#security)
section has the short version.

The customer runs a program that came from a link, so the design starts from
what that program may and may not do. The app is the default. Bullets that
apply to only one client say which.

- **Consent is always a click.** Full control is the default. The app first
  asks "Give support full control of this PC? Support can see your screen,
  control your mouse and keyboard, work through Windows security prompts and
  the sign-in screen, and keep working after a restart. Access ends when you
  click End session, or after 24 hours, and everything is removed." On **Allow**
  the question stays open, says "Windows will ask for permission to give
  support full control.", and Windows' own UAC prompt asks, with **No** as its
  default. The question is the prompt's owner window. Windows shows a UAC
  prompt on the secure desktop only for an app in the foreground, otherwise as a
  flashing taskbar button the customer may miss, and an app in the background
  (a start from a download or Explorer, or `request_full_control`) cannot take
  the foreground by itself. The customer's click on Allow gives it to the app.
  Allow does nothing for its first half second, so a click or typing meant for
  another window cannot press it; Escape, Enter or Space decline at once
  (**Don't allow** has the focus), which starts the one-minute cooldown. The
  app never answers UAC. The question is not a
  barrier against the operator: in normal mode the operator's `run` and screen
  tools work as the customer and can press Allow through UI Automation. UAC
  **Yes**, which only the customer can click on the secure desktop, is the
  consent to full control. When no UAC prompt would appear (the app already
  runs as administrator, UAC is off, or an administrator elevates without a
  prompt), the question is the only consent, and an operator in normal mode
  already has the customer's administrator rights. The question is modeless,
  so End session in the corner window works while it waits. While UAC shows on
  the secure desktop, only UAC itself can be answered; a prompt parked in the
  taskbar leaves End session usable. If the app stops waiting before the
  customer answers UAC (End session, the session ended, `request_full_control`
  unanswered for 110 s, the app closed), it withdraws the request: each attempt
  makes a named event with a random nonce, which only it may create, and the
  elevated installer goes ahead only if that event exists and is not set. The
  installer keeps it open and checks it again before it starts the service, so
  a withdrawal stops an install that already runs, and the app exiting after
  Yes (a sign-out) does not. Like the question, the withdrawal is no barrier
  against the operator: in normal mode the operator's code runs as the customer
  and could start a process outside the command's Job that holds the event. What
  holds is UAC **Yes**, which only the customer can click, and End session or
  `session_end`: the relay refuses the new service's `hello` for a session that
  ended. Until a withdrawn prompt is gone (answered, or dropped by Windows),
  `request_full_control` asks no new one, so only one prompt exists, and a No
  on it starts the cooldown. Windows drops an unanswered prompt after about
  two minutes and reports that as a No; the app counts only a No given within
  115 seconds of the prompt as a decline, so a dropped prompt starts no
  cooldown, also at the first start, which then still offers limited support.
  A prompt parked as a taskbar button is not dropped (measured for 8 minutes on
  Windows 11 and 7 on Windows 7), so a refusal because an earlier prompt is
  still open lasts until the customer answers that prompt.
  If the customer says No anywhere,
  or elevation fails, the app asks "Continue with limited support? Support can
  see your screen and control your mouse and keyboard, but not Windows
  security prompts." Every dialog has **Don't allow** selected by default, and
  the customer decides with a click. Don't allow on the last one ends the app
  with nothing installed.
- **The window shows that access exists.** The app's window stays on top in the
  bottom-right corner while support is connected. It shows a running timer and
  when the session ends by itself, turns blue while a command, file or screen
  operation runs, says "Paused while you use the PC" while the customer's input
  has the right of way, and has an **End session** button. It never shows commands, paths or
  output. End session, Alt+F4 and the taskbar Close all ask "End the session?"
  first. The PowerShell agent's window is different: it lists every command and
  file operation as it runs.
- **Full control is a temporary SYSTEM service.** UAC elevates a copy of the
  app that the app first puts alone in a new folder under the user's Temp, so
  nothing next to the download (an `.exe.config`, a DLL) loads into the elevated
  process. The app deletes that folder through handles: each level is
  opened as itself and checked, entries are opened relative to their folder, and
  a junction or link is removed, never followed. Copies left behind are swept at
  a later start only when the app runs without administrator rights. The elevated process reads its own file once, through a handle that stops
  anyone from changing or renaming it, and installs from those bytes. Between the
  copy and that read, another process of the same user could swap the copy. That
  is accepted: such a process already runs as the customer, and the threat model
  does not defend the customer from their own account. It creates
  `%ProgramFiles%\SupportMCP-<id>\` in one step with its final ACL (SYSTEM and
  Administrators only, inheritance off) and fails if anything exists there; it
  never adopts an existing folder. `%ProgramFiles%` comes from the registry, not
  from an environment variable the user could set, and Users cannot create,
  rename or delete anything in it, so nobody else can hold a handle to the
  folder or put a file in it. SYSTEM code never runs from Downloads or Temp. The service `SupportMcp-<id>` owns the
  relay connection and says `control: full`. It starts two processes on the
  console session: a helper with a SYSTEM token, which runs every screen
  operation and so reaches the secure desktop (UAC, the lock and sign-in
  screens, Ctrl+Alt+Del), and the corner window with the signed-in user's own
  token. The window's copy of the exe has no session settings, so the file a user
  can read holds no attach key. The service and the helper talk over a pipe only
  SYSTEM can open, and each checks the other's process id. The window's pipe is
  open to interactive users, never to the network, with the rights to read and
  write data but not to add a pipe instance. It serves only processes in the
  active console session, at most two connections per process, so another
  user's session (a user switch, Remote Desktop) cannot take its connections. It
  answers only a status read and `end`; anything else, or nothing for 5 seconds,
  closes the connection. Whoever is at the console can end the session through
  it, which is the point of the window. The window sends `end` on the connection
  it already holds until the service confirms the session ended; if it cannot
  reach the service it says "Cannot reach the support service." rather than
  claiming the session ended. Its reads time out, so it cannot hang there. Every pipe client allows the server to
  identify it only, so a process that took a pipe's name first cannot act as
  SYSTEM or as the user. The helper runs in a kill-on-close Job of the service,
  so it dies with it.
- **The window shows, it cannot stop code that runs as the user.** Code that runs
  in the customer's session can hide or cover the corner window. It shows that
  access exists; it does not enforce anything.
- **What full control can do.** `run` with `as: "user"` runs as the console
  user, with their elevated token when they are an administrator, in their
  session; with nobody signed in it fails with `nobody is signed in; use as:
  "system"`. After a user switch, `as: "user"` is whoever is at the console now.
  `as: "system"`, `put_file` and `get_file` run as SYSTEM. Because a user could
  aim SYSTEM at a protected file with a junction, a symbolic link or a second
  hard link in a path they control, `put_file` and `get_file` refuse a path
  with a link in it. Every folder of the path, from the drive down, is opened as
  itself, checked to be a plain folder with exactly its own path, and held so
  nobody can rename or replace it until the file is open. A missing folder is
  created one level at a time and checked before the next. The opened file must
  have exactly the requested path (and, to write, one name only). A file created
  by such an attempt is deleted again. Short 8.3 names fail
  this check too, so use the long path. `send_sas` sends Ctrl+Alt+Del through
  `SendSAS`. The installer sets `SoftwareSASGeneration` to allow services only
  when Windows would refuse it. Sessions on one PC share it: each records itself
  under `HKLM\SOFTWARE\SupportMCP` (SYSTEM and Administrators only), every change
  of that record holds one machine-wide mutex, and the last session to end puts
  the old value back, only if the value is still the one written. Nothing
  changes the record without the mutex. An install that cannot get it in 30 s
  goes on without the share, and `send_sas` then answers that Windows refuses
  it. A release that cannot get it keeps the session's entry and its backstop
  task, which tries again at the deadline and then every hour. The own-window
  guard of the helper covers the corner window the service started and the app
  that installed it, not every process that talks to the window pipe. UIPI no longer limits input, so support can work
  in windows that run as administrator. Commands keep the Job Object, its one
  second for a program the command did not wait for (as SYSTEM and as the
  user), and the output caps. `request_full_control` asks one prompt at a time,
  and not again within a minute after the customer declined. One that gets no
  answer in 110 s returns `the customer did not answer`, without the minute,
  and while its Windows prompt is still open the next request is refused.
- **Normal mode.** Without full control, screen capture, mouse, keyboard and UI
  Automation run inside the customer's own process and desktop session, with the
  customer's token. It cannot see or operate the secure desktop, it cannot run as
  SYSTEM, and it refuses to click or type into a window that runs as
  administrator, because Windows would drop that input. The window says
  "Running without administrator access." `hello` reports `control: normal`. The
  relay refuses `run` with `as: "system"`, `block_input` and `send_sas` unless
  the stored control is `full`, and the app refuses them too.
- **Locking the customer out is short and visible.** `block_input` blocks the
  physical mouse and keyboard for at most 10 minutes per call, then it lifts by
  itself. The corner window says "Support has locked your mouse and keyboard.
  Press Ctrl+Alt+Del to unlock." Ctrl+Alt+Del always lifts it (Windows
  guarantees that), and it stays off until the operator calls it again.
  `session_status` shows `input_blocked_until`.
- **Customer input wins.** Input from the operator fails with `customer is using
  the PC; try again in a few seconds` for 3 seconds after the customer last
  used the mouse or keyboard. The app finds the customer's input with low-level
  hooks that see only physical events. Windows removes a hook that times out,
  without telling the app, so the app also compares `GetLastInputInfo` with the
  time of its own last injected input, and a later input counts as the
  customer's. That time is only as fine as the system clock (about 15.6 ms), so
  the app also treats a key or mouse button that is down while it holds none as
  the customer's. Typing checks all of this during every 20 ms gap and right
  before each character, and stops within a few milliseconds. If the hooks did
  not install, the app first sends one harmless key (F24) to prove that the
  last-input time follows its own input, and refuses all input if it cannot
  prove it. Screenshots, UI reads and commands are not paused. The app refuses
  to click its own windows and refuses keys, typed text and `ui_tree` while one of
  its windows has the keyboard focus (`the support window has the keyboard focus;
  click another window first`). It checks the focused window again before each
  key and each typed character, so an input also stops if the customer moves the
  focus to the support window in the middle of it. The corner window never takes
  the focus by itself: it has `WS_EX_NOACTIVATE`, so it does not activate when it
  appears or changes, and its buttons do not take keyboard focus, so a click on
  Tuck or Expand does not activate it. It keeps its taskbar button
  (`WS_EX_APPWINDOW`), and the taskbar's Close and Alt+F4 still ask "End the
  session?". Only asking to end activates it, so the customer can answer. When
  the customer answers Keep connected (or presses Escape), the window gives the
  focus back to the window that had it before, as long as it still exists and
  the support window still holds the focus and the customer has not left it while
  the confirm was open. It checks that the window is still the same visible,
  not minimized window (same process and thread). Tucking the window while the
  confirm is open does the same. The dialogs (consent, the limited-support
  question, the full-control confirm) and the two confirm buttons take keyboard
  focus, so Tab and Enter work. The app does not move the focus for support. The customer pause covers input only: screenshots, UI reads
  (`ui_tree`) and commands are not paused.
  Typing, key sequences and drags also stop at once when the session ends or the
  customer starts using the PC, and a drag releases the mouse button first.
  While `block_input` holds the customer's input, the pause does not apply.
  Under full control the hooks move to whichever desktop is shown. A key or
  mouse button that the app pressed and whose release a desktop switch swallowed
  (Escape on the Ctrl+Alt+Del screen, a click on Yes in UAC) never counts as the
  customer's, and the app releases it on the desktop shown now. Any key that
  reads down for 10 seconds while no input at all reaches Windows is treated as
  stuck: a key the customer holds repeats, so it keeps pausing support.
- **A secret is typed, never kept.** `type_secret` types into the focused field
  in normal mode too. The relay logs only the word `type_secret`, not even a
  length. It does not return the text. If the app reports a failure, the relay
  drops the app's error text and returns `type_secret failed`, so a secret can
  not come back inside an error. The screenshot that follows shows what the field
  shows, so the operator should pass `screenshot: false` unless the field masks
  its input.
- **Elevation only with the customer's click.** The manifest is `asInvoker`.
  The app asks Windows for elevation in two places only: at its start, and for
  `request_full_control`, both through `--elevate-install` and UAC. The relay
  never asks for elevation by itself. If the customer started the app as
  administrator and then chose limited support, the dialog says commands run
  with administrator rights, the window says "Running with administrator
  rights.", and `session_status` reports `elevated: true`.
- **No elevation by the PowerShell agent.** The agent refuses to start if its own process is elevated.
  If the customer pasted into an admin console, the bootstrap starts the agent
  through a one-shot scheduled task at the limited run level. With UAC turned
  off, or on the built-in Administrator account, that task still gets a full
  token. The agent then removes everything it installed and exits, and the
  logon entry is only written after the elevation check passes. When admin
  rights are needed, the operator can ask Windows for a UAC prompt, and the
  customer decides whether to click Yes.
- **Session codes can't be guessed.** A one-off session's code is 16 base32
  characters, 80 bits, single use, and valid for 10 minutes. The customer pastes
  it and never types it, so its length costs nothing. A saved-PC pairing code is
  the one code a person types, so it is different: see the "Saved PCs and
  pairing" rule below.
- **Link previews can't use up a code.** Slack, Teams, WhatsApp and Telegram
  fetch links with a plain `GET`. The download page is served on `GET` and never
  touches the code. Only a `POST` from the page's button consumes it, and the
  relay accepts that `POST` only when its `Origin` header is the relay's own
  origin. The page sends `Referrer-Policy: same-origin` so browsers keep that
  header on the click, `Cache-Control: no-store`, and a content security policy
  with `default-src 'none'`, no scripts and `form-action 'self'`. A second click
  gets a "This support link was already used" page, not a second file. For the PowerShell
  link, the relay serves the script, and consumes the code, only when the
  `User-Agent` contains `PowerShell/`, which is what `irm` sends in Windows
  PowerShell 5.1 and PowerShell 7. Any other request gets a `Write-Host` line
  telling the reader to paste the command into PowerShell. That check protects
  the code from bots, not from someone who sets the header on purpose.
- **A code only works for its own client.** A code minted for the app cannot be
  used up by `irm`, a PowerShell code cannot be used up by the download page,
  and a session refuses the other client's transport.
- **A Mac redeems its code over JSON, and a web page cannot.** The Mac join app
  cannot carry a session key inside its signed file, so it calls
  `POST /j/<code>/redeem`. The relay refuses a request with any `Origin` header,
  one that is not `application/json`, and one without `X-Support-Client:
  macos-app-1`. A web form can send none of those without a preflight, which the
  relay never answers. The same code is single use: a code the Windows button
  used up cannot be redeemed, and the other way round. The app shows the relay
  and the session's label before it redeems, joins only the relay it was built
  for, runs as the signed-in person with limited control, and resets its own
  Screen Recording and Accessibility grants when the session ends.
- **https only.** The script and the app both carry the attach key and run the
  whole session over the origin they were served from, so the relay builds that
  origin as `https://<host>` for every host except `localhost` and `127.0.0.1`.
  A PowerShell `/j` request over plain http gets a `Write-Host` line asking for
  the https link, an app `/j` request gets a 403, and the code stays unused in
  both cases. `/ws` and `/agent` over plain http get a 403. The app also refuses
  to run against any origin that is not https, loopback excepted.
- **The attach key never goes in a URL.** It is 32 random bytes, sent only in
  the `X-Attach-Key` header so it stays out of access logs, and the relay
  stores only its SHA-256. A request with the key in the query string is
  rejected. The app's copy of the key lives in the downloaded file, which is
  specific to one session. `/agent` also rejects any request that carries an
  `Origin` header, any body that is not JSON, and any body over 750,000
  characters.
- **Nothing served can be injected into.** Every value substituted into the
  PowerShell template is checked against a hex, base32 or URL pattern before it
  goes into a single-quoted literal. The script runs inside `& { ... }` so
  nothing leaks into the customer's console session. The values appended to the
  app are checked the same way before they are written as JSON.
- **The operator endpoints sit behind Cloudflare Access.** `/mcp`, `/w/<slug>/mcp`
  and the team API under `/api/` all check the Access JWT in the relay itself: RS256
  signature, `aud`, `iss`, `exp` and `nbf` with 60 seconds of skew. It caches
  signing keys for an hour and allows at most one forced refetch per minute
  when it sees an unknown `kid`. A browser sign-in cookie is not a credential
  on these addresses. Requests carrying an `Origin` header get a 403
  and non-JSON bodies (every team API write) get a 415, which blocks cross-site
  requests from a logged-in browser. All of these refusals come before the relay
  reads any session or team data. The MCP addresses also take an OAuth bearer
  token (below), and answer a missing or failed credential with 401. The team
  API does not take bearer tokens. With OAuth, the MCP addresses may sit under a
  second Access app (`support-mcp-mcp`) that gives a service token an Access
  login and bypasses everyone else. `ACCESS_MCP_AUD` names that app. On the MCP
  addresses only, an Access login for either `ACCESS_AUD` or `ACCESS_MCP_AUD` is
  accepted, with the same signature, issuer and expiry checks. The team API
  accepts `ACCESS_AUD` only, and an empty `ACCESS_MCP_AUD` changes nothing. A
  saved PC's four addresses under `/device/` are public and sit under none of
  these Access apps, because a PC has no Access login; they have their own rules,
  below. So does `/install`, the setup page and download that a PC's owner opens
  from a link, and where a saved PC downloads its updates.
  Access session revocation does not apply on a bypassed path. There the relay's
  own checks are the gate: the JWT or the OAuth token, and the role check on
  every tool call.
- **Each tool call is checked against the caller's role.** The relay keeps the
  `default` workspace and any number of created ones, each with its own members
  and roles in a D1 database. The workspace is the address the call arrived on:
  `/mcp` is `default` and `/w/<slug>/mcp` is that workspace. A slug that was
  never created answers every tool call with `workspace not found`, whoever
  asks, and a malformed one is a 404, as is `/w/default/mcp`. A caller Access
  admits can tell a created slug from one that was never created: the first
  answers "you are not a member of this team" (403 `not_member` on the API),
  the second "workspace not found" (404). A slug's name is not treated as a
  secret.
  A member is an identity from the Access JWT: a person's email, or a service
  token's client id. Identities are compared trimmed and lowercased. One table
  in `src/permissions.js` maps every MCP tool to the permission it needs, and a
  test fails if a listed tool is missing from it. The check runs on
  `tools/call` only, before the call reaches a session, and it sees only that
  permission key, never the tool's arguments. A non-member gets the tool error
  `you are not a member of this team`, and a member whose role lacks the
  permission gets `your role does not allow <permission>`. Removing a member or
  changing a role takes effect on the next call. The roles are `admin` (every
  permission, fixed), `technician` (create, view, control and end sessions) and
  `viewer` (view sessions, read the team log), and admins can edit the last two
  and add their own.
- **Managing members or roles does not reach admin.** Only an admin can add a
  member as admin, change anyone to or from admin, or remove an admin. Anyone
  else can give a member only a role whose permissions are a subset of their
  own. They can create or edit a role only so that it holds permissions they
  hold, and they can't edit or delete the role they hold. Anyone else can also
  change (a rename counts), demote or remove only a member whose role holds no
  permission they lack, which leaves every admin to admins. They can edit (a
  rename counts) or delete only a role whose current permissions they hold, so
  they can't narrow or delete a stronger role. Nobody can change their own
  role. An admin may demote themselves, but only while another admin
  remains. The relay checks these rules when it plans the change and again in
  the SQL that commits it, against the actor's role, the target's role, the
  edited role and the roles' permissions as the plan read them, so a change
  that lands between the read and the commit (the target promoted, a role
  widened, the actor demoted)
  can't slip a change through. A refusal is a 403 `forbidden` and writes no log
  row.
- **Only deployment admins create workspaces, and each starts with its admin.**
  `POST /api/v1/w` is refused with 409 `no_deployment_admins` while
  `DEPLOYMENT_ADMINS` is empty, and with 403 for an identity not listed in it.
  One batch writes the workspace, its first admin (the caller) and the first two
  log rows, so a created workspace never exists without an admin. Its slug is the
  table's primary key, so two creations of one slug cannot both land.
- **Only `default` is ever open.** The next bullet describes open mode. It
  applies to `default` alone. A created workspace that somehow has no members is
  closed: nobody holds any permission, and nobody can add themselves as its first
  admin.
- **The `default` team is open until its first member.** With no members, every caller
  Access admits holds the session permissions (`sessions.create`,
  `sessions.view`, `sessions.control`, `sessions.end`), as before teams existed
  (not `sessions.unattended`),
  and the relay records who called so an admin can add them. It writes a
  caller's row at most once a minute. While the team is open nobody holds a
  team permission: editing or adding a role, or changing or removing a member,
  is refused with 409 `first_member`, so nothing a stranger writes can persist
  into the roles that turn on later. Reading the workspace and the role list
  still works. One write from a stranger is allowed in any workspace, open or
  closed: an owner-started install can leave a waiting PC and its
  `device_requested` log row, at most 20 requests an hour and 20 waiting at once
  per workspace. A waiting PC can only check in or leave, and it disappears after
  24 hours. So a stranger who can reach `/device/` can cause up to 20
  `device_requested` log rows an hour, and `device_left` rows when that PC
  leaves (the same cap bounds them), and a waiting PC's check-ins are unlogged
  writes of its details, at most once a minute. The first member must be the caller, as admin. Two callers racing
  to add it get one winner, and the other is then refused as a non-member. When `DEPLOYMENT_ADMINS` is set, only an identity it lists
  can be that first member, which stops any other Access user from racing to
  claim the team. Once there is a member, a caller who is not one is refused,
  and that includes an MCP client whose service token was not added. The last
  admin can't be removed or demoted.
- **Controlling a session is administrator-level.** On a full-control session,
  `put_file` and `get_file` run as SYSTEM and screen control can click Yes on a
  UAC prompt, so a separate SYSTEM permission would not hold. Give
  `sessions.control` only to people you would trust as an administrator of the
  customer's PC. On a saved PC the team's rules narrow five actions and the
  protected folders (see [Rules and approvals](#rules-and-approvals)), but a raw
  `run` and the screen tools stay administrator-level, so the rules are not a
  reason to hand out `sessions.control` more widely.
- **Saved PCs and pairing.** A workspace keeps customers, sites, saved PCs and
  custom fields in D1, every row keyed by workspace. The relay reads none of the
  text in them to decide who may do what. It reads one thing from them: the
  customer a PC's site belongs to, so it can find that customer's rules (see
  [Rules and approvals](#rules-and-approvals)). These rules hold:
  - *A typed code is longer than a pasted one.* A technician's pairing code is 10
    characters from a 32-letter alphabet without 0, 1, I and O (50 random bits),
    shown as `ABCDE-FGH23`. It works once and dies after 10 minutes. The owner
    types it, so it cannot be 80 bits, and it cannot name its workspace, so the
    relay looks it up by its keyed hash across every workspace. With at most 20
    live codes in each of at most 501 workspaces (about 10,000), a random guess
    hits about 1 in 10^11. Keep a Cloudflare rate-limiting rule on `/device/` (see
    [Deploy](deploy.md), "Harden the zone") so guessing stays out of reach. A code that is unknown, used or
    expired gets the same answer. A code carries its creator's authority: it
    redeems only while that person still holds `devices.manage` in the
    workspace, checked when it is typed and again at commit, so removing the
    person or their permission ends their live codes.
  - *What pairing stores.* The code is stored only as `HMAC-SHA-256` under a key
    derived from `AUTH_SECRET`, and never logged. A PC's key,
    `smd1.<workspace>.<device id>.<secret>`, is shown to the PC once. Only the
    SHA-256 of its 32-byte secret is stored, compared in constant time, and a
    wrong key, an unknown PC, a removed PC and a malformed key all get one 401.
    A waiting PC's six-digit number is stored as a keyed hash too, and shown only
    to the PC. Without an `AUTH_SECRET` of at least 32 characters the pairing
    routes answer 503. The code, the key and the number appear in no log row.
    Rotating `AUTH_SECRET` ends every live pairing code and every waiting PC's
    number, because both are keyed hashes; device keys are a plain SHA-256 and
    are unaffected.
  - *A key never goes in a URL.* The PC sends it in `Authorization: Bearer`, and
    a `?key=` or `?code=` in the URL of a `/device/` request is refused. (The
    install link is a different address and does carry a code: see below.) The
    four addresses are POST only, https only (loopback excepted), refuse any request with an `Origin`
    header, take only JSON of at most 8 KB, and carry `"protocol": 1` in every
    request and answer so a later version can coexist. The update download is not
    one of them: it is `POST /install` with the relay's own `Origin`, as the setup
    page's button sends it, and it carries no key.
  - *An owner-started install needs a technician.* The PC joins as waiting and
    can only check in or leave. A technician approves it by typing the six-digit
    number the owner reads out. It is gone after 24 hours. A wrong number is
    refused (403 `confirm_wrong`) and not logged. Only holders of
    `devices.manage` can try one. There is no attempt counter, so the limits are
    that permission, the 24-hour life of the wait, and the one-in-a-million
    chance of a blind guess.
  - *`/device/pair` with a workspace slug says whether the workspace exists* (404
    against 202 or 409). Slugs are already public addresses, as the protected
    resource document shows.
  - *Uninstalling revokes.* A PC removes itself with `/device/leave`, which
    deletes its row and so its key. A technician with `devices.manage` can remove
    any PC the same way. Either takes effect on the PC's next request.
  - *Access mode.* A technician with `devices.manage` can set a PC to `ask`. Changing
    it from `ask` to `any` also needs `sessions.unattended`, which only admins hold by default
    (403 otherwise, checked again when the change commits), because `any` lets
    technicians in without asking the person at the PC. Either way the PC's
    doorbell is rung. The log records who and the old and new mode. A
    technician cannot change the control level or the name; a request that sends
    either is 400, not ignored. On the PC the switch is one way: anyone signed in
    can turn `ask` to `any`, and nobody at the PC can turn it back (see "A saved
    PC installs a permanent service" below).
  - *The owner contact is the team's.* Only a technician with `devices.manage`
    sets or clears a PC's owner contact. A PC that sends one to `/device/pair` or
    `/device/update` gets 400 `bad_request`, so a person who holds the PC's key
    cannot overwrite what the team recorded. The log names the field, never the
    value.
  - *The owner hears of a session that did not ask.* When a session that
    connected to a saved PC without asking ends, and the PC's owner contact is
    exactly one email address, the relay mails that address once, through the
    sign-in mail provider. A session the person at the PC approved sends
    nothing. The mail names who connected, the team, the PC, and when the session
    started and ended. It holds no command, path, note or summary. A PC gets at
    most 5 such mails in 24 hours, counted from the team log's
    `device_session_started` rows. The Session stores that it has told the owner
    before it reads or sends anything, so a retry or a restart never sends a
    second mail, and a failure means none. The session log records `sent`,
    `capped` or `failed`, never the address. The mail is a notice to the owner,
    not a guard against the team: a technician with `devices.manage` can change
    or clear the contact (the team log names the field, not the value), and the
    team log records every session either way.
  - *An install link carries a working code.* A technician's link,
    `/install?code=ABCDE-FGH23`, is a pairing code in a URL. The code can land in
    the browser's history, in a chat app's link preview (the preview fetches only
    the setup page, which never checks or uses the code) and in the relay's own
    request logs. Whoever uses it first within its 10 minutes pairs their PC, and
    the real owner then sees that the code did not work. The code is still single
    use and still dies after 10 minutes. Send the link over a channel you trust,
    and ask for a new one if the owner says the code failed. The team's link,
    `/install?workspace=<slug>`, carries no secret: a PC that joins through it is
    a waiting PC until a technician approves it.
  - *Custom fields never grant access, and are untrusted text.* A field value is
    plain text of at most 500 characters. Only team members with `devices.manage`
    write it; a PC cannot. What a PC reports or sets about itself (its name,
    Windows version and machine name) is untrusted text too, and
    shows beside the field values. Treat all of it as you treat session output:
    it may try to steer an agent that reads it later.
    Customer contact details need `devices.view`, which the technician and viewer
    roles hold and a session-only role does not.
  - *Check-ins are not logged.* A PC's last-seen time and unchanged details are
    written at most every five minutes, like the callers table, and a changed
    detail at most once a minute, so a PC cannot force a write on every
    check-in. Everything else about a customer, site, field or PC is a logged,
    guarded change that re-checks the actor's permission at commit.
  - *The log names customers, sites and PCs.* A log detail holds the ids and
    names of the records it concerns, never a code, a key, a contact or a field
    value. Anyone with `audit.view` reads those names, so a viewer role sees
    customer and site names there even without `devices.view`.
- **A saved PC installs a permanent service.** This is the one place the app
  stays on a PC after a session. A one-off support link is unchanged, and
  nothing here touches it. The install for one Windows account, without a
  service, has its own rules below ("A saved PC for one Windows account").
  These rules hold for the install for the whole PC:
  - *What the install puts on the PC, and where.* The owner runs the setup, and
    one Windows permission prompt elevates it. It creates
    `%ProgramFiles%\SupportMCP` (the path comes from the registry, as for full
    control), and in it `support.exe`, the device record `device.json` and the
    local history `history.json`. After an update the folder also holds the new
    version as its own file, `support-<version>-<8 hex>.exe`, the previous one, and
    the update record `update.json`. It registers a Windows service,
    "Support device service" (`SupportMcpDevice`, LocalSystem, automatic start,
    restart on failure, a quoted path), a tray startup value `SupportMcpTray`
    under `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run`, and an entry
    under `...\Uninstall\SupportMcpDevice` that Windows Settings > Apps (Control
    Panel on Windows 7 and 8.1) shows.
    It does not touch `HKLM\SOFTWARE\SupportMCP`, which one-off sessions share,
    and it uses names different from theirs, so a saved install and a one-off
    session on the same PC do not step on each other.
  - *It reuses the one-off install's hardening.* The elevated step runs from a
    copy the app stages alone in a new Temp folder, turns on the safe DLL search
    (no DLL loads from the current folder), reads its own file once through a handle that denies writing and renaming,
    and installs only if the wizard that started it is still waiting for the
    answer, so a late Yes after the wizard closed installs nothing. The wizard
    passes its answers to the elevated step as one argument and takes the outcome
    back as an exit code, so no file in a user folder carries either. If any
    step fails after the PC paired, the install tells the relay to forget the PC
    and removes what it made.
  - *Who can hold the key.* The PC's key is held only by SYSTEM or by an elevated
    administrator process. The app files (`support.exe` and any version file) are
    readable and runnable by users, because the tray and the uninstall run from
    them, but they carry no key and users cannot change them. The folder, the
    device record, the history and the update record are readable only by SYSTEM
    and administrators (inheritance off). The key is never in a URL, a command line,
    a log, the tray or a file a standard user can read.
  - *Consent at setup.* The wizard asks for the PC's name, then how support may
    connect ("Ask me each time" or "Connect any time (unattended)") and how
    much control (full control or limited support). Nothing is preselected for
    either, so the owner must choose. The Windows permission prompt is the
    second consent. No other path installs a saved PC.
  - *The service checks in, rings, and installs only signed releases.* It
    contacts the relay with the PC's key, keeps a doorbell open so the relay can
    tell it to check in at once (below), and writes local history. It never reads
    a session footer. It runs a command, takes a screenshot or opens a file only in
    a session that its own record at the relay points at, as "Connecting to a saved
    PC" below describes. It also installs new versions of itself, but only releases
    signed with the project's release key, below. Since 1.0.0 it also holds the
    team's rules for the PC, checks every action against them and refuses what
    they forbid, as [Rules and approvals](#rules-and-approvals) describes. A
    saved-PC session can only be started on a PC that runs 1.0.0 or later, so none
    reaches a PC that cannot enforce them.
  - *Updates come signed, and only forward.* A release note (version, the exe's
    SHA-256 and size, and a date) is signed with an ECDSA P-256 key that is kept
    offline in a secrets manager and read into the signer only at deploy time. It
    never reaches the relay, Cloudflare or CI. The relay passes the signature on
    and checks nothing; the PC checks it against the public key built into the
    app, refuses any other form of note or signature, and takes only a version
    newer than its own that has not failed on it before. It downloads the app from
    `/install` and keeps it only when its size and SHA-256 match the signed note.
    So a relay, or anyone who controls it, can offer a release or hold one back,
    but cannot make a PC run anything the key did not sign, or go back to an older
    signed release. What it can do: answer a new version's check-in with a 426
    or another refusal, so that version rolls back and is skipped from then on
    until a newer release; and hold updates back. Both are accepted. A release reaches 10% of
    PCs for a day, then half for a day, then all, by a group derived from the
    release and the PC's id, and `UPDATE_ROLLOUT` pauses it or pins a share.
  - *How a version is swapped.* The service writes each version as its own file
    in the locked folder, with the users-may-read-and-run ACL applied when the
    file is created, so nobody else can change it at any point. It reads the file
    back through a handle that denies writing and holds it until the switch. A
    SYSTEM child of the service then points the service, the tray's startup value
    and the Apps entry at the new file and starts it. Nothing is staged in a
    folder users can write, and no file is renamed, so a user holding the old file
    open blocks nothing. While the new version is on trial, every failure of the
    service (a crash, or a stop with an error) runs the old file's rollback, also
    after a restart. The new version must also get a healthy answer to a
    check-in within 4 minutes: a 200, a 202 or a 401 keeps it; a 426 or any
    other refusal rolls it back at once. With no network or a server error it
    tries again every 30 seconds, and near the deadline a PC still without a
    network keeps it, since that is not the version's fault. A watcher started
    from the old file rolls back a trial still open at the deadline. The switch
    starts one; after a restart the new version starts another at its own start
    and gets a fresh 4 minutes, so a version that never finishes a healthy
    check-in is rolled back even across restarts. Only SYSTEM starts these
    steps, and only the service (or its failure action) does. A rollback that a
    restart cut short is finished at the next start, and a record that names
    neither the running file nor the old one and is 10 minutes past its deadline
    is cleared. A version that fails is recorded on the PC and never tried
    again; one whose service never ran (a restart before the switch finished)
    does not count as failed. The owner sees only history lines and the version
    in the tray: no prompt and no window. One-off session apps never update
    themselves.
  - *A signed-in user can delay a rollback, not stop it for good.* The old file
    is readable by every user, so a user can hold it open without sharing and
    the old service then cannot start. The rollback keeps trying to start it for
    5 minutes, with a growing wait between tries, while it holds the setup lock
    (so an uninstall meanwhile says "busy"). If the user still holds the file
    after that, the service stays stopped until the next restart, when Windows
    starts it as usual. The user gains no control over the PC or the service
    this way; it is a local denial of service of the support app only, and it
    lasts until the next restart at most.
  - *If the release key is lost or exposed.* PCs cannot be moved to a new key
    without a release signed by the old one: a release that carries the new public
    key moves them. Without the old key, each PC needs a reinstall. Keep the key
    where only a machine account you control can read it. Self-hosters who build
    their own app put their own public key in `release-key.pub` and in
    `ReleaseKey.ProjectKey`, sign with their own key, and are never offered a
    release signed by anyone else's.
  - *The status pipe.* The tray talks to the service over the pipe
    `SupportMcpDevice-ui`. Only SYSTEM can create instances, it is closed to the
    network, and interactive users can read and write data on it. It serves
    every signed-in session, with a cap of two connections per process (the tray
    keeps to it with a gate of two). It answers four requests and nothing else:
    read the status, refresh now (at most once every 30 seconds), turn the access
    mode to "any time", and end the live session (`end_session`, which works only
    for a caller in the Windows session the service serves, and ends it with the
    reason `owner`). Any other message closes the connection. The status shows the
    PC's name, mode, state and history, and, while a session is live, who is
    connected and since when; any signed-in user can read that, as they can see
    the tray. It also carries the random part of the uninstall event's name. No
    request turns the mode back to "ask each time", and the service never sends
    that mode on its own. The tray's pipe client allows the server to identify it
    only, and trusts only a server in session 0, so a process that took the pipe's
    name first cannot act as SYSTEM or as the user.
  - *Names in the `Global` namespace are checked, not trusted (issue #22).* Any
    signed-in user can create a `Global` mutex or event before the service or the
    installer does, with an access list of their own, and Windows then opens theirs
    and ignores the one we ask for. So an existing object is used only when SYSTEM
    or Administrators own it. An owner that cannot be read, or an object this
    account may not open at all, counts as hostile. This covers the setup mutex
    (one install, uninstall, update switch or rollback at a time), the SAS mutex
    and the uninstall event. A hostile setup mutex stops an install or an uninstall
    with "Another program is blocking Support. Restart the PC and try again."; a
    hostile update lock holds the update back; a hostile SAS mutex is skipped as
    busy (the session still runs, and `send_sas` says Windows refuses it). The
    uninstall event has a random name per install, kept in `device.json` and
    given to trays in the status frame; the service picks a new name when someone
    else holds it, and a tray or the uninstaller opens only an event SYSTEM or
    Administrators own. So a squatter's event cannot quit the trays early or hide
    an uninstall from them. A squatter can still refuse the install or the
    uninstall by holding a name, and then the PC is not changed.
  - *Anyone signed in can turn on unattended access.* The one-way rule is a
    decision by the project owner. The tray asks "Allow support to connect any
    time?" and says the owner cannot undo it from this PC. That prompt is not
    a barrier: every interactive user may send the request, including a standard
    user or a guest, and Windows asks for no administrator prompt. Once it is
    "any time", nobody at the PC can turn it off. Only a technician with
    `devices.manage` (through the team API) or an uninstall can end it. The
    tray says so plainly ("Only your support team can change this."). While the mode
    is "ask each time", the tray and the wizard say "Your support team's admins can
    change this.", because the team's admins can change the mode. The rule
    is the app's, not the relay's: `/device/update` takes either mode from the
    holder of the key, and only SYSTEM or an elevated administrator process holds
    it. A technician who holds `sessions.unattended`
    can then connect to that PC without asking, so weigh this before you use a
    saved PC where a stranger can sign in.
  - *Uninstall revokes and removes.* Uninstalling from Settings > Apps or the
    tray asks for one Windows permission prompt. It runs from a temporary copy,
    so nothing in the install folder stays open. It tells the relay to forget the
    PC (`/device/leave`, so the key stops working), sets the PC's uninstall
    event so every tray exits, and ends any left that were started from any app file in the folder,
    stops and deletes the service, and deletes the startup value, the Apps entry
    and the folder, with every version file and the update record in it, with the
    junction-safe delete the one-off cleanup uses. Anything still locked is
    deleted at the next restart. A version file still in use after an update
    is renamed first and only the new name is queued, so a later install of
    `support.exe` is never deleted by a queued removal. While an update's trial
    is open it changes
    nothing and says "Support is finishing an update. Try again in a few
    minutes." If the relay cannot be
    reached, the PC is still removed locally, the key stays valid on the relay,
    and the team must remove the PC from their list to end it.
- **A saved PC for one Windows account.** The setup's third choice, "Limited support,
  only for me", installs Support for the signed-in account without an administrator.
  It is an honest, visible option for a person who has no administrator, and never a way around an
  organization's controls. These rules hold:
  - *What it does not protect.* **Any program that runs as that user can read the PC's
    key, change the app's files or stop it.** The folder belongs to the user, and DPAPI
    opens the key for every program of that account. So the PC-side checks (the
    rules, the hidden programs, asking first, the policy value) are only as strong as
    the account. The relay's checks are not affected. A key taken this way reaches only this PC's own record and
    session, as every PC's key does. For a PC that must hold the
    rules against its own user, install Support for the whole PC.
  - *Always limited, never elevated.* The control level is `limited`. The app ignores
    a check-in or a `device.json` that says `full`, and the relay refuses a full-control
    `hello` from a PC recorded as limited. The setup and the background process refuse to run with an
    administrator's elevated token (UAC off for an administrator, the built-in
    Administrator, "Run as administrator"), and say why. An administrator's filtered token under UAC is a
    normal user token and is accepted. They also refuse a Windows session that belongs to another account,
    so "Run as different user" cannot put one person's Support on another person's screen.
  - *What it puts on the PC.* `%LOCALAPPDATA%\Programs\SupportMCP`, open to that user, SYSTEM and
    Administrators with nothing inherited, and the `HKCU` values
    `...\Run\SupportMcpTray` and `...\Uninstall\SupportMcpDevice`. Nothing goes to `HKLM` or
    Program Files, and there is no service or scheduled task. The key in
    `device.json` is protected with DPAPI for the current user, so a copy of the file is
    useless on another PC or to another account.
  - *How it runs.* `support.exe --user-agent` does the service's work as the user, in the user's own Windows
    session, and only while that session is active. After a switch to another user or a
    Remote Desktop disconnect it declines new sessions, and a live one refuses all work (commands, files, the screen and programs) until the person is
    back, because they cannot see the corner window meanwhile. What already runs at that moment is not cut off. One runs per user. The tray starts it at sign-in and
    again after it ends, after 2 seconds and then a wait that doubles up to 5 minutes. A sign-out or a
    restart ends it. A session the person allowed is joined again after the next sign-in without a new question,
    as the service does after a restart.
  - *Names other accounts cannot use.* Its pipes, events and mutexes carry the user's SID, and
    their access lists admit that user only (the mutexes and events also SYSTEM and Administrators).
    Another account can still take a `Global` name or a pipe name first. An object is used only when this user,
    SYSTEM or Administrators own it, and the tray, the wizard and the corner window talk only to a
    process of the same user. A squatter can stop it from starting, not read it or steer it.
  - *Updates.* The same signed note, version, size and SHA-256 checks, and the same trial. The switch, the deadline watcher and
    the tray stand in for the service's failure action: a new version that does not start, ends or is refused is
    undone and never tried again. The `HKCU` entries move to a new version only when its trial is committed, so a restart in the middle starts
    the old tray, which can undo it. The files are in a folder the user can write, unlike the locked folder of the service, so
    the check protects against a bad download and not against the user's own programs.
  - *The organization decides.* `HKLM\SOFTWARE\Policies\SupportMCP`, DWORD `DisableUserInstall` = 1,
    forbids it. The setup refuses, and a running install ends its session, closes its doorbell, stops checking in and
    says so in the tray. It reads the value at start, before each check-in and session, at least
    every 30 seconds between them and every 2 seconds during a session. A policy key the account may not
    read counts as forbidden. The app never writes there. It is a setting the app honours, not
    a barrier: AppLocker or App Control for Business is what stops a program. When one of those, or an antivirus, blocks the
    app, the setup says that it did not finish, removes what it made and tells the relay to forget the PC. It never tries another way.
  - *Uninstall.* From Settings > Apps or the tray, with no Windows permission prompt. It tells the relay to forget the PC, ends the
    session, the background process and the tray, and removes the entries and the folder.
- **Connecting to a saved PC.** A technician's agent connects with
  `device_connect`; the PC's own service decides what happens next. A one-off
  link is unchanged. These rules hold:
  - *The relay can only add asking.* A PC asks the person at it whenever its own
    saved setting is "ask", and also whenever the relay's session says `ask`. The
    relay says `ask: false` only for a PC set to "any time", and only when the
    caller holds `sessions.unattended` and did not pass `ask:true`. A caller
    without that permission is not refused: the person is asked. A PC set to "ask
    each time" asks for every session, whoever connects. The permission is checked
    in the tool after the PC is read and again when the claim commits, so a role
    that loses it in between gets the prompt, not a skipped one.
  - *`sessions.unattended` is its own permission.* "Connect to a PC without asking
    the person at it, and switch a PC to any time." Admins hold it; the
    technician and viewer roles do not. It needs a second factor like
    `sessions.control`. Open mode (a `default` team with no members) grants every
    `sessions.*` permission except this one, which is excluded by name, and a test
    keeps it so. Switching a PC to "any time" in the team API needs it as well as
    `devices.manage`; switching to "ask" needs only `devices.manage`.
  - *Limited support is the signed-in user.* A PC set up for limited support never
    runs a session as the system. The relay refuses a `hello` with `control: "full"`
    for such a PC (403), judged from the PC's record, not from what the client
    says. A check-in can lower a PC from full to limited and never raise it, so a
    hostile or mistaken relay cannot turn a limited PC into a full-control one.
    What the PC does with the user's identity is the app's rule; the live run
    checks that a file only the system can read is refused.
  - *What the PC does with a session.* The relay only says which session to pick
    up; the service decides. It asks the person at the PC when the session says
    `ask` or its own mode is "ask each time", by starting `--device-ask` as the
    signed-in user in their session. The question names the technician and the team,
    says what the control level allows, and defaults to "Don't allow". "Allow" is
    inert for its first 500 ms, and no answer in 2 minutes is "Don't allow", as is
    a crash or a closed dialog. If nobody is signed in the PC declines (`nobody`),
    except a full-control PC set to any time, which runs on the sign-in screen;
    with several Remote Desktop users and nobody at the console it declines
    (`busy`). Full control works as SYSTEM on the console session or the one Remote
    Desktop session. Limited support works as the signed-in user: the session is
    pinned to that user and session, and the screen helper, every command and every
    file use that user's own token or impersonation, so it acts only as that
    user, and it stops working once another user is there. A check-in never
    raises control, and the PC never sends `control: "full"` unless its own setup
    says full. A small window stays in the corner for the whole session. The
    person ends it from there or from the tray, at once. The service saves the
    session it allowed (`accepted_session` in `device.json`), so a restart or a
    reboot rejoins it without asking again, and clears it when a check-in no longer
    carries the session. No update is downloaded or switched while a session is
    waiting or live.
  - *One driver, and taking over is not a back door.* One technician drives a
    session at a time. A command from anyone else is refused with the driver's
    name. Taking the session over (`take_over`) needs `sessions.unattended` and
    is logged as a take-over, not an end; someone without it ends the session and
    connects again, so the person at the PC is asked again.
  - *The session reaches only its own PC.* The PC authenticates to `/agent` with
    its own device key, checked against the database on every request, and only
    for the one session its record points at. There is no attach key, the code that
    names the session opens nothing (`/j/` and `/consume` refuse it), and the
    Worker, not the client, tells the session which device it is.
  - *The doorbell carries no authority.* Each PC holds one WebSocket to its
    workspace's Registry object. The relay sends `{"type":"ring"}` and nothing
    else; the PC reads no content, so a forged ring can only make it check in
    early. The PC sends nothing the relay reads, and a frame over 1 KB closes the
    socket. An idle doorbell costs nothing on Cloudflare; only a ring wakes the
    object. The PC opens it as a direct TLS connection and does not use a proxy, so
    behind a proxy it stays unconnected. The 5-minute check-in is the fallback
    whenever it is not connected.
  - *A session lasts 24 hours at most.* From the first `hello`, with no idle
    timeout, as a link does. Waiting for the PC and its person takes at most 510
    seconds. The person at the PC can always end it (the end reason is `owner`).
    Removing a PC or uninstalling it ends its live session with the reason
    `removed`.
  - *A stop is immediate and cannot be undone by a technician.* Anyone who can end
    sessions can stop a workspace: every live session in it ends, every doorbell
    rings, and no tool call works until someone with `members.manage` resumes it.
    The state is the newest of two chained log rows, so it has no column to edit,
    and each session also checks it itself (at most every 20 seconds), which catches
    a session the session list missed: an app session on its polls, and a PowerShell
    session on its attach, on each message and from an alarm every 30 seconds, so
    even a silent one ends within about 30 seconds. A connect that was under way
    when the stop landed cannot claim the PC afterwards. `EMERGENCY_STOP`, a deploy
    setting, does the same for the whole relay and no team can lift it. Stop and
    resume are team API calls only, never MCP tools, so text on a customer's
    screen cannot make an agent resume a workspace.
  - *The log names ids, not secrets.* `device_session_started`,
    `device_session_taken_over`, `device_session_handed_over` and `device_session_ended` (with the reason) hold
    a PC's id and name, the first 8 characters of the session id and identities.
    They never hold a code, a key, typed text or a screenshot. A session's own log
    keeps what a session's log always kept.
  - *What is still open.* How long the relay keeps a PC's records, and how a team
    exports or erases them, is in
    [What the relay keeps, and for how long](#what-the-relay-keeps-and-for-how-long).
    The team's rules limit five actions and protected folders, not everything a
    session can do: [Rules and approvals](#rules-and-approvals) lists what they
    leave open.
- **Who is on a session, and who drives it.** A driver can invite a colleague to watch a live
  session, offer them control, and send the session to the team's queue. None of this widens
  anyone's access, and these rules hold:
  - *One rule decides, for every way in.* To watch a session (a join, the picture) or to become
    its driver (an accept, a claim), a person must be a member (open mode never counts) holding
    `sessions.control`, with the second factor that brings; the session must be live in their
    team; if it is a saved PC's session whose pointer says `ask:false` (the person at the PC
    was never asked), they must also hold `sessions.unattended` with its second factor, else
    `needs_unattended`; and to become the driver the session must be `attached`, else
    `not_attached`. A sign-in that lacks the authenticator code for either permission is refused
    `second_factor`, not as a missing role. Seeing a PC's screen is a lesser right than driving it, but on a session
    started without asking it is exactly what "connect without asking" protects, so a watcher
    needs the same permission as a driver there. A one-off session counts as approved once
    attached, because the person at the PC ran the link themselves. An invite checks only the
    target's role, because the second factor belongs to the invited person's own sign-in: it is
    checked when they join, read the picture or accept. Tests cover every side: a technician
    without the permission on a session that asked and on one that did not, an admin, a
    missing factor, a Viewer, open mode, a waiting session, and a session of another team.
  - *Control moves only after the PC has let the session in, and the PC's record and the
    Session cannot disagree for good.* An accept or a claim marks the Session, then one guarded
    database change moves the PC's pointer (and, for a claim, claims the queue item and writes
    the log row in the same batch), then the Session follows with a step that can be repeated.
    The change holds only while the old driver is still named and the new driver still holds
    what the rule asks, so a take-over that landed first wins and the call says `not_driver`; a
    take-over that lands after the change wins too, because the Session's step stops when
    someone else drives. Names alone are not enough, since a take-over can give control back to
    the same person: every driver change (an accept, a claim, a take-over, on a saved PC or a
    one-off session) takes the next driver generation, kept in the PC's pointer (`gen`) and in the
    Session. The change records the generation it moved to, and the Session's step applies only
    in the generation the accept or claim began from (or is already past it, for a repeat), so a
    step that began before a take-over can never apply after it. The Session adopts the pointer's
    number and never makes one up; a pointer from before generations existed gets its next number
    when the step is repeated. A Session step that fails is retried at once and, if it keeps
    failing, reported, and repeating the call runs only that step. Fault tests cover each of these.
  - *A take-over makes the previous driver a watcher, and access is rechecked on every read.* When an
    admin takes a session over (`device_connect` with `take_over`, or `session_handover` on a one-off
    session), the previous driver stays on it as a watcher. That is a lesser right, not a leftover
    one: the picture route and every other read run the one rule again on each call, so a person
    whose role, permission or second factor has gone since they joined is refused at once, whether
    they drive or watch.
  - *Invites and watchers stay with the session.* Who is invited or watching, a pending offer
    (2 minutes) and the last handover are in the Session's own storage and end with it. There
    is no table. At most 20 people besides the driver. The team log holds `device_session_handed_over`
    (a saved PC), `session_handed_over` and `session_taken_over` (a one-off session), with ids and
    names only.
  - *A one-off session has a driver, and the PC is never told it.* A member who makes a link
    drives its session, and a command from anyone else is refused with the driver's name; an
    admin (anyone with `sessions.unattended`) can take it over with `session_handover`, and the driver
    can hand it over. The driver is never in a poll answer or the welcome, so the person at a
    one-off PC keeps seeing the generic notice and never a technician's name. A session whose storage
    has no driver (made before 0.8.1, or in open mode) keeps the old behaviour until it ends, at most
    24 hours: there is no fallback to its creator, which would lock every old session.
  - *The watcher's picture is memory only.* The Session holds the last full screenshot in a
    field of the object, replaced by no zoom, never held for
    `type_secret`, and dropped when the session ends or the object is evicted. It is read through
    `GET .../sessions/<sid>/frame`, only by the driver and by a person who joined and passes the
    rule, on the terms a screenshot is read, and not while the workspace or the relay is stopped.
    The relay stores no screenshot unless a team switches on kept pictures for its saved PCs
    ([Kept pictures](#kept-pictures)). With that off, a scan in the tests finds none in Session storage.
  - *The queue holds ids, names and text from people and an agent.* An item has the PC and the
    session, who opened it, who claimed and closed it, and a note, a summary or a close note.
    Those texts are untrusted: they may repeat a customer's screen, and a reader shows them as text.
    Every item, including an agent's summary, is visible to everyone who can control sessions in the
    team: the queue is a shared list, not a private hand-off, so a note should hold nothing a colleague
    with that permission should not read.
    The log names the item's id and the PC, never the text. A built-in agent task that finishes with
    `needs_human` opens an item with its summary in the same batch as its end, and nothing else that
    ends a task does. A claim moves control only from the
    person who escalated and only while they still drive the session; after a take-over it is
    a claim of a ticket, which moves nothing. Two people claiming at once cannot both win: the claim is one
    guarded update. A team on "built-in agent only" refuses the four tools, except listing, closing and
    claiming a ticket; a live claim is refused with `mode`. The four tools are not in the built-in
    agent's tool list, and a test pins it.
  - *Notifications.* An invite and an offer of control are addressed to one named person, reach them
    whatever their settings say, and cannot be switched off, so a colleague who is waiting on someone
    is never lost to a setting. The queue's two events (opened, claimed) can be switched off.
  - *Accepted gap: a watcher can still end the session.* A person holding `sessions.end` can end
    any session through MCP or the API, as any member with that permission can today, and a watcher is
    such a member. The app shows a watcher Leave, never End session, and the driver can remove
    watchers, but this is not an enforced boundary: it matches how `sessions.end` has always worked.
- **Each session belongs to its workspace.** A session stores the workspace that
  created it, and operator calls name their workspace. A call from another
  workspace gets the same answer as a session that does not exist. A session
  stored without one counts as `default`. The download page, the code and the
  app's own connection name no workspace and are not checked. Each workspace
  also has its own Registry object, so `session_list` shows only the caller's
  sessions. `default` keeps the original object, so sessions made before
  workspaces existed stay in its list.
- **Team changes go in a chained log.** Every change to members, roles,
  customers, sites, custom fields, pairing codes and saved PCs writes one row with a number, the time, the actor, the kind and the detail. Each row's
  hash is SHA-256 over the previous row's hash and its own fields, so an edit,
  removal or reordering of a row makes verification fail and the log API report
  `verified: false`, unless the change is among the newest entries. A normal
  read of the log checks only the rows it returns (the hash of each, each link,
  the first row against the row before it and the last against the row after
  it) and reports `verified_scope: "page"`, so an edit further outside the page
  goes unseen by that read. Only the newest row of the log has no row after it,
  so a reseal of that row alone passes a page check, and a noted head catches
  it. `verify=full` checks the whole chain and reports `"full"`. Deleting
  the newest rows (truncating the tail) leaves a shorter chain that still
  verifies. The change, its rule check and its row commit in one D1 batch, so a
  change never happens without its row. The chain has two limits. Someone with
  write access to the database could rewrite every row after the one they edit
  and seal the new chain, and could cut off the newest rows. To catch both,
  note the `head` (number and hash) the log API returns somewhere outside the
  relay, and compare it later: a lower number, or a different hash at the same
  number, means the log changed.
- **People sign in as themselves, by invitation only.** A technician signs in
  with Google, Microsoft or an emailed link at `/auth/signin`. Only a person who
  is a member of some workspace (by lowercased email) or is listed in
  `DEPLOYMENT_ADMINS` can. Anyone else gets one "you can't sign in here" page
  and nothing is stored. The check is read live on every request, so removing
  the last membership ends a sign-in on its next request, and "sign out
  everywhere" revokes every sign-in the person has (and, for a person with an
  authenticator, needs a sign-in that has passed a code, and also ends the
  person's OAuth grants). A sign-in cookie is for the account page and the
  consent page. It is not accepted on `/mcp`, `/w/<slug>/mcp` or the team API,
  so a signed-in person from one team cannot claim the open `default`
  workspace's first admin or read its recent callers. A sign-in counts its
  second factor only while the person still has the authenticator it used: if
  an operator resets the authenticator, or the person replaces it, an open
  sign-in loses its factor.
- **Google and Microsoft sign-in checks the whole token.** It uses the
  authorization code flow with PKCE (S256), a `state` and a `nonce`. The state,
  nonce, PKCE verifier and return path live in one cookie sealed with AES-GCM
  under a key derived from `AUTH_SECRET`, `HttpOnly`, `Secure`, `SameSite=Lax`,
  good for ten minutes, and cleared on the callback. The relay trades the code
  for tokens from its own server with the client secret, then checks the
  id_token: RS256 signature against the provider's published keys, `aud` equal
  to our client id (and `azp` when there are several), `exp` and `iat` with two
  minutes of skew, and the nonce. Google needs `email_verified` to be `true`
  and `iss` of either spelling. Microsoft's `iss` is built from the token's
  `tid` and must match, the `tid` must be in `MICROSOFT_TENANTS` when that list
  is set, and the email counts only if the token carries `xms_edov` or the
  tenant is listed (listing a tenant trusts its administrators to set emails).
  A person is linked to an identity by the provider's own id (Google `sub`,
  Microsoft `tid:oid`), never by email. A known identity always signs in as the
  person it was first linked to. A new identity joins the person who has its
  verified email. A link is never moved to someone else. Provider keys are
  cached per address, so Access, Google and Microsoft do not evict each other,
  and each address has its own limit of one forced refetch a minute.
- **Emailed links work once, in one browser, by a button.** A link holds 32
  random bytes. The relay stores only their SHA-256, with a ten minute expiry.
  Asking for a link sets a cookie in that browser holding a second random
  value, also stored hashed. A browser that already holds the cookie keeps its
  value, so a second request does not strand the first link, and the cookie is
  cleared once no unused link is left for it. Opening the link (GET) only shows a page, so mail
  scanners and link previews cannot use it. The button (POST) redeems it, and
  only with the same browser's cookie. A wrong browser is refused without using
  the link up. The answer to a request is identical whether or not the address
  is invited, and sign-in stores or mails only invited addresses. The relay
  mails one other kind of address: a saved PC's owner contact, after a session
  that connected without asking (below). Each address
  gets at most five links an hour, counted in the same statement that inserts
  the row. In production the mail is sent after the answer, so timing doesn't
  show whether an address is invited. `DEV_SHOW_EMAIL_LINKS=1` puts the link on
  the page instead of sending it, and it is honoured only when the request host
  is `localhost` or `127.0.0.1`. In that mode only, the page does show whether
  an address was invited.
- **A second factor for roles that can control sessions or manage the team.**
  A role that holds `sessions.control`, `sessions.unattended`, `members.manage`, `roles.manage`,
  `devices.manage`, `fields.manage`, `rules.manage`, `data.manage` or `pictures.view`, and a
  deployment admin, must enrol an authenticator app (TOTP, RFC 6238: SHA-1,
  30 seconds, six digits, one step either side). `authorizeSignIn` in
  `src/auth.js` refuses a sign-in that has not passed a code with "a second
  factor is required" for those permissions, and 2c calls the same check. Anyone
  who has enrolled passes a code at every sign-in. The secret is 20 random
  bytes, stored encrypted (AES-GCM under a key derived from `AUTH_SECRET`, with
  the person's id as associated data). The last used 30 second step is stored,
  and a code for that step or an older one is refused, so a code works once.
  Every attempt is counted before the code is checked, in the same statement
  that sets the lock, so a crash cannot leave a count without its lock. Only
  `locked_until` blocks a try, never the count. Every fifth wrong try in a row
  locks the factor, even against the right code. The first lock lasts 15
  minutes and each later one twice as long, up to 24 hours, so a guesser gets
  five tries per lock, about 35 in the first day and 5 a day after that. The count and the lock
  clear only on a right code. Ten recovery codes are shown once, stored as keyed
  hashes, and each works once. A person with an authenticator must pass a code
  before replacing it. Replacing it, or signing in with a recovery code, revokes
  every other sign-in of that person (the current one stays), because either may
  mean the phone or an old sign-in is no longer theirs. The page says so. There is no admin
  reset in the product: delete the person's `user_factors` row with
  `wrangler d1 execute` after you have checked who they are. Rotating
  `AUTH_SECRET` makes every stored authenticator secret and recovery code
  unreadable, so delete the `user_factors` rows and have people enrol again. It
  does not end sign-ins, because the cookie value doesn't depend on it.
  `devices.manage` and `fields.manage` are in this set: a person whose role
  holds either must enrol an authenticator, and the browser sign-in and the
  OAuth consent page ask for a code before they act on that role. Access
  callers and service tokens are exempt, and the team API admits only Access
  logins today, so these two permissions add the enrolment requirement for
  signed-in people before they add any new action. Two actions ask for more, on every
  path and for an Access login too: saving or removing the team's rules
  (`rules.manage`), and approving an action the rules hold (`sessions.unattended`). Each
  needs a fresh six-digit code from the person's own authenticator in the request. It goes
  through the same record of used steps as a sign-in (`last_step`), so a code that signed
  someone in, or approved one action, cannot save rules or approve another. A recovery code
  is not accepted there. A wrong code counts toward the same lock.
- **Browser sign-in cookies.** The cookie `__Host-smcp` is `Secure`, `HttpOnly`,
  `SameSite=Lax`, `Path=/` and has no `Domain`. Its value is 32 random bytes;
  the database holds only the SHA-256. A sign-in ends after `SIGNIN_IDLE_HOURS`
  (12) without use or `SIGNIN_MAX_DAYS` (14) after it began, whichever comes
  first, and both are read from the current settings, so tightening them applies
  to sign-ins already open. The last-seen time is written at most every five
  minutes. Only for `localhost` and `127.0.0.1`, which browsers may refuse to
  store a `Secure` cookie for over plain http, the cookies are named `smcp`,
  `smcp-oidc`, `smcp-bind` and `smcp-pre` and are not `Secure`. A real host
  never gets that. The relay's own address is `PUBLIC_ORIGIN`, never the
  `Host` header, and on a real host without it, or when asked at another host,
  every sign-in route answers 503. The same 503 comes with a missing or short
  (under 32 characters) `AUTH_SECRET`.
- **Browser forms are checked for cross-site posting.** `/mcp` and `/api` refuse
  any `Origin` header outright. The sign-in and account pages are for browsers,
  so each POST instead needs an `Origin`, when the browser sends one, equal to
  the relay's own (otherwise 403), a form token, and a urlencoded body under 8 KB.
  The token is an HMAC (key derived from `AUTH_SECRET`) of the sign-in's id hash
  or, before sign-in, of the page's own cookie. Cookies are `SameSite=Lax` as a
  third layer. A return path after sign-in must start with one `/`, never `//` or
  `/\`, with no backslash or control character, and is checked again after the
  URL parser has folded dot segments (`/..//evil.example` becomes
  `//evil.example`) and refused if it then points off the site. Every redirect
  and every link or form field that carries a return path goes through that
  check, so none can be an open redirect. Form bodies are read with a byte cap
  and cut off at 8 KB even when they declare no length, and so are the
  provider's token and key responses. Every page sends a
  Content-Security-Policy of `default-src 'none'` (so no script, font or image
  can load, and the pages contain none), `frame-ancestors 'none'`,
  `base-uri 'none'` and a `form-action` that adds the Google and Microsoft
  hosts on the sign-in page only. They also send `Referrer-Policy: same-origin` (so no address leaves the site;
  `no-referrer` would make Chrome send `Origin: null` on every form post),
  `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- **MCP clients sign in through the relay's own OAuth server.** The relay uses
  the maintained `@cloudflare/workers-oauth-provider` library (pinned to an
  exact version) in its split roles: the authorization server for the
  discovery document, `/oauth/token` and `/oauth/register`, and its token check
  for each MCP address. The relay's own code serves the protected resource
  documents, the consent page and the 401 challenge, so the library never
  answers on an MCP address before the relay's `Origin`, method and content-type
  refusals. The library stores grants, tokens and registered clients in the
  `OAUTH_KV` namespace: tokens, codes and secrets only as hashes, and each
  grant's props (the person, the workspace) encrypted with a key that only the
  token holder can unwrap. The relay adds these rules:
  - **One address per token.** Every grant and access token is bound to exactly
    one MCP address (RFC 8707). A token for `/w/acme/mcp` is a 401 on `/mcp`, and
    the reverse. An authorization request must name exactly one address, or
    the library refuses it with `invalid_target`.
  - **PKCE S256 for every client, exact redirect addresses.** Registration is
    open and does not require a public client: a client that names no
    authentication method gets the library's default, a client secret, and the
    library requires PKCE only of clients without one. So the relay requires a
    PKCE S256 challenge (43 characters of base64url) on every authorization
    request, from every client, and refuses the request on the authorize page
    when it is missing, is `plain`, or has no method. It checks again when the
    person presses Allow, where the code is made. Redirect addresses must match
    the registration exactly (a loopback address matches on any port, as RFC 8252
    allows), and may be `https`, `http` on loopback, or an
    RFC 8252 app link such as `cursor://` (`allowPrivateUseRedirectUris`; safe
    only because PKCE is mandatory). Access tokens last one hour. Refresh tokens
    last 30 days from approval, as one fixed limit. The library accepts the
    current refresh token and the one before it, and has no reuse detection:
    using the older one issues a new pair and makes the client's newer token
    stop working, and nothing ends the grant or raises an alert. Presenting a
    used authorization code again ends the grant. The authorization response
    carries `iss` (RFC 9207).
  - **Errors before a choice are never redirected.** Any error found while
    reading an authorization request is shown on the relay's own page. The
    library would redirect to the client's registered address, but a client
    registers itself, so that would let an attacker's client send a signed-in
    person to its own site with no click (RFC 9700 4.11.2). The page may carry a
    plain link back, named by the client's host, which the person must click.
    The client is redirected only after the person presses Allow or Deny.
  - **The consent page is the relay's.** It needs a browser sign-in, then reads
    the person's membership in the workspace the address names and refuses a
    non-member. A role that holds `sessions.control`, `members.manage` or
    `roles.manage` needs a second factor passed in this sign-in, so the person is
    sent to `/auth/factor` first, as for the account page. The page shows the
    client's name (escaped), where the client returns to (the host for a web
    address, the scheme and host for an app link, with a warning that it opens
    an app on the device), a warning for `localhost`, the workspace and what the
    role allows. Allow and Deny are
    separate form posts with the sign-in's form token, an `Origin` check and the
    library's browser-bound, single-use, ten-minute handle. The page lists the
    client's redirect origin in `form-action`, because Chrome applies
    `form-action` to the redirect that answers a form post. That source is
    built only from a plain host and port or a plain `scheme:` token that matches a
    strict pattern and is not a known dangerous scheme, never from raw text, and
    the address was matched exactly against the client's registration first. A
    return address the builder cannot write is refused on the authorize page.
    Membership and the second factor are read again when Allow is pressed.
  - **Every tool call checks the person live.** The token proves who connected.
    Each `tools/call` also reads the person, their membership and their role
    from D1, as for an Access caller, and refuses a person who was removed,
    disabled or never invited. An OAuth caller never reaches open mode: the role
    check is told to admit members only, so an empty `default` neither admits
    the caller nor records it among the recent callers. A permission that needs a second factor needs the
    authenticator the grant was made with: the grant records when that
    authenticator was set up, and a reset or replacement ends the use of control
    permissions until the client is approved again. The audit identity is the
    person's email. `tools/list`, `initialize` and `ping` with a token read the
    person in D1 and KV once, and nothing else.
  - **A junk token costs no KV read.** The free KV plan allows 100,000 reads a
    day, so a flood of made-up bearer tokens could otherwise turn every OAuth
    caller into a 503. Before KV is read, the token must have the issued shape
    (`<uuid>:<16 characters>:<32 characters>`) and its first part must be a
    person who exists and is not disabled in D1, whose free read limit is far
    higher. Anything else is a 401 `invalid_token` with no KV read. If D1 cannot
    answer, the answer is 503. A flood still costs a request and a D1 read each,
    so add a rate-limiting rule on `/mcp`, `/w/*` and `/app/*`, as on `/oauth/`.
  - **Sign out everywhere ends the person's grants.** It lists and revokes every
    grant for the person. If KV cannot be reached it says so instead of
    claiming success. A plain sign out leaves the clients connected.
  - **Failures are 401, outages are 503.** A token that is missing, expired,
    revoked, for another address or malformed is a 401 with the discovery header,
    so the client signs in again. A KV failure (its daily limit, an outage) is a
    503, so a client does not throw away a good sign-in.
  - **The discovery document does not list the workspaces, but slugs are not
    secret.** The library would publish every address in `protected_resources`,
    which would publish every team's name, so the relay removes that field. The
    protected resource document `/.well-known/oauth-protected-resource/w/<slug>/mcp`
    is public and answers 200 for a workspace that exists and 404 for one that
    does not. So an unauthenticated visitor can learn which slugs exist by
    trying them. Treat a slug as public. It leaks no member, session or name.
  - **Dynamic registration is open.** Anyone can register a client, which writes
    to KV. The library rejects an http address that is not loopback, a
    dangerous scheme (`javascript:`, `data:`, `file:` and similar) and a
    redirect with userinfo or a fragment, and the consent page labels a client
    that registered itself as unverified. The risk is a flood of registrations
    using up the free KV write limit. Add a rate-limiting rule on `/oauth/`.
    The writes of honest use are small but real: a connected client writes two
    keys each time its access token is refreshed, once an hour, about 48 writes
    a day if it is active around the clock. About 20 such clients use the 1,000
    free writes a day.
  - **The technician app has its own address and grant.** The app (a Windows program the
    team's technicians run) signs in through the same consent page, for the resource
    `<origin>/app/w/<slug>` instead of an MCP address, so its token is a different
    grant: a 401 on `/mcp` and `/w/<slug>/mcp`, while an MCP client's token is a 401 on
    `/app`. The consent page says what the app can do (see PCs and their screens, pair
    and approve PCs, change how they can be reached, start agent tasks) and that it
    cannot change members, roles or agent keys, and asks the person to approve only if
    they just started signing in from the app. The app is a public client that registers
    itself, so any program on the PC can claim to be it; what protects the person is
    that they approve on that page, and an AI client cannot widen its own token to the
    app's address, so a prompt-injected AI client cannot approve a PC. Every `/app` route
    takes a bearer token only (no Access login, no cookie), refuses an `Origin` header,
    needs JSON on a write, and serves members only. `/api/v1` stays Access-only, and a
    bearer token there is still 403. The app reaches only an allowlisted part of the team
    API: who you are, customers, sites, PCs, custom fields (read only), pairing codes and
    the agent's tasks. Members, roles, the team log, stop and resume, and the agent's
    settings, models and keys answer 404 there, even for an admin. On the routes it does
    reach, the app is held to what an OAuth caller on MCP is: a real member (never open
    mode), the person still active on every call, and for a permission that needs a second
    factor, the authenticator the grant was made with (else 403 `second_factor`). A task
    started from the app is the person's: every step checks that they are still an active
    member holding `sessions.control`.
  - **The app's token is remembered for a minute.** To save the free plan's KV reads, a
    token the relay has just checked for the app's address is kept in memory for 60
    seconds, keyed by the SHA-256 of the token (at most 500 entries). So a grant that was
    revoked can work on `/app` for up to a minute in an isolate that checked it just
    before; signing out everywhere clears the isolate that handles it. The person, their
    membership and their role are read from D1 on every call, so removing someone, or
    disabling their account, takes effect at once. MCP tokens are never remembered.
  - **The workspace list is capped and refreshed on a miss.** The OAuth server
    lists every workspace address, and the library checks that list pairwise, so
    creating a workspace past 500 is refused with `409 workspace_limit`. The list
    is read every ten seconds and at once when the authorize page or a refused
    `/oauth/token` request meets an address it lacks, at most once every two
    seconds, so a burst of unknown addresses is not a burst of D1 reads.
  - **Client metadata documents.** The library fetches the document of an https
    `client_id` with a 5 KB cap, a 10 second timeout and checks that the
    document names the same address. The fetch needs the
    `global_fetch_strictly_public` compatibility flag so it cannot reach private
    addresses or this Worker's own zone. The consent page then shows the
    client's domain.
  - **KV is eventually consistent.** A used code might work twice at two
    locations within about a minute, and a revoked token can be accepted for
    about a minute at a location that has a copy. Membership removal has no such
    delay. See [mcp-clients.md](mcp-clients.md).
  - **Access Managed OAuth conflicts.** Turn it off for the MCP and discovery
    addresses, or the Access authorization server answers instead of this one.
    `cf/access-setup.sh` with `OAUTH=1` leaves `/oauth/`, `/.well-known/`,
    `/auth/` and `/account` outside Access, and puts `/mcp` and `/w/*` under a
    second app whose policies are Service Auth for the service token, then
    Bypass for everyone. Service tokens keep working on the MCP addresses in
    both modes.
- **The agent's last picture is held in memory, and read on the terms of a screenshot.**
  While a built-in agent task works, the technician's app shows the last full screenshot the
  agent took (`GET .../agent/tasks/<id>/frame`). It is a field of the task's Durable Object:
  never its storage, D1 or KV, never a Session or Registry, and it is dropped when the task
  ends or the object is evicted. A zoom never replaces it. Only the task's starter or the
  current driver of its session can read it, and only as a real member holding
  `sessions.control` who passes the second factor, so nobody sees a PC's screen through the
  app who could not take a screenshot. It is not served while the workspace or the relay is
  stopped. A test asserts that with kept pictures off no D1 row, KV value, Durable Object storage
  entry or statement holds image bytes. The relay stores no screenshot unless a team switches on
  kept pictures for its saved PCs, and then the session keeps them, never the task
  ([Kept pictures](#kept-pictures)). The task's picture goes to the app's window and nowhere else; the AI provider
  already sees the same screenshots (see the built-in agent section).
- **Notifications hold names and short texts, and are kept 30 days.** The `notifications`
  table has one row per person per event: the workspace, the recipient's identity (a member
  who is a person; service tokens get none), the event, a time, the ids of the PC, task or
  session, a title and a body of a few words. The body can repeat a PC's name or a task's
  first line, which come from people and from the PC, so the app shows them as text. A row
  is written in the same batch as the change that causes it (an invite and an offer of control are
  written alone, after the Session recorded them), is never part of the team log,
  and is deleted after 30 days by an hourly Cron Trigger. Another team's members never see it:
  every read filters by workspace and recipient. A member's switches and watched PCs are in
  `members.notify`. Eight events can be switched off; an invite and an offer of control cannot.
- **The free plan's allowances, for the app.** The feed holds each call open up to 25 seconds,
  so one person with the app open around the clock makes about 3,500 feed calls a day, and
  each open session tab you drive makes about 1,800 requests an hour (a picture every 3 seconds, plus the task check and the feed). The
  free plan allows 100,000 Worker requests a day, so a handful of busy tabs and people can use
  it up, and Cloudflare then refuses requests until the next day. Each call with the
  app's token reads KV once, against 100,000 reads a day, unless the token was checked in the
  last 60 seconds (above); with that, a feed alone costs about 1 KV read a minute. A team that
  uses the app all day should be on the paid plan. Each waiting feed call also makes about 12 D1
  reads over its 25 seconds, and a few more for its checks, against a D1 allowance far above KV's.
- **What sign-in stores.** `users` (email), `user_identities` (provider, the
  provider's id, the email seen at link time), `login_sessions` (hash of the
  cookie, times, when the second factor passed), `email_links` (hashes, address,
  times) and `user_factors` (the sealed secret, the last step, the failure
  count, hashed recovery codes). Never a cookie value, link token, plain
  recovery code or plain authenticator secret. Provider client secrets, the
  mail API key and `AUTH_SECRET` are Wrangler secrets. The sign-in code writes
  nothing to the Worker log. `login_sessions` rows that expired or were revoked
  more than 30 days ago are deleted when a new sign-in is made, and `email_links`
  rows are deleted after two hours. The idle limit is never shorter than ten
  minutes, so a very small `SIGNIN_IDLE_HOURS` cannot sign out someone who is
  using the site (the last-seen time is written every five minutes).
- **Sessions only move forward.** The states run pending, consumed, attached,
  ended, and `ended` is final. The 24-hour limit starts at the first attach and
  a reattach does not extend it. Every handler checks the deadline inline, so a
  late alarm can't let an expired session act. A delayed `hello` from the app
  can't bring an ended session back, because the relay checks again after it
  hashes the key and reads the body. A reconnect gets a new generation, and a
  request from an older one gets a 409.
- **Full control in a one-off session removes itself in three layers.** First, any end of the
  session (`session_end`, End session, the relay's alarm, the deadline) makes the
  service stop the helper, release its share of the registry value, delete its
  registration, and start a detached `cmd` that deletes the folder once the
  service has exited, then the backstop task, last. If `cmd` cannot start,
  Windows deletes the files at the next restart and the task stays to do the
  rest. If the release could not get the mutex, the task stays too. None of this depends on `state.json`. Every install has a task name of its
  own, so the late self-delete of an earlier install's task cannot remove a newer
  one, and an install that finds an earlier task with no record runs it and waits
  for it first. Second, the service keeps its deadline on disk as a UTC
  time: `connect_by` until the first welcome, then the session's expiry. It checks
  it at every start, also after a restart with no network, and on a timer.
  Third, a SYSTEM scheduled task at the deadline stops and deletes the service,
  releases the registry value, removes the folder and deletes itself, in that
  order. It runs only `cmd`, `sc`, `ping`, `taskkill`, PowerShell (for the
  registry) and `schtasks`, each by its full `System32` path, never the app, which antivirus may have removed. Full
  control survives a restart or a sign-out within the same deadline, and a
  restart never extends it. That guarantee is against the customer's PC, not the
  operator: with SYSTEM rights an operator can change or remove any of these
  layers. A one-off session has no uninstall entry: nothing stays installed to
  uninstall. (A saved PC is different and does have one, described above.)
- **Normal mode leaves nothing behind.** It installs no service, scheduled task
  or logon entry, so restarting the PC ends access, and it deletes its temporary
  command folder on exit. A command runs inside a Windows Job Object, so a
  timeout, an end or the app exiting kills the whole process tree. A program
  the command started without waiting for it gets up to a second after the
  command exits to finish by itself, then it is stopped too. The
  optional restart-reconnect script is the one exception, and it needs the
  customer's approval for one reconnect. That approval covers screen, mouse and
  keyboard control only if the prompt that recorded it carried the text above.
  A reconnect prepared without it, for example by an older app, gets commands
  and files only: the app then reports no `screen` cap, and screen calls return
  `the customer has not approved screen control for this session`.
- **PowerShell cleanup has three layers.** The relay alarm sends `end`. The agent
  remembers its own deadline and cleans up on restart. That deadline is the
  session expiry once connected, and `connect_by` (two hours after the script
  ran) until then. A per-user scheduled task runs the cleanup at the same
  deadline even if the agent was killed, and it still fires on battery or after
  sleep. The first welcome from the relay moves the task from `connect_by` to
  the real expiry.
- **Everything is audited.** Each session records created, consumed, attached,
  every `run` with its command text (cut to 512 characters), file operations
  with path and size but not content, every screen action, and the reason it
  ended. A screen row names the action and its target, such as `screenshot
  1280x800`, `click 640,412`, `key ctrl+s` or `ui_act invoke 12`. Typed text is
  recorded only as a length (`type 12 chars`), and `type_secret` is recorded
  with no length and no text. The relay stores no screenshot unless a team switches on
  kept pictures for its saved PCs ([Kept pictures](#kept-pictures)), and never one in the
  audit log or the registry. It writes nothing about tool arguments or results to the
  Worker log. Rows for
  operator actions name the caller identity from the JWT. The machine, user
  and PowerShell version the client reports are cut to 100, 100 and 40
  characters. On the WebSocket only the first `hello` on each socket counts.
  An app `hello` writes an `attached` row with the reported rights and a
  `hello` row. On a saved PC the restart, shutdown and program tools write `power`
  and `programs` rows, a refusal by the rules writes a `rules` row with the code, and an
  approval writes `approval` rows for the request, who approved it and how it ended.
  A program tool's row holds the installer path, the program id or name, and an
  installer's arguments (cut), so do not put a secret in them.
- **Screenshots and typed text go to your model provider.** A screenshot is
  returned to the operator's AI agent, and so is the text of a UI tree. Whatever
  is on the customer's screen when you take one, and whatever you tell the
  agent to type, reaches the provider that runs the model. Check that you may
  share that with it before you open a session. Tell the model not to guess
  passwords: `type_secret` types only a secret the operator supplied, and the
  relay neither logs it nor returns it.
- **The built-in agent sends screenshots to the team's own AI provider, from the
  relay.** When a team runs a task on the built-in agent, the relay (not the
  operator's own agent) sends what is on the PC's screen, UI text, command output
  and file contents to the OpenAI or Claude account whose key the team saved. The
  relay sends `store: false` to OpenAI and keeps no conversation at either
  provider, but their own retention applies: OpenAI keeps abuse-monitoring logs for
  up to 30 days even with `store: false`, keeps flagged images for review, and holds
  cached prompt state for up to 24 hours; Anthropic keeps requests and answers under
  its own terms. Check that you may share a customer's screen with that provider
  before you start a task. A task stores no screenshot and no typed text, and the relay stores
  no screenshot unless a team switches on kept pictures for its saved PCs: the conversation
  lives in the task object's memory, and the stored step
  records hold the verb and a short detail only, as the session log does.
- **The built-in agent acts as its starter and is bounded.** A task is the person who
  started it, using the same tools, role checks, workspace stop and operator stop as an
  MCP call, and the person is checked again before every model call: an active
  account, a real member (open mode never counts) holding `sessions.control`, so
  removing someone ends their task at the next step. It has no tool that changes the
  team, its keys, caps or mode, no `type_secret` (a background task has no operator who
  supplied a secret), no `request_full_control`, `block_input` or `send_sas`, and it
  cannot connect to a PC without asking unless the starter may. It can run system-level
  commands and write files, like an MCP client, so the limits bound spend and time, not
  the harm of one bad command: 120 tool calls, 2 hours, a cap per task and a cap per
  month reserved in the database before each model call, and it ends at once when
  someone else takes over its session (when its starter hands the session over, it stops
  quietly instead, with no "needs attention"), when the person at the PC ends it, when the
  starter, the workspace or the operator stops it, or when the starter stops watching
  (unless the task was started with `keep_working`). It is held to the team's rules like
  any caller: a restart, shutdown, install, uninstall or close that the rules hold waits,
  up to 5 minutes, for a technician's approval, and one the rules never allow is refused.
  Its system prompt says a refusal is the team's decision and that it must not work round
  one with `run`, but that is guidance for a model, not a boundary: see the limits of the
  rules in [Rules and approvals](#rules-and-approvals). Stopping or pausing a task cancels
  the approval it is waiting for.
- **A team's AI provider key stays inside the task object.** It is sealed with AES-GCM
  under `AUTH_SECRET` with the workspace as associated data, shown only as its last four
  characters, and opened only inside `AgentTask` objects (a task's steps and a model
  check). It is never in an API answer, a tool result, a session or team log row, a step
  record or an error: a provider's error text can echo part of a key, so the relay shows
  one of a few fixed sentences instead. A test fails if a canary key appears anywhere.
- **What the agent reads from the PC is wrapped as untrusted.** Screen text, UI trees,
  command output, file contents, the PC's name and custom fields, and the summaries of
  earlier tasks on the same PC, and the agent's own last note after a fresh conversation,
  reach the model inside `<untrusted>` tags (a closing tag inside the text is disarmed in
  any case and with spaces in it), and the system prompt says they are data. Summaries have a
  fixed shape and at most 600 characters, and show their age and who started the task.
  This lowers the risk of a customer's screen steering the agent. It does not remove it.
- **Session output is untrusted input.** Everything that comes back from a
  session is written by the customer's PC: stdout, stderr, file contents,
  screenshots, window text, and the machine and user names. So is what a saved
  PC reports about itself and the custom field text of any record. Treat it as untrusted text that may try to steer
  the operator's AI agent. That agent can have a shell on the operator's own
  machine, so do not run it with tool calls auto-approved.
- **The window shows, and the rules enforce part of it.** The window shows that support is
  connected and working, and the consent dialog says what access is granted. The window
  itself stops nothing. On a saved PC the team's rules do stop five actions and
  protected folders when they go through the tools, as [Rules and approvals](#rules-and-approvals) says. They do not stop
  an operator acting in bad faith with a raw `run` or the screen tools: under full
  control commands run as SYSTEM or as the signed-in user with administrator rights, and
  what they change stays changed. The PowerShell agent's
  cleanup covers only its own folder, logon entry and scheduled tasks, and the
  app's covers its service, task, folder and registry value. Neither undoes files an operator wrote,
  software it installed or settings it changed.
- **The app is unsigned.** See [Unsigned app](#unsigned-app). The release key
  that signs updates for saved PCs is a different thing: Windows never sees it,
  and it does not make the exe signed. An unsigned exe
  that installs a service may be removed by antivirus, so the download page says
  "If your antivirus removes the file, tell support." Anyone can ask the
  customer to run an unsigned program, so tell the customer who you are before
  you send the link.

## What the relay keeps, and for how long

Each organisation that runs a relay picks its own keep time with `KEEP_DAYS` in its
`wrangler.toml`: whole days, 90 by default. `0` keeps records forever, and a value that is
not a whole number counts as 90. A cleanup on its own Cron Trigger (minute 47 of each hour,
`src/purge.js`) deletes what ended more than `KEEP_DAYS` ago. Nothing here changes what the
relay stores in the first place. The one thing a team can add to it is
[kept pictures](#kept-pictures), which are off by default.

- **A session's records.** Each session's Durable Object holds its log (every `run` with its
  command text, file paths and sizes, screen actions, the reported PC and user names, who
  drove and who else was on it, and how it ended) and its stored state. The workspace's
  session list holds one row per session with its label, state, PC and user names and times.
  Both go `KEEP_DAYS` after the session ended. A live session, one that ended more recently,
  and one whose PC's pointer is not cleared yet are left alone: each session decides that
  itself from its own state and end time. Pictures a session kept go on their own dates, never
  later than this ([Kept pictures](#kept-pictures)).
- **A purged session leaves a tombstone.** Its object then holds three values: the state
  `ended`, the time it was purged and its workspace. The tombstone keeps the session's name
  from ever being made again, and every route reads it as an ended session with no log rows.
- **A built-in agent task's records.** The task's object holds the instructions, the
  starter, the step records (up to 120 characters of each command, and paths) and the notes,
  and the `agent_tasks` row holds the title, the summary the model wrote, the end reason and the
  costs. Both go `KEEP_DAYS` after the task ended. A task row that still counts toward this
  month's spending cap waits until the month is over, so the cleanup never lowers the
  month's spend.
- **Closed queue items** go `KEEP_DAYS` after they were closed, with their notes and
  summaries. Open items stay until they are closed.
- **Notifications** are deleted after 30 days by the other hourly run (`src/sweep.js`).
- **A saved PC's own row** (its name, owner contact, fields and versions) stays until the PC
  is removed. Removing a PC does not delete its sessions, tasks or queue items: they follow
  the keep time, or an erase.
- **The team log is kept forever.** Its rows form a hash chain, so no row can be removed
  without breaking it. Rows such as `device_paired` and `device_session_started` name a PC
  by its id and name, and the first 8 characters of a session id. Neither the cleanup nor an
  erase deletes them, and an export includes them.
- **The pace.** One cleanup run takes up to 15 tasks, every closed queue item past the keep
  time, and up to 25 sessions in each of 4 workspaces, taken in turn. It makes at most 40 of
  the 50 calls a free-plan run may make. A backlog, such as the first run after an upgrade,
  drains over hours, a few dozen records an hour.
- **What the cleanup and an erase cannot find.** A session is found through its workspace's
  session list. If every update the session sent to that list failed (one object could not
  reach the other), it has no row, and it is not deleted until it is found.

A team can also export or erase one PC's records at once. Both are team API routes only:
the technician app's sign-in gets 404 on them, and neither is an MCP tool.

- **Export.** `GET /api/v1/w/<slug>/devices/<id>/export` needs `devices.view` and
  `sessions.view`. It returns the PC with its site and customer, its tasks with their steps
  and notes, its queue items, and its sessions with every log row and a list of the pictures each
  kept (never the pictures themselves), as JSON pages: follow
  `next` until it is `null`. The team log rows that name the PC come only to a caller who
  holds `audit.view`. A session counts only when its own stored PC id is the PC's, so a
  one-off session whose label names the PC is left out. When a record cannot be read the
  page is refused with 503 and can be asked again, so an export never leaves one out silently.
- **Erase.** `POST /api/v1/w/<slug>/devices/<id>/erase` deletes the same records now, kept pictures
  included. It needs
  the permission `data.manage`, which only admins hold by default, a person (never a service
  token) and a fresh code from the person's own authenticator, as saving rules does. It is
  refused with `409 busy` while the PC has a live session or a running task, before the code
  is spent. One call takes up to 25 tasks and 25 sessions, and says `more: true` when the
  rest needs another call, or when a session or task could not be reached. It works for the id of a PC that was removed. A task row that
  still counts toward this month's spending cap is kept with its title, summary and end
  reason blanked and its link to the PC cut, and goes with the cleanup. The team log records
  `device_data_erased` with the PC's id, and keeps its earlier rows. An erase cannot be
  undone.

### Kept pictures

The relay stores no screenshot unless a team switches on kept pictures for its saved PCs. With the
rule `keep_pictures_days` at 1 or more, a session keeps some of the screenshots taken in it for
that many days, so that the team can look back at what was on the screen. A customer's rules can
set another number or switch it off. It is off by default. The limits come first:

- **Nothing on the PC tells the person there.** The question before a session, the corner window
  and the tray do not mention it. Only the owner message after an unattended session does, when it
  is sent. A team that switches this on should tell its customers itself, and follow the law where
  they are.
- **A Mac hides nothing, so its pictures show everything.** They are kept only while the rules
  hide no program.
- **Switching it off does not delete.** Off stops new pictures. Earlier ones go on their own
  dates, or with an erase of the PC's records.
- **A program hidden later still shows in earlier pictures.** The pictures kept before the list
  changed stay as they were taken.
- **A picture after a typed secret can still show the field it went into.** Nothing is kept for 60
  seconds after `type_secret`. After that a field that shows its text is in the picture like
  anything else. Text typed with `type_text` has no such pause.
- **It is a sample, not a recording.** At most one picture every 10 seconds, taken only when
  someone or the agent takes a screenshot or sends an input (the technician app takes one every 3
  seconds while the driver has the session's tab open), and at most 60,000,000 base64 characters a
  session (about 45 MB of images). When a session is full it keeps no more, and its log says
  `full`.
- **It takes space.** Cloudflare's free plan holds 5 GB across all objects, and a full account
  fails every write, so sessions stop working, not only pictures. At 60 MB a session about 80 full
  sessions fit at one time: less than one full session a day at 90 days, 2 to 3 a day at 30. Move
  to Workers Paid before you switch this on for a busy team.

What holds:

- **What is kept.** Full screenshots of a saved PC's session, exactly as the PC sent them, with
  the time, the date each is deleted, who took it and with which action. They are in that
  session's own Durable Object and nowhere else: not in D1, KV, the session list, a log, a task or
  an export.
- **What is never kept.** A zoom, the picture of a `type_secret` and any within 60 seconds after
  one, anything of a one-off link session, a picture from a Windows app below 1.1.0 (it cannot
  hide programs), and any picture while the team's rules cannot be read. A session that was
  already connected when the setting was switched on keeps none.
- **How long.** Each picture gets its delete date when it is kept: the fewer of the days in force
  when the PC connected and the days in force then. The longest a team can set is the deployment's
  `KEEP_DAYS` (no limit when that is 0). If the operator lowers `KEEP_DAYS` later, the smaller
  number holds for new pictures.
- **Who can read them.** A person who holds `pictures.view`, which only admins hold by default and
  which needs an authenticator, through the team API: `GET .../sessions/<sid>/pictures` and
  `.../pictures/<n>`. A service token cannot, the technician app's sign-in gets 404, and no MCP
  tool reads them, so an AI agent cannot either. Reading works after the session ended.
- **The team log says who looked.** `session_pictures_viewed` with the session's id is written
  before anything is shown, at most once an hour for each viewer and session. When it cannot be
  written, nothing is shown.
- **The owner message** says that pictures were kept and within how many days they are deleted,
  when at least one was.
- **Keeping never gets in the way.** It runs after the action's answer is made. A picture that
  cannot be stored is dropped, and the session log says `not kept`.

## Rules and approvals

A team's rules say what anyone, a person or an AI agent, may do to a saved PC. They exist
because `sessions.control` is administrator-level and a team may want some actions to need a
second person. They apply to saved PCs only: a one-off link has no rules, and its app refuses
the restart and program tools (`not_saved_pc`). Bullets say what holds, and what does not.

- **What a rule is.** A team has one document, and a customer can override fields of it for
  the PCs of its sites. It holds a time zone, business hours, five actions (`restart`,
  `shutdown`, `install`, `uninstall`, `close_program`), each `allow`, `approve`,
  `approve_in_hours`, `outside_hours` or `never`, a list of protected programs, a list of
  protected folders and a list of hidden programs ([Hidden programs](#hidden-programs)) (at
  most 50 entries each, 100, 260 and 100 characters), and how many days pictures are kept
  ([Kept pictures](#kept-pictures)). With nothing saved the
  four system actions are `approve`, `close_program` is `allow`, nothing is protected and
  there are no business hours. A field a customer sets replaces the team's whole field. An
  hour rule with no business hours behind it is refused when saved, and counts as `never` if
  the hours are removed later, so a gap never loosens a rule.
- **The order of checks.** Both sides run the same cases, in this order: the action's own
  `never`, full control, protected programs and folders, then the value. A restart, shutdown,
  install or uninstall needs a PC set to full control (`needs_full_control`), because an
  installer and a restart act as the system. A close works under limited support, but only
  on the signed-in user's own programs. A protected program is checked for a close and an
  uninstall, a protected folder for `put_file`, `get_file` and an installer's path. A protected
  folder cannot be a whole drive (refused when saved). Closing a program by name judges the name
  without its folder, trailing dots and spaces and `.exe`, on both sides.
  `test/fixtures/rules-cases.json` holds the cases, and both the Worker's tests and the app's
  native tests run them, so the two cannot drift apart unseen.
- **Where each check runs.** The relay's Session object reads the rules in force for the PC
  from D1 on every guarded command, never from a cache, and decides before the command takes
  its lane: refuse with a code, allow, or wait for an approval. The decision is made again
  on the PC. Every guarded frame carries `rules_tag` (a hash of the relay's rules),
  `decided_at` (the relay's time) and, when a technician approved it, `approved_by`. The PC
  keeps the rules it got with its last check-in in `device.json`, checks every frame against
  them, and refuses what they forbid even if the relay sent it. A frame whose `rules_tag`
  differs from the PC's makes the PC check in at once and wait up to 15 seconds for the
  answer; without one it refuses `rules_stale`. So a rule change takes effect on the next
  action, not at the PC's next scheduled check-in.
- **What the PC adds.** It expands Windows short names (`PROGRA~1`) and follows links and
  junctions before it compares a folder, so a protected folder is not reached by another name
  for it. It never closes a process of session 0 or a critical Windows process whatever the
  rules say. It never closes a process of the Support app itself (any process that runs a file
  from the app's folders, so the helper, the tray and the corner windows are covered), never
  uninstalls the app's own entry, and adds the app's install folder to the protected folders
  for the file tools and installers, and the app's names to what its raw-command screen refuses.
  So a tool cannot end or tamper with the support app that enforces the rules. It screens a raw
  `run` command (below). A restart starts with the rules on
  disk, and a PC that never had an answer uses the defaults. An answer it cannot read keeps the last good rules and marks them stale, and a
  guarded action is then refused (`rules_stale`) until a good answer comes. The relay does the
  same when it cannot read the rules for a restart, a shutdown, a program tool or a file.
- **One tool is not a way round another.** `install_program` runs as SYSTEM with free
  arguments, so it would defeat the restart and uninstall rules if it ran anything. It accepts
  only a `.msi`, `.msu` or `.exe` on a local drive that is not in a `Windows` folder and is not named
  as a Windows tool (`shutdown.exe`, `msiexec.exe`, `wusa.exe`, `cmd.exe`, `powershell.exe` and the
  like, by file name, wherever it sits). It also refuses what looks like an uninstaller: an `.exe`
  whose name starts with `unins` or holds `uninst` (`unins000.exe`, `Uninstall.exe`), an `.exe` in a
  folder whose name starts with `uninst` (`Mozilla Firefox\uninstall\helper.exe`), and a short 8.3
  name with a `~` and a digit (`VENDOR~1.EXE`), which would hide the real name. The name check also
  refuses the setup of an uninstaller tool, such as `UninstallToolSetup.exe` or
  `iobit-uninstaller-setup.exe`; send such a setup through `run` or install it by hand. For any
  installer it refuses arguments that ask for a restart, the uninstall switches `/uninst..`
  (`/uninstall`, InstallShield's `/uninst`), `/removeonly` and `/action=uninstall` after `/`, `-` or
  `--`, a first argument that is the word `uninstall` or `remove` (winget, choco, vs_installer), and
  `/x`. For an `.exe`, `/x` counts only alone or followed by `"` or `{`, so `/x64`, `-x86` and a hotfix's
  `/x:folder` pass. For any installer it also refuses the msiexec properties that remove or patch
  (`REMOVE=`, `PATCH=` and the like) and `REBOOT=F..`, since an `.exe` can hand them to msiexec
  (InstallShield's `/v"REMOVE=ALL"`, and `/v/x` counts as `/x`). It refuses before an approval is asked, on the relay, and again on the
  PC, where the raw-command screen also reads the path and the arguments. What a vendor's `.exe`
  does with its own other arguments is its own: the checks are a guardrail there, like the screen.
  An uninstall by a program's own `QuietUninstallString` is screened the same way, and the Support
  app's entry is never uninstalled. `put_file` into the app's folder, and `get_file` of its
  record, are refused. `close_program` skips the app's processes.
- **A change of the rules that apply to a PC is guarded like a change of rules.** Moving an active
  PC to a site under another customer, or off its site, swaps the customer override that applies to
  it, which `devices.manage` alone must not do. So that move needs `rules.manage`, a person and a
  fresh authenticator code, writes `rules_changed` next to `device_changed` (the PC and the two
  customers' ids, never a value), and rings the PC. A move inside a customer changes nothing that
  applies, and a PC still waiting for approval has no rules yet, so those need only `devices.manage`.
  No other path changes it: a site cannot change customer, a customer or site that still has PCs
  cannot be removed, a pairing code only places a new PC, and the technician app has no way to
  change a PC's site. Removing a customer's override is already a rules save.
- **What is not enforced.** These stay open, and the rules are no substitute for trusting the
  people who hold `sessions.control`:
  - *Raw `run` commands.* They are not limited by the rules beyond a screen on the PC. The
    screen refuses a command that names a protected program or folder, and one whose verb
    restarts, shuts down, installs, uninstalls or closes a program (`Restart-Computer`,
    `shutdown`, `msiexec`, `wusa`, `taskkill`, `Stop-Process` and the like) when that action is
    not `allow`, with the code `use_tool`. A command runs as a script file, and the screen reads
    its text for simple words. Anyone who writes a different command (another verb, an encoded
    string, a script that builds the name) gets past it. It is a guardrail, not a boundary.
    The built-in agent is told not to do this, which a model may ignore.
  - *The screen tools.* `click`, `type_text`, `press_key`, `ui_act`, UAC prompts and the rest
    are not checked against the rules. Someone who can see and click can open Windows Settings
    and uninstall a program, or press Restart. The one exception is a hidden program's window on
    a Windows PC ([Hidden programs](#hidden-programs)).
  - *A protected name as the rules write it.* A protected program matches by name, trimmed,
    lower case, without trailing dots and spaces and without `.exe`. A close is judged by the process name and an uninstall by the
    name `list_programs` shows, so list both forms when they differ. A close by `pid` or an
    uninstall by `program_id` is judged by the name the PC finds, but a program may have more
    than one name.
  - *Files outside the file tools.* The protected folders limit `put_file`, `get_file` and an
    installer's path, and nothing else. A raw command that reads or writes one without naming
    it in a way the screen reads, or the screen tools, is not stopped. The same holds for the
    Support app's folder and processes: the tools and the screen refuse them, a raw command that
    avoids the screen can still end the app (as SYSTEM it can do anything), and the app
    then no longer enforces anything.
  - *Force.* A restart or shutdown closes running programs without asking, so unsaved work is
    lost, and a forced close ends a program at once. The rules say whether the action may happen,
    not how much it costs the person at the PC.
- **The rules are not signed.** A release is signed with an offline key and the PC checks the
  signature. The rules are not: the relay sends them, with a hash for comparison that is not a
  signature, and the PC trusts them. So a relay that is compromised, or a person holding
  `rules.manage`, changes what every PC allows, and a relay can make the PC accept an action
  the team never approved by naming a technician in `approved_by`. The PC checks that an action
  which needs approval carries an `approved_by`, and not who that is or whether they approved.
  Keep `rules.manage` to admins (it is theirs by default), and watch the team log.
- **Business hours follow the team's time zone and the relay's clock.** The relay turns the
  hours into exact UTC spans for the next 8 days and sends them with the rules, so the PC needs
  no time zone data. It keeps the relay's time (`server_time` plus the seconds since, on its own
  stopwatch), not its wall clock, so setting the PC's clock changes nothing. A frame's
  `decided_at` is the time hour rules are judged at, but only when it is within 60 seconds of
  the PC's own reckoning. A restart or shutdown with a delay is judged over the whole wait, from
  `decided_at` to `decided_at + delay_s`: a rule that refuses it during business hours refuses it
  when any part of the wait is inside them, and one that asks for approval during business hours
  asks when any part is, so an action decided outside the hours cannot land inside them. A
  relay that withholds the delay from a frame cannot loosen it: the PC reads `delay_s` from the
  frame it runs. Past the 8 days every moment counts as business hours, the stricter
  side, until the PC gets a fresh answer. The zone is the team's, else `DEFAULT_TIME_ZONE`,
  else UTC, so a customer in another time zone has the team's hours unless its override names
  its own.
- **Approvals are the team's control over its technicians, not the customer's consent.** An
  action set to `approve` (or `approve_in_hours` inside business hours) waits up to 5 minutes
  for a technician. The person at the PC is never asked and sees nothing for the action: the
  corner window's "connected" notice is all there is, and they agreed to the session itself, or
  the PC is set to any time. These rules hold:
  - *Who can answer.* A person (never a service token) whose role holds `sessions.unattended`,
    through the technician app's route only. It is not on the team API for an Access login and
    not an MCP tool, so text on a customer's screen cannot answer it. The permission needs its
    second factor on the app's sign-in. The person who asked can approve their own request when
    they hold the permission, which admins do.
  - *The code.* An approval needs a fresh code from the approver's own authenticator, once
    (see the second factor above). A wrong code leaves the approval waiting. A denial needs no
    code, because it can only stop an action. The route reads that the approval is still waiting
    before it checks a code, so a code is not spent on one that has gone.
  - *Who is told.* The requester and every member holding `sessions.unattended` get an
    `approval_requested` notification, which cannot be switched off. A request from a caller
    nobody can approve for, a service token or a team where no member holds the permission
    (open mode included), is refused at once as `approval_unavailable`, not left to time out.
  - *What an approval covers.* It is bound by a hash to that exact action on that PC in that
    session. When it is given the command starts again from the top: the session, the driver,
    the PC's attachment and the rules are all read again, so a rule that changed during the wait
    applies, and an approval for another action is refused (`declined`). If the command lane is
    taken at that moment, the approved command waits for it, up to 60 seconds, instead of losing
    the approval; if the lane stays busy the call ends `busy` and says the approval was used.
  - *When it ends without an answer.* One approval waits at a time in a session, and a second
    is `busy`. It is cancelled by a handover or take-over (it was asked for the old driver), the
    end of the session, and Stop or Pause of the built-in agent that asked. An object restart
    drops it unsent. It is never carried out later.
- **Saving rules is guarded.** The team API route needs `rules.manage`, a person (a service
  token is refused whatever its role) and a fresh authenticator code, and the technician app
  uses the same route. A document that does not pass, a stale `rev` or a customer that does not
  exist is refused before the code is checked, so a code is not spent on a save that cannot
  happen. Two admins who read the same version cannot both save: the second gets `409 stale`.
  The save, its log row and the check that the actor still holds `rules.manage` commit
  together, as for every team change. It then rings the PCs it reaches, best effort: a PC that
  misses the ring takes the rules at its next check-in, and a command makes it check in at once.
- **The log names fields, never values.** The team log row `rules_changed` holds the names of
  the fields a save changed and the customer's id, never a program name or a folder path. A
  session's own log holds the refusal code and the action's detail, which can include an
  installer path or a program name.
- **Releases and update rings.** An older PC cannot enforce any of this, so a saved-PC session
  needs a PC on 1.0.0 or later and an older one updates itself first. A session that was already
  live on an older PC when 1.0.0 was deployed keeps the old app, which has no rules: the relay
  checks its tools, the PC does not, until it ends. The release steps say to end those sessions. A deploy does not make a
  connected PC check in, so the relay rings the PCs that are due an update: the hourly run does
  it, and a deployment admin can call `POST /api/v1/deployment/ring-updates` right after a
  deploy (it goes through the teams with a cursor, so a loop that follows it ends). The route takes an Access login that is a person listed in `DEPLOYMENT_ADMINS`. A
  ring is only the existing doorbell, which carries no authority (above): a forged one only
  makes a PC check in.

## Hidden programs

A team can name programs to hide from the AI's view of a saved Windows PC, such as a password
manager or a banking app. Their windows are black in every picture, and the screen tools do not
click, type in or read them. It is a guard for the screen tools, not a wall around the program.
These limits come first:

- **Commands are not covered.** A technician or the agent who runs a command on the PC (`run`)
  can still read the screen, the program's files or its window titles. Hiding does not limit
  `run`, `get_file` or the program tools.
- **Nothing is hidden on a Mac.** The Mac app does not hide windows. A Mac keeps its screen tools
  under a hide list, with every program visible, and its session log gets one `hide_not_applied`
  row per session. The technician app's Rules screen says "Not applied on Macs" beside the list.
- **One-off links have no rules.** A one-off link session reads no rules, so nothing is hidden
  there.
- **Other places that show a window.** Taskbar thumbnails, Alt+Tab previews and the window's
  title in the taskbar and in other programs can still show a hidden program, when the picture
  catches them.
- **Pictures taken earlier.** A picture held for the people watching a session is dropped at the
  next screen action after the list changes, not sooner. Pictures a session kept
  ([Kept pictures](#kept-pictures)) stay as they were taken until their own dates.

What holds:

- **The list.** The rules field `hidden_programs`: at most 50 program names of up to 100
  characters, none by default. A customer's override replaces the team's list whole, so a customer
  can hide other programs or none. Names compare as protected programs do: trimmed, lower case,
  without trailing dots and spaces and without `.exe`, against the name of the process that owns
  the window. A path would match nothing, so a save with one is refused. Saving the list is a
  rules save: `rules.manage`, a person and a fresh code.
- **Blacked out on the PC, before anything is sent.** The Windows app 1.1.0 lists the top-level
  windows in z-order before and after each capture. A window is hidden when its own process, or
  the process of any of its child windows, is in the list (a Store app draws in a child window of
  a host process), or when the process runs and its name cannot be read. The black area is each
  hidden window's rectangle minus the windows above it. Only a solid window counts as above: one
  that is not layered, not transparent and not drawn through DirectComposition, since any other
  may let the hidden window show through. Each cover is shrunk by 16 pixels on every side, for
  rounded corners and the invisible resize borders of Windows 10 and 11. Windows that are not
  visible, minimised, or (Windows 8 and later) cloaked are not drawn and are skipped. When the
  windows cannot be listed, no picture is sent. This holds for screenshots, `zoom`, the picture
  after an input and the one after Ctrl+Alt+Del.
- **The screen tools refuse a hidden window.** A click or a drag that lands on one, keys typed
  while one has the keyboard focus, `ui_tree` of one and `ui_act` on one of its controls are
  refused with a message that names the team's rules. Moving the pointer and scrolling with no
  position are not refused.
- **The current list.** A saved PC reads its list from its rules, which it keeps in
  `device.json`. The relay reads the rules once for every screen action on a saved PC, and a frame
  to an app that hides carries `rules_tag`. A PC whose tag differs checks in first, and refuses
  the frame `rules_stale` when it still does not have those rules, so a picture never uses an
  older list than the relay's.
- **A PC that cannot hide is refused.** A Windows PC below 1.1.0 does not report the hello
  capability `redact`. While its team hides programs, or the rules cannot be read, every screen
  tool on it is refused with `cannot_hide` until it updates itself. Commands and files still work.

## Unsigned app

The downloaded app has no code signature, and the repository does not ship a
signing key. Edge may hold the download until the customer keeps it, and Windows SmartScreen
shows "Windows protected your PC" when the customer opens it. The download page
tells them both steps: **Keep anyway** in Edge, then **More info** and **Run anyway**. The warning goes away
only when you sign the app with a certificate your customers' Windows trusts.
Signing, for example with `signtool`, is out of scope for this repository.

The release key is not code signing. It signs a short release note, and only a
saved PC's own update check reads that signature (see "Updates come signed, and
only forward" above). SmartScreen and antivirus still see an unsigned exe, also
when a saved PC replaces itself with a new version.
