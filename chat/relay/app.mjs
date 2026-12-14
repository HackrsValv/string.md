import { attachAgent, revoke } from './agent.mjs'
import { Room } from './transport.mjs'
import { descriptor, secret, validId, pubkey, hardEnd } from './protocol.mjs'
const $ = (s) => document.querySelector(s)
const show = (e) => ($('#error').textContent = e.message)
function add(parent, tag, text) {
  const el = document.createElement(tag)
  el.textContent = text
  parent.append(el)
  return el
}
let join = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
let invite,
  inviteTimer,
  room,
  name,
  reply,
  bridge,
  proposal,
  sending = false,
  terminal = false
const agentProposals = new Map()
const local = location.hostname === '127.0.0.1' && location.protocol === 'http:'
fetch('/capabilities', { mode: 'same-origin' })
  .then(async (res) => {
    if (res.ok && (await res.json())?.mcp === true) $('#pair').hidden = false
  })
  .catch(() => {})
const encode = (d) => btoa(JSON.stringify(d))
function relayURL(value) {
  const url = new URL(value)
  if (
    (url.protocol !== 'wss:' &&
      !(local && url.protocol === 'ws:' && url.hostname === '127.0.0.1')) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  )
    throw Error(
      'Use a secure relay URL without credentials or query parameters.',
    )
  return url.href
}
if (join) {
  try {
    const { topic, key, owner, created, root, relay } = JSON.parse(atob(join))
    if (
      ![topic, key, owner, root].every(validId) ||
      !Number.isSafeInteger(created) ||
      created > Date.now() ||
      Date.now() >= hardEnd({ created })
    )
      throw Error()
    invite = { topic, key, owner, created, root, relay: relayURL(relay) }
    $('#relay').value = invite.relay
    $('#relay').readOnly = true
    $('#topic').hidden = true
    $('#go').textContent = 'Join room'
  } catch {
    $('#go').disabled = true
    show(Error('Invalid or expired invitation.'))
  }
} else $('#topic input').required = true
join = ''
// Only opaque IDs of observed terminal rooms survive, never keys or messages.
const marker = (id) => 'string-ended-v1:' + id
for (const k of Object.keys(localStorage)) {
  if (
    k.startsWith('string-ended-v1:') &&
    Number(localStorage.getItem(k)) <= Date.now()
  )
    localStorage.removeItem(k)
}
if (invite && localStorage.getItem(marker(invite.root))) {
  $('#go').disabled = true
  invite = null
  show(Error('This room has ended.'))
}
function expire() {
  try {
    localStorage.setItem(marker(room.d.root), String(hardEnd(room.d)))
  } finally {
    end('Room closed or expired.')
  }
}
function end(message) {
  terminal = true
  hideInvite()
  revoke()
  bridge?.close()
  room?.dispose()
  invite = room = reply = proposal = null
  agentProposals.clear()
  $('#room').replaceChildren()
  $('#start').replaceChildren()
  $('#error').textContent = message
}
window.addEventListener('pagehide', () => end('Left room.'))
window.addEventListener('hashchange', () => location.reload())
function resetReply() {
  reply = null
  $('#cancel').hidden = true
  $('#author').textContent = name + ' · visible to everyone with the link'
}
$('#cancel').onclick = resetReply
function render(view, error) {
  if (terminal) return
  if (error) {
    revoke()
    $('#publish').disabled = true
    show(error)
    $('#status').textContent = 'Offline. Reopen your invitation to reconnect.'
    return
  }
  if (view.ended) return expire()
  $('#room').hidden = false
  $('#start').hidden = true
  $('#title').textContent = view.start.body
  $('#close').hidden = pubkey(room.sk) !== room.d.owner
  $('#people').textContent =
    'Expires ' +
    new Date(view.expires).toLocaleString() +
    ' · ' +
    view.messages.length +
    ' messages'
  $('#status').textContent = 'Connected · ' + room.d.relay
  $('#feed').replaceChildren()
  for (const item of view.messages) {
    const box = add($('#feed'), 'article', '')
    box.id = 'm' + item.id
    add(
      box,
      'strong',
      item.name +
        ' · ' +
        item.author.slice(0, 10) +
        (item.ai ? ' via AI' : '') +
        ' · ' +
        new Date(item.at).toLocaleTimeString(),
    )
    if (item.reply)
      add(box, 'button', '↩ ' + item.reply.slice(0, 8)).onclick = () =>
        $('#m' + item.reply)?.scrollIntoView()
    add(box, 'div', item.body)
    add(box, 'button', 'Reply').onclick = () => {
      reply = item.id
      $('#author').textContent =
        'Reply to ' + item.name + ' · visible to everyone with the link'
      $('#cancel').hidden = false
      $('textarea').focus()
    }
  }
}
$('#create').onsubmit = async (e) => {
  e.preventDefault()
  $('#go').disabled = true
  $('#error').textContent = ''
  try {
    const form = new FormData(e.target)
    name = form.get('name')
    const sk = localStorage.getItem('string-signing-v1') || secret()
    localStorage.setItem('string-signing-v1', sk)
    const d = invite || {
      ...descriptor(sk),
      relay: relayURL($('#relay').value),
    }
    room = new Room(d, sk, render)
    resetReply()
    await room.connect(
      invite
        ? null
        : { type: 'start', at: d.created, name, body: form.get('title') },
    )
  } catch (err) {
    room?.dispose()
    room = null
    $('#go').disabled = false
    show(err)
  }
}
function hideInvite() {
  clearTimeout(inviteTimer)
  inviteTimer = undefined
  $('#code')?.replaceChildren()
}

