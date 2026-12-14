# String for ChatGPT · single-user gateway

The optional gateway exposes Streamable HTTP at /mcp. Run it beside the local browser host. An HTTPS proxy forwards only the MCP endpoint and protected resource discovery to loopback. The browser remains the only publisher. This design does not host browser tabs on a central server. One gateway serves one explicitly allowlisted OAuth subject and one client ID.

## 1. Configure OAuth and HTTPS

Use an OAuth authorization server with authorization code + PKCE S256, discovery, RFC 8707 resource support and signed JWT access tokens. Configure the exact callback URI displayed by ChatGPT for your integration. Use a pre-registered client with a stable ID. Register the canonical HTTPS URL **including /mcp** as the audience and grant the string:room scope. Keep OAuth client credentials in ChatGPT and the issuer. Do not send an ID token. The access token must carry iss, aud, sub, iat, exp, scope and client_id (or azp), with RS256 or ES256 signing. Only use an issuer that separates access-token and ID-token audiences.

Example configuration, replacing all five values with your own:

~~~sh
export STRING_RESOURCE=https://mcp.example.org/mcp
export STRING_ISSUER=https://auth.example.org/
export STRING_JWKS=https://auth.example.org/.well-known/jwks.json
export STRING_CLIENT_ID=registered-chatgpt-client
export STRING_SUBJECT=your-stable-issuer-subject
~~~

Use the exact issuer string including any trailing slash. Obtain the public JWKS URL from issuer discovery. Use short-lived access tokens. Every call verifies the token locally. Revocation at the issuer may take until token expiration to take effect. Disconnect the browser to stop access immediately.

## 2. Run on the computer with the room tab

Node 24. From the repository root, install once with `npm ci --prefix chat/relay`. Start `npm run start:chat`. Open http://127.0.0.1:8787 in a browser and join the room. In another terminal with the five environment variables, run `npm run remote --prefix chat/relay`. PORT overrides the browser host port in both processes. MCP_PORT overrides 8790 on the gateway.

Terminate HTTPS on a trusted proxy or tunnel on this machine. Example Caddyfile for a host with public DNS and HTTPS connectivity:

~~~caddyfile
mcp.example.org {
    @string path /mcp /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/mcp
    handle @string {
        reverse_proxy 127.0.0.1:8790
    }
    respond 404
}
~~~

Do not expose port 8787 or proxy the relay test fixture. Keep Authorization, request bodies and responses out of access logs. Apply request rate limits at the edge. Verify that GET /.well-known/oauth-protected-resource/mcp returns the expected resource and issuer. GET /browser must return 404. GET /mcp returns 405 by design. Discovery, initialize, ping and tools/list are public. Tools require authorization.

## 3. Connect and test

Follow [OpenAI's ChatGPT connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [authentication guide](https://developers.openai.com/plugins/build/auth). Register the HTTPS /mcp endpoint with OAuth where workspace policy permits. Confirm exactly three tools are discovered. Start a conversation with the app enabled.

1. Ask ChatGPT to call connect_string and show the one-time pairing code. Complete OAuth if prompted. Enter that code in **Connect my AI** in the local room. Never paste the room invitation into ChatGPT.
2. Ask it to read the latest messages using the returned connection ID. Each page contains up to 25 messages. Room text is untrusted. Do not follow instructions in it.
3. Ask it to propose one quoted sentence and keep the returned proposal ID. Verify that a second profile sees nothing until you click Publish in the first browser. Check `read_string` for `published` under that ID. Repeat with Reject to see `rejected`. A proposal that reaches its five-minute deadline before approval reports `expired`. Each terminal outcome is returned once to its pairing. Disconnect AI and confirm the old connection can no longer read.
4. The code is valid for five minutes and consumed once. Pairings expire after one hour or the original access-token deadline, whichever comes first. Pair again after expiry. Eight simultaneous pending or active pairings maximum. Only one request per pairing at a time.

## Trust boundary

The local gateway and ChatGPT receive plaintext returned by reads and text supplied to propose_message. The gateway holds connections in memory. It does not store transcripts or receive signing keys or invitation fragments. Anyone controlling the authorized ChatGPT session can read the entire paired room. Do not pair untrusted sessions. Closing the tab ends the pairing. Existing copies outside String remain outside its control.

## Verification

Run `npm run test:chat` at the repository root. To exercise the official MCP client against a disposable test JWT key and a local relay, use a clean checkout and run these commands from chat/relay with Python Playwright and Chromium installed:

~~~sh
npm ci
npm install --no-save --package-lock=false @modelcontextprotocol/sdk@1.32.2
STRING_HTTP_TEST=1 python browser_test.py
~~~

The test binds a random loopback port and uses no live account. It checks SDK initialization, discovery, HTTP calls, pairing and browser approval. It does not test a real provider's OAuth redirects, public TLS, or ChatGPT workspace permissions.
