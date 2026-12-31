# Saved PCs

This page covers PCs a team saves for later access: rules and approvals, setup, updates, the tray, uninstalling and saved Macs.

Back to the [README](../README.md).

Each workspace can keep customers, their sites and their saved PCs, so a team
knows which PC is whose. A PC joins with its own long-lived key, which is not
tied to a 24-hour session. A PC's owner can install the Windows app on it
permanently, as a saved PC. The support team lists, pairs and connects to saved
PCs. One-off support links work as before. A Mac can be a saved PC too: the
setup, update, tray and uninstall sections below describe Windows, and
[Saved Macs](#saved-macs) covers the Mac.

Version 1.0.0 enforces the team's rules for saved PCs, on the relay and on the PC
itself: restarts, shutdowns, installs, uninstalls, closing programs and files in
protected folders follow them. [Rules and approvals](#rules-and-approvals) says
what they cover and what they do not. Read its last list before you put a saved
PC on a customer's unattended machine.

- **Records.** A customer has a name, phone, email and notes. A site belongs to
  one customer and has a name, address and notes. A saved PC has the name its
  owner gave it, an access mode (`ask` or `any`), a control level (`full` or
  `limited`), an owner contact that technicians keep, a site, and what the PC
  reports about itself: Windows version, machine name, app version and when it was last seen.
  Reading needs `devices.view`; changing needs `devices.manage`. The owner
  contact is set by a technician with `devices.manage` (`PATCH .../devices/<id>`
  with `owner_contact`). The PC cannot send it: `/device/pair` and
  `/device/update` answer 400 if it does.
- **The owner message.** When a session that connected without asking ends,
  and the PC's owner contact is exactly one email address, the relay emails the
  owner. The mail says who connected, from which team, and when the session
  started and ended. It says nothing about what was done, except that pictures of the
  screen were kept, and for how long, when the session kept any
  ([Kept pictures](#kept-pictures)). It also says that only
  the team can switch the PC back to asking first, and how to uninstall Support
  from the tray (the menu bar on a Mac). A session the person at the PC allowed
  sends nothing. A PC gets at most 5 of these mails a day. The relay sends them
  through the same mail provider as the sign-in links, so a deployment with no
  mail provider sends none. A Mac is covered the same way, with no change to the
  Mac app. In the technician app, the PC's page shows the owner contact, and
  people who hold `devices.manage` can edit it there.
- **Custom fields.** An admin (`fields.manage`) can add text fields to
  customers, sites or devices, such as "Contract until". A value is text of at
  most 500 characters, and a record type has at most 30 fields. Custom field
  text is untrusted input: only team members with `devices.manage` write it (a
  PC cannot), and later it may be shown to an AI agent. So is what a PC reports
  or sets about itself: its name, owner contact, Windows version and machine
  name. None of it grants access to anything.
- **Two ways to pair a PC.** A technician asks for a pairing code
  (`POST .../pairing`). The code is 10 characters such as `ABCDE-FGH23`, works
  once, and dies after 10 minutes. The answer also carries a ready-to-send
  `link` such as `https://support.example.com/install?code=ABCDE-FGH23`. The
  owner opens the link, downloads Support, and the setup wizard has the code
  filled in. Or the owner types the code into the wizard. Either way the PC joins
  with its own key. Or the owner starts the install from the team's install link
  (`/install?workspace=<slug>`), and the PC joins as *waiting* with a six-digit
  number the owner reads out. A technician
  approves it by typing that number. A waiting PC can only check in or leave, and
  it is gone after 24 hours. A workspace takes at most 20 live codes, 20 waiting
  PCs and 20 join requests an hour.
- **Keys.** A PC's key is shown to it once, when it pairs, and the relay keeps
  only a hash. The PC sends it in an `Authorization: Bearer` header, never in a
  URL. A wrong key, an unknown PC and a removed PC all get the same 401. A PC
  removes itself when it is uninstalled (`/device/leave`), and a technician can
  remove any saved PC, which ends its key at once.
- **Access mode.** `ask` means support asks first; `any` means support may
  connect at any time. A technician with `devices.manage` can switch it to `ask`.
  Switching it to `any` also needs `sessions.unattended`, which admins hold by
  default. Either change is logged with the person as the actor and the old and
  new mode, and rings the PC. On the PC the switch goes one way only: see
  [The tray](#the-tray). The control level and the PC's name stay the owner's, and
  a check-in can lower a PC from full to limited control but never raise it.
- **Connecting.** `device_connect` starts a session that waits for the PC. A PC
  that keeps its doorbell connected (one quiet connection to the relay, which costs
  nothing while idle) notices within seconds, checks in every 6 hours and when
  rung, about 10 requests a day. A PC whose doorbell cannot connect checks in
  every 5 minutes instead, so `device_connect` can take up to that long. The PC
  asks the person at it when it is set to ask, or when the caller may not connect
  without asking. The question names the technician and the team, and "Don't
  allow" is the default. The person has 2 minutes, and a refusal, no answer, nobody
  signed in, or several Remote Desktop users to choose from ends the session. A
  restarted PC rejoins a session it already allowed without asking again. With full control the session works as the system on
  the screen in front of the PC, even at the sign-in screen. With limited support
  everything runs as the signed-in person. One technician drives a session at a
  time; a command from anyone else is refused with the driver's name. A technician
  with `sessions.unattended` can take over. A session lasts at most 24 hours, and
  the person at the PC can end it from the corner window or the tray, and the
  window then says whether the team can connect again later or will ask first.
  Removing a PC ends its session. No update is installed on the PC during a
  session. `device_connect` needs a PC on 1.0.0 or later, the first version that
  enforces the rules; an older PC updates itself first.
- **Stopping.** `POST /api/v1/w/<slug>/stop` (needs `sessions.end`) ends every live
  session in a workspace and refuses its tool calls until `DELETE .../stop` (needs
  `members.manage`) resumes it. Neither is an MCP tool. The `EMERGENCY_STOP`
  deploy setting, any non-empty value, does the same for the whole relay.
- **The team log** records every change to customers, sites, custom fields,
  pairing codes, PCs and rules, with names and ids but never a code, a key or a field
  value. A rules change lists the fields it changed, never a folder or program name. A detail can hold customer, site and PC names, so anyone with
  `audit.view` can read them. A PC's routine check-ins are not logged.

`/device/pair`, `/device/hello`, `/device/update`, `/device/leave` and the
doorbell `/device/ring` are public addresses for the PC and are not behind Access. Their request and answer shapes
are in [docs/relay-v1-spec.md](relay-v1-spec.md#the-pc-wire-device).
Pairing needs `AUTH_SECRET` (at least 32 characters) to be set, as sign-in does.
Rotating `AUTH_SECRET` ends every live pairing code and every waiting PC's
six-digit number, because both are stored as keyed hashes; a PC's key is a plain
SHA-256 and keeps working.
To try it locally, see [docs/development.md](development.md#pairing-a-pc-locally).

## Rules and approvals

A workspace has a set of rules for what anyone may do to a saved PC, and a customer can
override them for its own PCs. The rules cover:

- **A time zone and business hours.** The time zone is an IANA name such as
  `Asia/Jerusalem`. With none set, a team uses the deployment's `DEFAULT_TIME_ZONE`, and
  UTC when that is empty. Business hours are a start and end for each day of the week
  (`mon` to `sun`); a day left out has none.
- **Five actions**, each set to one of `allow`, `approve`, `approve_in_hours` (a
  technician approves during business hours; outside them the action is allowed),
  `outside_hours` (refused during business hours, allowed outside) or `never`:
  `restart`, `shutdown`, `install`, `uninstall` and `close_program`.
- **Protected programs and folders.** The tools never close or uninstall a protected
  program, and the file tools and `install_program` never read from, write to, or install
  from a protected folder. A raw `run` command is only screened for them (see below), so
  they are not a wall. Each list holds at most 50 entries, and a folder must be a
  folder, not a whole drive such as `C:\`. The Support app itself, its processes and its
  install folder are protected from the tools whatever the lists say.
- **Hidden programs** (1.1.0), at most 50. See [Hidden programs](#hidden-programs) below.

With no rules saved, `restart`, `shutdown`, `install` and `uninstall` are `approve`,
`close_program` is `allow`, and nothing is protected or hidden. A customer's override holds only
the fields it changes, and each field it sets replaces the team's: a list replaces the
team's list, it does not add to it.

An admin (`rules.manage`) saves them through the team API, with a fresh code from their
own authenticator app each time. A service token cannot save rules, whatever its role.

```sh
api=https://support.example.com/api/v1/w/default
cloudflared access curl "$api/rules"                  # the team's rules, each customer's override, the default time zone
cloudflared access curl "$api/rules/<customer id>"    # one customer's override and the rules in force for it
cloudflared access curl "$api/rules" -X PATCH -H 'content-type: application/json' \
  -d '{"rev":0,"code":"123456","doc":{"time_zone":"Asia/Jerusalem","hours":{"mon":["08:00","18:00"],"tue":["08:00","18:00"]},"restart":"approve_in_hours","shutdown":"never","protected_folders":["C:\\POS\\Data"]}}'
cloudflared access curl "$api/rules/<customer id>" -X DELETE -H 'content-type: application/json' \
  -d '{"code":"123456"}'                              # the customer has the team's rules again
```

Moving an active PC to a site under another customer, or off any site, changes which override
applies to it, so it takes the same: `rules.manage` and a fresh code in the `PATCH .../devices/<id>` body.
`rev` is the revision you read (0 when nothing was saved); a save for any other
revision is a 409 `stale`. The technician app has a **Rules** screen for the same: anyone who can see PCs reads
the team's rules and each customer's overrides, and an admin edits them and types the
code before each save. A PC's page shows the rules in force for it. Changing rules rings the PCs they reach, so they
take them within seconds.

**The six tools.** `restart_pc`, `shutdown_pc`, `install_program`, `uninstall_program` and
`close_program` act on the PC, and `list_programs` reads what is installed and running.
The relay checks each action against the rules in force for that PC, read fresh from the
database, before anything reaches it. The answer is one of three:

- **Refused**, with a code: `rule_never`, `business_hours`, `protected_program`,
  `protected_folder` or `needs_full_control` (a restart, shutdown, install and uninstall
  need a PC set to full control).
- **Allowed.** A restart or shutdown with a delay is judged over the whole wait, so one
  decided just before business hours cannot land inside them when the rule forbids it.
- **Held for approval.** The call waits, up to 5 minutes, for a technician to approve it in
  the technician app. A technician with `sessions.unattended` is told with a notification
  (`approval_requested`, which cannot be switched off) and approves with a fresh code from
  their own authenticator app, or denies without one. The customer is never asked and sees
  nothing for the action: the corner window's "connected" notice stays as it was. An
  approval is for exactly that action on that PC; it is dropped, never carried out later, if
  the session ends, control of it moves, the relay restarts, or the built-in agent that asked
  is stopped or paused. A refusal by a technician is `declined`, no answer in time is
  `approval_timeout`, and a caller nobody can approve for (a service token, or a team where
  no member holds `sessions.unattended`) is `approval_unavailable`.

The built-in agent has the same six tools, follows the same rules, and waits for approval
the same way. `put_file` and `get_file` are checked against the protected folders only.
`install_program` runs only installers (`.msi`, `.msu` or `.exe`, not in the Windows folder, never
a Windows tool such as `shutdown.exe` or `msiexec.exe`, never what looks like an uninstaller such as
`unins000.exe`) and refuses arguments that restart or uninstall. For a vendor's `.exe` these checks
are a guardrail, not a boundary: what it does with its own other arguments is its own.
On a Mac, `install_program` takes a `.pkg`, `.mpkg`, `.dmg` or `.zip` that Gatekeeper accepts, and
`uninstall_program` keeps a removed app for 7 days.

**The PC enforces them too.** Every check-in answer carries the rules in force for that
PC. The PC keeps them on disk, checks every action itself, and refuses what they forbid
even if the relay sent it. A command that carries newer rules makes it check in first.
It also screens raw `run` commands: one that restarts, shuts down, installs, uninstalls
or closes a program, when that action is not `allow`, is refused with `use_tool`, and so is
one that names a protected program or folder. The PC checks folders after it expands
short names (`PROGRA~1`) and follows links.

**What the rules do not do.** Read this before you rely on them.

- A raw `run` command is not limited by the rules beyond that screen. The screen is a
  guardrail: anyone writing a different command gets past it, and `run` as SYSTEM can do
  anything the five actions can, to a protected program or folder and to the Support app too.
  Give `sessions.control` only to people you trust with that.
- The screen tools (`click`, `type_text`, `press_key`, UAC prompts and the rest) are not
  checked against the rules. Someone who can click can open Windows Settings and uninstall a program.
- The rules are not signed. The PC trusts the relay for them, unlike a release: a relay
  that is compromised, or an admin who holds `rules.manage`, changes what the PC allows.
- Business hours follow the team's time zone and the relay's clock.
- An approval is checked by the relay. The PC sees that a technician is named on the
  command, not who approved it or whether they did.
- A session that was live before the 1.0.0 deploy, on a PC still running an older app, is
  not enforced on the PC; the relay checks the tools, and the release steps say to end such
  sessions.

The full design is in the [security model](security-model.md#rules-and-approvals) and
the [spec](relay-v1-spec.md#rules-and-approvals).

### Hidden programs

A team can hide programs from the AI's view of a saved Windows PC, such as a password
manager or a banking app. Know the limits first:

- **Commands are not covered.** A `run` command can still read the screen, the program's
  files and its window titles. Hiding is a guard for the screen tools only.
- **Nothing is hidden on a Mac.** A Mac keeps its screen tools and shows every program. Its
  session log gets one `hide_not_applied` row, and the technician app's Rules screen says
  "Not applied on Macs" beside the list.
- **One-off links have no rules**, so nothing is hidden in a one-off session.
- **Taskbar thumbnails, Alt+Tab previews and window titles** can still show a hidden program.

On a saved Windows PC on 1.1.0, the app blacks out the windows of the listed programs in
every picture before the picture leaves the PC. A window in front of a hidden one stays
visible when it is solid. The screen tools refuse to click on a hidden window, type into it,
or read it with `ui_tree` and `ui_act`. When the PC cannot list its windows, it sends no
picture. Name a program by its file name, such as `KeePass.exe`. A path is refused, because it
would hide nothing.
A customer's list replaces the team's whole, so a customer can hide other programs or none.

```sh
cloudflared access curl "$api/rules" -X PATCH -H 'content-type: application/json' \
  -d '{"rev":3,"code":"123456","doc":{"hidden_programs":["KeePass.exe"]}}'
```

A team's document is whole, so this sets every other field to its default: send the whole
document you read, with the list added. A Windows PC still on 1.0.0 cannot hide. While its
team hides programs, every screen tool on it is refused with `cannot_hide` until it updates
itself to 1.1.0. Commands and files still work. The design is in the
[security model](security-model.md#hidden-programs) and the
[spec](relay-v1-spec.md#hidden-programs).

### Kept pictures

The relay stores no screenshot unless a team switches on kept pictures for its saved PCs. With
`keep_pictures_days` in the rules at 1 or more, each session on a saved PC keeps some of its
screenshots for that many days. It is off by default. Know the limits first:

- **Nothing on the PC says that pictures are kept.** Tell your customers yourself before you
  switch it on. Only the email to a PC's owner after a session that connected without asking
  mentions it.
- **Saved PCs only.** A one-off link session keeps none. A Windows PC must be on 1.1.0.
- **From a Mac only while no program is hidden.** A Mac hides nothing, so its pictures show
  everything.
- **Off stops new pictures.** Earlier ones are deleted on their dates. A program you hide later
  still shows in them.
- **A picture after a typed secret** can still show the field it went into. Nothing is kept for 60
  seconds after `type_secret`.
- **It takes space.** On Cloudflare's free plan it fits only a team with few sessions: see
  [Limits](limits.md).

A session keeps at most one picture every 10 seconds and 60,000,000 characters of them, and never
a zoom. The setting reaches the sessions that start after it. The longest you can set is the
relay's `KEEP_DAYS`, and the rules' answer gives it as `keep_pictures_max`. A customer can have
another number, or 0 for off:

```sh
cloudflared access curl "$api/rules/<customer id>" -X PATCH -H 'content-type: application/json' \
  -d '{"rev":0,"code":"123456","doc":{"keep_pictures_days":0}}'
```

A person who holds the permission `pictures.view` (admins, by default) reads them over the team
API, also after the session ended. The session ids are in `session_list` and in a PC's export:

```sh
cloudflared access curl "$api/sessions/<session id>/pictures"      # the list, 100 a page
cloudflared access curl "$api/sessions/<session id>/pictures/1" \
  | jq -r .data | base64 -d > picture-1.jpg                         # mime says image/jpeg or image/png
```

The team log gets a `session_pictures_viewed` row for each person who looks, at most once an hour
for a session. The design is in the [security model](security-model.md#kept-pictures) and the
[spec](relay-v1-spec.md#kept-pictures).

## Setting up a saved PC

The owner opens the install link, which is `/install` on the relay. The page
has a download button and nothing else happens until it is clicked, so a chat
app's link preview downloads nothing. A technician's link carries the pairing
code. The team's link (`/install?workspace=<slug>`) carries only the workspace.
The download is `support-setup.exe`, the same unsigned Windows app with a small
footer that names the relay and the code or the workspace. It runs a setup
wizard with these steps:

1. **Pairing code.** It is filled in from a technician's link. With the team's
   link, the owner can choose "I don't have a code" and join the workspace
   instead.
2. **The PC's name.** Up to 100 characters.
3. **How support may connect.** "Ask me each time" or "Connect any time
   (unattended)". Nothing is preselected.
4. **How much control.** Full control, limited support, or limited support only
   for this person ([below](#installing-without-an-administrator)). Nothing is
   preselected.
5. **Install.** Windows asks once for permission, except for the third choice.
   This is the consent to the install, together with the owner's choices above.

A PC that joined without a code shows a six-digit number. The owner reads it to a
technician, who approves the PC with it. The number stays on the screen, and in
the tray, until a technician approves the PC or 24 hours pass.

The install puts these on the PC:

- **`%ProgramFiles%\SupportMCP`** holds `support.exe`, which users can read and
  run, a device record with the PC's key, and a short local history. Only SYSTEM
  and administrators can read the record and the history.
- **A Windows service**, "Support device service" (`SupportMcpDevice`), runs as
  LocalSystem, starts automatically and restarts on failure. It checks in with
  the relay (every 6 hours while its doorbell is connected, otherwise every 5
  minutes) and keeps the doorbell open. It runs commands, takes screenshots and
  opens files only inside a session that a technician started and the person at
  the PC allowed (or that the PC's "any time" setting lets in), as described under
  [Connecting](#saved-pcs). It installs updates of itself signed with
  the project's release key, never during a session (see [Updates](#updates)).
- **A tray icon** starts at each sign-in.
- **An entry in Windows Settings > Apps** (Control Panel > Programs and
  Features on Windows 7 and 8.1), named "Support", is how the owner uninstalls.

Running the wizard on a PC that is already set up says so and opens the tray.

### Installing without an administrator

The third choice in step 4 is "Limited support, only for me". It installs Support
for the signed-in Windows account and needs no administrator: Windows shows no
permission prompt. A person whose account cannot install programs, or who
got no permission, can go back in the wizard and choose it.

What is different from an install for the whole PC:

- **It works only while that person is signed in to Windows.** After a restart or a
  sign-out the PC is offline until they sign in again. While the PC is
  locked, commands and files work. The screen can't be used: a screenshot shows
  the lock screen or answers that the screen cannot be reached. When that person
  switches to another Windows user or disconnects Remote Desktop, nothing works
  until they are back: a new connection is declined, and a live session refuses
  commands, files, the screen, and listing or closing programs.
- **It is always limited support.** Everything runs as that person, with their
  normal rights. It can never become full control, so the tools that need full
  control (restart, shutdown, install, uninstall, `block_input`, `send_sas`) are refused.
- **The team sees it.** The PC's `os` ends with "(this user only)" in
  `device_list`, the API and the technician app.
- **Where it is.** `%LOCALAPPDATA%\Programs\SupportMCP`, a startup entry and an Apps
  entry of that account. There is no service and no scheduled task. One background
  process runs as the user. The tray starts it at sign-in and starts it again if it stops.
- **Administrator rights are refused.** The setup and the background process do
  not run with an administrator's elevated token: UAC switched off for an administrator, the built-in
  Administrator account, or "Run as administrator". An administrator's normal account with
  UAC on works.
- **It protects less.** Any program that runs as that person can read the PC's
  key, change the app or stop it. The rules the PC enforces are only
  as strong as that account. See the [security model](security-model.md).

The updates, the tray, the question before a session and the team's rules are the same. Each Windows
account on a PC can have its own install, and each is its own entry in the team's
list. If Support is already installed for the whole PC, the wizard says so.

If an administrator resets the password of a local account, Windows can no longer open the
PC's key. Support then cannot connect, and the tray says so. Uninstall it and set it up again.

**An organization can forbid it.** Set the DWORD value `DisableUserInstall` to `1` under
`HKLM\SOFTWARE\Policies\SupportMCP` (the 64-bit registry), for example with Group Policy
Preferences. The wizard then answers "Your organization does not allow this on this PC."
An install that is already there ends its session, stops checking in and shows the same
sentence in the tray, within about 30 seconds. It goes on when the value is removed. Support only reads this value.
To block the program itself, use AppLocker or App Control for Business.

## Updates

A saved PC updates itself in the background, with no prompt and no window. At a
check-in the relay may offer its current release. The PC takes it only when:

- the release note is signed with the project's release key, which the app has
  built in. The private key is kept offline and is never on the relay, so a relay
  can offer or hold back a release but cannot make one;
- the version is newer than the PC's own (a PC never goes back to an older
  signed release), and has not failed on this PC before;
- the downloaded app has exactly the size and SHA-256 that the note names.

For an install for the whole PC, the PC writes the new version as its own file in `%ProgramFiles%\SupportMCP`,
points the service, the tray's startup entry and the Apps entry at it, and
starts it on trial. If the new version crashes, fails to start, gets a protocol
refusal or another refusal from the relay, or has no answer from it within 4
minutes, the PC goes back to the old version and never tries that one again. No
network at all is not the new version's fault: it keeps trying, and is kept if
the relay is still unreachable at the end of the trial. A restart during the
trial starts a fresh 4 minutes. The tray's history says "Support updated to version 0.5.1" or
that it went back, and the tray shows the version. Tray icons already running keep
the old version until the next sign-in.

An install for one account takes the same releases, with the same checks and the same
trial. The new version is a file of its own in `%LOCALAPPDATA%\Programs\SupportMCP`, and
the background process takes the place of the service. The startup entry and the Apps
entry under `HKCU` move to the new version only when its trial has gone well.

A release reaches 10% of PCs for a day, then half for a day, then all.
`UPDATE_ROLLOUT` pauses it or pins a share, and a PC that waits for approval is
never offered one. A deploy does not make a connected PC check in, so the relay
rings the PCs that are due: right after a deploy a deployment admin calls
`POST /api/v1/deployment/ring-updates`, and the hourly run does the same for the PCs
it finds. A PC that changed its app version shows the new one within 2 seconds, so
the next ring does not treat it as old. Releases are signed at deploy time; see
[Sign and deploy a release](development.md#sign-and-deploy-a-release). If
you build your own app, put your own release key in it, as that section says.

## The tray

The tray icon opens a panel with the PC's name, its access mode, its state (for
example "Your support team can see this PC" or "Waiting for approval"), who is
connected ("No one is connected.", or "Connected: <technician>" with an "End
session" button while a session is live), a few lines of recent local history,
"Check now", "Uninstall Support" and the app's version. "Check now" makes the PC
check in with the relay at once, which helps a PC that is waiting for approval or
cannot reach the team (at most once every 30 seconds).

While the mode is "ask each time", the panel says "Support asks you before each
connection. Your support team's admins can change this." On the PC the mode
changes in one direction only: the panel offers "Allow support to connect any time". The button asks for a
confirmation that says it cannot be undone from this PC. Once it is "any time",
the panel says "Only your support team can change this." Nothing in the app turns
it back to "ask each time"; only the support team can, through the team API. The
rule is the app's: the relay still takes either mode from a holder of the PC's
key (which only SYSTEM or an elevated administrator can read), as PR 3 pinned.

This means **any user signed in at the PC, including a standard user or a guest,
can turn on unattended access.** Windows asks for no administrator prompt for
this. It is the owner's call, made with that in mind. A technician who holds `sessions.unattended` can then connect to that PC
without asking, and the team's rules still limit what that technician can do.

## Uninstalling

The owner can uninstall from Settings > Apps, or with "Uninstall Support" in the
tray. Windows asks once for permission (not for an install for one account). Then:

- The relay forgets the PC, so its key stops working.
- The tray closes, also one still running an older version.
- The service (or that account's background process), the startup entry, the Apps
  entry and the folder, with every version of the app in it, are removed. Anything
  still locked is deleted at the next restart, or for one account within about a minute.

During the few minutes an update is on trial, uninstall changes nothing and says
to try again in a few minutes.

If the relay cannot be reached, everything is still removed from the PC. The
final window then says the support team will still see the PC in their list until
they remove it, and the team must remove it with `DELETE .../devices/<id>`.

Removing a PC deletes its row and its key, not its records. Pictures a session kept go on their own
dates. Its session logs, built-in
agent tasks and queue items are deleted `KEEP_DAYS` after they ended (90 days unless the
relay's operator set another value). An admin can export them with
`GET .../devices/<id>/export`, or erase them at once with `POST .../devices/<id>/erase`
and a fresh authenticator code, also after the PC was removed. The team log keeps its
rows. See [What the relay keeps, and for how long](security-model.md#what-the-relay-keeps-and-for-how-long).

A saved PC and a one-off support session are separate. A one-off session uses
its own service, folder and pipe, and removes itself when it ends. Uninstalling a
saved PC does not touch it.

## Saved Macs

A Mac with Apple silicon and macOS 14 or later can be a saved PC too, with the
same pairing, approval, access modes and rules as Windows. The Mac app is native
(Rust, in `mac-agent/`) and has its own version line, starting at 1.1.0, apart
from the relay's version.

**Install.** Download `Support-<version>.pkg` from the setup page's "On a Mac"
section or from the GitHub release tagged `mac-v<version>`. The app is signed
with the project's own certificate, not an Apple Developer ID, so macOS blocks
the first open of a downloaded package: choose **Open Anyway** in System
Settings, Privacy & Security, once. You can check the certificate against the
fingerprint in [SECURITY.md](../SECURITY.md#the-mac-apps). The package puts
`Support.app` in /Applications, starts a root service (a LaunchDaemon) and a
helper in each signed-in session (a LaunchAgent), and puts Support in the menu
bar. Choose **Set up Support…** there, paste the setup link, name the Mac and
choose how the team connects (ask each time, or any time) and how much it can do.
Setup asks for an administrator's password. From Terminal it is:

```sh
sudo /Applications/Support.app/Contents/MacOS/support setup --link <setup link> \
  --name <name> --access ask|any --control full|limited
```

**Full or limited control.** Limited runs commands and opens files as the person
who allowed the session, only while they are signed in. Full control also runs
commands as root (`run` with `as: "system"`), works at the login window, and can
install and uninstall programs. A check-in can lower full control to limited,
never raise it.

**Permissions.** macOS lets only a person at the Mac grant these switches in System
Settings, Privacy & Security: **Screen Recording** (screenshots) and
**Accessibility** (mouse, keyboard, `ui_tree` and `ui_act`), both required, and
**Full Disk Access**, optional, which lets full-control file tools write into
Desktop, Documents and Downloads. A Permissions window lists them with a live
state and an Open Settings button for each. It opens by itself after install
while a required one is missing, and any time from **Permissions…** in the menu
bar. Support adds itself to the Screen Recording and Accessibility lists first,
so the person only flips its switch. macOS has no call for Full Disk Access: the
window says to use + or to drag Support in from Finder. If Screen Recording still
says "Not yet" after the switch is on, the window offers **Restart Support**.
On recent macOS versions the first screenshot may also bring up a system prompt,
"Support is requesting to bypass the system private window picker and directly
access your screen and audio", and macOS may show it again from time to time.
Someone at the Mac must click **Allow**; until then screenshots fail with the
permission error.
Until both required switches are on, a screen command fails with an error that
names the missing permission, and commands and files still work.

**Restart and shut down.** `restart_pc` is refused while FileVault is on, since
the Mac would wait at the FileVault password and not come back to the team.
`shutdown_pc` works either way.

**One-off links.** A one-off support link works for a Mac without a saved
install. The link's page has an "On a Mac" section with `Support-<version>.zip`,
which holds `Support Join.app`. The person opens it, sees the team's server and
the session, and allows it. It runs as that person, asks for no administrator
password and installs nothing. At the end it resets its own Screen Recording and
Accessibility permissions and offers to move itself to the Trash.

**Updates.** A saved Mac updates itself as a Windows PC does: only to a release
whose note is signed with the project's release key, never to an older or failed
version, and never during a session. The note names the package on GitHub, and
the Mac downloads it only from there (at most 40 MiB), checks its size and
SHA-256, and takes the new app only when it is signed by the same certificate as
the one that runs, so the two permissions stay granted. The new version runs on a
4-minute trial. If it cannot start or the relay refuses it, the Mac goes back to
the old version and never tries that one again. The menu bar's history says
which. A Mac takes an update at its next check-in (6 hours with the doorbell up,
5 minutes without); the relay's update rings are for Windows only. An update
replaces the app and nothing else.

**Uninstall.** Choose **Uninstall Support…** in the menu bar, or run
`sudo /Applications/Support.app/Contents/MacOS/support uninstall`. It asks for an
administrator's password, leaves the team, ends the live session, and removes
the service, the helpers, the app, root's data folder, the package receipt and
Support's two permissions. During the few minutes an update is on trial, it says
to try again in a few minutes.
