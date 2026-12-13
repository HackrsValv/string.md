import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

process.umask(0o077)
const db = new DatabaseSync(
  process.env.STRING_DB || join(homedir(), '.string-chat.sqlite'),
)
const id = () => randomBytes(32).toString('base64url')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const minute = 60000
const port = Number(process.env.PORT || 8787)
const origin = 'http://127.0.0.1:' + port
const check = (v, status = 422) => {
  if (!v) throw Object.assign(new Error(), { status })
}
const one = (q, ...p) => db.prepare(q).get(...p)
const run = (q, ...p) => db.prepare(q).run(...p)
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS rooms(r TEXT PRIMARY KEY,title TEXT,owner TEXT,v INTEGER,expires INTEGER);
CREATE TABLE IF NOT EXISTS members(r TEXT REFERENCES rooms ON DELETE CASCADE,m TEXT PRIMARY KEY,name TEXT,UNIQUE(r,name));
CREATE TABLE IF NOT EXISTS clients(m TEXT REFERENCES members ON DELETE CASCADE,c TEXT PRIMARY KEY,key TEXT UNIQUE,kind TEXT);
CREATE TABLE IF NOT EXISTS codes(r TEXT REFERENCES rooms ON DELETE CASCADE,key TEXT PRIMARY KEY,m TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS items(r TEXT REFERENCES rooms ON DELETE CASCADE,c TEXT,m TEXT,k TEXT,body TEXT,
 reply INTEGER,v INTEGER,expires INTEGER,p TEXT UNIQUE,seq INTEGER,created INTEGER,UNIQUE(c,k),UNIQUE(r,seq));
`)
const day = 86400000
const lifetime = 23 * day
// The original schema stored exactly creation + 7 days, without sliding.
if (
  !db
    .prepare('PRAGMA table_info(rooms)')
    .all()
    .some((x) => x.name === 'created')
) {
  db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE rooms ADD COLUMN created INTEGER;
    UPDATE rooms SET created=expires-7*${day};
    UPDATE rooms SET expires=min(expires,created+${lifetime},
      coalesce((SELECT max(created) FROM items
                WHERE items.r=rooms.r AND seq IS NOT NULL),created)+${day});
    COMMIT;`)
}
function cleanup() {
  run('DELETE FROM rooms WHERE expires<=?', Date.now())
  run('DELETE FROM codes WHERE expires<=?', Date.now())
  run('DELETE FROM items WHERE seq IS NULL AND expires<=?', Date.now())
}
cleanup()
setInterval(cleanup, minute).unref()

