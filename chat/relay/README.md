# String · ephemeral relay rooms

**[Paste an agent link into an HTTP-capable assistant](AGENT-LINKS.md)** — the Cloudflare Worker build supports presence, history, polling and private proposals without MCP. The static-only build and original localhost host do not expose an agent-link API.

The relay implementation is the default chat path. No application database, registration, hosted model or required String service. One browser signs and encrypts locally. One operator-selected Nostr relay stores events for a room. Each participant can connect their own local stdio assistant, or use the browser alone.

## Run locally

Node 24. From the repository root:

~~~sh
npm ci --prefix chat/relay
npm run start:chat
~~~

Open http://127.0.0.1:8787 and select a relay you trust. For a disposable demo run `node chat/relay/fixture.mjs` separately and use the printed ws://127.0.0.1 address. This fixture implements a minimal test subset with in-memory storage, no access control or durability. It is not a production relay.

1. Create a room. Copy **Show invitation** privately. Save it before leaving. The fragment contains the decryption key. Never send it to a public shortener, a model or a Nostr alias. This is a reusable bearer link, not a one-time invitation.
2. Open it in another profile. Check the origin and relay before joining. When participants run separate local hosts, each needs their own copy of this app at the same local origin and access to the same wss relay. A loopback fixture only works on one machine.
3. For an optional stdio assistant, configure your MCP host with the absolute path below. The local browser tab must stay open.

~~~json
{"mcpServers":{"string":{"command":"node","args":["/absolute/path/to/string.md/chat/relay/mcp.mjs"]}}}
~~~

4. Call `connect_string`. Enter its one-use code under **Connect my AI** within five minutes. This grants access to the whole published transcript. Only enter codes from your own local client. `read_string` returns the last 25 messages. Pass the earliest returned ID as `before` to page backwards. `propose_message` accepts a body and optional `reply` event ID. Read the candidate and approve or reject it in the browser. The tab accepts one pending proposal at a time for up to five minutes.

A proposal returns `{ id, status: "pending", expires }`, with `expires` in Unix milliseconds. Follow the same ID in the `proposals` array from `read_string`. Pending proposals stay visible and each published, rejected or expired outcome is returned once. Disconnecting discards any pending proposal and clears the connection’s outcomes. An `invalid_reference` tool error identifies the `before` or `reply` field to correct and has `retryable: false`.

The assistant and local bridge see messages explicitly read and proposed. Neither receives the room key through the tools. The assistant cannot invoke a publication or closure tool. This assumes a trusted local machine and no separate assistant access to browser controls, files or signing keys. For ChatGPT, see the [optional remote MCP gateway](REMOTE.md). It requires a separate OAuth issuer and HTTPS endpoint.

## Browser-only deployment

Run `npm run build --prefix chat/relay`. Serve only chat/relay/dist on a dedicated HTTPS origin. No Node service needed at runtime. Keep it separate from the editor, user HTML and analytics. Set a restrictive Content-Security-Policy (default-src 'self', connect-src 'self' wss:, frame-ancestors 'none', base-uri 'none', form-action 'none', separated by semicolons) and Referrer-Policy no-referrer. The static build has no local MCP bridge on HTTPS.

## Wire contract and failure model

- A private String application format over Nostr REQ / EVENT / EOSE / OK. Regular kind 4789, random t tag, expiration tag set to the absolute 23-day boundary rounded up to seconds. This is not a NIP-44 chat client. Check the chosen relay supports the kind, tag queries, replay of the full history and write acknowledgements.
- Each envelope uses AES-256-GCM with a fresh random 96-bit nonce. The authenticated data is the Nostr serialization prefix through tags. The event ID is SHA-256 over the full canonical array. BIP340 Schnorr signatures bind the author. The invitation pins the signed genesis ID, creation time, author and topic. Only that author can issue a closure. Names are self-asserted. Compare key fingerprints separately.
- A browser profile stores its signing key in localStorage. It is stable and linkable across rooms. Losing it loses owner privileges. Room keys, proposals and decrypted history stay in tab memory. The fragment is stripped on load. Clipboard, history sync, extensions, screenshots, relays and AI providers may retain copies. No per-member revocation or forward secrecy. Start a fresh room if a link leaks.
- Merge by event ID, order by signed millisecond time then ID. Replies reference IDs. Only new valid publications advance inactivity. At exactly 24 hours of silence or 23 days since creation, clients stop accepting events. No late event bridges an existing 24-hour gap. A signed owner closure terminates a room on receipt. Clients retain a local opaque terminal marker through the absolute deadline. There is no global trusted clock. A relay withholding a closure or an insider backdating messages can mislead a fresh device. Physical deletion and globally irreversible inactivity expiry cannot be guaranteed.
- The relay can observe public keys, timing, sizes and topic. It may keep ciphertext indefinitely. Inactivity expiry is enforced by clients. No expiry extension on reads, pairing, joins or rejected proposals. Reopening requires the invite. A disconnected client stops writing. Missing genesis prevents opening. Truncated history can lead to missing messages or early expiry. Local limit 5,000 events. After an uncertain acknowledgement check history before resending.
- This is a preview. Test with disposable data and your own relay. No public deployment, independent crypto audit or external relay compatibility certification.

## Verification

Run `npm run test:chat` from the root. For the browser test run `cd chat/relay` then `python browser_test.py` with Python Playwright, Chromium and port 8787 free. Set CHROMIUM to a browser executable if needed. The test starts its own relay, host and stdio client. It never posts to public relays.
