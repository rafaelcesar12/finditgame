// ============================================================
// FIND IT! — net.js
// Partidas hospedadas no navegador de quem cria a sala (igual ao FUT4F):
// o host guarda o estado do jogo e os jogadores se conectam DIRETO nele por
// WebRTC (DataChannel). O "apresentador" (bus.js: brokers públicos ou seu
// Supabase) só faz a sinalização e, se a conexão direta não for possível na
// rede de alguém, repassa as mensagens como plano B.
// ============================================================

const ICE = [{ urls: [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun.cloudflare.com:3478',
] }];

const PING_MS = 4000;     // host → jogadores
const TIMEOUT_MS = 25000; // sem sinal de vida por isso = saiu (aba em 2º plano não derruba)
const DC_GRACE_MS = 8000;  // canal direto fechou e ninguém falou mais nada = fechou a aba
const HELLO_RETRY_MS = 1500;
const JOIN_GIVEUP_MS = 9000;

const CH_PREFIX = 'findit3:room:';

function hasRTC() { return typeof RTCPeerConnection !== 'undefined'; }

// Liga um RTCPeerConnection às mensagens de sinalização
function wirePC(pc, sendSignal) {
  const pending = [];
  pc.onicecandidate = (e) => { if (e.candidate) sendSignal({ cand: e.candidate.toJSON() }); };
  return {
    async onSignal(data) {
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(data.sdp);
          while (pending.length) await pc.addIceCandidate(pending.shift()).catch(() => {});
          if (data.sdp.type === 'offer') {
            await pc.setLocalDescription(await pc.createAnswer());
            sendSignal({ sdp: pc.localDescription.toJSON() });
          }
        } else if (data.cand) {
          if (pc.remoteDescription) await pc.addIceCandidate(data.cand).catch(() => {});
          else pending.push(data.cand);
        }
      } catch (err) { console.warn('[net] sinalização', err); }
    },
  };
}

// ─── HOST ──────────────────────────────────────────────────
export class HostLink {
  /**
   * @param sb   cliente Supabase
   * @param code código da sala
   * @param myId id do host
   * @param h    { onJoin(id, info), onMessage(id, msg), onLeave(id, reason) }
   */
  constructor(sb, code, myId, h) {
    this.sb = sb; this.code = code; this.myId = myId; this.h = h;
    this.peers = new Map(); // id → { pc, dc, lastSeen, info }
    this.closed = false;
    this.ch = sb.channel(CH_PREFIX + code, { config: { broadcast: { self: false } } });
    this.ch
      .on('broadcast', { event: 'hello' }, ({ payload }) => this.onHello(payload))
      .on('broadcast', { event: 'sig' },   ({ payload }) => this.onSig(payload))
      .on('broadcast', { event: 'relay' }, ({ payload }) => this.onRelay(payload))
      .subscribe();
    this.pingT = setInterval(() => this.tick(), PING_MS);
  }

  onHello(p) {
    if (this.closed || !p || !p.from || p.to !== 'host') return;
    const old = this.peers.get(p.from);
    if (old) {
      // mesmo jogador mandou hello de novo: se já fala comigo, só reabre o WebRTC se caiu
      old.lastSeen = Date.now();
      if (old.dc && old.dc.readyState === 'open') return;
      if (old.helloAt && Date.now() - old.helloAt < 5000) return;
      try { old.pc && old.pc.close(); } catch {}
      this.startRTC(old, p.from);
      return;
    }
    const peer = { pc: null, dc: null, lastSeen: Date.now(), info: p.info || {} };
    this.peers.set(p.from, peer);
    this.startRTC(peer, p.from);
    this.h.onJoin(p.from, peer.info);
  }

