import { filter, open, seal, history } from './protocol.mjs'

// A relay ACK confirms acceptance only. Replay must finish before writes.
export class Room {
  agents = new Map()
  activeAgents() {
    const active = []
    for (const [key, a] of this.agents) {
      if (Date.now() - a.at > 60000) this.agents.delete(key)
      else if (a.active)
        active.push(
          a.body + ' · AI with ' + a.name + ' (' + a.author.slice(0, 8) + ')',
        )
    }
    return active
  }
  records = new Map()
  delayed = new Map()
  synced = false
  pending = new Map()
  queue = Promise.resolve()
  ready = false
  disposed = false
  constructor(d, sk, onchange) {
    this.d = d
    this.sk = sk
    this.onchange = onchange
  }
  view() {
    if (this.disposed) throw Error('Room ended')
    return history(this.d, this.records)
  }
  async receive(event) {
    if (this.disposed || this.records.has(event?.id)) return
    const now = Date.now()
    // Allow small clock skew but never count a message before its signed time.
    const item = await open(this.d, event, now + 30000)
    if (item && !this.disposed && item.at > Date.now()) {
      if (!this.delayed.has(item.id) && this.delayed.size < 128) {
        const timer = setTimeout(
          () => {
            this.delayed.delete(item.id)
            this.queue = this.queue
              .then(() => this.receive(event))
              .catch(() => this.ws.close())
          },
          item.at - Date.now() + 1,
        )
        this.delayed.set(item.id, timer)
      }
      return
    }
    if (this.disposed || !item) return
    if (item.type === 'presence') {
      if (item.at > (this.agents.get(item.author)?.at ?? 0))
        this.agents.set(item.author, item)
      return
    }
    if (this.records.size >= 5000) throw Error('Local event limit reached')
    this.records.set(item.id, item)
    if (this.ready) this.onchange(this.view())
  }
  connect(create) {
    const ws = (this.ws = new WebSocket(this.d.relay))
    return new Promise((resolve, reject) => {
      const fail = (err) => {
        if (this.disposed) return
        this.ready = false
        clearTimeout(timer)
        reject(err)
        for (const entry of this.pending.values()) entry.reject(err)
        this.pending.clear()
        ws.close()
        if (this.ws === ws) this.onchange(null, err)
      }
      const timer = setTimeout(() => fail(Error('Relay timeout')), 12000)
      ws.onclose = () =>
        fail(Error('Relay disconnected. Reconnect before publishing.'))
      ws.onopen = async () => {
        try {
          if (create) {
            const event = await seal(this.d, this.sk, create)
            this.d.root = event.id
            await this.send(event)
          }
          ws.send(JSON.stringify(['REQ', 'room', filter(this.d)]))
        } catch (e) {
          fail(e)
        }
      }
      ws.onmessage = ({ data }) => {
        if (typeof data !== 'string' || data.length > 60000) return
        let frame
        try {
          frame = JSON.parse(data)
        } catch {
          return
        }
        if (!Array.isArray(frame)) return
        const [op, key, value] = frame
        if (op === 'OK') {
          const entry = this.pending.get(key)
          if (entry)
            value === true
              ? entry.resolve()
              : entry.reject(Error('Relay refused event'))
          return
        }
        if (key !== 'room') return
        this.queue = this.queue
          .then(async () => {
            if (this.disposed || ws !== this.ws || ws.readyState !== 1) return
            if (op === 'CLOSED') throw Error('Relay refused subscription')
            if (op === 'EVENT') await this.receive(value)
            if (op === 'EOSE' && !this.ready) {
              const view = this.view()
              clearTimeout(timer)
              this.synced = true
              this.ready = true
              this.onchange(view)
              resolve()
            }
          })
          .catch(fail)
      }
    })
  }
  async send(event) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error('Delivery unknown. Check history before retrying.')),
        8000,
      )
      this.pending.set(event.id, { resolve, reject })
      this.ws.send(JSON.stringify(['EVENT', event]))
      this.pending.get(event.id).timer = timer
    }).finally(() => {
      clearTimeout(this.pending.get(event.id)?.timer)
      this.pending.delete(event.id)
    })
    await this.receive(event)
  }
  async publish(record) {
    if (!this.ready || this.view().ended) throw Error('Room unavailable')
    const event = await seal(this.d, this.sk, { ...record, at: Date.now() })
    if (!this.ready || this.view().ended) throw Error('Room unavailable')
    await this.send(event)
  }
  dispose() {
    this.disposed = true
    this.ready = false
    for (const p of this.pending.values()) p.reject(Error('Room ended'))
    this.ws?.close()
    for (const timer of this.delayed.values()) clearTimeout(timer)
    this.delayed.clear()
    this.agents.clear()
    this.records.clear()
    this.d = this.sk = null
  }
}
