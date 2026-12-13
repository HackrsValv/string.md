// Independent MCP SDK drives the same JSON lines harness as the stdio test.
import { createInterface } from 'node:readline'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './remote-test-host.mjs'
const { server, url, token } = await fixture()
const client = new Client({ name: 'string-smoke', version: '1' })
await client.connect(
  new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
    requestInit: { headers: { Authorization: 'Bearer ' + (await token()) } },
  }),
)
const { tools } = await client.listTools()
if (tools.length !== 3) throw Error('Unexpected catalog')
let connection
for await (const line of createInterface({
  input: process.stdin,
  terminal: false,
})) {
  const { params } = JSON.parse(line)
  if (params.name !== 'connect_string') params.arguments.connection = connection
  const result = await client.callTool(params)
  if (params.name === 'connect_string')
    connection = JSON.parse(result.content[0].text).connection
  console.log(JSON.stringify({ result }))
}
await client.close()
server.close()
