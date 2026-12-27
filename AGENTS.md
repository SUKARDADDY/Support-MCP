# Support-MCP: project rules

This file owns only what is specific to this repo. `README.md` and `docs/` document
the rest.

## CI

`technician-app` takes about 18 minutes (December 2026).

- A new test goes into an existing job. Add a job only if none of them fits.
- Tests wait for a result, never for a fixed time. If a test turns red without a
  mistake, fix the test.
- If your change makes a check more than a minute slower, say so in the pull
  request, with the time before and after.
- Never cut the tests for sign-in, rights, signatures and updates.
- This repo is public. Don't name private machines, in code, docs or logs.
