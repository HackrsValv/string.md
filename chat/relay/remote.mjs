import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { pairing, tools } from './client.mjs'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26']
const scope = 'string:room'
const securitySchemes = [{ type: 'oauth2', scopes: [scope] }]
const catalog = tools.map((tool) => {
  const connect = tool.name === 'connect_string',
    read = tool.name === 'read_string'
  const schema = tool.inputSchema
  return {
    ...tool,
    title: connect
      ? 'Pair a String room'
      : read
        ? 'Read String messages'
        : 'Propose a String message',
    description: connect
      ? 'Start a new temporary pairing only when asked. Show the code for Connect my AI and retain the returned connection ID. Never ask for a room link or key.'
      : tool.description +
        ' Use the connection ID returned by connect_string for this conversation.',
    inputSchema: connect
      ? schema
      : {
          ...schema,
          properties: {
            ...schema.properties,
            connection: {
              type: 'string',
              description:
                'Connection ID, never the invitation or pairing code.',
            },
          },
          required: [...(schema.required || []), 'connection'],
        },
    annotations: {
      readOnlyHint: read,
      destructiveHint: false,
      openWorldHint: false,
      idempotentHint: false,
    },
    securitySchemes,
    _meta: { securitySchemes },
  }
})
function https(value) {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw Error('Expected HTTPS URL')
  return url
}
export function gateway({
  resource,
  issuer,
  jwks,
  subject,
  client,
  port = 8787,
}) {
  const url = https(resource)
  if (url.pathname !== '/mcp' || !subject || !client)
    throw Error('Configure /mcp, OAuth subject and client ID')
  https(issuer)
  const metadata = url.origin + '/.well-known/oauth-protected-resource/mcp'
  const challenge =
    'Bearer resource_metadata="' + metadata + '", scope="' + scope + '"'
  const sessions = new Map()
  async function invoke(name, args, exp) {
    if (name === 'connect_string') {
      if (sessions.size >= 8)
        throw Error('Disconnect an existing tab before pairing another.')
      const id = randomUUID()
      const channel = pairing(port, () => sessions.delete(id))
      const session = {
        channel,
        until: Math.min(exp * 1000, Date.now() + 3600000),
        busy: false,
      }
      sessions.set(id, session)
      try {
        const result = await channel.connect()
        return {
          ...result,
          connection: id,
          expiresAt: new Date(session.until).toISOString(),
        }
      } catch {
        sessions.delete(id)
        channel.close()
        throw Error('Start the local String host first.')
      }
    }
    const session = sessions.get(args.connection)
    if (!session || session.until <= Date.now() || !session.channel.ready())
      throw Error(
        'Pair this connection in the String tab or reconnect if expired.',
      )
    if (session.busy)
      throw Error('Another request is in progress. Retry when it finishes.')
    const { connection, ...payload } = args
    session.busy = true
    try {
      return await session.channel.exchange({ name, arguments: payload })
    } catch {
      throw Error(
        'Browser disconnected. Check pending proposals before retrying.',
      )
    } finally {
      session.busy = false
    }
  }
  const timer = setInterval(() => {
    for (const [id, s] of sessions)
      if (s.until <= Date.now()) {
        sessions.delete(id)
        s.channel.close()
      }
  }, 1000).unref()
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      const send = (status, value) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      const fail = (status) => send(status, { error: 'Request rejected' })
      if (
        req.headers.origin &&
        ![url.origin, 'https://chatgpt.com'].includes(req.headers.origin)
      )
        return fail(403)
      if (
        req.method === 'GET' &&
        [
          '/.well-known/oauth-protected-resource',
          '/.well-known/oauth-protected-resource/mcp',
        ].includes(req.url)
      )
        return send(200, {
          resource,
          authorization_servers: [issuer],
          scopes_supported: [scope],
          bearer_methods_supported: ['header'],
        })
      if (req.url !== '/mcp') return fail(404)
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        return fail(405)
      }
      if (
        req.headers['content-type']?.split(';')[0].trim() !== 'application/json'
      )
        return fail(415)
      let raw = '',
        msg
      try {
        req.setEncoding('utf8')
        for await (const part of req) {
          raw += part
          if (raw.length > 40000) return fail(413)
        }
        msg = JSON.parse(raw)
      } catch {
        return fail(400)
      }
      if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string')
        return fail(400)
      const { id, method, params = {} } = msg
      if (id === undefined)
        return method.startsWith('notifications/') ? send(202) : fail(400)
      if (typeof id !== 'string' && !Number.isSafeInteger(id)) return fail(400)
      const result = (value) => send(200, { jsonrpc: '2.0', id, result: value })
      const error = (code, message) =>
        send(200, { jsonrpc: '2.0', id, error: { code, message } })
      if (method === 'initialize')
        return result({
          protocolVersion: versions.includes(params?.protocolVersion)
            ? params.protocolVersion
            : versions[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'string-remote', version: '0.5.0' },
        })
      if (method === 'ping') return result({})
      if (method === 'tools/list') return result({ tools: catalog })
      if (method !== 'tools/call') return error(-32601, 'Unknown method')
      if (!req.headers.authorization)
        return result({
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Link your String account to use this tool.',
            },
          ],
          _meta: { 'mcp/www_authenticate': [challenge] },
        })
      let exp
      try {
        const token = req.headers.authorization?.match(/^Bearer ([^ ]+)$/i)?.[1]
        if (!token) throw Error()
        const { payload } = await jwtVerify(token, jwks, {
          issuer,
          audience: resource,
          subject,
          algorithms: ['RS256', 'ES256'],
          requiredClaims: ['exp', 'sub', 'iat'],
        })
        if (
          (payload.client_id ?? payload.azp) !== client ||
          typeof payload.scope !== 'string' ||
          !payload.scope.split(' ').includes(scope)
        )
          throw Error()
        exp = payload.exp
      } catch {
        res.setHeader('WWW-Authenticate', challenge)
        return send(401, {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32001,
            message: 'Authorize String',
            data: { 'mcp/www_authenticate': [challenge] },
          },
        })
      }
      const tool = catalog.find((t) => t.name === params?.name)
      const args = params?.arguments ?? {}
      if (
        !tool ||
        typeof args !== 'object' ||
        Array.isArray(args) ||
        Object.keys(args).some(
          (k) =>
            !Object.hasOwn(tool.inputSchema.properties, k) ||
            typeof args[k] !== 'string',
        ) ||
        (tool.inputSchema.required || []).some(
          (k) => !Object.hasOwn(args, k),
        ) ||
        ['before', 'reply'].some(
          (k) => k in args && !/^[a-f0-9]{64}$/.test(args[k]),
        ) ||
        ('body' in args &&
          (!args.body.trim() ||
            args.body.length > 8000 ||
            Buffer.byteLength(JSON.stringify(args.body)) > 16384))
      )
        return error(-32602, 'Invalid tool or arguments')
      try {
        const data = await invoke(tool.name, args, exp)
        return result({
          content: [{ type: 'text', text: JSON.stringify(data) }],
          isError: !!data.error,
        })
      } catch (e) {
        return result({
          isError: true,
          content: [{ type: 'text', text: e.message }],
        })
      }
    },
  )
  server.once('close', () => {
    clearInterval(timer)
    for (const s of sessions.values()) s.channel.close()
  })
  return server
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    STRING_RESOURCE: resource,
    STRING_ISSUER: issuer,
    STRING_JWKS: jwks,
    STRING_SUBJECT: subject,
    STRING_CLIENT_ID: client,
  } = process.env
  gateway({
    resource,
    issuer,
    jwks: createRemoteJWKSet(https(jwks)),
    subject,
    client,
    port: Number(process.env.PORT || 8787),
  }).listen(Number(process.env.MCP_PORT || 8790), '127.0.0.1', () =>
    console.log('String MCP listening on loopback'),
  )
}