$('#invite').onclick = () => {
  const el = $('#code')
  const visible = Boolean(el.textContent)
  hideInvite()
  if (visible) return
  el.textContent = location.href.split('#')[0] + '#' + encode(room.d)
  inviteTimer = setTimeout(hideInvite, 60000)
}
$('#leave').onclick = () => end('Left room.')
$('#close').onclick = async () => {
  if (!confirm('Send a signed closure to everyone? Relay copies may remain.'))
    return
  try {
    await room.publish({ type: 'close', name })
  } catch (err) {
    show(err)
  }
}
async function publish(body, reference, ai) {
  if (
    sending ||
    !body.trim() ||
    new TextEncoder().encode(JSON.stringify(body)).length > 16384
  )
    throw Error('Empty, oversized or busy. Check your message.')
  sending = true
  try {
    await room.publish({ type: 'message', name, body, reply: reference, ai })
  } finally {
    sending = false
  }
}
$('#send').onsubmit = async (e) => {
  e.preventDefault()
  const text = $('textarea').value
  try {
    await publish(text, reply, false)
    if (!terminal && $('textarea').value === text) {
      $('textarea').value = ''
      resetReply()
    }
  } catch (err) {
    show(err)
  }
}
function proposalState(agent) {
  if (!agentProposals.has(agent))
    agentProposals.set(agent, { records: new Map(), revision: 0 })
  return agentProposals.get(agent)
}

function recordProposal(agent, record) {
  const state = proposalState(agent)
  state.records.set(record.id, record)
  state.revision++
}

// Reading consumes the terminal outcomes in that response. Polling only sees
// the revision, which is independent of whether the agent has read an outcome.
function observe(agent, result) {
  const records = agentProposals.get(agent)?.records
  for (const record of result.proposals ?? [])
    if (record.status !== 'pending') records?.delete(record.id)
}

function clearProposal() {
  proposal = null
  $('#pending')?.replaceChildren()
}

function discard(agent) {
  agentProposals.delete(agent)
  if (proposal?.agent === agent) clearProposal()
}

function settle(current, status) {
  if (proposal !== current) return
  recordProposal(current.agent, { ...current.record, status })
  clearProposal()
}

function expireProposal() {
  if (proposal && !proposal.approving && Date.now() >= proposal.record.expires)
    settle(proposal, 'expired')
}

class BrowserToolError extends Error {
  constructor(error, message, { field, retryable = false } = {}) {
    super(message)
    this.result = { error, message, field, retryable }
  }
}

function invalidReference(field) {
  return new BrowserToolError(
    'invalid_reference', 'Unknown message ID in ' + field + '.', { field },
  )
}

