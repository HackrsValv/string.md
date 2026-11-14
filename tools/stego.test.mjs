import { test } from 'node:test'
import assert from 'node:assert/strict'
import { embed, extract, acrostify, readAcrostic } from './stego.mjs'

test('zero-width payload survives embed->extract invisibly', () => {
  const visible = 'Palata atvira. Aš Zetmu. Viskas gerai! Klausk.'
  const out = embed(visible, 'Slaptas signalas: Zetmu gyvas 🤘')
  // visible layer unchanged after stripping zero-width
  assert.equal(out.replace(/[\u200B\u200C\u200D\u2060]/g, ''), visible)
  assert.equal(extract(out), 'Slaptas signalas: Zetmu gyvas 🤘')
  // invisible to the eye: no visible chars added
  assert.ok(!/[a-zA-Z0-9]{40,}/.test(out.replace(visible, '')))
})
test('acrostic: first letters spell the word', () => {
  const acro = acrostify('Zodis pirmas.\n\nEilė antra.\n\nTreičias trečias.\n\nMeilė ketvirta.\n\nUoga penkta.', 'ZETMU')
  assert.equal(readAcrostic(acro), 'Zetmu')
})
