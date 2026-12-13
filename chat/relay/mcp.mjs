import { createInterface } from 'node:readline'
import { tools, pairing } from './client.mjs'
const { connect, exchange, close } = pairing()
async function handle({ method, params }) {
  if (method === 'initialize')
    return {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'string-relay', version: '0.4.0' },
    }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools }
  if (method !== 'tools/call' || !tools.some((t) => t.name === params.name))
    throw Error('Unknown method')
  const data =
    params.name === 'connect_string' ? await connect() : await exchange(params)
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    isError: !!data.error,
  }
}
for await (const line of createInterface({
  input: process.stdin,
  terminal: false,
})) {
  let msg
  try {
    msg = JSON.parse(line)
    if (msg.id === undefined) continue
    console.log(
      JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: await handle(msg) }),
    )
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: {
          code: -32603,
          message: 'String unavailable. Check the local host and pairing.',
        },
      }),
    )
  }
}
close()