  startRTC(peer, id) {
    peer.helloAt = Date.now();
    peer.dc = null;
    if (!hasRTC()) return;
    try {
      const pc = new RTCPeerConnection({ iceServers: ICE });
      peer.pc = pc;
      const sig = wirePC(pc, (data) => this.ch.send({ type: 'broadcast', event: 'sig', payload: { to: id, from: this.myId, data } }));
      peer.sig = sig;
      const dc = pc.createDataChannel('g', { ordered: true });
      dc.onopen = () => { peer.dc = dc; peer.hadDC = true; };
      dc.onclose = () => { if (peer.dc === dc) peer.dc = null; };
      dc.onmessage = (e) => { try { this.deliver(id, JSON.parse(e.data)); } catch {} };
      pc.createOffer()
        .then((o) => pc.setLocalDescription(o))
        .then(() => this.ch.send({ type: 'broadcast', event: 'sig', payload: { to: id, from: this.myId, data: { sdp: pc.localDescription.toJSON() } } }))
        .catch((err) => console.warn('[net] offer', err));
    } catch (err) { console.warn('[net] rtc', err); }
  }

  onSig(p) {
    if (!p || p.to !== this.myId) return;
    const peer = this.peers.get(p.from);
    if (peer && peer.sig) peer.sig.onSignal(p.data);
  }

  onRelay(p) {
    if (!p || p.to !== this.myId) return;
    if (!this.peers.has(p.from)) return;
    this.deliver(p.from, p.d);
  }

  deliver(id, msg) {
    const peer = this.peers.get(id);
    if (!peer || !msg) return;
    peer.lastSeen = Date.now();
    if (msg.ev === '_pong') return;
    if (msg.ev === '_bye') { this.drop(id, 'left'); return; }
    this.h.onMessage(id, msg);
  }

  sendTo(id, msg) {
    const peer = this.peers.get(id);
    if (!peer) return;
    if (peer.dc && peer.dc.readyState === 'open') {
      try { peer.dc.send(JSON.stringify(msg)); return; } catch {}
    }
    this.ch.send({ type: 'broadcast', event: 'relay', payload: { to: id, from: this.myId, d: msg } });
  }

  broadcast(msg, exceptId) {
    for (const id of this.peers.keys()) if (id !== exceptId) this.sendTo(id, msg);
  }

  tick() {
    const now = Date.now();
    for (const [id, peer] of this.peers) {
      const quiet = now - peer.lastSeen;
      if (quiet > TIMEOUT_MS || (peer.hadDC && !peer.dc && quiet > DC_GRACE_MS)) this.drop(id, 'timeout');
      else this.sendTo(id, { ev: '_ping' });
    }
  }

  drop(id, reason) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    try { peer.pc && peer.pc.close(); } catch {}
    this.h.onLeave(id, reason);
  }

  // expulsa: avisa e corta
  kick(id, msg) {
    this.sendTo(id, msg);
    setTimeout(() => {
      const peer = this.peers.get(id);
      this.peers.delete(id);
      try { peer && peer.pc && peer.pc.close(); } catch {}
    }, 300);
  }

  stats() {
    let direct = 0;
    for (const p of this.peers.values()) if (p.dc && p.dc.readyState === 'open') direct++;
    return { peers: this.peers.size, direct };
  }

  close() {
    if (this.closed) return;
    this.broadcast({ ev: '_hostgone' });
    this.closed = true;
    clearInterval(this.pingT);
    setTimeout(() => {
      for (const p of this.peers.values()) { try { p.pc && p.pc.close(); } catch {} }
      this.peers.clear();
      try { this.ch.unsubscribe(); } catch {}
    }, 250);
  }
}

