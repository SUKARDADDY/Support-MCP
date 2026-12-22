# Limits

This page lists what the relay and the PC app cannot do and the limits they enforce.

Back to the [README](../README.md).

- Windows and Mac. The Windows app needs .NET Framework 4.5.2 or later and working TLS 1.2
  with the normal Windows certificate checks, and runs on Windows 7 to 11.
  Windows 10 and 11 include both. Windows 8.1 ships .NET 4.5.1 and needs the
  4.5.2 update. Windows 7 ships only .NET 3.5.1, so it needs .NET Framework
  4.5.2 or later installed first. The app turns TLS 1.2 on for its own
  connections, so Windows 7 needs no TLS registry change. Tested on Windows 7
  SP1 (32-bit) with stock .NET Framework 4.5.2 (Release 379893) and no TLS
  registry changes, against the live relay: the app attaches, runs commands and
  moves files. That test predates screen control and full control, which were
  tested on Windows 11 only. The PowerShell agent targets Windows PowerShell 5.1, which ships
  with Windows 10 and 11.
- The Mac apps need an Apple silicon Mac with macOS 14 or later. They are
  signed with the project's own certificate, not an Apple Developer ID, so
  macOS blocks the first open of a download until the person chooses **Open
  Anyway** (see [SECURITY.md](../SECURITY.md#the-mac-apps)). A Mac refuses
  `block_input`, `send_sas` and `request_full_control`: a saved Mac's control
  is chosen at setup, and a one-off session on a Mac runs as the person and
  never has full control. A Mac refuses `restart_pc` while FileVault is on. A
  Mac takes an update at its next check-in, since the relay's update rings are
  for Windows only. [Saved Macs](saved-pcs.md#saved-macs) has the details.
- The Windows app is not signed. It shows a SmartScreen warning (see
  [Unsigned app](security-model.md#unsigned-app)). `irm | iex` content has no Mark of the Web, so
  SmartScreen doesn't apply to the PowerShell agent, but Defender heuristics
  could still flag either on some machines.
- The app runs one command and one screen operation at a time. A second
  `run`, `put_file`, `get_file` or program tool while one is waiting returns `agent busy`, and
  so does a second screen call. Its output is capped at 64 KiB per stream, and
  its file chunks match the PowerShell agent's.
- Full control works on the console session only, not in Remote Desktop
  sessions. It follows the console through sign-out, sign-in, lock and a user
  switch. Before anyone signs in there is no corner window.
- The Windows app is unsigned, and it installs a service. Antivirus may remove or block
  it, which is why the download page says "If your antivirus removes the file,
  tell support." The backstop task does not depend on the app's file.
- Normal mode works in the customer's own desktop session only. It cannot see or
  control UAC prompts, the lock screen or the sign-in screen (the result reports
  `desktop: unknown` and input fails), and it refuses to click or type into a
  window that runs as administrator. Under full control that limit (UIPI) no
  longer applies. Both modes refuse clicks on the app's own windows, and keys,
  typed text and `ui_tree` while one of them has the keyboard focus. The corner
  window does not take the focus when it appears; only asking to end activates
  it, and Keep connected gives the focus back to the window that had it. Input
  also fails for 3 seconds after the customer last used the mouse or keyboard,
  keyboard, except while `block_input` holds it.
- Commands run in the 32-bit Windows PowerShell, because the app is x86. On
  64-bit Windows, use `C:\Windows\Sysnative\...` to reach 64-bit tools such
  as `logoff.exe`, and `reg.exe /reg:64` for the 64-bit registry view.
- Typing is paced at one character every 20 ms, because Windows 11 Notepad
  garbles faster input. A 5000-character `type` takes about 100 seconds.
- The app polls over HTTPS, so a command's result reaches the operator after
  the next poll round trip. A screenshot is at most 700,000 base64 characters
  (about 500 KB), so the app lowers the JPEG quality until it fits.
- An old app from before screen control keeps working for commands and files.
  Its screen calls return `this support app is too old for screen control`. The
  PowerShell fallback has no screen access either.
- A workspace holds at most 10,000 customers, 10,000 sites and 2,000 saved PCs,
  30 custom fields per record type, 20 live pairing codes and 20 waiting PCs.
- The team's rules cover five actions (restart, shutdown, install, uninstall and
  close a program), protected programs and protected folders. They do not limit a
  raw `run` command beyond a text screen that anyone can get past by writing a
  different command, and they do not check the screen tools (click, keys, UAC
  prompts). The rules are not signed, so a PC trusts the relay for them. Business
  hours follow the team's time zone and the relay's clock. An action held for
  approval waits at most 5 minutes, one at a time per session. Restarts and
  shutdowns force programs closed, so unsaved work is lost. Installs and
  uninstalls need a PC set to full control and run as SYSTEM.
- Kept pictures ([saved PCs](saved-pcs.md#kept-pictures)) are off until a team switches them on. A session keeps at
  most one picture every 10 seconds and 60,000,000 base64 characters of them. Cloudflare's free plan holds 5 GB
  across all objects, and a full account fails every write, so sessions stop working too. At 60 MB a session about
  80 full sessions fit at one time: less than one full session a day at 90 days, 2 to 3 a day at 30. Move to
  Workers Paid before you switch this on for a busy team.
- The built-in agent runs at most 120 tool calls and 2 hours per task, one task at a
  time on a PC, on the OpenAI or Claude key the team saved. It cannot type passwords. It
  can run system-level commands, so the caps bound spend and time, not the harm of one bad
  command. It follows the team's rules for the five actions and protected folders, and an
  action held for approval waits for a technician, as for any other caller. On the free
  plan a Durable Object's 13,000 GB-s a day allow about 14 fully active two-hour tasks a day.
- The technician app uses the free plan's allowances (100,000 Worker requests and
  100,000 KV reads a day). Its notification feed holds each call open for up to 25
  seconds, so one person with the app open around the clock makes about 3,500 feed
  calls a day. An open session tab you drive makes about 1,800 requests an hour (a
  picture every 3 seconds, plus the task check and the feed). Each call with the app's token reads KV once, except that
  a token the relay has just checked is remembered for 60 seconds. The security
  model has the arithmetic.
- Cloudflare Access, or the relay's OAuth for MCP clients, decides who can reach
  the relay, and each workspace's roles decide what its members can do.
  `session_list` lists the sessions of the workspace you called it on. A session
  made before workspaces existed is in `default`.
- Command output is capped at 262,144 characters per stream, and the whole
  result frame is trimmed to fit the WebSocket message limit. Files move in
  chunks of about 512 KiB.
- If a command leaves a background process running that keeps its output open,
  the agent waits about 5 seconds after the command exits and stops that
  process if it can find it. Output on a stream that process still holds open
  is discarded, and the result is marked with an `[output incomplete]` note. A
  process started with `Start-Process -NoNewWindow` and no `-Wait` is stopped
  about 5 seconds after the command returns, so use `-Wait`, or plain
  `Start-Process` (which does not share the output pipe), for programs that
  must keep running.
- If Task Scheduler is unavailable, no fallback cleanup task exists, whether
  the agent has connected or not. An agent that is killed is then cleaned up
  the next time it starts after its deadline, normally at logon.
- Where an administrator has turned on PowerShell script block logging, Windows
  may record the served script, including the attach key, in the PowerShell
  Operational event log. The key stays valid for the life of the session.
