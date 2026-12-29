// NUSA rooms: a small meeting place for "Play together". Runs on Cloudflare Workers (free plan is enough).
// It only passes messages between up to 4 friends in one room. It keeps no names, no positions and no chat.
import { DurableObject } from 'cloudflare:workers';
const SEATS = 4, BIG = 400000, CODE = /^\/r\/([A-Z2-9]{5})$/, say = o => '0' + JSON.stringify(o), tidy = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const mine = (origin, env) => String(env.SITES || '').split(',').map(s => s.trim()).filter(Boolean).some(s => origin === s || s === 'http://localhost' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
export default {
  async fetch(req, env) {
    const u = new URL(req.url), H = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' }, m = u.pathname.match(CODE);
    if (u.pathname === '/') return new Response('NUSA rooms is running', { headers: H });
    if (!m) return new Response('Nothing here', { status: 404, headers: H });
    if (!mine(req.headers.get('Origin') || '', env)) return new Response('This room service belongs to another site', { status: 403, headers: H });
    if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Open this from the game', { status: 426, headers: H });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
};
export class Room extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.rate = new Map(); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  live() { return this.ctx.getWebSockets().filter(w => w.readyState === 1).map(w => [w, w.deserializeAttachment()]).filter(q => q[1]); }
  async fetch(req) {
    const q = new URL(req.url).searchParams, host = q.get('host') === '1', key = tidy(q.get('k'), 40), v = tidy(q.get('v'), 12), n = tidy(q.get('n'), 14) || 'Friend', [out, ws] = Object.values(new WebSocketPair());
    let r = await this.ctx.storage.get('r'); const L = this.live(), on = k => L.find(e => e[1].key === k), res = () => new Response(null, { status: 101, webSocket: out }), no = (code, why) => { ws.accept(); ws.close(code, why); return res(); };
    if (key.length < 8) return no(4400, 'key'); let id = 0;
    if (host) { if (r && r.host !== key && L.length) return no(4409, 'taken'); if (!r || r.host !== key) r = { host: key, v, seats: { [key]: 1 }, ban: [] }; r.v = v; id = 1; }
    else {
      if (!r || !on(r.host) && !r.seats[key]) return no(4404, 'no room'); if (r.ban.includes(key)) return no(4403, 'removed'); if (r.v !== v) return no(4426, r.v); id = r.seats[key] || 0;
      if (!id) { const used = Object.values(r.seats); for (let i = 2; i <= SEATS && !id; i++) if (!used.includes(i)) id = i; if (!id) for (const k in r.seats) if (r.seats[k] > 1 && !on(k)) { id = r.seats[k]; delete r.seats[k]; break; } if (!id) return no(4430, 'full'); r.seats[key] = id; }
    }
    for (const [w, a] of L) if (a.id === id) { w.serializeAttachment(null); try { w.close(4000, 'replaced'); } catch (e) { } }
    await this.ctx.storage.put('r', r); await this.ctx.storage.deleteAlarm(); this.ctx.acceptWebSocket(ws); ws.serializeAttachment({ id, n, key, host });
    const all = this.live(); ws.send(say({ t: 'hi', id, L: all.filter(e => e[0] !== ws).map(e => ({ id: e[1].id, n: e[1].n })).sort((a, b) => a.id - b.id) })); for (const [w] of all) if (w !== ws) this.put(w, say({ t: 'in', id, n })); return res();
  }
  put(w, m) { try { w.send(m); } catch (e) { } }
  // the first letter says who it is for: a everyone else, h the host, 1 to 4 one friend, x an order from the host
  async webSocketMessage(ws, m) {
    const a = ws.deserializeAttachment(); if (!a || typeof m !== 'string') return; if (m.length > BIG) return ws.close(4413, 'too big');
    const now = Date.now(), c = this.rate.get(a.id) || { t: now, n: 0, b: 0 }; if (now - c.t > 2000) { c.t = now; c.n = c.b = 0; } c.n++; c.b += m.length; this.rate.set(a.id, c); if (c.n > 160 || c.b > BIG * 3) return;
    const to = m[0]; if (to === 'x') { if (a.id === 1) await this.order(m.slice(1)); return; } const text = a.id + m.slice(1); for (const [w, b] of this.live()) if (w !== ws && (to === 'a' || to === 'h' && b.id === 1 || to === String(b.id))) this.put(w, text);
  }
  async order(s) { let o; try { o = JSON.parse(s); } catch (e) { return; } if (o.end) { for (const [w] of this.live()) w.close(4410, 'closed'); await this.ctx.storage.deleteAll(); return; } if (o.kick > 1) { const r = await this.ctx.storage.get('r'); for (const [w, b] of this.live()) if (b.id === o.kick) { if (r) { r.ban.push(b.key); delete r.seats[b.key]; await this.ctx.storage.put('r', r); } w.close(4403, 'removed'); } } }
  async gone(ws, code) { const a = ws.deserializeAttachment(); if (!a) return; ws.serializeAttachment(null); this.rate.delete(a.id); const L = this.live().filter(e => e[0] !== ws); for (const [w] of L) this.put(w, say({ t: 'out', id: a.id, n: a.n, code })); if (!L.length) await this.ctx.storage.setAlarm(Date.now() + 3600e3); }
  async webSocketClose(ws, code) { await this.gone(ws, code); try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch (e) { } }
  async webSocketError(ws) { await this.gone(ws, 1006); }
  async alarm() { if (!this.live().length) await this.ctx.storage.deleteAll(); }
}