function toolError(error) {
  if (error instanceof BrowserToolError) return error.result
  return {
    error: 'unavailable',
    message: 'Browser or room unavailable.',
    retryable: true,
  }
}

function tool({ name: op, arguments: args = {} }, agent, httpAction) {
  if (!room?.ready) throw Error()
  const view = room.view()
  if (view.ended) throw Error()
  expireProposal()
  const messages = view.messages
  if (op === 'read_string') {
    const { records, revision } = proposalState(agent)
    const cursorSource = httpAction
      ? JSON.stringify([messages.map((m) => m.id), revision])
      : undefined
    if (httpAction === 'events/pending') return { cursorSource }
    const i = args.before != null
      ? messages.findIndex((x) => x.id === args.before)
      : messages.length
    if (i < 0) throw invalidReference('before')
    return {
      title: view.start.body,
      expires: view.expires,
      messages: messages.slice(Math.max(0, i - 25), i),
      more: i > 25,
      proposals: [...records.values()],
      cursorSource,
    }
  }
  if (
    op !== 'propose_message' ||
    typeof args.body !== 'string' ||
    !args.body.trim() ||
    args.body.length > 8000
  )
    throw new BrowserToolError('invalid_request', 'Invalid proposal request.')
  const parent = messages.find((x) => x.id === args.reply)
  if (args.reply !== undefined && !parent) throw invalidReference('reply')
  if (proposal)
    throw new BrowserToolError(
      'proposal_pending', 'A proposal is already pending.', { retryable: true },
    )
  const record = {
    id: crypto.randomUUID(),
    status: 'pending',
    expires: Date.now() + 300000,
  }
  recordProposal(agent, record)
  const current = (proposal = {
    agent,
    body: args.body,
    reply: parent?.id,
    record,
    approving: false,
  })
  const box = add(
    $('#pending'),
    'article',
    'Private AI proposal · ' +
      agent.name +
      ' for ' +
      name +
      ' · ' +
      view.start.body,
  )
  if (parent) add(box, 'p', 'Replying to ' + parent.name + ' · ' + parent.body)
  add(box, 'div', current.body)
  const approve = add(box, 'button', 'Publish to everyone with the link')
  const reject = add(box, 'button', 'Reject')
  approve.onclick = async () => {
    expireProposal()
    if (proposal !== current || current.approving) return
    approve.disabled = reject.disabled = current.approving = true
    try {
      await publish(current.body, current.reply, true)
      settle(current, 'published')
    } catch (err) {
      if (proposal !== current) return
      approve.disabled = reject.disabled = current.approving = false
      expireProposal()
      show(err)
    }
  }
  reject.onclick = () => {
    expireProposal()
    if (!current.approving) settle(current, 'rejected')
  }
  return record
}
$('#pair').onclick = () => {
  if (bridge) {
    bridge.close()
    return
  }
  const code = prompt(
    'Enter the one-use code from connect_string. This assistant will be able to read the entire room.',
  )
  if (!validId(code)) return
  const ws = (bridge = new WebSocket('ws://' + location.host + '/browser'))
  const agent = { name: 'MCP' }
  ws.onopen = () => ws.send(code)
  ws.onmessage = ({ data }) => {
    if (data === 'paired') {
      $('#pair').textContent = 'Disconnect AI'
      return
    }
    try {
      const result = tool(JSON.parse(data), agent)
      ws.send(JSON.stringify(result))
      observe(agent, result)
    } catch (error) {
      ws.send(JSON.stringify(toolError(error)))
    }
  }
  ws.onclose = () => {
    bridge = null
    discard(agent)
    if (!terminal) $('#pair').textContent = 'Connect my AI'
  }
}
attachAgent({
  getRoom: () => room,
  getName: () => name,
  tool,
  toolError,
  discard,
  observe,
  hideInvite,
})
setInterval(() => {
  if (room?.ready) $('#agents').textContent = room.activeAgents().join(' · ')

  expireProposal()
  if (room?.synced && room.view().ended) expire()
  else if (room?.d && Date.now() >= hardEnd(room.d)) end('Room expired.')
}, 1000)
