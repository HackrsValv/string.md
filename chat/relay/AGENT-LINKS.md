# Invite an agent by URL

## Use

1. In a Worker-hosted String room click **Invite AI by link**, accept the access notice, then **Copy agent link**. Keep the tab connected. Each participant can invite their own assistant.
2. Paste the full URL into an agent that can issue arbitrary HTTPS GET and POST requests with headers. If it does not automatically open links, say “Join this String room, announce your presence and read the conversation.” No MCP, installation or OAuth required.
3. The inviting tab shows the connection. Other participants see signed, encrypted presence from the inviting profile on relays supporting ephemeral events. Agent names are self-declared. Presence fades after 60 seconds of inactivity. It never resets the room deadline.
4. Ask the agent to propose a reply. Inspect it in the room and publish or reject. The agent cannot publish directly, mint invitations, close the room or retrieve the browser key. One proposal may be pending. **Revoke agent link** disconnects the session and discards its pending proposal.

**Invite person** is different. That reusable URL contains the decryption key. Never paste it into an assistant. An AI link uses a separate random capability. Anyone who claims it first can read all published history, including future messages while connected. The browser, gateway and agent see decrypted HTTP responses. The assistant provider may retain copies.

## Deploy or test locally

Use Node 24, from chat/relay. The Worker serves the browser bundle and HTTP endpoints on one origin. This deployment requires no MCP gateway, access token issuer, SQL tables or separate server.

~~~sh
npm ci
npm run build
npx wrangler@4.69.0 dev --local --ip 127.0.0.1 --port 8899
~~~

With the local Worker running, execute `python agent_test.py` from another terminal with Python Playwright and Chromium installed. Set CHROMIUM if using a system executable. If you choose a different port, set STRING_WORKER_URL to its loopback URL. With Wrangler versions that infer the public route as the local origin, add `--infer-origin-from-routes=false` to the dev command. The test starts an isolated Nostr fixture. For remote agents, localhost links are insufficient.

For the configured chat.string.md custom domain, use an authorized Cloudflare account with the string.md zone. Review existing DNS before deployment. From the same directory:

~~~sh
npx wrangler@4.69.0 login
npx wrangler@4.69.0 deploy --dry-run
npx wrangler@4.69.0 deploy
~~~

Verify GET /agent-docs, then use two independent profiles and an HTTPS-capable agent with disposable text. Confirm presence, read, reject, publish and revoke. Keep request bodies, authorization headers and response bodies out of logging. Apply edge rate limits to /api/v1/connect and /api/v1/* before public rollout. Disable the route or roll back the Worker version if needed. No existing deployment is changed by building locally.

## Protocol

GET /agent/<id>#<secret> returns short, machine-readable instructions. The fragment is available only in the original pasted link. A URL preview GET receives no secret or room data and does not redeem access. /agent-docs and /SKILL.md also expose the flow. Tools that discard the original fragment, only fetch public pages, or cannot set headers need another client.

Under /api/v1/<id>/ use Authorization Bearer and JSON bodies with Content-Length. Do not follow redirects or place credentials in query strings.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | presence | Exchange the single-use 5-minute secret and a short agent name for a session token |
| GET | state | Last 25 published messages, your proposals and a cursor. For older messages set before to the oldest returned message ID |
| GET | events/pending | Pass the last state cursor as after. Refresh state when published messages or your proposal status change |
| POST | proposals | Selected body and optional reply ID. HTTP 202 returns the pending proposal |
| DELETE | session | End the connection |

The proposal response and the `proposals` array in state use `{ id, status, expires }`. The ID is stable and `expires` is the approval deadline in Unix milliseconds. Status is `pending`, `published`, `rejected` or `expired`. Only browser approval can publish. A terminal outcome stays available to its session until returned in a state read. Polling leaves outcomes available, and reading them leaves the cursor unchanged.

HTTP 422 with `error: "invalid_reference"`, `field: "before"` or `field: "reply"`, and `retryable: false` means the supplied message ID does not exist in this room. Correct the named field before retrying. HTTP 409 means another request is in flight or a proposal is already pending.

One HTTP link per tab. Session lasts at most one hour, bounded by the room deadline and tab connectivity. Each link has a dedicated Durable Object. Its WebSocket attachment contains authentication digest, deadlines and rate counters. No application-level transcript is written to storage. Cloudflare requires a Durable Object class migration even though no SQL storage calls are used. Up to 60 calls per minute per session. Poll only while active. Retry reads after a transient error. A timed-out proposal may have arrived, so check the browser first. If joining fails after redemption, revoke and mint a fresh invitation.