// ─── JOGADOR ───────────────────────────────────────────────
export class ClientLink {
  /**
   * @param h { onOpen(), onMessage(msg), onHostLost(reason), onFail(reason) }
   */
  constructor(sb, code, myId, info, h) {
    this.sb = sb; this.code = code; this.myId = myId; this.info = info; this.h = h;
    this.hostId = null; this.pc = null; this.dc = null; this.sig = null;
    this.lastSeen = 0; this.opened = false; this.closed = false;
    this.ch = sb.channel(CH_PREFIX + code, { config: { broadcast: { self: false } } });
    this.ch
      .on('broadcast', { event: 'sig' },   ({ payload }) => this.onSig(payload))
      .on('broadcast', { event: 'relay' }, ({ payload }) => this.onRelay(payload))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED' && !this.helloT) {
          const hello = () => this.ch.send({ type: 'broadcast', event: 'hello', payload: { to: 'host', from: myId, info } });
          hello();
          this.helloT = setInterval(() => { if (!this.opened) hello(); }, HELLO_RETRY_MS);
        }
      });
    this.startedAt = Date.now();
    this.watchT = setInterval(() => this.watch(), 1000);
  }

  watch() {
    if (this.closed) return;
    const now = Date.now();
    if (!this.opened) {
      if (now - this.startedAt > JOIN_GIVEUP_MS) { this.close(true); this.h.onFail('notfound'); }
      return;
    }
    const quiet = now - this.lastSeen;
    if (quiet > TIMEOUT_MS || (this.hadDC && !this.dc && quiet > DC_GRACE_MS)) { this.close(true); this.h.onHostLost('timeout'); }
  }

  markAlive(from) {
    if (!this.hostId) this.hostId = from;
    this.lastSeen = Date.now();
    if (!this.opened) {
      this.opened = true;
      clearInterval(this.helloT);
      this.h.onOpen();
    }
  }

  onSig(p) {
    if (!p || p.to !== this.myId || this.closed) return;
    if (this.hostId && p.from !== this.hostId) return;
    this.hostId = p.from;
    if (p.data && p.data.sdp && p.data.sdp.type === 'offer') {
      // nova oferta (primeira ou reconexão)
      try { this.pc && this.pc.close(); } catch {}
      if (!hasRTC()) return;
      this.pc = new RTCPeerConnection({ iceServers: ICE });
      this.sig = wirePC(this.pc, (data) => this.ch.send({ type: 'broadcast', event: 'sig', payload: { to: this.hostId, from: this.myId, data } }));
      this.pc.ondatachannel = (e) => {
        const dc = e.channel;
        dc.onopen = () => { this.dc = dc; this.hadDC = true; this.markAlive(this.hostId); };
        dc.onclose = () => { if (this.dc === dc) this.dc = null; };
        dc.onmessage = (ev) => { try { this.deliver(JSON.parse(ev.data)); } catch {} };
      };
    }
    if (this.sig) this.sig.onSignal(p.data);
  }

  onRelay(p) {
    if (!p || p.to !== this.myId || this.closed) return;
    if (this.hostId && p.from !== this.hostId) return;
    this.deliver(p.d, p.from);
  }

  deliver(msg, from) {
    if (!msg) return;
    this.markAlive(from || this.hostId);
    if (msg.ev === '_ping') { this.send({ ev: '_pong' }); return; }
    if (msg.ev === '_hostgone') { this.close(true); this.h.onHostLost('left'); return; }
    this.h.onMessage(msg);
  }

  send(msg) {
    if (this.closed) return;
    if (this.dc && this.dc.readyState === 'open') {
      try { this.dc.send(JSON.stringify(msg)); return; } catch {}
    }
    if (!this.hostId) return;
    this.ch.send({ type: 'broadcast', event: 'relay', payload: { to: this.hostId, from: this.myId, d: msg } });
  }

  isDirect() { return !!(this.dc && this.dc.readyState === 'open'); }

  close(silent) {
    if (this.closed) return;
    if (!silent) this.send({ ev: '_bye' });
    this.closed = true;
    clearInterval(this.helloT); clearInterval(this.watchT);
    setTimeout(() => {
      try { this.pc && this.pc.close(); } catch {}
      try { this.ch.unsubscribe(); } catch {}
    }, 200);
  }
}
