# Deploy your own relay

This page covers deploying your own relay on Cloudflare and building and testing it locally.

Back to the [README](../README.md).

## Deploy your own

You need a Cloudflare account with a zone for the hostname, Node 22 and
`wrangler`. The repository includes a built `src/app-bundle.json`, so you can
deploy without Windows. You need Windows only to change the app: see
[Build the app](development.md#build-the-app).

1. **Create the Access guard for `/mcp`, `/w/` and `/api`.** This makes a service
   token for the MCP client and an Access app with two policies, your email and
   the token.
   ```sh
   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
   SUPPORT_HOST=support.example.com SUPPORT_OPERATOR_EMAIL=you@example.com \
   cf/access-setup.sh
   ```
   The API token needs Access: Apps and Policies (Edit) and Access: Service
   Tokens (Edit). The script writes the client secret to
   `~/.config/support-mcp/access.env` with mode 600, never prints it, and
   prints the app's AUD tag at the end. The service token lasts one year.
   Running the script again does not replace it, so rotate it in the Zero Trust
   dashboard and update `access.env`.
   If you set up an earlier version, run the script again: it updates the app
   to guard `/api` and `/w/` as well, and keeps the service token.
2. **Create the team database.**
   ```sh
   npx wrangler d1 create support-mcp
   ```
   Put the `database_id` it prints in `wrangler.toml`, then create the tables:
   ```sh
   npx wrangler d1 migrations apply support-mcp --remote
   ```
   Run the migrations again after an update that adds one, before you deploy.
3. **Fill in `wrangler.toml`.** Set the route hostname, `ACCESS_TEAM_DOMAIN`,
   `ACCESS_AUD` (and `ACCESS_MCP_AUD` if you use OAuth, below) and the D1 `database_id`. Set `DEPLOYMENT_ADMINS` to your own
   email (comma-separate several). Only they can become default's first admin, and
   only they can create more workspaces. With it empty, nobody can create one.
   Then run `npx wrangler deploy`. Saved PCs are offered an update only when you
   deploy with a release signature (`RELEASE_SIGNATURE`, `RELEASE_SIGNED_AT`);
   see [Sign and deploy a release](development.md#sign-and-deploy-a-release).
   With the bundle of a tagged release unchanged, you can use the signature and
   the `released` time from that GitHub release. If you build your own app, it
   needs your own release key. Right after a signed deploy, ring the PCs that are
   due it (step 4 of that section). Saved Macs are offered an update, and
   `/install` gets its "On a Mac" section, only when you set two Worker secrets,
   `MAC_RELEASE_NOTE` and `MAC_RELEASE_SIGNATURE`; the same section says how.
   `DEFAULT_TIME_ZONE` is the time zone a team's business hours use until the
   team sets its own: an IANA name such as `Asia/Jerusalem`, and UTC when it is empty or not a time zone.
   `KEEP_DAYS` is how many whole days the relay keeps a session's log, a built-in
   agent task's record and a closed queue item after they end. It is 90 in the
   file. Your organisation picks its own value: `0` keeps them forever, and a value
   that is not a whole number counts as 90. The team log is kept forever whatever
   it says. See [What the relay keeps, and for how long](security-model.md#what-the-relay-keeps-and-for-how-long).
   It is also the most days a team may keep pictures of its saved PCs' screens
   ([Kept pictures](security-model.md#kept-pictures)), which is off until a team switches it on. Those take
   space: Cloudflare's free plan holds 5 GB across all objects, and a full account fails every write. At
   60 MB a session about 80 full sessions fit at one time, which is less than one full session a day at 90
   days and 2 to 3 a day at 30. Move to Workers Paid before a busy team switches it on.
   The file also has two Cron Triggers, both hourly. The one at minute 17 finds
   saved PCs that have not been seen for 7 days, rings connected PCs that are due
   an update, and deletes notifications older than 30 days. The one at minute 47
   deletes records older than `KEEP_DAYS`. If you deploy with a copy of the file,
   give the copy the same `[triggers]` block and `KEEP_DAYS`, or the cleanup never
   runs. A free account allows 5 Cron Triggers in all, and this relay uses 2, so
   check how many your account already uses.
4. **Harden the zone.** Turn on **Always Use HTTPS** for the zone (SSL/TLS,
   Edge Certificates), so a link pasted without `https://` is redirected. The
   relay refuses `/j`, `/ws` and `/device/` over plain http either way. The relay
   does no rate limiting of its own, so add a Cloudflare rate-limiting rule on
   `/j`, `/ws` and `/device/` (and on `/oauth/`, `/mcp`, `/w/` and `/app/` if you turn
   on OAuth). A pairing code is 50 random bits, checked across every workspace, so
   the rule on `/device/` is what keeps guessing out of reach.
5. **Connect your MCP client.** Every request to `/mcp` needs the headers
   `CF-Access-Client-Id` and `CF-Access-Client-Secret`. `cf/mcp-headers.sh`
   reads them from `~/.config/support-mcp/access.env` when the client connects,
   so the secret stays out of the client's config file.

   Claude Code:
   ```sh
   claude mcp add-json -s user support-mcp \
     '{"type":"http","url":"https://support.example.com/mcp","headersHelper":"/path/to/Support-MCP/cf/mcp-headers.sh"}'
   ```

   Codex, in `~/.codex/config.toml`. `tool_timeout_sec` has to cover a 5-minute
   approval, a minute's wait for a busy PC and the longest `run` timeout, 1000
   seconds (see [docs/mcp-clients.md](mcp-clients.md)):
   ```toml
   [mcp_servers.support-mcp]
   url = "https://support.example.com/mcp"
   http_headers_helper = "/path/to/Support-MCP/cf/mcp-headers.sh"
   tool_timeout_sec = 1000
   ```

   For another workspace, use `https://support.example.com/w/<slug>/mcp` with
   the same headers.

   Other clients need the same two headers. If a client can't run a helper,
   put the values in its config, and keep that file out of git.
6. **Optional: turn on sign-in.** Set `PUBLIC_ORIGIN`, store `AUTH_SECRET`, and
   configure Google, Microsoft or email links. See
   [docs/sign-in-setup.md](sign-in-setup.md). The `/auth/` and `/account`
   paths need to be reachable without Cloudflare Access, so keep them outside
   the Access app (it guards `/mcp`, `/w/` and `/api/`).
   **Optional: let MCP clients sign in with OAuth.** Create the KV namespace
   with `npx wrangler kv namespace create OAUTH_KV`, put its id in
   `wrangler.toml`, and run the Access script again with `OAUTH=1`. The script
   keeps the first Access app on `/api` and adds a second one on `/mcp` and
   `/w/*`. The second app passes a service token through with an Access login
   and lets every other request go on to the relay, which checks it. It prints
   the second app's AUD: put it in `wrangler.toml` as `ACCESS_MCP_AUD`. `/oauth/`,
   `/.well-known/`, `/auth/` and `/account` stay outside Access. Then clients can
   connect with just the address, and service tokens keep working on the MCP
   addresses. Access session revocation does not apply on the paths the second
   app bypasses; there the relay's own checks are the gate. See
   [docs/mcp-clients.md](mcp-clients.md). Add a rate-limiting rule on `/mcp`,
   `/w/` and `/app/` too: a flood of junk tokens there is stopped before KV, but each one
   still costs a database read.
7. **Turn on roles.** Add yourself as the first member, as admin, and in the
   same sitting add your MCP client's service token by its client ID
   (`CF_ACCESS_CLIENT_ID` in `access.env`), or the client loses access. See
   [Teams](teams.md#teams) for the commands. Until you do this, anyone Access admits can
   use every tool.
8. **Optional: turn on the built-in agent.** Apply the migrations first
   (`0006_agent.sql`), then deploy: `wrangler.toml` binds the `AgentTask` Durable Object
   (`AGENT_TASK`, migration tag `v2`). Set `AUTH_SECRET` (32 or more random characters),
   then an admin saves a provider key and both spending caps through the team API, as in
   [Built-in agent](built-in-agent.md). Until both caps and a key are saved, no task can
   start. Keys are saved per team, not as Wrangler secrets.

## Develop

```sh
npm ci --ignore-scripts
npm test       # unit and route tests, no network
```

`npm test` runs `node --test "test/*.test.js"` (the technician app's own tests run from
`technician-app/`) with a small loader that stands in for the
`cloudflare:workers` module, which only the Workers runtime has, so the OAuth
library can load under Node. Without the loader the OAuth tests skip.

Building the Windows app, running a local dev server, and what the tests and CI
check are in [docs/development.md](development.md).
