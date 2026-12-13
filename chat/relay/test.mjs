import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { fixture } from './fixture.mjs'
import { Room } from './transport.mjs'
import {
  DAY,
  descriptor,
  secret,
  seal,
  open,
  history,
  hardEnd,
} from './protocol.mjs'

test('authentication, tamper resistance, owner closure and expiry boundaries', async () => {
  const sk = secret(),
    guest = secret(),
    created = 1000000000
  const d = descriptor(sk, created)
  const start = await seal(d, sk, {
    type: 'start',
    name: 'saint',
    body: 'private title',
    at: created,
  })
  d.root = start.id
  const records = new Map([[start.id, await open(d, start, created)]])
  assert.equal(await open({ ...d, key: secret() }, start), undefined)
  assert.equal(
    await open(d, { ...start, content: start.content + 'x' }),
    undefined,
  )
  assert.equal(await open(d, { ...start, sig: '0'.repeat(128) }), undefined)
  assert.equal(
    await open(
      d,
      await seal(d, guest, { type: 'close', at: created, name: 'guest' }),
    ),
    undefined,
  )
  assert.equal(history(d, records, created + DAY).ended, true)
  const add = async (at, type = 'message') => {
    const event = await seal(d, type === 'close' ? sk : guest, {
      type,
      at,
      name: 'a',
      body: 'text',
    })
    const item = await open(d, event, at)
    records.set(item.id, item)
    return event
  }
  await add(created + DAY)
  assert.equal(history(d, records, created + DAY).ended, true)
  records.clear()
  records.set(start.id, await open(d, start, created))
  for (let i = 1; i <= 45; i++) await add(created + (i * DAY) / 2)
  const last = await add(hardEnd(d) - 1)
  assert.equal(await open(d, last, hardEnd(d) - 2), undefined)
  assert.equal(history(d, records, hardEnd(d) - 1).expires, hardEnd(d))
  assert.equal(history(d, records, hardEnd(d)).ended, true)
  await add(hardEnd(d) - 1, 'close')
  assert.equal(history(d, records, hardEnd(d) - 1).ended, true)
})

test('independent clients, concurrent sends, offline catch-up and signed closure', async (t) => {
  const { server, events, url } = await fixture()
  const sk = secret(),
    d = { ...descriptor(sk), relay: url }
  const clients = []
  const client = (key = secret()) => {
    const room = new Room({ ...d }, key, () => {})
    clients.push(room)
    return room
  }
  t.after(() => {
    for (const r of clients) r.dispose()
    server.close()
  })
  const a = client(sk)
  await a.connect({
    type: 'start',
    name: 'saint',
    body: 'secret title',
    at: d.created,
  })
  d.root = a.d.root
  const b = client()
  await b.connect()
  const say = (room, name) =>
    room.publish({ type: 'message', name, body: 'confidential ' + name })
  await Promise.all([say(a, 'alice'), say(b, 'bob')])
  for (
    let i = 0;
    i < 100 && [a, b].some((r) => r.view().messages.length < 2);
    i++
  )
    await wait(10)
  assert.equal(a.view().messages.length, 2)
  assert.deepEqual(a.view(), b.view())
  assert.doesNotMatch(
    JSON.stringify([...events.values()]),
    /secret title|confidential|alice|bob/,
  )
  a.dispose()
  b.dispose()
  const late = client(sk)
  await late.connect()
  assert.equal(late.view().messages.length, 2)
  await late.publish({ type: 'close', name: 'saint' })
  const replay = client()
  await replay.connect()
  assert.equal(replay.view().ended, true)
  await assert.rejects(say(replay, 'late'))
})
