import assert from 'node:assert/strict'
import { timingSafeEqual } from 'node:crypto'
import test from 'node:test'
import { AgentLink } from './worker.mjs'

const bearer = 'a'.repeat(64)
const deadline = Date.UTC(2100, 0, 1)
const origin = 'https://string.test'

async function scenario(t, joined) {
  // workerd exposes this comparison on SubtleCrypto. Node exposes it separately.
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle, 'timingSafeEqual', {
      value: timingSafeEqual, configurable: true,
    })
    t.after(() => delete crypto.subtle.timingSafeEqual)
  }
  let now = deadline - 1
  let attachment = {
    digest: new Uint8Array(await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(bearer),
    )),
    until: deadline,
    joined,
  }
  let onSend
  const socket = {
    readyState: 1,
    serializeAttachment(value) { attachment = structuredClone(value) },
    deserializeAttachment() { return structuredClone(attachment) },
    send(raw) {
      const notify = onSend
      onSend = null
      const request = JSON.parse(raw)
      if (notify) notify(request)
      else if (request.id) link.webSocketMessage(socket, JSON.stringify({
        id: request.id, result: { ok: true },
      }))
    },
    close() { this.readyState = 3 },
  }
  const link = new AgentLink({
    getWebSockets: () => socket.readyState === 1 ? [socket] : [],
  }, {}, () => now)
  return {
    socket,
    expire() { now = deadline },
    fetch(action, body) {
      const headers = { Authorization: 'Bearer ' + bearer }
      if (body === undefined)
        return link.fetch(new Request(origin + '/api/v1/test/' + action, { headers }))
      const payload = JSON.stringify(body)
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(payload)
      return link.fetch(new Request(origin + '/api/v1/test/' + action, {
        method: 'POST', headers, body: payload,
      }))
    },
    browserRequest() { return new Promise((resolve) => { onSend = resolve }) },
    reply({ id }, result) {
      link.webSocketMessage(socket, JSON.stringify({ id, result }))
    },
  }
}

for (const [action, body, status] of [
  ['presence', { name: 'Test' }, 200],
  ['state', undefined, 200],
  ['proposals', { body: 'Test proposal' }, 202],
]) {
  test(action + ' succeeds just before its deadline', async (t) => {
    const link = await scenario(t, action !== 'presence')
    const sent = link.browserRequest()
    const result = link.fetch(action, body)
    const request = await sent
    assert.equal(request.action, action)
    link.reply(request, action === 'proposals' ? { status: 'pending' } : { ok: true })
    assert.equal((await result).status, status)
    assert.equal(link.socket.readyState, 1)
    if (action === 'presence')
      assert.equal(link.socket.deserializeAttachment().until, deadline - 1 + 3600000)
  })

  test(action + ' closes the browser socket at its deadline', async (t) => {
    const link = await scenario(t, action !== 'presence')
    link.expire()
    const response = await link.fetch(action, body)
    assert.equal(response.status, 410)
    assert.equal(link.socket.readyState, 3)
  })
}

test('expiry while the browser is responding prevents an in-flight join', async (t) => {
  const link = await scenario(t, false)
  const sent = link.browserRequest()
  const result = link.fetch('presence', { name: 'Test' })
  const request = await sent
  link.expire()
  link.reply(request, { joined: true })
  assert.equal((await result).status, 410)
  assert.equal(link.socket.deserializeAttachment().joined, false)
})
