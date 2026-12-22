# The built-in agent

This page covers the agent that runs inside the relay and works on a PC for you.

Back to the [README](../README.md).

A technician can hand a task to an agent that runs on the relay itself. It uses the
same tools an MCP client has, acts as the person who started it, and keeps working
after they close their window. It runs on any OpenAI or Claude model the team
chooses (GPT-6.1 Terra by default), with the team's own key, and stops at the caps
the team set. Your own MCP clients and the session tools work as before.

An admin sets it up through the team API (`PATCH /api/v1/w/<slug>/agent`). Nothing
runs until both caps and a key are saved:

```sh
curl -X PATCH https://support.example.com/api/v1/w/default/agent \
  -H 'content-type: application/json' [your Access headers] \
  -d '{"task_cap_usd": 2, "month_cap_usd": 100, "openai_key": "sk-..."}'
```

- **Mode.** `mode` is `mcp` (MCP clients only), `agent` (the built-in agent only, which
  makes the session tools on `/mcp` answer "this team uses the built-in agent"; the
  agent tools, `device_list`, `session_list` and `session_status` still work) or
  `both`, the default.
- **Keys.** One per provider (`openai_key`, `anthropic_key`), sealed at rest and shown
  only as their last four characters. Saving one needs `AUTH_SECRET`. There is no
  deployment-wide key: each team pays with its own.
- **Caps.** `task_cap_usd` and `month_cap_usd`. Before every model call the relay
  reserves its worst case against both, shrinking the call to fit, and ends the task
  with "spending cap reached" when less than 4,000 output tokens fit. Several tasks at
  once cannot pass the month cap together. The month is the UTC calendar month.
- **Models.** `gpt-6.1-terra`, `gpt-6.1-sol`, `claude-opus-5-5`, `claude-sonnet-5-5` and
  `claude-haiku-5-5` are in the code with their prices. A model is usable when it is the
  team's `default_model` or an admin added it with `POST .../agent/models`, and its
  provider has a key. Any other OpenAI or Anthropic model can be added with its prices
  (dollars per million tokens). Adding one runs a check: the model must call a tool, and
  read a word off a small screenshot. The check costs a few cents and is outside the caps.
  `starters_pick_model` says whether whoever starts a task may choose among them.

Start a task from your own MCP client with `agent_start`, or with `POST .../agent/tasks`.
Give it a saved PC (the agent connects as you, and the person at the PC is asked if the PC
asks) or a session you drive. Follow it with `agent_status`, or `GET .../agent/tasks/<id>`.
Unless you start it with `keep_working`, it stops 2 minutes after the last time anyone read
its status. `agent_control` pauses, resumes or stops it.

A task makes at most 120 tool calls and runs at most 2 hours. Before every model call the
relay checks again that you are still an active member who may control sessions, and a task
ends at once when someone else takes over its session, when the session ends, or when the
workspace or the whole relay is stopped. The agent has no tool that changes the team, its
keys or caps, and it cannot type a password: at a sign-in screen it finishes with
`needs_human`. It can run system-level commands and write files, as an MCP client can. What
comes back from the PC reaches the model marked as untrusted data, and each task's summary
is shown, marked the same way, to the next task on that PC.

**Screenshots go to your AI provider, from the relay.** The relay sends `store: false` to
OpenAI and keeps no conversation at either provider. A task stores no screenshot and no typed
text: its last picture is in memory only. The relay stores no screenshot unless a team switches
on [kept pictures](saved-pcs.md#kept-pictures) for its saved PCs, and then a session the agent
drives keeps pictures like any other. The providers' own retention still applies: OpenAI keeps abuse-monitoring logs for up
to 30 days even with `store: false`, and keeps flagged images for review. Check that you may
share what is on a customer's screen with the team's provider. Details are in the
[security model](security-model.md) and the
[spec](relay-v1-spec.md#the-built-in-agent).
