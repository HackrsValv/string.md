const $ = (s) => document.querySelector(s)
const fragment = new URLSearchParams(location.hash.slice(1))
const code = fragment.get('join'),
  r = fragment.get('room')
const base = '/v1/rooms/' + r + '/'
let state,
  reply = null,
  cursor = 0,
  busy = false
const show = (e) => ($('#error').textContent = e.message)
async function api(url, data) {
  const res = await fetch(
    url,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {},
  )
  if (
    r &&
    (res.status === 401 || (res.status === 410 && url === base + 'state'))
  ) {
    endRoom()
    throw Error('Room expired, closed or unavailable.')
  }
  if (!res.ok)
    throw Error(
      {
        401: 'Session unavailable in this browser.',
        409: 'Room or request changed. Review before retrying.',
        410: 'Expired link or room.',
        422: 'Check your name and message.',
      }[res.status] || 'Request failed (' + res.status + ')',
    )
  return res.json()
}
function element(tag, parent, text) {
  const el = document.createElement(tag)
  el.textContent = text
  parent.append(el)
  return el
}
function action(parent, text, fn) {
  element('button', parent, text).onclick = () => fn().then(refresh).catch(show)
}
if (code) {
  $('#topic').hidden = true
  $('#go').textContent = 'Join room'
  history.replaceState(null, '', '/')
} else $('#topic input').required = true
$('#create').onsubmit = async (e) => {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(e.target))
  try {
    const result = await api(
      code ? '/v1/join' : '/v1/rooms',
      code ? { code, name: data.name } : data,
    )
    history.replaceState(null, '', '/#room=' + result.r)
    location.reload()
  } catch (err) {
    show(err)
  }
}
function author() {
  const me = state.members.find((x) => x.m === state.m)
  $('#author').textContent =
    'As ' +
    me.name +
    ' · visible to current and future members' +
    (reply ? ' · replying to #' + reply : '')
  $('#cancel').hidden = !reply
}
$('#cancel').onclick = () => {
  reply = null
  author()
}
function render(s) {
  state = s
  $('#title').textContent = s.room.title
  $('#people').textContent =
    s.members.map((x) => x.name).join(' · ') +
    ' · expires ' +
    new Date(s.room.expires).toLocaleString()
  $('#close').hidden = $('#invite').hidden = s.room.owner !== s.m
  author()
  $('#clients').replaceChildren()
  for (const client of s.clients)
    action($('#clients'), 'Disconnect AI ' + client.c.slice(0, 6), () =>
      api(base + 'revoke', { c: client.c }),
    )
  $('#pending').replaceChildren()
  for (const item of s.pending) {
    const box = element('article', $('#pending'), '')
    element(
      'strong',
      box,
      'Private AI proposal' + (item.reply ? ' · reply to #' + item.reply : ''),
    )
    element('div', box, item.body)
    if (item.v === s.room.v)
      action(box, 'Publish as me to current and future members', () =>
        api(base + 'confirm', { p: item.p }),
      )
    else element('p', box, 'Audience changed. Request a new proposal.')
    action(box, 'Reject', () => api(base + 'reject', { p: item.p }))
  }
}
let ended = false
function endRoom() {
  ended = true
  state = null
  last = null
  $('#room').hidden = true
  $('textarea').value = ''
  for (const id of [
    'feed',
    'pending',
    'people',
    'title',
    'clients',
    'code',
    'author',
  ])
    $('#' + id).replaceChildren()
  $('#error').textContent = 'This room has ended.'
}
$('#close').onclick = async () => {
  if (
    !confirm('Permanently end this room for everyone and delete its history?')
  )
    return
  try {
    await api(base + 'close', {})
    endRoom()
  } catch (err) {
    show(err)
  }
}
async function refresh() {
  if (busy || ended) return
  busy = true
  try {
    const s = await api(base + 'state')
    if (ended) return
    if (JSON.stringify(s) !== JSON.stringify(state)) render(s)
    let page
    do {
      page = await api(base + 'messages?after=' + cursor)
      if (ended) return
      for (const row of page.messages) {
        const box = element('article', $('#feed'), '')
        box.id = 'm' + row.seq
        element(
          'strong',
          box,
          '#' +
            row.seq +
            ' · ' +
            row.name +
            (row.kind === 'agent' ? ' via AI' : '') +
            ' · ' +
            new Date(row.created).toLocaleTimeString(),
        )
        if (row.reply)
          action(box, '↩ #' + row.reply, async () =>
            $('#m' + row.reply)?.scrollIntoView(),
          )
        element('div', box, row.body)
        action(box, 'Reply', async () => {
          reply = row.seq
          author()
          $('textarea').focus()
        })
        cursor = row.seq
      }
    } while (page.more)
  } catch (err) {
    show(err)
  } finally {
    busy = false
  }
}
for (const op of ['invite', 'pair'])
  $('#' + op).onclick = async () => {
    try {
      const data = await api(base + op, {})
      const msg =
        op === 'invite'
          ? 'Send once · 15 min\n' + location.origin + '/#join=' + data.code
          : 'Private · use only in your own terminal · 5 min\n' + data.code
      $('#code').textContent = msg
      setTimeout(() => {
        if ($('#code').textContent === msg) $('#code').textContent = ''
      }, 60000)
    } catch (err) {
      show(err)
    }
  }
let last
$('#send').onsubmit = async (e) => {
  e.preventDefault()
  if (!state) return
  const body = $('textarea').value,
    v = state.room.v
  if (!last || last.body !== body || last.reply !== reply || last.v !== v)
    last = { body, v, reply, k: crypto.randomUUID() }
  $('#publish').disabled = true
  try {
    await api(base + 'messages', last)
    if ($('textarea').value === body) $('textarea').value = ''
    last = null
    $('#cancel').click()
    $('#error').textContent = ''
    await refresh()
  } catch (err) {
    show(err)
  } finally {
    $('#publish').disabled = false
  }
}
if (r && !code) {
  $('#start').hidden = true
  $('#room').hidden = false
  refresh()
  setInterval(refresh, 2000)
}
window.addEventListener('hashchange', () => location.reload())
