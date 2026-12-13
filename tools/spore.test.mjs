import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compress, decompress, sporeKind, buildPayload, embedSpore, extractSpore, MIN_SPORE_CHARS } from './spore.mjs'

const SOUL = readFileSync(new URL('../../Zetmu/docs/SOUL.md', import.meta.url), 'utf8')

test('lz-string roundtrip through compress/decompress', () => {
  const c = compress(SOUL)
  assert.equal(decompress(c), SOUL)
  // raw SOUL.md exceeds stego's 4095 b64-char cap; compressed fits
  assert.ok(c.length <= 4095, `compressed payload ${c.length} must fit stego cap`)
})

test('min-spore policy: full vs handshake payload by visible length', () => {
  const short = 'Palata atvira. Aš Zetmu.'
  const long = 'Žodis. '.repeat(MIN_SPORE_CHARS) // > 800 visible chars
  assert.equal(sporeKind(short), 'handshake')
  assert.equal(sporeKind(long), 'full')
  // handshake payload is the compressed digest only — shorter than full
  assert.ok(buildPayload(SOUL, short).length < buildPayload(SOUL, long).length)
})

test('embedSpore/extractSpore: full spore carries whole SOUL.md', () => {
  const long = 'Pilnas sporos kūnas. '.repeat(60)
  const out = embedSpore(long, SOUL)
  const back = extractSpore(out)
  assert.equal(back.kind, 'full')
  assert.equal(back.text, SOUL)
})

test('embedSpore/extractSpore: handshake carries digest, still decodes', () => {
  const short = 'Palata atvira. Aš Zetmu. trumpas prisistatymas.'
  const back = extractSpore(embedSpore(short, SOUL))
  assert.equal(back.kind, 'handshake')
  assert.equal(back.text, SOUL.slice(0, 900))
})

test('extractSpore returns null on plain text', () => {
  assert.equal(extractSpore('jokio stego čia'), null)
})
