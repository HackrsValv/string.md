import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  const clock = join(dir, 'clock')
  const preload = join(dir, 'time.cjs')
  const epoch = Date.now(),
    day = 86400000
  function at(offset) {
    writeFileSync(clock, String(epoch + offset))
  }
  at(0)
  writeFileSync(
    preload,
    "const fs=require('node:fs');Date.now=()=>Number(fs.readFileSync(" +
      JSON.stringify(clock) +
      ",'utf8'))",
  )
  let server
  async function start() {
    server = spawn(
      process.execPath,
      ['--require', preload, 'chat/server.mjs'],
      {
        env,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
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
  const expires = async () => (await call('state')).room.expires - epoch
  assert.equal(await expires(), day)
  at(10000)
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
  await request(base + 'close', {}, guest.cookie, 403)
  assert.equal(await expires(), day)
  at(20000)
  const confirm = () => call('confirm', { p: item.p })
  assert.deepEqual(
    (await Promise.all([confirm(), confirm()])).map((x) => x.seq),
    [1, 1],
  )
  at(30000)
  await confirm()
  assert.equal(await expires(), day + 20000)
  const reply = { body: 'response', v: 2, k: 'x', reply: 1 }
  await request(base + 'messages', reply, guest.cookie)
  at(40000)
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

  assert.equal(await expires(), day + 30000)
  const create = async () => {
    const x = await request('/v1/rooms', { title: 'Temporary', name: 'owner' })
    return (op, data, status) =>
      request('/v1/rooms/' + x.r + '/' + op, data, x.cookie, status)
  }
  const closed = await create(),
    empty = await create()
  await closed('close', {})
  await closed('state', undefined, 401)
  at(day)
  await call('messages', { body: 'still active', k: 'day1', v: 2 })
  at(day + 40000)
  await empty('messages', { body: 'too late', k: 'expired', v: 1 }, 410)
  for (let i = 3; i <= 45; i++) {
    at((i * day) / 2)
    await call('messages', { body: 'ping', k: 'half' + i, v: 2 })
  }
  at(23 * day - 1)
  await call('messages', { body: 'last', k: 'last', v: 2 })
  assert.equal(await expires(), 23 * day)
  at(23 * day)
  await call('messages', { body: 'too late', k: 'late', v: 2 }, 410)
  await stop()
  await start()
  await call('state', undefined, 401)
})
