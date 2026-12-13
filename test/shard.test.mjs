import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode, shardLinks, restoreFromLinks } from '../src/rs.mjs'

test('roundtrip: any k of n shards restore the data', () => {
  const data = new TextEncoder().encode('solomon-reed į string.md 🤘')
  const n = encode(data, 3, 2) // 3 data + 2 parity = 5 shards
  assert.equal(n.length, 5)
  // drop shards 0 and 3 — decode takes the full n-array, null = lost
  const restored = decode(n.map((sh, i) => (i === 0 || i === 3) ? null : sh), 3)
  // decode returns the padded concatenation; true length rides the URL header (L=...)
  assert.deepEqual(new Uint8Array(restored.slice(0, data.length)), data)
  assert.ok(restored.length >= data.length)
})

test('too few shards throws, never silently corrupts', () => {
  const data = new TextEncoder().encode('abc')
  const n = encode(data, 3, 2)
  assert.throws(() => decode([n[0], n[1]], 3))
})

test('shardLinks/restoreFromLinks: URL-fragment roundtrip', () => {
  const doc = '# Solomon Reed\n\nFIA sleeper agent of the palace.'
  const links = shardLinks('https://string.md/', doc, 3, 2)
  assert.equal(links.length, 5)
  assert.ok(links[0].includes('#s='))
  const back = restoreFromLinks([links[1], links[2], links[4]], 3)
  assert.equal(back, doc)
})
