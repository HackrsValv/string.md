import { WebSocketServer } from 'ws'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
export async function fixture() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const events = new Map()
  const url = 'ws://127.0.0.1:' + server.address().port
  function deliver(ws, event) {
    if (ws.topic === event.tags[0][1])
      ws.send(JSON.stringify(['EVENT', ws.sub, event]))
  }
  server.on('connection', (ws) =>
    ws.on('message', (raw) => {
      const [op, key, filter] = JSON.parse(raw)
      if (op === 'REQ') {
        ws.sub = key
        ws.topic = filter['#t'][0]
        for (const event of [...events.values()].reverse()) deliver(ws, event)
        ws.send(JSON.stringify(['EOSE', key]))
      } else if (op === 'EVENT') {
        if (key.kind !== 24789) events.set(key.id, key)
        ws.send(JSON.stringify(['OK', key.id, true, '']))
        for (const client of server.clients) deliver(client, key)
      }
    }),
  )
  return { server, events, url }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log((await fixture()).url)
