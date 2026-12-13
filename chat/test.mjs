import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('private review, two people, restart and revocation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'string-'))
  const env = {
    ...process.env,
    PORT: '17897',
    STRING_DB: join(dir, 'db'),
    STRING_SESSION: join(dir, 'session'),
  }
  const origin = 'http://127.0.0.1:' + env.PORT
  let server
  async function start() {
    server = spawn(process.execPath, ['chat/server.mjs'], {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => {
        throw Error('server exited')
      }),
    ])
  }
  async function stop() {
    server.kill()
    await once(server, 'exit')
  }
  t.after(async () => {
    if (server.exitCode === null && !server.killed) await stop()
    rmSync(dir, { recursive: true })
  })
  await start()
  async function request(url, body, cookie = '', status = 200) {
    const res = await fetch(origin + url, {
      headers: { origin, cookie, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
    assert.equal(res.status, status, url)
    return {
      ...(await res.json()),
      cookie: res.headers.get('set-cookie')?.split(';')[0],
    }
  }
  const owner = await request('/v1/rooms', { title: 'Test', name: 'saint' })
  const base = '/v1/rooms/' + owner.r + '/'
  const call = (op, b, status) => request(base + op, b, owner.cookie, status)
  const { code } = await call('pair', {})
  async function mcp(lines, pair = false) {
    const p = spawn(
      process.execPath,
      ['chat/mcp.mjs', ...(pair ? ['pair'] : [])],
      { env },
    )
    let out = ''
    p.stdout.on('data', (s) => (out += s))
    p.stdin.end(lines + '\n')
    assert.equal((await once(p, 'close'))[0], 0)
    return out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((s) => JSON.parse(s).result)
  }
  await mcp(code, true)
  const rpc = (name, args) =>
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    })
  const proposal = (v) =>
    rpc('propose_message', { v, k: 'idea' + v, body: 'selected' })
  const results = await mcp(
    [
      JSON.stringify({ id: 0, method: 'initialize' }),
      rpc('read_string', {}),
      proposal(1),
    ].join('\n'),
  )
  assert.equal(results[0].serverInfo.name, 'string-local')
  assert.equal(JSON.parse(results[1].content[0].text).room.v, 1)
  const p = JSON.parse(results[2].content[0].text).proposal
  const invite = await call('invite', {})
  const joinBody = { code: invite.code, name: 'lempa' }
  const guest = await request('/v1/join', joinBody)
  await request('/v1/join', joinBody, '', 410)
  await call('confirm', { p }, 409)
  await call('reject', { p })
  await mcp(proposal(2))
  const state = await call('state')
  const item = state.pending[0]
  assert.equal(
    (await request(base + 'state', undefined, guest.cookie)).pending.length,
    0,
  )
  assert.equal((await call('messages')).messages.length, 0)
  await request(base + 'confirm', { p: item.p }, guest.cookie, 404)
  const confirm = () => call('confirm', { p: item.p })
  assert.deepEqual(
    (await Promise.all([confirm(), confirm()])).map((x) => x.seq),
    [1, 1],
  )
  const reply = { body: 'response', v: 2, k: 'x', reply: 1 }
  await request(base + 'messages', reply, guest.cookie)
  await stop()
  await start()
  assert.equal((await request(base + 'messages', reply, guest.cookie)).seq, 2)
  await request(
    base + 'messages',
    { ...reply, body: 'changed' },
    guest.cookie,
    409,
  )
  assert.deepEqual(
    (await call('messages')).messages.map((x) => [x.name, x.kind, x.reply]),
    [
      ['saint', 'agent', null],
      ['lempa', 'web', 1],
    ],
  )
  await call('revoke', { c: state.clients[0].c })
  assert.equal((await mcp(rpc('read_string', {})))[0], undefined)
  assert.equal((await call('messages')).messages.length, 2)
})
