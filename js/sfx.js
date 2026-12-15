// ============================================================
// FIND IT! — sfx.js
// Efeitos sonoros sintetizados na hora (Web Audio): zero arquivos para
// baixar, zero direitos autorais. Botão 🔊/🔇 guarda a preferência.
// ============================================================
let ctx = null;
let master = null;
let muted = localStorage.getItem('findit_muted') === '1';

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, { t = 0, dur = 0.15, type = 'sine', vol = 0.3, slide = 0, attack = 0.005 } = {}) {
  const c = ac(); if (!c || muted) return;
  const t0 = c.currentTime + t;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export const sfx = {
  unlock() { ac(); },
  isMuted() { return muted; },
  toggle() { muted = !muted; localStorage.setItem('findit_muted', muted ? '1' : '0'); return muted; },
  tap()     { tone(660, { dur: 0.06, type: 'triangle', vol: 0.12 }); },
  hover()   { tone(1250, { dur: 0.03, type: 'sine', vol: 0.03 }); },
  correct() { [784, 988, 1319].forEach((f, i) => tone(f, { t: i * 0.07, dur: 0.22, type: 'triangle', vol: 0.22 })); tone(2637, { t: 0.2, dur: 0.35, vol: 0.06 }); },
  wrong()   { tone(196, { dur: 0.22, type: 'sawtooth', vol: 0.12, slide: -80 }); tone(185, { t: 0.02, dur: 0.22, type: 'square', vol: 0.05, slide: -70 }); },
  other()   { tone(523, { dur: 0.12, type: 'triangle', vol: 0.1 }); tone(392, { t: 0.08, dur: 0.16, type: 'triangle', vol: 0.08 }); },
  flip()    { tone(320, { dur: 0.08, type: 'sine', vol: 0.06, slide: 380 }); },
  join()    { tone(587, { dur: 0.1, type: 'sine', vol: 0.1 }); tone(880, { t: 0.09, dur: 0.14, type: 'sine', vol: 0.1 }); },
  tick()    { tone(1000, { dur: 0.04, type: 'square', vol: 0.04 }); },
  win()     { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, { t: i * 0.11, dur: 0.4, type: 'triangle', vol: 0.18 })); },
  start()   { [392, 523, 659, 784].forEach((f, i) => tone(f, { t: i * 0.09, dur: 0.25, type: 'triangle', vol: 0.16 })); },
};
