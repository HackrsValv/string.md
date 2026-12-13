import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { build } from 'esbuild'
const port = Number(process.env.PORT || 8787),
  origin = 'http://127.0.0.1:' + port
const root = new URL('.', import.meta.url)
const files = {
  '/': ['text/html', readFileSync(new URL('index.html', root))],
  '/style.css': ['text/css', readFileSync(new URL('../style.css', root))],
  '/capabilities': ['application/json', JSON.stringify({ mcp: true })],
  '/bundle.js': [
    'text/javascript',
    (
      await build({
        entryPoints: [new URL('app.mjs', root).pathname],
        bundle: true,
        write: false,
      })
    ).outputFiles[0].contents,
  ],
}
const server = createServer((req, res) => {
  if (
    req.headers.host !== '127.0.0.1:' + port ||
    !Object.hasOwn(files, req.url)
  )
    return res.writeHead(404).end()
  const [type, body] = files[req.url]
  res.writeHead(200, {
    'Content-Type': type + '; charset=utf-8',
    'Content-Security-Policy':
      "default-src 'self'; connect-src 'self' ws://127.0.0.1:* wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  })
  res.end(body)
})
// One-use loopback rendezvous. No room credentials cross this socket.
const waiting = new Map()
const sockets = new WebSocketServer({ server, maxPayload: 1024 * 1024 })
sockets.on('connection', (socket, req) => {
  const browser = req.url === '/browser'
  if (
    req.headers.host !== '127.0.0.1:' + port ||
    (browser
      ? req.headers.origin !== origin
      : req.url !== '/agent' || req.headers.origin)
  )
    return socket.close()
  const timer = setTimeout(() => socket.close(), 300000)
  socket.once('message', (raw) => {
    const code = raw.toString()
    if (!/^[a-f0-9]{64}$/.test(code)) return socket.close()
    if (!browser) {
      if (waiting.has(code)) return socket.close()
      waiting.set(code, socket)
      socket.once('close', () => {
        if (waiting.get(code) === socket) waiting.delete(code)
      })
      socket.once('paired', () => clearTimeout(timer))
      socket.send('waiting')
    } else {
      const peer = waiting.get(code)
      if (!peer) return socket.close()
      waiting.delete(code)
      peer.emit('paired')
      clearTimeout(timer)
      for (const [a, b] of [
        [peer, socket],
        [socket, peer],
      ]) {
        a.on('message', (data) => {
          if (b.readyState === 1) b.send(data.toString())
        })
        a.on('close', () => b.close())
        a.send('paired')
      }
    }
  })
  socket.on('error', () => socket.close())
  socket.on('close', () => clearTimeout(timer))
})
server.listen(port, '127.0.0.1', () => console.log(origin))
