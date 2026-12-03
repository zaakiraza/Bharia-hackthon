# Mission 2: Partner MCP

Build an MCP server that lets any AI tool run operations on the Last Mile platform through its partner API.

| Folder | What |
| --- | --- |
| `platform/` | The working Last Mile platform. Run it locally to develop against. **Not graded**, and changes here are ignored: the grader runs its own copy |
| `mcp-server/` | **Your work.** The grader runs `npm start` in this folder and talks to it over stdio |

## Run the platform

The grader's platform runs on a simulated clock (Wednesday 9 December 2026, 10:30 Pakistan time) with a small data set. Run yours the same way:

```bash
cd platform
npm install
npm run build
LM_CLOCK=2026-12-09T05:30:00Z LM_SEED_SIZE=test LM_PARTNER_CLIENTS=<your client ID> npm start
```

It listens on http://localhost:3000. The partner API is under `/partner/v1`. Your client ID is on the docs server (`m2-client-id`). Delete `platform/data/` to start again with fresh data.

API login: `dispatch@lastmile.pk` / `Password123!`.

## Run your MCP server

```bash
cd mcp-server
npm install
npm test           # sample tests; the platform must be running
```

Try it by hand with the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector npm start
```

Or add it to your AI tool as a stdio MCP server with command `npm start`, working directory `mcp-server/`, and environment `LM_URL=http://localhost:3000`, `LM_USER=dispatch@lastmile.pk`, `LM_PASSWORD=Password123!`.

## What the grader does

On every push it starts a fresh platform, starts your server with `npm start`, connects an MCP client and calls your tools with fixed arguments. It then checks your replies, what actually changed in the platform and the requests your server sent (headers, timing, retries). It also makes the API misbehave on purpose: tokens expire, the API gets busy, other people change shipments while you work. You see the number of checks passed, not their names.

Your server receives `LM_URL`, `LM_USER` and `LM_PASSWORD`. Nothing else is set for you.

## Where the details are

The tool contract and everything about the partner API are on the SuperComp docs server. Start with `docs_read("m2-overview")`. Read every page: most points are lost on rules the API does not enforce.
