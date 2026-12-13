import { fixture } from './remote-test-host.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
test('public discovery and authenticated, allowlisted tool calls', async (t) => {
  const { url, token, server } = await fixture()
  t.after(() => server.close())
  const meta = await (
    await fetch(url + '/.well-known/oauth-protected-resource/mcp')
  ).json()
  assert.equal(meta.resource, 'https://string.example.invalid/mcp')
  const request = (
    bearer,
    name = 'read_string',
    method = 'tools/call',
    args = { connection: 'unknown' },
  ) =>
    fetch(url + '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: { name, arguments: args },
      }),
    })
  const missing = (await (await request('')).json()).result
  assert.equal(missing.isError, true)
  assert.match(missing._meta['mcp/www_authenticate'][0], /resource_metadata=/)
  const tools = (await (await request('', '', 'tools/list')).json()).result
    .tools
  assert.deepEqual(
    tools.map((x) => x.name),
    ['connect_string', 'read_string', 'propose_message'],
  )
  assert.equal(
    tools.find((tool) => tool.name === 'read_string').annotations.idempotentHint,
    false,
  )
  for (const invalid of [
    'bad',
    ...(await Promise.all(
      [
        { exp: 1 },
        { iss: 'other' },
        { aud: 'other' },
        { sub: 'other' },
        { client_id: 'other' },
        { scope: 'other' },
      ].map(token),
    )),
  ]) {
    const res = await request(invalid)
    assert.equal(res.status, 401)
    assert.match(res.headers.get('www-authenticate'), /resource_metadata=/)
  }
  const good = await token()
  assert.equal((await (await request(good)).json()).result.isError, true)
  assert.equal(
    (await (await request(good, 'publish')).json()).error.code,
    -32602,
  )
  assert.equal(
    (
      await (
        await request(good, 'propose_message', 'tools/call', {
          connection: 'x',
          body: 'text',
          confirm: 'yes',
        })
      ).json()
    ).error.code,
    -32602,
  )
  assert.equal((await fetch(url + '/browser')).status, 404)
})
