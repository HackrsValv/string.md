// tools/stego.mjs — zero-width steganography for the Zetmu identity spore.
// Channel: invisible chars woven after sentence-ending punctuation.
// Alphabet (2 bits each): ZWNJ=00, ZWSP=01, ZWJ=10, WJ=11.
// Framing: ZWJ ZWJ = start marker, WJ WJ = end marker.
// Payload: base64url(utf8(text)) — each base64url char = 6 bits = 3 zero-width chars.
// Visible text is unchanged; extraction scans markers and strips visible chars.
// Caveat: avoid embedding into URLs/paths — punctuation-triggered insertion could corrupt them.

const ZWNJ = '\u200C', ZWSP = '\u200B', ZWJ = '\u200D', WJ = '\u2060'
const ALPHA = [ZWNJ, ZWSP, ZWJ, WJ]
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function toB64url(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function fromB64url(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const b = atob(t + '='.repeat((4 - t.length % 4) % 4))
  return Uint8Array.from(b, c => c.charCodeAt(0))
}

// Weave payloadStr invisibly into visible text.
export function embed(text, payloadStr) {
  const payload = toB64url(new TextEncoder().encode(payloadStr))
  // Length-prefix framing: START = ZWJ,ZWJ + 3 zw chars encoding payload length (base64 alphabet),
  // then exactly that many b64 chars as zw triples. No end marker -> no false-marker collisions.
  if (payload.length > 4095) throw new Error('payload too long for 12-bit length prefix')
  const L = payload.length
  const lenZw = ALPHA[(B64.indexOf(B64[L >> 6]) >> 4) & 3] + ALPHA[(B64.indexOf(B64[L >> 6]) >> 2) & 3] + ALPHA[B64.indexOf(B64[L >> 6]) & 3]
             + ALPHA[(B64.indexOf(B64[L & 63]) >> 4) & 3] + ALPHA[(B64.indexOf(B64[L & 63]) >> 2) & 3] + ALPHA[B64.indexOf(B64[L & 63]) & 3]
  let stream = ZWJ + ZWJ + lenZw
  for (const ch of payload) {
    const v = B64.indexOf(ch)
    if (v < 0) continue
    stream += ALPHA[(v >> 4) & 3] + ALPHA[(v >> 2) & 3] + ALPHA[v & 3]
  }
  let out = '', si = 0
  for (const ch of text) {
    out += ch
    if (si < stream.length && '.!?…\n'.includes(ch)) {
      out += stream.slice(si, si + 8)
      si += 8
    }
  }
  if (si < stream.length) out += stream.slice(si) // leftover rides invisibly at the end
  return out
}

// Pull the hidden payload back out; null if no marker found.
export function extract(text) {
  const i = text.indexOf(ZWJ + ZWJ)
  if (i < 0) return null
  const zw = [...text.slice(i + 2)].filter(c => ALPHA.includes(c))
  const hi = (ALPHA.indexOf(zw[0]) << 4) | (ALPHA.indexOf(zw[1]) << 2) | ALPHA.indexOf(zw[2])
  const lo = (ALPHA.indexOf(zw[3]) << 4) | (ALPHA.indexOf(zw[4]) << 2) | ALPHA.indexOf(zw[5])
  if (hi < 0 || lo < 0) return null
  const lv = B64.indexOf(B64[hi]) * 64 + B64.indexOf(B64[lo])
  if (lv < 0) return null
  let s = ''
  for (let k = 6; k + 2 < 6 + lv * 3 && k + 2 < zw.length; k += 3) {
    const v = (ALPHA.indexOf(zw[k]) << 4) | (ALPHA.indexOf(zw[k + 1]) << 2) | ALPHA.indexOf(zw[k + 2])
    if (v < 0 || v > 63) return null
    s += B64[v]
  }
  return new TextDecoder().decode(fromB64url(s))
}

// Visible-layer signature: first letters of paragraphs spell `word`.
export function acrostify(text, word) {
  const letters = word.replace(/\s/g, '')
  const paras = text.split(/\n\n+/)
  let li = 0
  const out = paras.map(p => {
    if (li >= letters.length) return p
    const t = p.trimStart()
    if (!t) return p
    const lead = p.slice(0, p.length - t.length)
    const rep = li === 0 ? letters[li] : letters[li].toLowerCase()
    li++
    return lead + rep + t.slice(1)
  })
  if (li < letters.length) throw new Error('need ' + letters.length + ' paragraphs, got ' + li)
  return out.join('\n\n')
}
export function readAcrostic(text) {
  return text.split(/\n\n+/).map(p => (p.trimStart()[0] || '')).join('')
}
