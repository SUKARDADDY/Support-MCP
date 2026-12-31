<div align="center">

<img src="docs/banner.svg" width="100%" alt="Support-MCP. Self-hosted remote support for technicians and AI agents. A robot wearing a headset works at a laptop, and its pointer clicks a wrench on a distant computer.">

[![test](https://github.com/SUKARDADDY/Support-MCP/actions/workflows/test.yml/badge.svg)](https://github.com/SUKARDADDY/Support-MCP/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/SUKARDADDY/Support-MCP?color=2F5BFF&label=release)](https://github.com/SUKARDADDY/Support-MCP/releases/latest)
[![MCP: 37 tools](https://img.shields.io/badge/MCP-37%20tools-2F5BFF)](#mcp-tools)
[![Windows 7 to 11](https://img.shields.io/badge/Windows-7%20to%2011-16213D)](docs/limits.md)
[![macOS 14 or later, Apple silicon](https://img.shields.io/badge/macOS-14%2B%2C%20Apple%20silicon-16213D)](docs/saved-pcs.md#saved-macs)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20Durable%20Objects-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/durable-objects/)
[![License: MIT](https://img.shields.io/badge/license-MIT-0E8457)](LICENSE)

[Quick start](#quick-start) · [Rules and approvals](#rules-and-approvals) · [Tools](#mcp-tools) · [Security](#security) · [Docs](#docs)

</div>

Support-MCP is an MCP server that runs on Cloudflare Workers. Your AI agent, in
Claude Code, Codex, Cursor, VS Code or any other MCP client, uses it to see,
control and run commands on a customer's Windows PC or Mac. The customer opens a link
and runs a small app, or keeps the app installed as a saved PC. Your team's rules
decide what the agent may do to a saved PC, and the risky actions wait for a
technician to approve them with a code.

Each PC gets its own agent, and the agents work at the same time. A technician
isn't tied up with one customer for the length of a fix: they look after many
at once, and step in when the rules ask them to.

## Why

I'm a tech lead at a point-of-sale company. The hard cases come to me through
the support team, and talking a support agent through a fix one step at a
time often took longer than the fix.

So I built a way around the back and forth. I send the customer a link, and an
AI agent does the diagnosis and the fix while a person watches.

## What it looks like

<table>
<tr>
<td width="50%" valign="top">

**At the customer's PC.** The app asks once for full control, then Windows asks for its own permission.

<img src="https://github.com/user-attachments/assets/c9254cd3-1d7f-4248-9c9a-f1fc67d8a2b6" alt="The support app asks: Give support full control of this PC? with Don't allow and Allow. Beside it, the corner window says Connecting to support." width="100%">

</td>
<td width="50%" valign="top">

**While support works.** A small window in the corner shows who is connected, for how long, and an **End session** button.

<img src="https://github.com/user-attachments/assets/dc553cb3-dca1-4920-9b1e-29e98ebffe9f" alt="The corner window above the Windows 11 taskbar: A remote support agent is connected to your machine. Connected for 00:00:11. Ends by itself Thu 5 Nov, 16:55. End session." width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**In the technician app.** A session tab shows the PC's screen and every step the agent takes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/6a7877c9-eb4f-4955-bf5a-ccbd16e2c702">
  <img src="https://github.com/user-attachments/assets/bfdea465-316d-4891-a7c1-c4ab2de1a963" alt="The technician app with a session tab open on a Windows 7 PC: the PC's screen on the left, the agent's steps with timestamps on the right, ending with a summary and the task's cost." width="100%">
</picture>

</td>
<td width="50%" valign="top">

**When the rules hold an action.** Approve takes a fresh code from your authenticator. Deny takes none.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/a50223ec-bae5-4394-b608-2a3086a3d656">
  <img src="https://github.com/user-attachments/assets/e55eb109-7e5d-407f-9945-b1a92e65fb4f" alt="The approval dialog: An action needs your approval. Restart Front counter in 30 seconds, asked by tech@example.com's agent, 4:07 left, a field for the code from your authenticator app, and Decide later, Deny and Approve." width="100%">
</picture>

</td>
</tr>
</table>

## What it does

**For the person at the PC**
- One link and one small app, on Windows 7 to 11 or on an Apple silicon Mac with macOS 14 or later. A one-off session leaves nothing behind on Windows. On a Mac it installs nothing and resets its permissions at the end.
- They see that support is connected the whole time, and can end it at any moment. A session lasts at most 24 hours.
- If they don't give full control, support carries on with the screen and commands as the signed-in user.
- When they move the mouse or type, support's input pauses for 3 seconds.

**For your AI agent**
- 37 MCP tools: the screen, mouse and keyboard, PowerShell as the user or as SYSTEM (zsh as the person or as root on a Mac), files, restarts, installs and programs.
- On Windows, full control works through UAC prompts, the lock screen and the sign-in screen, and carries on after a restart. On a Mac, full control works at the login window.
- Nothing to run on your machine. The relay is the MCP server, and clients sign in to it with OAuth.
- A built-in agent on the relay can take a task on its own, within the team's spending caps.

**For your team**
- One technician looks after many customers at once. Each PC gets its own agent, and the technician steps in only to approve what the rules hold.
- Saved PCs: install the app once, then connect with one tool call. Each PC asks its person first, or lets the team in at any time.
- No administrator? A person can install Support for their own Windows account only. It is limited support and works while they are signed in.
- Roles are checked on every tool call. One technician drives at a time, and can invite a colleague, hand over control or send a session to a shared queue.
- Team rules and approvals for what anyone, person or agent, may do to a saved PC.
- Saved PCs update themselves, only to releases signed with the project's offline key. One switch stops a workspace or the whole relay.

## Quick start

**Connect your agent to a relay.** In Claude Code:

```sh
claude mcp add --transport http support-mcp https://support.example.com/mcp
```

Then run `/mcp`, choose `support-mcp` and **Authenticate**. You sign in to the relay
in the browser, as a member of its team. Codex, Cursor and VS Code are in
[docs/mcp-clients.md](docs/mcp-clients.md). For Codex, set `tool_timeout_sec = 1000`
so a call can wait for an approval.

**Ask for a session.** For example:

> Start a support session and find out why the receipt printer at the front counter stopped printing.

The agent calls `session_create` and gives you a link that works once, within 10
minutes. Send it to the customer. When they have allowed it, the agent works on the
PC and you watch. Technicians can follow along in the
[technician app](#the-technician-app), from the
[latest release](https://github.com/SUKARDADDY/Support-MCP/releases/latest).

**Host your own relay.** You need a Cloudflare account with a zone for the hostname,
Node 22 and `wrangler`. The repository includes the built Windows app, so you don't
need Windows to deploy. The Mac app comes from the GitHub releases tagged
`mac-v<version>`. Follow [docs/deploy.md](docs/deploy.md).

## How it works

```mermaid
flowchart LR
  agent["Your AI agent<br/>Claude Code, Codex, Cursor, VS Code"] -->|MCP over HTTPS| relay
  tech["Technician app<br/>sessions, rules, approvals"] -->|HTTPS| relay
  relay["Relay<br/>Cloudflare Worker, Durable Objects, D1"]
  pc["Customer PC<br/>support app, or the saved-PC service"] -->|connects out over HTTPS| relay
```

- **A one-off session** starts with `session_create`. The customer runs the app from
  the link and allows it, the app connects to the relay, and your agent's tool calls
  reach the PC through it. [How a session works](docs/how-it-works.md).
- **A saved PC** keeps a small service and a tray icon (a menu bar item on a Mac), holds a doorbell connection
  to the relay, and notices `device_connect` within seconds while it is online.
  [Saved PCs](docs/saved-pcs.md).
- **A team** shares one relay, with roles, sign-in and a log of every action.
  [Teams, sign-in and working together](docs/teams.md).
- **The PC only connects out.** The customer's network needs no open port.

## Rules and approvals

A team's rules decide what anyone, a person or an AI agent, may do to a saved PC.
The relay checks them before anything reaches the PC, and the PC checks them again
from its own copy.

Restarting, shutting down, installing, uninstalling and closing a program each take one setting:

| Setting | What happens |
|---|---|
| `allow` | The action runs at once. |
| `approve` | The call waits up to 5 minutes for a technician to approve it. |
| `approve_in_hours` | It needs approval during business hours, and runs at once outside them. |
| `outside_hours` | It is refused during business hours. |
| `never` | It is always refused. |

- **Defaults** with nothing saved: restart, shutdown, install and uninstall need approval. Closing a program is allowed.
- **Protected programs and folders** are never closed, uninstalled, read or written by the tools.
- **Hidden programs** are black in every picture of a saved Windows PC, and the screen tools do not click, type in or read them. Not on a Mac, and not for commands: a `run` command can still read the screen. See [Hidden programs](docs/saved-pcs.md#hidden-programs).
- **Kept pictures** are off by default. The relay stores no screenshot unless a team switches on kept pictures for its saved PCs, for a number of days. Nothing on the PC says that pictures are kept, so tell your customers yourself. See [Kept pictures](docs/saved-pcs.md#kept-pictures).
- **Time zone and business hours** belong to the team. Each customer can override any field.
- **An approval** takes a fresh code from the approver's own authenticator, works once, and is for that one action on that one PC. The customer is never asked about an action.
- **Raw commands are not walled off.** The PC screens a `run` command for obvious attempts at a guarded action and points the agent at the tool, but a different command can still do anything under full control. The [security model](docs/security-model.md#rules-and-approvals) says exactly what is and isn't enforced.

The rules are edited on the technician app's **Rules** screen, or through the team
API. Details, with every refusal code: [Rules and approvals](docs/saved-pcs.md#rules-and-approvals).

## MCP tools

37 tools, in eight groups. Every tool except the ones that start or find a session
takes a `session_id`, and the relay never picks a session for you.

| Group | Tools |
|---|---|
| Sessions | `session_create`, `session_list`, `session_status`, `session_end` |
| Commands and files | `run`, `put_file`, `get_file` |
| Screen, mouse and keyboard | `screenshot`, `click`, `move_mouse`, `drag`, `scroll`, `type_text`, `press_key`, `wait`, `zoom` |
| Windows and control | `ui_tree`, `ui_act`, `block_input`, `send_sas`, `type_secret`, `request_full_control` |
| PC actions, under the rules | `restart_pc`, `shutdown_pc`, `list_programs`, `install_program`, `uninstall_program`, `close_program` |
| Saved PCs | `device_list`, `device_connect` |
| Working together | `people_list`, `session_participants`, `session_handover`, `escalation` |
| The built-in agent | `agent_start`, `agent_status`, `agent_control` |

A Mac refuses `block_input`, `send_sas` and `request_full_control`. A saved Mac's
control is chosen when Support is set up on it.

<details>
<summary>What each tool takes and returns</summary>

| Tool | Does |
|---|---|
| `session_create` | `windows_mode` `app` (default) returns `{session_id, windows_mode, download_url, one_liner, code_expires_at}`; `powershell` returns `{session_id, windows_mode, one_liner, code_expires_at}` |
| `session_list` | every session with its state, expiry and machine |
| `session_status` | state, `windows_mode`, machine, user, expiry, `startup_expires_at` while waiting, whether the client is attached, `client_version`, `client_agent`, last audit rows. App sessions add `elevated`, `control` (`full`, `normal` or `null`), `caps`, and when the app reports them `desktop`, `paused_until` and `input_blocked_until`. A saved PC's session also adds `rules` (the rules in force for the PC) and `approval` (an action waiting for approval, or `null`) |
| `run` | runs PowerShell on the customer's PC. `as` is `user` (default) or `system`. Under full control `user` is the signed-in console user, with administrator rights when that user has them, and fails with `nobody is signed in; use as: "system"` at the sign-in screen; `system` is SYSTEM. In normal mode the relay refuses `system`. On a Mac, `run` uses zsh, and `system` is root. Returns exit code, stdout, stderr, timed_out |
| `put_file` | writes base64 data to a path, with append for chunking. As SYSTEM under full control |
| `get_file` | reads a byte range as base64, with `eof` for chunking. As SYSTEM under full control |
| `restart_pc`, `shutdown_pc` | restart or shut down a saved PC: `{session_id, delay_s?}`, `delay_s` 5 to 600, default 30. The call answers `{ok: true, at}` before the PC acts, and forces programs closed, so unsaved work is lost. Governed by the team's rules. Full control only. A Mac refuses `restart_pc` while FileVault is on |
| `list_programs` | the installed programs (`id`, `name`, `version`, `publisher`) and the running ones (`name`, `pid`, `session`) of a saved PC. It only reads, so the rules never refuse it |
| `install_program` | runs an installer that is already on a saved PC (use `put_file` first): `{session_id, path, args?, timeout_s?}`. A `.msi` runs silent; an `.exe` runs with `args`. On a Mac it takes a `.pkg`, `.mpkg`, `.dmg` or `.zip` that Gatekeeper accepts, and no `args`. `timeout_s` is 10 to 600, default 300. Returns `{ok, exit_code}`. It runs as SYSTEM, or as root on a Mac. Governed by the team's rules. Full control only |
| `uninstall_program` | removes a program by its `list_programs` id: `{session_id, program_id, timeout_s?}`. Returns `{ok, exit_code}`. Governed by the team's rules. Full control only |
| `close_program` | closes a running program by `name` or `pid`: `{session_id, name \| pid, force?}`. Without `force` it asks the program's windows to close; with `force` it ends what is left and unsaved work is lost. Returns `{ok, closed}`. Governed by the team's rules |
| `session_end` | tells the client to stop and marks the session ended |
| `device_list` | the team's saved PCs with their fields and `online` (true while the PC's doorbell is connected). Needs `devices.view`. Names and custom field values are untrusted text |
| `device_connect` | connect to a saved PC by its id: `{device_id, ask?, take_over?}`. Returns `{session_id, state: "waiting", asks, rang}`; poll `session_status` until it is attached, then use the session tools. The PC asks its person first when it is set to ask, when you pass `ask: true`, or when your role may not connect without asking. `take_over: true` takes the driving seat of a session another technician started |
| `people_list` | the members you can invite: `{people: [{identity, name, can_control}]}`. See [Working together](docs/teams.md#working-together). Needs `sessions.control`, members only |
| `session_participants` | who is on a session: `{session_id, action, identity?}` with `invite`, `join`, `leave` or `remove`. Returns `{participants: [{identity, name, role, since}]}`. Needs `sessions.control`, members only |
| `session_handover` | pass control to a colleague who joined: `{session_id, action, identity?}` with `offer`, `accept`, `decline`, `cancel` or `take_over` (one-off links only). Returns `{driver, participants, offer}`. Needs `sessions.control`, members only |
| `escalation` | the team's queue: `{action: open \| list \| claim \| close, ...}`. Needs `sessions.control`, members only. Notes and summaries are untrusted text |
| `agent_start` | hand a task to the relay's [built-in agent](docs/built-in-agent.md): `{device_id \| session_id, instructions, keep_working?, model?}`. Returns `{task_id, state, model, ...}`. Needs `sessions.control`, and a team that allows the built-in agent |
| `agent_status` | follow a task: `{task_id, wait_s?}` returns its state, cost, the tool calls it made, its notes and its summary. With no `task_id` it lists recent tasks and the models the team can use, with prices. Needs `sessions.view`. Notes and summaries are untrusted text |
| `agent_control` | `{task_id, action}` with `pause`, `resume` or `stop`. Needs `sessions.control` |
| `screenshot`, `click`, `move_mouse`, `drag`, `scroll`, `type_text`, `press_key`, `wait`, `zoom` | the screen, mouse and keyboard, one tool per action. A screenshot comes back as an image, then the size, display and desktop (`default`, or `secure` for UAC, the lock and sign-in screens and Ctrl+Alt+Del) as JSON. Every input takes `screenshot:false` to skip the screenshot that follows it. An input that switched the desktop and left no screenshot still succeeds, with the note "input sent; no screenshot". `press_key` refuses Win+L, which Windows ignores: lock with `run` as `user` and `rundll32.exe user32.dll,LockWorkStation` |
| `ui_tree`, `ui_act` | a fallback for when a screenshot and zoom are not enough: read a window's controls and act on one by its ref, through UI Automation. Each `ui_tree` line ends with the verbs `ui_act` can use on that control (`[12] Button "OK" (640,412) invoke,focus`), or with `disabled` for a greyed-out control; a verb the control does not support is refused, so click its coordinates instead. Agents do better working from screenshots, zoom for small text and Ctrl+F in the app for text on a long page |
| `block_input` | lock the customer's mouse and keyboard for up to 10 minutes; it lifts by itself, and Ctrl+Alt+Del lifts it at once. Full control only. Windows only: a Mac refuses it |
| `send_sas` | send Ctrl+Alt+Del. Full control only. Windows only: a Mac refuses it |
| `type_secret` | type a secret the operator supplied in the conversation into the focused field, such as the Windows password on the sign-in screen. At that screen the model types the password with this tool if the operator gave it one, and stops and asks if not. It works in normal mode too. It is never logged or returned, and a failure says only `type_secret failed` |
| `request_full_control` | from normal mode, ask the customer for full control: the app shows the same question, then Windows its UAC prompt. On Allow and Yes the session continues under full control. Windows only: a Mac refuses it |

Add `?ui=0` to the MCP URL to hide `ui_tree` and `ui_act`; any other value is a
400 error. The old `?shape=` parameter is gone: the server offers only the tools
above, and a request that still sends `shape` gets a 400 error. Every tool except
`session_create`, `session_list`, `device_list`, `device_connect`, the three agent tools, `people_list` and `escalation` needs a `session_id`; a call without one
fails with `session_id is required; call session_list to find it`, and the relay
never picks a session for you. `run`, `put_file`, `get_file` and the six tools
for restarts and programs use their own lane, so a long command does not block
the screen. The six work only in a session on a saved PC. A refusal by the rules
or by a technician is an error that starts with a code, for example
`rule_never: ...` or `approval_timeout: ...`. Codes and what they mean are in
[docs/mcp-clients.md](docs/mcp-clients.md#restarts-programs-and-approvals).

</details>


## Security

The full design is in [docs/security-model.md](docs/security-model.md). Before
you use it:

- Use it only on a computer whose owner asked for support and agreed to the
  session. You are responsible for following the law where you and the
  customer are.
- Tell the customer who you are before you send the link. The Windows app is
  unsigned. The Mac app is signed only with the project's own certificate, not an
  Apple Developer ID, so macOS asks the person to choose **Open Anyway**. Anyone
  can ask a customer to run a program like that.
- Screenshots, and the text you type, go to your AI model provider. Don't open
  a session on a screen you may not share with it. With the built-in agent the
  relay sends them to the team's own provider (see [Built-in agent](docs/built-in-agent.md)
  for what OpenAI and Anthropic keep). The relay stores no screenshot unless a team
  switches on [kept pictures](docs/saved-pcs.md#kept-pictures) for its saved PCs.
- Treat everything that comes back from a session as untrusted. Output, file
  contents, screenshots, window text and the machine name are all written by the
  customer's PC, and they can try to steer your AI agent. Your agent may have a shell on your own
  machine, so don't auto-approve its tool calls.
- The window shows that access exists. It doesn't limit what you can do. The
  team's rules limit restarts, shutdowns, installs, uninstalls, closing programs
  and protected folders on a saved PC, and nothing else: under full control a
  raw `run` command and the screen tools still have SYSTEM rights (`run` has root
  on a Mac), and what you change stays changed after the session ends. See
  [Rules and approvals](#rules-and-approvals) for what is and is not enforced.
- The UAC prompt, the app's dialogs, the window and the **End session** button
  are how the customer agrees to the session and stops it. Keep them in any
  fork.

## The technician app

A small Windows app for your technicians: it signs in to the relay, lists saved PCs, pairs and
approves them, shows a PC's screen and the built-in agent's work in a tab, lets a driver invite
colleagues to watch a session, hand control over and send a session to a shared queue, shows the team's
rules on a **Rules** screen (an admin saves a change with a fresh authenticator code), is where a technician
approves or denies an action the rules hold (Approve takes a fresh code, Deny none), and raises Windows
notifications for what needs a person. It is a Tauri 2 app (a Rust core and React
screens) in `technician-app/`, installs per user, updates itself from signed releases, and never clicks or
types on a PC itself (that comes in a later release). Install, sign-in, what each screen does, updates, the
notification click limitation, SmartScreen and the free-plan ceilings are in
[docs/technician-app.md](docs/technician-app.md).

## Docs

| Page | What it covers |
|---|---|
| [How it works](docs/how-it-works.md) | A one-off session step by step, full control and limited support, the PowerShell alternative, Windows modes, and the architecture |
| [Saved PCs](docs/saved-pcs.md) | Pairing and setup, rules and approvals in full, updates, the tray, uninstalling, saved Macs |
| [Teams, sign-in and working together](docs/teams.md) | Workspaces, roles and permissions, signing in, invites, handover and the queue |
| [The built-in agent](docs/built-in-agent.md) | Tasks the relay runs on its own, models, keys and spending caps |
| [MCP clients](docs/mcp-clients.md) | Setting up Claude Code, Codex, Cursor and VS Code, and every refusal code |
| [The technician app](docs/technician-app.md) | Install, sign-in, each screen, updates |
| [Security model](docs/security-model.md) | The full design: what is enforced, where, and what is not |
| [Deploy your own relay](docs/deploy.md) | Cloudflare setup, the database, Access, and running it locally |
| [Development](docs/development.md) | Building the Windows app, Windows and Mac releases and signing, tests |
| [Relay v1 spec](docs/relay-v1-spec.md) | The wire protocol and the HTTP API |
| [Sign-in setup](docs/sign-in-setup.md) | Email links, Google and Microsoft sign-in |
| [Limits](docs/limits.md) | What it can't do, and the numbers it enforces |
| [Changelog](CHANGELOG.md) | Every release |

## Limits

- Windows 7 to 11, and Apple silicon Macs with macOS 14 or later. The Windows app needs .NET Framework 4.5.2 or later, which Windows 7 and 8.1 must install first.
- The Windows app is unsigned, so Windows SmartScreen warns the customer. The download page shows them how to continue.
- The Mac app is signed with the project's own certificate, not an Apple Developer ID, so macOS asks for **Open Anyway** once. A Mac refuses `block_input`, `send_sas` and `request_full_control`, and refuses `restart_pc` while FileVault is on.
- The rules cover restarts, shutdowns, installs, uninstalls, closing programs and protected folders. They are not a wall around raw commands or the screen tools.
- One technician drives a session at a time.

The full list is in [docs/limits.md](docs/limits.md).

## Contributing

Only collaborators can open pull requests here. To suggest a change or report
a bug, open an issue. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