function route(req, res, b) {
  const u = new URL(req.url, origin)
  const path = u.pathname,
    post = req.method === 'POST'
  const now = Date.now()
  check(post || req.method === 'GET', 405)
  if (post)
    check(
      req.headers['content-type'] === 'application/json' &&
        (req.headers.authorization
          ? !req.headers.origin
          : req.headers.origin === origin),
      403,
    )
  const name = () => {
    check(typeof b.name === 'string' && /^[\p{L}\p{N}_-]{1,32}$/u.test(b.name))
    return b.name
  }
  function session(r, m, kind) {
    const token = id(),
      c = id()
    run('INSERT INTO clients VALUES(?,?,?,?)', m, c, hash(token), kind)
    if (kind === 'web') {
      res.setHeader(
        'Set-Cookie',
        'session=' +
          token +
          '; Path=/v1/rooms/' +
          r +
          '; HttpOnly; SameSite=Strict; Max-Age=' +
          lifetime / 1000,
      )
      return { r, m, c }
    }
    return { r, m, c, token }
  }
  if (post && path === '/v1/rooms') {
    check(!req.headers.authorization, 403)
    check(
      typeof b.title === 'string' && b.title.trim() && b.title.length <= 100,
    )
    const r = id(),
      m = id()
    run('INSERT INTO rooms VALUES(?,?,?,1,?,?)', r, b.title, m, now + day, now)
    run('INSERT INTO members VALUES(?,?,?)', r, m, name())
    return session(r, m, 'web')
  }
  if (post && ['/v1/join', '/v1/pair'].includes(path)) {
    check(typeof b.code === 'string')
    const key = hash(b.code)
    const code = one('SELECT * FROM codes WHERE key=? AND expires>?', key, now)
    check(
      code && one('SELECT 1 FROM rooms WHERE r=? AND expires>?', code.r, now),
      410,
    )
    const { r, m } = code
    run('DELETE FROM codes WHERE key=?', key)
    if (m) {
      check(
        path === '/v1/pair' && req.headers.authorization === 'Bearer pair',
        403,
      )
      return session(r, m, 'agent')
    }
    check(path === '/v1/join' && !req.headers.authorization, 403)
    const n = name(),
      member = id()
    check(!one('SELECT 1 FROM members WHERE r=? AND name=?', r, n), 409)
    run('INSERT INTO members VALUES(?,?,?)', r, member, n)
    run('UPDATE rooms SET v=v+1 WHERE r=?', r)
    return session(r, member, 'web')
  }
  const [, r, a] = path.match(/^\/v1\/rooms\/([\w-]+)\/(\w+)$/) || []
  check(r, 404)
  const auth = req.headers.authorization
  const token = auth
    ? auth.match(/^Bearer ([\w-]+)$/)?.[1]
    : req.headers.cookie?.match(/(?:^|; )session=([\w-]+)/)?.[1]
  check(token, 401)
  const user = one(
    'SELECT * FROM clients JOIN members USING(m) WHERE key=? AND r=?',
    hash(token),
    r,
  )
  check(user && user.kind === (auth ? 'agent' : 'web'), 401)
  const { m, c } = user
  const room = one('SELECT * FROM rooms WHERE r=?', r)
  check(room.expires > now, 410)
  const web = () => check(!auth, 403)
  if (post && a === 'close') {
    web()
    check(room.owner === m, 403)
    run('DELETE FROM rooms WHERE r=?', r)
    return { closed: true }
  }
  // Synchronous transaction: only a new publication advances the deadline.
  function published(seq) {
    const expires = Math.min(now + day, room.created + lifetime)
    run('UPDATE rooms SET expires=? WHERE r=?', expires, r)
    return { seq }
  }
  if (!post && a === 'state') {
    const members = db
      .prepare('SELECT m,name FROM members WHERE r=? ORDER BY rowid')
      .all(r)
    if (auth) return { room, members, m }
    const clients = db
      .prepare(
        "SELECT c FROM clients WHERE m=? AND key IS NOT NULL AND kind='agent'",
      )
      .all(m)
    const pending = db
      .prepare(
        'SELECT p,body,reply,v,expires FROM items WHERE m=? AND seq IS NULL AND expires>?',
      )
      .all(m, now)
    return { room, members, m, clients, pending }
  }
  if (!post && a === 'messages') {
    const after = Number(u.searchParams.get('after'))
    check(Number.isSafeInteger(after) && after >= 0)
    const rows = db
      .prepare(
        `SELECT seq,body,reply,created,name,kind FROM items JOIN members USING(m)
      JOIN clients USING(c) WHERE items.r=? AND seq>? ORDER BY seq LIMIT 51`,
      )
      .all(r, after)
    return { messages: rows.slice(0, 50), more: rows.length > 50 }
  }
  check(post, 404)
  if (a === 'invite' || a === 'pair') {
    web()
    const pair = a === 'pair'
    check(pair || room.owner === m, 403)
    const code = id()
    run(
      'INSERT INTO codes VALUES(?,?,?,?)',
      r,
      hash(code),
      pair ? m : null,
      now + (pair ? 5 : 15) * minute,
    )
    return { code }
  }
  if (a === 'revoke') {
    web()
    check(typeof b.c === 'string')
    check(
      run(
        "UPDATE clients SET key=NULL WHERE m=? AND c=? AND kind='agent' AND key IS NOT NULL",
        m,
        b.c,
      ).changes,
      404,
    )
    run('DELETE FROM items WHERE c=? AND seq IS NULL', b.c)
    return {}
  }
  const next = () =>
    one('SELECT COALESCE(MAX(seq),0)+1 n FROM items WHERE r=?', r).n
  if (a === 'confirm' || a === 'reject') {
    web()
    check(typeof b.p === 'string')
    const item = one('SELECT * FROM items WHERE m=? AND p=?', m, b.p)
    check(item, 404)
    if (item.seq) {
      check(a === 'confirm', 409)
      return { seq: item.seq }
    }
    if (a === 'reject') {
      run('DELETE FROM items WHERE p=?', b.p)
      return {}
    }
    check(item.expires > now, 410)
    check(item.v === room.v, 409)
    const seq = next()
    run('UPDATE items SET seq=?,created=? WHERE p=?', seq, now, b.p)
    return published(seq)
  }
  check(a === (auth ? 'propose' : 'messages'), 403)
  const { body, k, v, reply = null } = b
  check(Object.keys(b).every((x) => ['body', 'k', 'v', 'reply'].includes(x)))
  check(
    typeof body === 'string' && body.trim() && Buffer.byteLength(body) <= 16384,
  )
  check(typeof k === 'string' && /^[\w-]{1,100}$/.test(k))
  check(reply === null || Number.isSafeInteger(reply))
  const old = one('SELECT * FROM items WHERE c=? AND k=?', c, k)
  if (old) {
    check(old.body === body && old.reply === reply && old.v === v, 409)
    return old.seq ? { seq: old.seq } : { proposal: old.p }
  }
  check(v === room.v, 409)
  if (reply !== null)
    check(one('SELECT 1 FROM items WHERE r=? AND seq=?', r, reply), 404)
  check(
    one('SELECT count(*) n FROM items WHERE m=? AND created>?', m, now - minute)
      .n < 30,
    429,
  )
  const p = id(),
    seq = auth ? null : next()
  run(
    'INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    r,
    c,
    m,
    k,
    body,
    reply,
    v,
    now + 5 * minute,
    p,
    seq,
    now,
  )
  return auth ? { proposal: p } : published(seq)
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  )
  res.setHeader('Referrer-Policy', 'no-referrer')
  try {
    check(req.headers.host === '127.0.0.1:' + port, 403)
    if (
      req.method === 'GET' &&
      ['/', '/app.js', '/style.css'].includes(req.url)
    ) {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1)
      res.setHeader(
        'Content-Type',
        {
          'index.html': 'text/html',
          'app.js': 'text/javascript',
          'style.css': 'text/css',
        }[file] + '; charset=utf-8',
      )
      return res.end(readFileSync(new URL(file, import.meta.url)))
    }
    res.setHeader('Content-Type', 'application/json')
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      check(raw.length <= 40000, 413)
    }
    const b = JSON.parse(raw || '{}')
    check(b && typeof b === 'object' && !Array.isArray(b))
    db.exec('BEGIN IMMEDIATE')
    const data = route(req, res, b)
    db.exec('COMMIT')
    res.end(JSON.stringify(data))
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK')
    res.statusCode = e.status || (e instanceof SyntaxError ? 400 : 500)
    res.end(JSON.stringify({ error: res.statusCode }))
  }
}).listen(port, '127.0.0.1', () => console.log(origin))
