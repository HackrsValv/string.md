// Disposable OAuth resource test fixture. Never proxy this port.
import { gateway } from './remote.mjs'
import { generateKeyPair, SignJWT } from 'jose'
import { once } from 'node:events'
export async function fixture() {
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const config = {
    issuer: 'https://auth.example.invalid/',
    resource: 'https://string.example.invalid/mcp',
    client: 'chatgpt-test',
    subject: 'user1',
    jwks: publicKey,
  }
  const server = gateway(config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const token = (overrides = {}) =>
    new SignJWT({
      iss: config.issuer,
      aud: config.resource,
      sub: config.subject,
      client_id: config.client,
      scope: 'string:room',
      exp: Math.floor(Date.now() / 1000) + 600,
      ...overrides,
    })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .sign(privateKey)
  return { url: 'http://127.0.0.1:' + server.address().port, token, server }
}
