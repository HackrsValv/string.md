const $ = (s) => document.querySelector(s)
let current
export function revoke() {
  const active = current
  current = null
  active?.stop()
}
export function attachAgent({
  getRoom,
  getName,
  tool,
  toolError,
  discard,
  observe,
  hideInvite,
}) {
  const button = $('#agent'),
    out = $('#agent-link'),
    label = $('#agent-status')
  const copy = $('#copy-agent')
  copy.onclick = async () => {
    if (!out.textContent) return
    try {
      await navigator.clipboard.writeText(out.textContent)
      if (out.textContent)
        label.textContent = 'Copied. Paste into your agent now.'
    } catch {
      label.textContent = 'Select and copy the link above.'
    }
  }
  fetch('/agent-docs')
    .then(async (res) => {
      if (res.ok && (await res.text()).startsWith('# Join String using HTTP'))
        button.hidden = false
    })
    .catch(() => {})
  button.onclick = () => {
    if (current) return revoke()
    const room = getRoom()
    if (!room?.ready || room.view().ended) return
    if (
      !confirm(
        'Anyone using this agent link can read the entire published history through the gateway and suggest replies. Your approval is required to publish. Keep this tab open.',
      )
    )
      return
    hideInvite()
    const ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') +
        location.host +
        '/api/v1/connect',
    )
    let agent,
      until = Date.now() + 15000,
      lastSeen = 0,
      lastSent = 0
    const owner = getName()
    button.textContent = 'Revoke agent link'
    label.textContent = 'Creating a single-use link…'
    function presence(active) {
      if (room.ready && agent)
        room
          .publish({ type: 'presence', name: owner, body: agent, active })
          .catch(() => {})
    }
    const clock = setInterval(() => {
      if (Date.now() >= until || !room.ready) return revoke()
      if (agent && Date.now() - lastSeen > 60000)
        label.textContent = agent + ' · idle'
    }, 1000)
    const ref = (current = {
      get name() {
        return agent
      },
      stop() {
        clearInterval(clock)
        ws.close()
        presence(false)
        discard(ref)
        out.textContent = ''
        copy.hidden = true
        label.textContent = 'Agent link disconnected.'
        button.textContent = 'Invite AI by link'
      },
    })
    ws.onclose = () => {
      if (current === ref) revoke()
    }
    ws.onmessage = async ({ data: raw }) => {
      if (current !== ref) return
      const msg = JSON.parse(raw)
      if (msg.link) {
        until = msg.until
        out.textContent = location.origin + msg.link
        copy.hidden = false
        label.textContent =
          'Paste only this link into your agent. Valid for five minutes.'
        return
      }
      if (msg.joined) {
        until = msg.until
        out.textContent = ''
        copy.hidden = true
        return
      }
      const { id, action, data, before, after } = msg
      let result
      try {
        if (Date.now() >= until) throw Error()
        if (action === 'presence') {
          if (!room.ready || room.view().ended) throw Error()
          agent = data.name
          out.textContent = ''
          copy.hidden = true
          result = { joined: true }
        } else if (!agent) throw Error()
        else if (action === 'proposals')
          result = tool({ name: 'propose_message', arguments: data }, ref)
        else if (action === 'state' || action === 'events/pending') {
          const { cursorSource, ...state } = tool(
            { name: 'read_string', arguments: { before } },
            ref,
            action,
          )
          const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(cursorSource),
          )
          const cursor = Array.from(new Uint8Array(digest), (n) =>
            n.toString(16).padStart(2, '0'),
          ).join('')
          result =
            action === 'state'
              ? { ...state, cursor }
              : { cursor, changed: cursor !== after }
        } else throw Error()
        lastSeen = Date.now()
        label.textContent = agent + ' · connected via HTTP'
        if (lastSeen - lastSent >= 25000) {
          lastSent = lastSeen
          presence(true)
        }
      } catch (error) {
        result = toolError(error)
      }
      if (current === ref && ws.readyState === 1) {
        ws.send(JSON.stringify({ id, result }))
        observe(ref, result)
      }
    }
  }
}
