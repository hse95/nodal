# Nodal Connect

The relay behind **Connect to Claude** in [Nodal](https://hse95.github.io/nodal/). Claude runs on Anthropic's servers and cannot reach a browser tab, so this small program passes messages between the two. It is an MCP server for Claude and holds a WebSocket to the Nodal tab. All modeling and solving happens in the tab.

```
Claude  ── MCP (HTTPS) ──>  relay (Cloudflare Worker)  <── WebSocket ──  the open Nodal tab
```

## Put it online

Nodal's own relay is deployed from this folder of the main repository (Cloudflare project `nodal-connect`, root directory `/relay`), so a push to `main` updates it. The steps below are for your own copy.

It runs on Cloudflare's free plan (100,000 requests a day; no credit card).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hse95/nodal/tree/main/relay)

1. Click the button, sign in to Cloudflare or make a free account, and connect GitHub when it asks.
2. Keep all the settings and click **Create and deploy**.
3. Copy the address it shows, such as `https://nodal-connect.<your name>.workers.dev`. Opening it shows two lines of text.
4. Put the address into `ADDRESS` in `src/ai/relay.ts` and publish Nodal.

From a terminal instead: `cd relay && npm install && npx wrangler deploy`.

If you publish your own copy of Nodal, change `APP` in `wrangler.jsonc` to its address first: only pages of that site may link a browser.

## How the linking works

- The Allow page (`connect.html` in Nodal) makes a secret of 32 random bytes for this browser and keeps it in the browser's storage. Its hash names a room (a Durable Object) at the relay.
- Claude gets access with OAuth 2.1 (code flow with PKCE). A code works once and for five minutes, an access token for 8 hours. Refresh tokens change with every use and expire after 180 days without use.
- Codes go only to Claude, ChatGPT and apps on the same computer. The Allow page names the receiver by that address, not by what an app says about itself.
- **Disconnect** in Nodal deletes the room's data, and every token stops working at once.

## What it stores

For each linked browser: which apps were allowed (name, client ID, dates) and hashes of their tokens. Models, tool calls and results pass through memory only. There are no accounts, cookies or analytics, and logging is off. Cloudflare handles the connections and sees technical data such as IP addresses, as any host does.

## Files

`src/index.js` routes, `src/oauth.js` linking, `src/mcp.js` the MCP side, `src/room.js` one room per browser, `src/tools.json` the tools (written by `npm run connect:tools` in the main folder; do not edit it). Tests: `tests/connect.test.ts` and `e2e/connect.spec.ts` in the main folder. To try it locally: `npx wrangler dev --var APP:http://localhost:4173/`.
