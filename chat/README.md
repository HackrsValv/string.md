# String conversations

**Start here: [Encrypted ephemeral relay rooms](relay/README.md)**. The default `npm run start:chat` uses that implementation. The SQLite prototype below is opt-in only. Existing local databases remain untouched and are never uploaded.

# String conversations · local preview

Use Node 24. From the repository root run `node --test chat/test.mjs`, then `npm run start:chat:legacy`. No dependency install required. Open http://127.0.0.1:8787 in a regular browser window. The existing editor and Git server are untouched.

1. Create a room. Open **Invite person** in a separate private browser profile on the same machine. A join link can be used once within 15 minutes. Bookmark the room in each browser after joining.
2. Select **Connect my AI**. Run `node chat/mcp.mjs pair` and paste the private code in that terminal within five minutes. Do not send it to the model. The adapter creates ~/.string-session.json with mode 0600 and refuses to overwrite an existing file.
3. Example configuration for a local stdio host, replacing the path with the absolute checkout path:

~~~json
{"mcpServers":{"string":{"command":"node","args":["/absolute/path/to/string.md/chat/mcp.mjs"]}}}
~~~

4. Ask the assistant to read_string, then propose_message with only the chosen paragraph. Include the current room.v as v and a fresh request key k. Review in the original browser. Reject, or publish and reply in the other profile. Re-read with after set to the last seen sequence number. Disconnect the adapter from the original profile before removing its session file.
5. For a second adapter set STRING_SESSION to a distinct absolute path in both the pairing shell and MCP host. Use the same PORT for all processes. STRING_DB overrides ~/.string-chat.sqlite. Keep all credentials and data outside the checkout.

## Scope

Loopback only. Do not expose this service publicly. Browser confirmation is mandatory. The adapter is a small stdio JSON-RPC implementation with two tools, no hosted OAuth endpoint. A browser session and its paired agent share one room identity. No model or browser receives a private transcript from this service. A client can still send sensitive text in a proposal. Treat the local host and clients as trusted. Revocation blocks new requests, not copies already taken.

Rooms expire 24 hours after creation or the last publication, whichever is later, capped at exactly 23 × 24 hours from creation. Only a new browser message or confirmed proposal resets inactivity. Owners can end a room immediately. Access stops at the deadline. Dependent rows are removed by cascading deletion at startup or within the next minute while running. Older local seven-day rooms migrate without extending their previous deadline. Back up any wanted content before upgrading. Pending drafts expire in five minutes. Cleanup deletes rows, not secure disk erasure. No backups, account recovery, public TLS, room moderation, or managed deployment yet. Browser sessions are per room per profile. Use disposable content. Before an external pilot validate remote auth, browser approval isolation, limits, retention and restore, and a real ChatGPT / Claude exchange.

Optional UI smoke test from the project root: install Python Playwright and its Chromium build, then run `python chat/browser_test.py` with port 8787 free. Set CHROMIUM to override the browser executable.
