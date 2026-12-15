// ============================================================
// FIND IT! — bus.js
// "Apresentador" dos jogadores (sinalização WebRTC + lista de salas).
// Não guarda nada e não roda a partida — a partida roda no navegador do host.
//
// • Padrão: brokers MQTT públicos e gratuitos (EMQX + HiveMQ, os dois ao
//   mesmo tempo, para um cobrir o outro). Nenhuma conta necessária.
// • Opcional: seu próprio Supabase (Realtime Broadcast) — preencha
//   config.js com a URL e a chave anon do seu projeto.
//
// Os dois expõem a mesma API mínima no estilo do Supabase:
//   bus.channel(nome).on('broadcast', {event}, cb).subscribe(statusCb)
//   ch.send({ type:'broadcast', event, payload }) · ch.unsubscribe()
// ============================================================

const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const TOPIC_ROOT = 'finditgame-rafk/v3/';
const enc = new TextEncoder(), dec = new TextDecoder();

// ─── cliente MQTT 3.1.1 mínimo (QoS 0) sobre WebSocket ──────
function str(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
function packet(type, body) {
  const len = []; let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = type; out.set(len, 1); out.set(body, 1 + len.length);
  return out;
}

class Mqtt {
  constructor(url, onMsg, onState) {
    this.url = url; this.onMsg = onMsg; this.onState = onState;
    this.subs = new Set(); this.pid = 1; this.buf = new Uint8Array(0); this.up = false; this.retry = 0;
    this.connect();
  }
  connect() {
    let ws;
    try { ws = new WebSocket(this.url, ['mqtt']); } catch { return this.later(); }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      const id = 'fi_' + Math.random().toString(36).slice(2, 12);
      ws.send(packet(0x10, [...str('MQTT'), 4, 0x02, 0, 45, ...str(id)]));
    };
    ws.onmessage = (e) => this.feed(new Uint8Array(e.data));
    ws.onclose = () => { this.setUp(false); clearInterval(this.pingT); this.later(); };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  later() {
    if (this.dead) return;
    this.retry = Math.min(this.retry + 1, 6);
    setTimeout(() => this.connect(), 500 * 2 ** this.retry);
  }
  setUp(v) { if (this.up !== v) { this.up = v; this.onState(v); } }
  feed(chunk) {
    const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length);
    let i = 0;
    while (i < b.length) {
      let mul = 1, len = 0, j = i + 1, d;
      do { if (j >= b.length) { this.buf = b.slice(i); return; } d = b[j++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
      if (j + len > b.length) break;
      this.handle(b[i], b.subarray(j, j + len));
      i = j + len;
    }
    this.buf = b.slice(i);
  }
  handle(h, body) {
    const type = h >> 4;
    if (type === 2) { // CONNACK
      if (body[1] !== 0) return;
      this.retry = 0;
      for (const t of this.subs) this.sendSub(t);
      clearInterval(this.pingT);
      this.pingT = setInterval(() => this.raw(new Uint8Array([0xc0, 0])), 30000);
      this.setUp(true);
    } else if (type === 3) { // PUBLISH
      const tl = (body[0] << 8) | body[1];
      const topic = dec.decode(body.subarray(2, 2 + tl));
      let p = 2 + tl;
      if ((h >> 1) & 3) p += 2; // qos > 0 traz id
      this.onMsg(topic, dec.decode(body.subarray(p)));
    }
  }
  raw(bytes) { if (this.ws && this.ws.readyState === 1) { try { this.ws.send(bytes); } catch {} } }
  sendSub(topic) { const id = this.pid++ & 0xffff || 1; this.raw(packet(0x82, [id >> 8, id & 255, ...str(topic), 0])); }
  subscribe(topic) { this.subs.add(topic); if (this.up) this.sendSub(topic); }
  unsubscribe(topic) {
    this.subs.delete(topic);
    const id = this.pid++ & 0xffff || 1;
    if (this.up) this.raw(packet(0xa2, [id >> 8, id & 255, ...str(topic)]));
  }
  publish(topic, text) { if (this.up) this.raw(packet(0x30, [...str(topic), ...enc.encode(text)])); }
}

class MqttBus {
  constructor() {
    this.me = Math.random().toString(36).slice(2, 10);
    this.channels = new Map(); // topic → Set(channel)
    this.seen = new Map();     // id de mensagem → hora (tira duplicadas dos 2 brokers)
    this.readyCbs = [];
    this.clients = BROKERS.map((u) => new Mqtt(u, (t, m) => this.onMsg(t, m), (up) => {
      if (up) { const cbs = this.readyCbs; this.readyCbs = []; cbs.forEach((f) => f()); }
    }));
    this.kind = 'mqtt';
  }
  isUp() { return this.clients.some((c) => c.up); }
  whenUp(f) { if (this.isUp()) f(); else this.readyCbs.push(f); }
  onMsg(topic, text) {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || m.s === this.me || !m.i) return;
    if (this.seen.has(m.i)) return;
    this.seen.set(m.i, Date.now());
    if (this.seen.size > 600) { const cut = Date.now() - 60000; for (const [k, t] of this.seen) if (t < cut) this.seen.delete(k); }
    const set = this.channels.get(topic);
    if (set) for (const ch of set) ch.dispatch(m.e, m.p);
  }
  channel(name) { return new MqttChannel(this, TOPIC_ROOT + name.replace(/[#+]/g, '_')); }
}

class MqttChannel {
  constructor(bus, topic) { this.bus = bus; this.topic = topic; this.handlers = []; }
  on(_type, { event }, cb) { this.handlers.push([event, cb]); return this; }
  dispatch(event, payload) { for (const [e, cb] of this.handlers) if (e === event) { try { cb({ payload }); } catch (err) { console.error(err); } } }
  subscribe(cb) {
    const b = this.bus;
    if (!b.channels.has(this.topic)) b.channels.set(this.topic, new Set());
    b.channels.get(this.topic).add(this);
    b.clients.forEach((c) => c.subscribe(this.topic));
    // dá um tempinho para a inscrição chegar ao broker antes de avisar
    b.whenUp(() => setTimeout(() => cb && cb('SUBSCRIBED'), 350));
    return this;
  }
  send({ event, payload }) {
    const msg = JSON.stringify({ s: this.bus.me, i: this.bus.me + Math.random().toString(36).slice(2, 9), e: event, p: payload });
    this.bus.clients.forEach((c) => c.publish(this.topic, msg));
    return Promise.resolve('ok');
  }
  unsubscribe() {
    const set = this.bus.channels.get(this.topic);
    if (set) { set.delete(this); if (!set.size) { this.bus.channels.delete(this.topic); this.bus.clients.forEach((c) => c.unsubscribe(this.topic)); } }
  }
}

// ─── Supabase (opcional) ────────────────────────────────────
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}

export async function createBus() {
  const url = (window.FINDIT_CONFIG && window.FINDIT_CONFIG.supabaseUrl) || '';
  const key = (window.FINDIT_CONFIG && window.FINDIT_CONFIG.supabaseAnonKey) || '';
  if (url && key) {
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js');
      const sb = window.supabase.createClient(url, key);
      sb.kind = 'supabase';
      return sb;
    } catch (e) { console.warn('Supabase indisponível, usando brokers públicos', e); }
  }
  return new MqttBus();
}
