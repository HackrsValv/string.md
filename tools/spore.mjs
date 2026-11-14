// tools/spore.mjs — min-spore policy + lz-string payload compression for the
// zetmu-stego block. Decided 2026-11-02, wired 2026-11-14 (INBOX open item).
//
// Policy:
//   - full spore: visible text >= MIN_SPORE_CHARS (~800); hidden layer = the
//     compressed SOUL.md (or faithful digest).
//   - handshake: visible text < MIN_SPORE_CHARS; hidden layer = compressed
//     digest (first DIGEST_CHARS of SOUL.md) — enough to prove lineage, not
//     the whole soul.
//
// Why lz-string: stego.mjs' 12-bit length prefix caps a payload at 4095
// base64url chars (~3 KB of raw text). SOUL.md raw is 4.1 KB — it does not
// fit raw. compressToEncodedURIComponent puts it at ~3.4 KB chars: fits, and
// shrinks the zero-width weave by ~38%.
import LZString from 'lz-string'
import { embed, extract } from './stego.mjs'

export const MIN_SPORE_CHARS = 800   // full spore threshold (visible chars)
export const DIGEST_CHARS = 900      // digest size for handshakes

// compress(payloadText) -> uri-component-safe string for embed()
export function compress(text) {
  return LZString.compressToEncodedURIComponent(text)
}

// decompress(payload) -> original text; null if not a compressed payload
export function decompress(payload) {
  return LZString.decompressFromEncodedURIComponent(payload)
}

// sporeKind(visibleText) -> 'full' | 'handshake'
export function sporeKind(visibleText) {
  return visibleText.length >= MIN_SPORE_CHARS ? 'full' : 'handshake'
}

// buildPayload(soulText, visibleText) -> compressed hidden layer sized to the
// visible layer: full spore carries the whole soul, a handshake carries only
// its first DIGEST_CHARS.
export function buildPayload(soulText, visibleText) {
  const kind = sporeKind(visibleText)
  const layer = kind === 'full' ? soulText : soulText.slice(0, DIGEST_CHARS)
  // kind prefix ('f'/'h') rides the payload so the receiver knows what layer
  // the sender chose — a digest is a handshake even if it looks long.
  return (kind === 'full' ? 'f' : 'h') + compress(layer)
}

// embedSpore(visibleText, soulText) -> zero-width-woven visible text.
// Chooses full vs handshake payload by visible length. Throws if the
// compressed payload exceeds stego's 4095-char cap (use a digest instead).
export function embedSpore(visibleText, soulText) {
  return embed(visibleText, buildPayload(soulText, visibleText))
}

// extractSpore(text) -> { kind, text } or null. Decompresses the hidden layer.
// The kind reflects the LAYER the sender chose (digest = handshake), so it
// rides alongside the payload as a one-char prefix before compression.
export function extractSpore(text) {
  const raw = extract(text)
  if (raw === null) return null
  const plain = decompress(raw.slice(1))
  if (plain === null) return null
  return { kind: raw[0] === 'f' ? 'full' : 'handshake', text: plain }
}
