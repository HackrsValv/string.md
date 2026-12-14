import { schnorr } from '@noble/curves/secp256k1.js'
import { bytesToHex as hex, hexToBytes as bytes } from '@noble/curves/utils.js'

export const DAY = 86400000
const kind = 4789,
  presenceKind = 24789
const encode = (s) => new TextEncoder().encode(s)
const json = (x) => encode(JSON.stringify(x))
const random = (n) => crypto.getRandomValues(new Uint8Array(n))
export const secret = () => hex(schnorr.utils.randomSecretKey())
export const pubkey = (sk) => hex(schnorr.getPublicKey(bytes(sk)))
export const validId = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
export function descriptor(sk, now = Date.now()) {
  return {
    topic: hex(random(32)),
    key: hex(random(32)),
    owner: pubkey(sk),
    created: now,
  }
}
export const hardEnd = (d) => d.created + 23 * DAY
export const filter = (d) => ({ kinds: [kind, presenceKind], '#t': [d.topic] })
const tags = (d) => [
  ['t', d.topic],
  ['expiration', String(Math.ceil(hardEnd(d) / 1000))],
]
const timestamp = (ms) => Math.floor(ms / 1000)
const header = (d, author, at, eventKind) => [
  0,
  author,
  timestamp(at),
  eventKind,
  tags(d),
]
const digest = async (fields) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', json(fields)))
const key = (d) =>
  crypto.subtle.importKey('raw', bytes(d.key), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
const params = (iv, h) => ({ name: 'AES-GCM', iv, additionalData: json(h) })
export async function seal(d, sk, record) {
  const author = pubkey(sk),
    h = header(
      d,
      author,
      record.at,
      record.type === 'presence' ? presenceKind : kind,
    ),
    iv = random(12)
  const encrypted = await crypto.subtle.encrypt(
    params(iv, h),
    await key(d),
    json(record),
  )
  const content = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)))
  const id = await digest([...h, content])
  return {
    kind: h[3],
    created_at: h[2],
    tags: h[4],
    content,
    pubkey: author,
    id: hex(id),
    sig: hex(schnorr.sign(id, bytes(sk))),
  }
}
export async function open(d, event, now = Date.now()) {
  try {
    const { content, pubkey: author, id, sig, created_at } = event
    if (
      !validId(id) ||
      !validId(author) ||
      typeof sig !== 'string' ||
      sig.length !== 128 ||
      ![kind, presenceKind].includes(event.kind) ||
      JSON.stringify(event.tags) !== JSON.stringify(tags(d)) ||
      typeof content !== 'string' ||
      content.length > 40000 ||
      !Number.isSafeInteger(created_at)
    )
      return
    const h = header(d, author, created_at * 1000, event.kind)
    const hash = await digest([...h, content])
    if (hex(hash) !== id || !schnorr.verify(bytes(sig), hash, bytes(author)))
      return
    const blob = Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    const plain = await crypto.subtle.decrypt(
      params(blob.slice(0, 12), h),
      await key(d),
      blob.slice(12),
    )
    const { type, at, name, body, reply, ai, active } = JSON.parse(
      new TextDecoder().decode(plain),
    )
    if (
      !Number.isSafeInteger(at) ||
      timestamp(at) !== created_at ||
      at < d.created ||
      at >= hardEnd(d) ||
      at > now ||
      typeof name !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,32}$/.test(name)
    )
      return
    if (event.kind === presenceKind) {
      if (
        type === 'presence' &&
        typeof active === 'boolean' &&
        typeof body === 'string' &&
        /^[a-zA-Z0-9_-]{1,32}$/.test(body)
      )
        return { type, name, author, at, active, body, id }
      return
    }
    if (
      type === 'start' &&
      author === d.owner &&
      at === d.created &&
      typeof body === 'string' &&
      body.trim() &&
      body.length <= 100
    )
      return { type, at, body, id, author, name }
    if (type === 'close' && author === d.owner) return { type, at, id, author }
    if (
      type === 'message' &&
      typeof body === 'string' &&
      body.trim() &&
      json(body).length <= 16384 &&
      (!reply || validId(reply))
    )
      return {
        type,
        at,
        body,
        id,
        author,
        name,
        reply: reply || null,
        ai: ai === true,
      }
  } catch {
    /* Ignore malformed, unauthenticated or unrelated traffic. */
  }
}
export function history(d, records, now = Date.now()) {
  const start = records.get(d.root)
  if (!start || start.type !== 'start')
    throw Error('Missing signed room header. Check the relay and invitation.')
  let expires = d.created + DAY
  const messages = []
  const sorted = [...records.values()].sort(
    (a, b) => a.at - b.at || a.id.localeCompare(b.id),
  )
  for (const item of sorted) {
    if (item.type === 'close') return { ended: true }
    if (item.type !== 'message') continue
    if (item.at >= expires) break
    messages.push(item)
    expires = Math.min(item.at + DAY, hardEnd(d))
  }
  return { start, messages, expires, ended: now >= expires }
}
