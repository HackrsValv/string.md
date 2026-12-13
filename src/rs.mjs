// rs.mjs — Reed–Solomon erasure coding over GF(2^8) (poly 0x11d), systematic, Vandermonde parity.
// Why: string.md docs live in URL fragments; sharding lets a doc survive partial link loss —
// any k of n shard-links restore the document. Pure functions: browser + node, no deps.
// Decode contract: shards is a full n-array with null at lost positions — NOT a survivor list.

const EXP = new Uint8Array(512), LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
const mul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0

// Parity row i uses node x=i+2 (>=2, never 0): row = x^(j+1). Distinct nodes -> any k rows invertible (Vandermonde).
function parityMatrix(m, k) {
  const rows = []
  for (let i = 0; i < m; i++) {
    const r = [], x = i + 2
    for (let j = 0; j < k; j++) {
      let v = 1
      for (let p = 0; p <= j; p++) v = mul(v, x)
      r.push(v)
    }
    rows.push(r)
  }
  return rows
}

function gauss(A, b) {
  const n = A.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (M[r][c] > M[p][c]) p = r
    if (M[p][c] === 0) throw new Error('singular shard matrix — need k distinct shards')
    ;[M[c], M[p]] = [M[p], M[c]]
    const inv = EXP[255 - LOG[M[c][c]]]
    for (let j = c; j <= n; j++) M[c][j] = mul(M[c][j], inv)
    for (let r = 0; r < n; r++) {
      if (r !== c && M[r][c]) {
        const f = M[r][c]
        for (let j = c; j <= n; j++) M[r][j] ^= mul(f, M[c][j])
      }
    }
  }
  return M.map(row => row[n])
}

// encode(data: Uint8Array, k, m) -> n Uint8Array shards, all EQUAL length (zero-padded)
export function encode(data, k, m) {
  if (!(k >= 1) || !(m >= 0)) throw new Error('need k>=1, m>=0')
  const n = k + m
  const base = Math.ceil(data.length / k) || 1
  const shards = []
  for (let i = 0; i < k; i++) {
    const s = new Uint8Array(base) // zero-padded
    s.set(data.slice(i * base, (i + 1) * base))
    shards.push(s)
  }
  if (m === 0) return shards
  const P = parityMatrix(m, k)
  for (let i = 0; i < m; i++) {
    const out = new Uint8Array(base)
    for (let pos = 0; pos < base; pos++) {
      let acc = 0
      for (let j = 0; j < k; j++) acc ^= mul(P[i][j], shards[j][pos])
      out[pos] = acc
    }
    shards.push(out)
  }
  return shards
}

// decode(shards: (Uint8Array|null)[] of length n (null = lost), k) -> Uint8Array (zero-padding included)
export function decode(shards, k) {
  const n = shards.length, m = n - k
  const have = shards.map((s, i) => (s && s.length) ? i : null).filter(i => i !== null)
  if (have.length < k) throw new Error(`need at least ${k} shards, got ${have.length}`)
  const use = have.slice(0, k)
  const maxLen = Math.max(...use.map(i => shards[i].length))
  // Data = concat(data shards 0..k-1), each of equal padded length -> output is k*maxLen bytes.
  const out = new Uint8Array(k * maxLen)
  if (m === 0 || use.every((i, j) => i === j)) {
    for (let j = 0; j < k; j++) out.set(shards[use[j]], j * maxLen)
    return out
  }
  const P = parityMatrix(m, k)
  const A = use.map(i => (i < k ? Array.from({length: k}, (_, j) => (i === j ? 1 : 0)) : P[i - k]))
  const cols = use.map(i => shards[i])
  for (let pos = 0; pos < maxLen; pos++) {
    const b = cols.map(c => (pos < c.length ? c[pos] : 0))
    const x = gauss(A.map(r => r.slice()), b)
    // x[j] is byte pos of reconstructed data shard j -> its slot in the concatenation
    for (let j = 0; j < k; j++) out[j * maxLen + pos] = x[j]
  }
  return out
}

// URL layer: #s=i/n:L:base64url(payload) — L = true byte length of the original data (padding strip).
function b64url(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function ub64url(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const b = atob(t + '='.repeat((4 - t.length % 4) % 4))
  return Uint8Array.from(b, c => c.charCodeAt(0))
}
export function shardLinks(baseUrl, text, k, m) {
  const data = new TextEncoder().encode(text)
  return encode(data, k, m).map((shard, i) =>
    `${baseUrl}#s=${i}/${k + m}:${data.length}:${b64url(shard)}`)
}
export function restoreFromLinks(links, k) {
  const shards = new Array(links.length).fill(null)
  let trueLen = 0
  for (const l of links) {
    const mt = l.match(/#s=(\d+)\/(\d+):(\d+):([A-Za-z0-9_-]+)$/)
    if (!mt) continue
    shards[+mt[1]] = ub64url(mt[4])
    trueLen = +mt[3]
  }
  if (!trueLen) throw new Error('no valid shard links')
  const full = decode(shards, k)
  return new TextDecoder().decode(full.slice(0, trueLen))
}
