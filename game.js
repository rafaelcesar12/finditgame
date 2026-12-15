/* ============================================================
   FIND IT! — game.js  v7 (3D)
   Modos: Normal | Madness | Tempo  — mesma mecânica de sempre.
   • Mesa e cartas em 3D (Three.js)
   • A partida roda no navegador de quem cria a sala (WebRTC P2P),
     igual ao FUT4F. Supabase só apresenta os jogadores e serve de
     plano B se a conexão direta não for possível.
   • Desenvolvido por RafK
   ============================================================ */
import { HostLink, ClientLink } from './js/net.js';
import { createBus } from './js/bus.js';
import { SYMBOL_POOL, symbolURL } from './js/symbols.js';
import { sfx } from './js/sfx.js';

// ─── CONEXÃO ───────────────────────────────────────────────
// sb = "apresentador" (brokers públicos ou seu Supabase, ver config.js)
let sb = null;
let link = null;      // HostLink (host) | ClientLink (jogador)
let lobbySub = null;
let board = null;     // Board3D
let boardReady = null;


// ─── DOBBLE MATH (igual ao original) ────────────────────────
const ORDER = 7; // plano projetivo de ordem 7 → 57 cartas, 8 símbolos cada

function buildDobbleDeck() {
  const cards = [];
  cards.push(Array.from({ length: ORDER + 1 }, (_, i) => i));
  for (let i = 0; i < ORDER; i++) {
    const c = [0];
    for (let j = 0; j < ORDER; j++) c.push(ORDER + 1 + i * ORDER + j);
    cards.push(c);
  }
  for (let i = 0; i < ORDER; i++) {
    for (let j = 0; j < ORDER; j++) {
      const c = [i + 1];
      for (let k = 0; k < ORDER; k++) c.push(ORDER + 1 + k * ORDER + ((i * k + j) % ORDER));
      cards.push(c);
    }
  }
  return cards;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── CONSTANTES ─────────────────────────────────────────────
const MY_ID  = 'pid_' + Math.random().toString(36).slice(2, 10);
const COLORS = ['#e74c3c', '#e67e22', '#2ecc71', '#3498db', '#9b59b6', '#1abc9c'];
const MEDALS = ['🥇', '🥈', '🥉', '🏅', '🏅', '🏅'];
const MODE_LABELS = { normal: '🃏 Normal', madness: '🌀 Madness', tempo: '⏱️ Tempo' };
const TEMPO_SECONDS = 180;
const MAX_PLAYERS = 6;

// ─── ESTADO ─────────────────────────────────────────────────
const blankState = () => ({
  name: S ? S.name : '', roomCode: '', roomName: 'Sala sem nome',
  isHost: false, players: [], scores: {}, chatLog: [],
  phase: 'home', gameMode: 'normal',
  centerCard: [], myCard: [], playerCards: {}, pile: [], deckRemaining: 0,
  madnessCard: [], madnessTarget: null, madnessRemaining: [],
  timerEnd: null, round: 0, seenRound: -1,
  blocked: false, myColorIdx: 0,
});
let S = null;
S = blankState();
let timerInterval = null;
let unread = 0;

// ─── LOBBY (lista de salas abertas) ────────────────────────
const LOBBY_CH = 'findit3:lobby';
let knownRooms = {};

function joinLobbyChannel() {
  if (!sb) return;
  lobbySub = sb.channel(LOBBY_CH);
  lobbySub
    .on('broadcast', { event: 'room_announce' }, ({ payload }) => { knownRooms[payload.code] = { ...payload, ts: Date.now() }; renderLobbyList(); })
    .on('broadcast', { event: 'room_close' },    ({ payload }) => { delete knownRooms[payload.code]; renderLobbyList(); })
    .subscribe();
}

function announceRoom() {
  if (!lobbySub || !S.isHost || !S.roomCode) return;
  lobbySub.send({ type: 'broadcast', event: 'room_announce',
    payload: { code: S.roomCode, name: S.roomName, players: S.players.length, maxPlayers: MAX_PLAYERS, phase: S.phase, mode: S.gameMode } });
}

function closeRoomAnnouncement() {
  if (!lobbySub || !S.roomCode) return;
  lobbySub.send({ type: 'broadcast', event: 'room_close', payload: { code: S.roomCode } });
}

function renderLobbyList() {
  const el = $('lobbyList');
  if (!el) return;
  const now = Date.now();
  Object.keys(knownRooms).forEach((k) => { if (now - (knownRooms[k].ts || 0) > 30000) delete knownRooms[k]; });
  const open = Object.values(knownRooms).filter((r) => r.phase === 'waiting' && r.players < r.maxPlayers);
  if (!open.length) { el.innerHTML = '<div class="lobby-empty">Nenhuma sala aberta no momento</div>'; return; }
  el.innerHTML = '';
  const modeMap = { normal: '🃏', madness: '🌀', tempo: '⏱️' };
  open.forEach((r) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'lobby-row';
    row.innerHTML = `
      <span class="lobby-row-name">${esc(r.name)}</span>
      <span class="lobby-row-mode">${modeMap[r.mode] || '🃏'} ${esc(r.mode || 'normal')}</span>
      <span class="lobby-row-count">${r.players | 0}/${r.maxPlayers | 0} 👤</span>
      <span class="lobby-row-code">${esc(r.code)}</span>`;
    row.addEventListener('click', () => { const inp = $('joinCode'); inp.value = r.code; inp.focus(); });
    el.appendChild(row);
  });
}

// ─── REDE ───────────────────────────────────────────────────
// host → todos
function hostSend(msg) { if (S.isHost && link) link.broadcast(msg); }
// jogador → host
function toHost(msg) { if (!S.isHost && link) link.send(msg); }

function snapshot(patch) {
  return {
    players: S.players, scores: S.scores, phase: S.phase,
    roomName: S.roomName, gameMode: S.gameMode,
    centerCard: S.centerCard, playerCards: S.playerCards, deckRemaining: S.deckRemaining,
    madnessCard: S.madnessCard, madnessTarget: S.madnessTarget, madnessRemaining: S.madnessRemaining,
    timerLeft: S.timerEnd ? Math.max(0, S.timerEnd - Date.now()) : null,
    round: S.round,
    ...patch,
  };
}

function hostBroadcastState(patch = {}) {
  hostSend({ ev: 'state', p: snapshot(patch) });
  announceRoom();
}

function startHosting() {
  link = new HostLink(sb, S.roomCode, MY_ID, {
    onJoin: (id, info) => hostOnJoin(id, info),
    onMessage: (id, msg) => hostOnMessage(id, msg),
    onLeave: (id) => hostOnLeave(id),
  });
}

function hostOnJoin(id, info) {
  const name = String(info.name || 'Jogador').slice(0, 20);
  if (S.players.find((p) => p.id === id)) { link.sendTo(id, { ev: 'state', p: snapshot() }); return; }
  if (S.phase !== 'waiting') { link.kick(id, { ev: 'reject', reason: 'playing' }); return; }
  if (S.players.length >= MAX_PLAYERS) { link.kick(id, { ev: 'reject', reason: 'full' }); return; }
  const used = new Set(S.players.map((p) => p.colorIdx));
  let colorIdx = (info.colorIdx | 0) % COLORS.length;
  if (used.has(colorIdx)) colorIdx = [...Array(COLORS.length).keys()].find((i) => !used.has(i)) ?? colorIdx;
  S.players.push({ id, name, colorIdx });
  S.scores[id] = 0;
  hostBroadcastState();
  // histórico do chat para quem chegou
  link.sendTo(id, { ev: 'chatlog', log: S.chatLog.slice(-40) });
  broadcastSystemChat(`${name} entrou na sala!`);
  sfx.join();
  renderWaiting();
}

function hostOnMessage(id, msg) {
  const p = S.players.find((x) => x.id === id);
  if (!p) return;
  switch (msg.ev) {
    case 'claim': handleMatchClaim(id, msg); break;
    case 'madClaim': handleMadnessClaim(id, msg); break;
    case 'chat': {
      const text = String(msg.text || '').slice(0, 120).trim();
      if (!text) return;
      const m = { system: false, author: p.name, authorId: id, text };
      S.chatLog.push(m); appendChatBubble(m);
      hostSend({ ev: 'chat', m });
      break;
    }
    default: break;
  }
}

function hostOnLeave(id) {
  const p = S.players.find((x) => x.id === id);
  if (!p) return;
  S.players = S.players.filter((x) => x.id !== id);
  delete S.scores[id];
  delete S.playerCards[id];
  broadcastSystemChat(`${p.name} saiu da partida.`);
  showToast(`📡 ${p.name} saiu da partida`);
  hostBroadcastState();
  if (S.phase === 'waiting') renderWaiting();
  else if (S.phase === 'playing') {
    if (S.players.length < 2) { broadcastSystemChat('Ficou só você na sala — fim de jogo.'); triggerGameOver(); }
    else rerender();
  }
}

function joinRoom(code) {
  S.roomCode = code.toUpperCase(); S.phase = 'joining'; S.chatLog = []; S.isHost = false;
  $('displayCode').textContent = S.roomCode;
  showToast('Conectando à sala ' + S.roomCode + '…', 9000);
  $('btnJoin').disabled = true;
  link = new ClientLink(sb, S.roomCode, MY_ID, { name: S.name, colorIdx: S.myColorIdx }, {
    onOpen: () => { $('btnJoin').disabled = false; hideToast(); },
    onMessage: (msg) => clientOnMessage(msg),
    onHostLost: () => { link = null; stopTimer(); if (S.phase !== 'home') showModal('modalHostLost'); },
    onFail: () => {
      link = null; $('btnJoin').disabled = false;
      S.phase = 'home'; showScreen('screen-home');
      showToast('😕 Sala ' + code + ' não encontrada. Confira o código.', 4000);
    },
  });
}

function clientOnMessage(msg) {
  switch (msg.ev) {
    case 'state': onRoomState(msg.p); break;
    case 'chat': onChatMsg(msg.m); break;
    case 'chatlog': $('chatMessages').innerHTML = ''; (msg.log || []).forEach((m) => appendChatBubble(m, true)); break;
    case 'kicked': if (link) { link.close(true); link = null; } showModal('modalKicked'); break;
    case 'late': showToast('😅 Quase! Alguém foi mais rápido.', 1500); break;
    case 'reject':
      if (link) { link.close(true); link = null; }
      $('btnJoin').disabled = false;
      S.phase = 'home'; showScreen('screen-home');
      showToast(msg.reason === 'full' ? '🚫 Sala cheia (máx. 6).' : '⏳ Essa partida já começou. Espere acabar!', 4000);
      break;
    default: break;
  }
}

// ─── RECEBER ESTADO (jogador) ───────────────────────────────
function onRoomState(p) {
  const prevPhase = S.phase;
  if (p.players)  S.players  = p.players;
  if (p.scores)   S.scores   = p.scores;
  if (p.phase)    S.phase    = p.phase;
  if (p.roomName) S.roomName = p.roomName;
  if (p.gameMode) S.gameMode = p.gameMode;
  S.timerEnd = p.timerLeft != null ? Date.now() + p.timerLeft : null;
  if (p.round != null) S.round = p.round;

  if (p.centerCard !== undefined) S.centerCard = p.centerCard;
  if (p.deckRemaining != null) S.deckRemaining = p.deckRemaining;
  if (p.playerCards) S.myCard = p.playerCards[MY_ID] || S.myCard;

  if (p.madnessCard) S.madnessCard = p.madnessCard;
  if (p.madnessTarget !== undefined) S.madnessTarget = p.madnessTarget;
  if (p.madnessRemaining) S.madnessRemaining = p.madnessRemaining;

  if (!S.players.find((x) => x.id === MY_ID) && S.phase !== 'joining') {
    // não estou mais na lista (expulso / caiu)
  }

  let winnerId = null;
  if (p.lastMatch && p.round !== S.seenRound) {
    S.seenRound = p.round;
    winnerId = p.lastMatch.id;
    announceMatch(p.lastMatch);
  }

  if (S.phase === 'playing') {
    if (prevPhase !== 'playing') onGameStarted();
    showScreen('screen-game');
    rerender(winnerId);
  } else if (S.phase === 'waiting') {
    showScreen('screen-waiting'); renderWaiting();
  } else if (S.phase === 'gameover' && prevPhase !== 'gameover') {
    endGame();
  }
}

function announceMatch(lm) {
  if (lm.id === MY_ID) { showMatchBanner('⭐ Você acertou!', true); sfx.correct(); }
  else { showMatchBanner(`${esc(lm.name)} acertou!`, false); sfx.other(); }
}

function onGameStarted() {
  S.seenRound = S.round;
  stopTimer();
  sfx.start();
}

// ─── KICK ───────────────────────────────────────────────────
function executeKick(tid, tn) {
  link && link.kick(tid, { ev: 'kicked' });
  S.players = S.players.filter((p) => p.id !== tid); delete S.scores[tid];
  broadcastSystemChat(`${tn} foi expulso.`);
  hostBroadcastState();
  if (S.phase === 'waiting') renderWaiting(); else rerender();
}

function askKick(tid, tn) {
  confirmModal('👢', `Expulsar ${tn}?`, 'O jogador sai da sala na hora.', () => executeKick(tid, tn));
}

// ─── NOME DA SALA ───────────────────────────────────────────
function setRoomName(name) {
  S.roomName = name.trim().slice(0, 30) || 'Sala sem nome';
  $('roomNameDisplay').textContent = S.roomName;
  if (S.isHost) hostBroadcastState();
}

// ─── NORMAL / TEMPO ─────────────────────────────────────────
function initDeck() {
  const indices = buildDobbleDeck();
  const symMap  = shuffle(SYMBOL_POOL);
  return indices.map((card) => card.map((i) => symMap[i % symMap.length]));
}

function hostStartGame() {
  S.scores = Object.fromEntries(S.players.map((p) => [p.id, 0]));
  S.phase  = 'playing';
  S.round  = 0; S.seenRound = 0;
  stopTimer();
  if (S.gameMode === 'madness') hostStartMadness();
  else hostStartNormal();
  sfx.start();
}

function hostStartNormal() {
  const deck    = shuffle(initDeck());
  S.centerCard  = deck[0];
  S.playerCards = {};
  S.players.forEach((p, i) => { S.playerCards[p.id] = deck[1 + i]; });
  S.pile          = deck.slice(1 + S.players.length);
  S.deckRemaining = S.pile.length;
  S.myCard        = S.playerCards[MY_ID];
  S.timerEnd      = S.gameMode === 'tempo' ? Date.now() + TEMPO_SECONDS * 1000 : null;

  hostBroadcastState();
  broadcastSystemChat('🎮 O jogo começou! Boa sorte!');
  if (S.gameMode === 'tempo') broadcastSystemChat('⏱️ Modo Tempo — 3 minutos!');
  showScreen('screen-game');
  rerender();
  if (S.gameMode === 'tempo') startTimer();
}

function handleSymbolClick(symbol, mesh) {
  if (S.blocked || S.phase !== 'playing') return;
  sfx.unlock();
  if (!S.centerCard || !S.centerCard.includes(symbol)) {
    // errou: 1 segundo de castigo (igual ao original)
    S.blocked = true;
    board.wrong(mesh); sfx.wrong(); showWrong();
    setTimeout(() => { S.blocked = false; }, 1000);
    return;
  }
  // acertou: o host confirma quem foi o primeiro
  S.blocked = true;
  board.claim(mesh); sfx.tap();
  if (S.isHost) hostAwardMatch(MY_ID, symbol);
  else toHost({ ev: 'claim', symbol, round: S.round });
  setTimeout(() => { S.blocked = false; }, 1200);
}

function handleMatchClaim(playerId, { symbol, round }) {
  if (S.phase !== 'playing' || S.gameMode === 'madness') return;
  // pedido atrasado (outra pessoa já levou esta carta) ou inválido
  const card = S.playerCards[playerId] || [];
  if (round !== S.round || !S.centerCard || !S.centerCard.includes(symbol) || !card.includes(symbol)) {
    link && link.sendTo(playerId, { ev: 'late' });
    return;
  }
  hostAwardMatch(playerId, symbol);
}

function hostAwardMatch(playerId) {
  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  advanceDeck(playerId);
}

function advanceDeck(winnerId) {
  S.playerCards[winnerId] = S.centerCard;
  S.round++;
  const lastMatch = { id: winnerId, name: nameof(winnerId) };
  if (S.pile.length > 0) {
    S.centerCard    = S.pile.shift();
    S.deckRemaining = S.pile.length;
    S.myCard        = S.playerCards[MY_ID];
    S.seenRound     = S.round;
    hostBroadcastState({ lastMatch });
    announceMatch(lastMatch);
    rerender(winnerId);
  } else {
    // baralho acabou
    S.centerCard = null; S.myCard = S.playerCards[MY_ID];
    S.seenRound  = S.round;
    announceMatch(lastMatch);
    broadcastSystemChat('🏁 Baralho esgotado!');
    triggerGameOver();
  }
}

// ─── TIMER (modo Tempo) ─────────────────────────────────────
function startTimer() {
  clearInterval(timerInterval);
  const totalCirc = 2 * Math.PI * 18;
  let lastSec = -1;
  const tick = () => {
    if (!S.timerEnd) return;
    const remaining = Math.max(0, S.timerEnd - Date.now());
    const secs = Math.ceil(remaining / 1000);
    $('timerText').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    $('timerCircle').style.strokeDashoffset = (totalCirc * (1 - remaining / (TEMPO_SECONDS * 1000))).toFixed(2);
    $('timerWrap').classList.toggle('urgent', secs <= 30);
    if (secs !== lastSec && secs <= 10 && secs > 0) sfx.tick();
    lastSec = secs;
    if (remaining <= 0) {
      clearInterval(timerInterval); timerInterval = null;
      if (S.isHost && S.phase === 'playing') { broadcastSystemChat('⏱️ Tempo esgotado!'); triggerGameOver(); }
    }
  };
  tick();
  timerInterval = setInterval(tick, 250);
}
function stopTimer() { clearInterval(timerInterval); timerInterval = null; }

// ─── MADNESS ────────────────────────────────────────────────
function hostStartMadness() {
  const symMap = shuffle([...SYMBOL_POOL]);
  S.madnessCard      = symMap;
  S.madnessRemaining = [...symMap];
  S.madnessTarget    = S.madnessRemaining[Math.floor(Math.random() * S.madnessRemaining.length)];
  S.timerEnd         = null;
  hostBroadcastState();
  broadcastSystemChat('🌀 Modo MADNESS! Encontre o símbolo em destaque!');
  showScreen('screen-game');
  rerender();
}

function handleMadnessClick(symbol, mesh) {
  if (S.blocked || S.phase !== 'playing') return;
  sfx.unlock();
  if (symbol !== S.madnessTarget) {
    S.blocked = true;
    board.wrong(mesh); sfx.wrong(); showWrong();
    setTimeout(() => { S.blocked = false; }, 800);
    return;
  }
  S.blocked = true;
  board.claim(mesh); sfx.tap();
  if (S.isHost) hostAwardMadness(MY_ID, symbol);
  else toHost({ ev: 'madClaim', symbol });
  setTimeout(() => { S.blocked = false; }, 1000);
}

function handleMadnessClaim(playerId, { symbol }) {
  if (S.phase !== 'playing' || S.gameMode !== 'madness') return;
  if (symbol !== S.madnessTarget) { link && link.sendTo(playerId, { ev: 'late' }); return; }
  hostAwardMadness(playerId, symbol);
}

function hostAwardMadness(playerId, symbol) {
  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  S.madnessRemaining = S.madnessRemaining.filter((s) => s !== symbol);
  S.round++;
  const lastMatch = { id: playerId, name: nameof(playerId) };
  S.seenRound = S.round;
  announceMatch(lastMatch);
  broadcastSystemChat(`⭐ ${lastMatch.name} acertou ${symbol}!`);
  if (S.madnessRemaining.length > 0) {
    S.madnessTarget = S.madnessRemaining[Math.floor(Math.random() * S.madnessRemaining.length)];
    hostBroadcastState({ lastMatch });
    rerender();
  } else {
    broadcastSystemChat('🏁 Todos os símbolos foram encontrados!');
    triggerGameOver();
  }
}

// ─── FIM DE JOGO ────────────────────────────────────────────
function triggerGameOver() {
  S.phase = 'gameover';
  stopTimer();
  hostBroadcastState();
  endGame();
}

function endGame() {
  stopTimer();
  showScreen('screen-gameover');
  $('gameoverModeBadge').textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';
  renderGameOver();
}

// ─── RENDER: JOGO ───────────────────────────────────────────
function rerender(winnerId = null) {
  if (S.phase !== 'playing') return;
  $('gtbCode').textContent = S.roomCode;
  $('gtbRoomName').textContent = S.roomName;
  $('gtbMode').textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';
  const mad = S.gameMode === 'madness';
  $('madTarget').classList.toggle('hidden', !mad);
  $('gtbStatus').classList.toggle('hidden', mad);
  $('timerWrap').classList.toggle('hidden', S.gameMode !== 'tempo');
  if (S.gameMode === 'tempo' && S.timerEnd && !timerInterval) startTimer();

  if (mad) {
    if (S.madnessTarget) {
      const img = $('madTargetImg');
      const url = symbolURL(S.madnessTarget);
      if (img.getAttribute('src') !== url) {
        img.src = url; img.alt = S.madnessTarget;
        img.classList.remove('pop'); void img.offsetWidth; img.classList.add('pop');
      }
    }
    $('madCount').textContent = S.madnessRemaining ? S.madnessRemaining.length : 0;
    $('deckCount').textContent = S.madnessRemaining ? S.madnessRemaining.length : 0;
    $('deckLabel').textContent = 'símbolos restantes';
  } else {
    $('deckCount').textContent = S.gameMode === 'tempo' ? '∞' : (S.deckRemaining ?? '--');
    $('deckLabel').textContent = S.gameMode === 'tempo' ? 'modo tempo' : 'cartas no baralho';
  }
  renderScores();
  updateNetBadge();

  if (!board) { boardReady && boardReady.then(() => rerender()); return; }
  if (mad) {
    board.showMadness({ symbols: S.madnessCard || [], remaining: new Set(S.madnessRemaining || []) });
  } else {
    const others = S.players.filter((p) => p.id !== MY_ID);
    board.showNormal({
      center: S.centerCard || [], mine: S.myCard || [],
      opponents: others.map((p) => ({ id: p.id, nameHtml: esc(p.name), score: S.scores[p.id] || 0, color: COLORS[p.colorIdx % COLORS.length] })),
      deck: S.deckRemaining, myScore: S.scores[MY_ID] || 0, winnerId, tempo: S.gameMode === 'tempo',
    });
  }
}

function onBoardSymbol(sym, mesh) {
  if (S.gameMode === 'madness') handleMadnessClick(sym, mesh);
  else handleSymbolClick(sym, mesh);
}

function renderScores() {
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  const list = $('scoreList'), strip = $('scoreStrip');
  list.innerHTML = ''; strip.innerHTML = '';
  sorted.forEach((p, i) => {
    const col = COLORS[p.colorIdx % COLORS.length];
    const div = document.createElement('div');
    div.className = 'score-item' + (p.id === MY_ID ? ' is-me' : '');
    const showKick = S.isHost && p.id !== MY_ID;
    div.innerHTML = `
      <span class="s-rank">${rankEmoji(i)}</span>
      <div class="s-avatar" style="background:${col}22;color:${col};border-color:${col}">${esc(p.name[0].toUpperCase())}</div>
      <span class="s-name">${esc(p.name)}</span>
      ${showKick ? '<button class="s-kick-btn" title="Expulsar">👢</button>' : ''}
      <span class="s-pts">${S.scores[p.id] || 0}</span>`;
    if (showKick) div.querySelector('.s-kick-btn').addEventListener('click', () => askKick(p.id, p.name));
    list.appendChild(div);
    const chip = document.createElement('div');
    chip.className = 'chip' + (p.id === MY_ID ? ' is-me' : '');
    chip.innerHTML = `<span class="chip-dot" style="background:${col}"></span>${esc(p.name)}<strong>${S.scores[p.id] || 0}</strong>`;
    strip.appendChild(chip);
  });
}

function updateNetBadge() {
  const el = $('netBadge');
  if (!link) { el.textContent = ''; return; }
  if (S.isHost) {
    const st = link.stats();
    el.innerHTML = `🖥️ Você é o host · ${st.direct}/${st.peers} conexão direta`;
  } else {
    el.innerHTML = link.isDirect() ? '⚡ Conexão direta com o host' : '🛰️ Conexão via servidor';
  }
}

function renderWaiting() {
  $('displayCode').textContent = S.roomCode;
  $('roomNameDisplay').textContent = S.roomName;
  $('btnEditRoomName').classList.toggle('hidden', !S.isHost);
  $('btnStartGame').classList.toggle('hidden', !S.isHost);
  $('modeSelectorWrap').classList.toggle('hidden', !S.isHost);
  $('modeDisplayWrap').classList.toggle('hidden', S.isHost);
  $('modeDisplayVal').textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === S.gameMode));
  $('rcbHint').textContent = S.isHost ? 'A sala roda no seu navegador — não feche esta aba' : 'Aguardando o host iniciar';

  const container = $('waitingPlayers');
  container.innerHTML = '';
  S.players.forEach((p, i) => {
    const col = COLORS[p.colorIdx % COLORS.length];
    const div = document.createElement('div');
    div.className = 'player-item';
    div.style.animationDelay = (i * 0.05) + 's';
    const canKick = S.isHost && p.id !== MY_ID;
    div.innerHTML = `
      <div class="player-avatar" style="background:${col}22;color:${col};border-color:${col}">${esc(p.name[0].toUpperCase())}</div>
      <span class="player-name">${esc(p.name)}</span>
      ${i === 0 ? '<span class="host-badge">Host</span>' : ''}
      ${p.id === MY_ID ? '<span class="me-badge">Você</span>' : ''}
      ${canKick ? '<button class="kick-btn">👢 Expulsar</button>' : ''}`;
    if (canKick) div.querySelector('.kick-btn').addEventListener('click', () => askKick(p.id, p.name));
    container.appendChild(div);
  });
  for (let i = S.players.length; i < MAX_PLAYERS; i++) {
    const div = document.createElement('div');
    div.className = 'player-item empty';
    div.innerHTML = '<div class="player-avatar">?</div><span class="player-name">Vaga livre</span>';
    container.appendChild(div);
  }
  $('waitingStatus').textContent = S.players.length < 2 ? '⌛ Aguardando mais jogadores… (mín. 2)' : `✓ ${S.players.length} jogadores prontos!`;
  $('btnStartGame').disabled = S.players.length < 2;
}

function renderGameOver() {
  const podium = $('podium');
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  podium.innerHTML = '';
  sorted.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'podium-row' + (i === 0 ? ' first' : '');
    row.style.animationDelay = (i * 0.1 + 0.1) + 's';
    row.innerHTML = `<span class="p-medal">${MEDALS[i] || '🏅'}</span><span class="p-name">${esc(p.name)}${p.id === MY_ID ? ' <span class="p-you">(você)</span>' : ''}</span><span class="p-pts">${S.scores[p.id] || 0} pts</span>`;
    podium.appendChild(row);
  });
  const winner = sorted[0];
  $('gameoverSub').textContent = winner ? (winner.id === MY_ID ? '🏆 Você venceu!' : `🏆 ${winner.name} venceu!`) : 'Resultado final';
  if (winner && winner.id === MY_ID) sfx.win();
  spawnConfetti();
  $('btnPlayAgain').classList.toggle('hidden', !S.isHost);
  $('gameoverWait').classList.toggle('hidden', S.isHost);
}

// ─── CHAT ───────────────────────────────────────────────────
function appendChatBubble(msg, quiet) {
  const box = $('chatMessages');
  const div = document.createElement('div');
  if (msg.system) {
    div.className = 'chat-bubble system'; div.textContent = msg.text;
  } else {
    div.className = 'chat-bubble ' + (msg.authorId === MY_ID ? 'mine' : 'other');
    const pl = S.players.find((p) => p.id === msg.authorId);
    const col = COLORS[pl ? pl.colorIdx % COLORS.length : 0];
    div.innerHTML = `<div class="cb-author" style="color:${col}">${esc(msg.author)}</div><div class="cb-text">${esc(msg.text)}</div>`;
  }
  box.appendChild(div);
  while (box.children.length > 120) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
  if (!quiet && !msg.system && msg.authorId !== MY_ID && !document.body.classList.contains('chat-open')) {
    unread++; const b = $('chatBadge'); b.textContent = unread; b.classList.remove('hidden');
  }
}

function broadcastSystemChat(text) {
  const msg = { system: true, text };
  S.chatLog.push(msg);
  appendChatBubble(msg);
  hostSend({ ev: 'chat', m: msg });
}

function sendChat(text) {
  text = text.trim().slice(0, 120);
  if (!text) return;
  if (S.isHost) {
    const msg = { system: false, author: S.name, authorId: MY_ID, text };
    S.chatLog.push(msg); appendChatBubble(msg);
    hostSend({ ev: 'chat', m: msg });
  } else {
    const msg = { system: false, author: S.name, authorId: MY_ID, text };
    appendChatBubble(msg);
    toHost({ ev: 'chat', text });
  }
}

function onChatMsg(msg) {
  if (!msg || (msg.authorId === MY_ID && !msg.system)) return; // a minha já apareceu
  S.chatLog.push(msg);
  appendChatBubble(msg);
}

// ─── FEEDBACK VISUAL ────────────────────────────────────────
function showWrong() {
  const el = $('wrongFlash');
  el.classList.remove('hidden'); el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), 650);
}
function showMatchBanner(html, mine) {
  const el = $('matchBanner');
  el.innerHTML = html;
  el.className = 'match-banner' + (mine ? ' mine' : '');
  void el.offsetWidth; el.classList.add('go');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), 1300);
}
function showToast(msg, dur = 2500) {
  const el = $('overlayToast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), dur);
}
function hideToast() { $('overlayToast').classList.add('hidden'); }
function showModal(id) { $(id).classList.remove('hidden'); }
function hideModal(id) { $(id).classList.add('hidden'); }
function confirmModal(icon, title, body, onYes) {
  $('confirmIcon').textContent = icon; $('confirmTitle').textContent = title; $('confirmBody').textContent = body;
  $('btnConfirmYes').onclick = () => { hideModal('modalConfirm'); onYes(); };
  $('btnConfirmNo').onclick = () => hideModal('modalConfirm');
  showModal('modalConfirm');
}

function spawnConfetti() {
  const burst = $('confettiBurst');
  burst.innerHTML = '';
  const cols = ['#f5c842', '#a259ff', '#38ede4', '#ff6eb4', '#2ecc71', '#ff6b35'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('div'); p.className = 'confetti-piece';
    p.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};--dur:${2 + Math.random() * 2}s;--delay:${Math.random() * 0.8}s;transform:rotate(${Math.random() * 360}deg);border-radius:${Math.random() > 0.5 ? '50%' : '2px'};`;
    burst.appendChild(p);
  }
}

// ─── TELAS ──────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id));
  if (!board) return;
  if (id === 'screen-game') {
    board.attach($('boardStage'), $('boardLabels'));
  } else {
    if (board.mode !== 'showcase') board.showShowcase();
    board.attach($('bgStage'), $('bgLabels'));
  }
}

// ─── HELPERS ────────────────────────────────────────────────
function $(id) { return document.getElementById(id); }
function rankEmoji(i) { return ['👑', '✦', '•', '·', '·', '·'][i] || '·'; }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function nameof(id) { return S.players.find((p) => p.id === id)?.name || ''; }
function randCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => c[(Math.random() * c.length) | 0]).join('');
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function focusShake(id) {
  const el = $(id);
  el.focus(); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
}

function leaveRoom() {
  if (S.isHost) closeRoomAnnouncement();
  stopTimer();
  if (link) { link.close(); link = null; }
  const name = S.name;
  S = blankState(); S.name = name;
  unread = 0; $('chatBadge').classList.add('hidden');
  $('chatMessages').innerHTML = '';
  document.body.classList.remove('chat-open');
  $('btnJoin').disabled = false;
  showScreen('screen-home');
  renderLobbyList();
}

// ─── BOOT ───────────────────────────────────────────────────
function loadImage(src) {
  return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
}

async function boot() {
  const bar = $('loaderBar');
  const setProgress = (p, txt) => { bar.style.width = (p * 100).toFixed(0) + '%'; if (txt) $('splashSub').textContent = txt; };
  setProgress(0.15);

  // carrega o 3D em paralelo com o resto
  boardReady = (async () => {
    try {
      const [{ Board3D }, backImg] = await Promise.all([import('./js/scene3d.js'), loadImage('assets/card-back.webp')]);
      setProgress(0.55, 'Polindo a mesa 3D…');
      const b = new Board3D($('bgStage'), $('bgLabels'), { onSymbol: onBoardSymbol, onHover: () => sfx.hover() });
      await b.init(backImg);
      board = b;
      return b;
    } catch (err) {
      console.error('3D indisponível', err);
      showToast('⚠️ Seu navegador não conseguiu abrir o 3D (WebGL).', 6000);
      return null;
    }
  })();

  try { sb = await createBus(); joinLobbyChannel(); }
  catch (e) { console.error(e); showToast('⚠️ Não foi possível conectar ao servidor de salas.', 8000); }

  await Promise.race([boardReady, sleep(6000)]);
  setProgress(1, 'Pronto!');
  await sleep(250);

  $('splashScreen').classList.add('hidden');
  showScreen('screen-home');
  if (board) { board.showShowcase(); board.attach($('bgStage'), $('bgLabels')); }
  renderLobbyList();
  setInterval(renderLobbyList, 10000);

  const saved = localStorage.getItem('findit_name');
  if (saved) $('playerName').value = saved;
  const invite = new URLSearchParams(location.search).get('sala');
  if (invite && /^[A-Za-z0-9]{4}$/.test(invite)) {
    $('joinCode').value = invite.toUpperCase();
    showToast(`Convite para a sala ${invite.toUpperCase()} — digite seu apelido e clique em Entrar`, 5000);
  }
  $('btnSound').textContent = sfx.isMuted() ? '🔇' : '🔊';
  wireUI();
}

function wireUI() {
  // ── HOME ──
  $('btnCreate').addEventListener('click', () => {
    sfx.unlock();
    if (!sb) return showToast('⚠️ Sem conexão com o servidor de salas.');
    const name = $('playerName').value.trim();
    if (!name) return focusShake('playerName');
    localStorage.setItem('findit_name', name);
    S.name = name; S.isHost = true; S.myColorIdx = 0;
    S.players = [{ id: MY_ID, name, colorIdx: 0 }];
    S.scores = { [MY_ID]: 0 };
    S.phase = 'waiting'; S.chatLog = [];
    S.roomCode = randCode(); S.roomName = 'Sala sem nome'; S.gameMode = 'normal';
    startHosting();
    showScreen('screen-waiting');
    renderWaiting(); announceRoom();
    showToast('Sala criada! Código: ' + S.roomCode);
    sfx.join();
  });

  const doJoin = () => {
    sfx.unlock();
    if (!sb) return showToast('⚠️ Sem conexão com o servidor de salas.');
    const name = $('playerName').value.trim();
    const code = $('joinCode').value.trim().toUpperCase();
    if (!name) return focusShake('playerName');
    if (code.length !== 4) return focusShake('joinCode');
    if ($('btnJoin').disabled) return;
    localStorage.setItem('findit_name', name);
    S.name = name; S.myColorIdx = (Math.random() * COLORS.length) | 0;
    joinRoom(code);
  };
  $('btnJoin').addEventListener('click', doJoin);
  $('joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
  $('joinCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('playerName').addEventListener('keydown', (e) => { if (e.key === 'Enter') ($('joinCode').value.length === 4 ? doJoin() : $('btnCreate').click()); });

  $('btnRefreshLobby').addEventListener('click', () => {
    $('lobbyList').innerHTML = '<div class="lobby-empty">Atualizando…</div>';
    setTimeout(renderLobbyList, 300);
  });

  // ── MODOS ──
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!S.isHost) return;
      S.gameMode = btn.dataset.mode;
      sfx.tap();
      renderWaiting();
      hostBroadcastState();
    });
  });

  // ── SALA DE ESPERA ──
  $('btnCopyCode').addEventListener('click', () => {
    navigator.clipboard.writeText(S.roomCode).then(() => showToast('Código copiado!'));
  });
  $('btnCopyLink').addEventListener('click', () => {
    const url = location.origin + location.pathname + '?sala=' + S.roomCode;
    navigator.clipboard.writeText(url).then(() => showToast('Link de convite copiado!'));
  });
  $('btnEditRoomName').addEventListener('click', () => {
    $('roomNameInput').value = S.roomName === 'Sala sem nome' ? '' : S.roomName;
    $('roomNameEditRow').classList.remove('hidden');
    $('roomNameInput').focus();
  });
  $('btnSaveRoomName').addEventListener('click', () => {
    setRoomName($('roomNameInput').value);
    $('roomNameEditRow').classList.add('hidden');
  });
  $('roomNameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnSaveRoomName').click(); });
  $('btnStartGame').addEventListener('click', () => {
    if (S.players.length < 2) return showToast('Precisa de pelo menos 2 jogadores!');
    $('chatMessages').innerHTML = '';
    S.chatLog = [];
    hostStartGame();
  });
  $('btnLeaveWaiting').addEventListener('click', leaveRoom);

  // ── JOGO ──
  $('btnLeaveGame').addEventListener('click', () => confirmModal('🚪', 'Sair da partida?',
    S.isHost ? 'Você é o host: a sala será encerrada para todos.' : 'Você vai sair desta partida.', leaveRoom));
  $('btnSound').addEventListener('click', () => { const m = sfx.toggle(); $('btnSound').textContent = m ? '🔇' : '🔊'; sfx.unlock(); sfx.tap(); });
  $('btnChatToggle').addEventListener('click', () => {
    document.body.classList.toggle('chat-open');
    unread = 0; $('chatBadge').classList.add('hidden');
    if (document.body.classList.contains('chat-open')) setTimeout(() => $('chatInput').focus(), 50);
  });
  $('btnChatClose').addEventListener('click', () => document.body.classList.remove('chat-open'));

  const ci = $('chatInput');
  $('chatSend').addEventListener('click', () => { sendChat(ci.value); ci.value = ''; });
  ci.addEventListener('keydown', (e) => { if (e.key === 'Enter') { sendChat(ci.value); ci.value = ''; } });

  // ── FIM ──
  $('btnPlayAgain').addEventListener('click', () => {
    if (S.players.length < 2) return showToast('Precisa de pelo menos 2 jogadores na sala!');
    S.chatLog = [];
    $('chatMessages').innerHTML = '';
    hostStartGame();
  });
  $('btnBackMenu').addEventListener('click', leaveRoom);

  // ── MODAIS ──
  $('btnKickedOk').addEventListener('click', () => { hideModal('modalKicked'); leaveRoom(); });
  $('btnHostLostOk').addEventListener('click', () => { hideModal('modalHostLost'); leaveRoom(); });

  // ── sair de verdade (fechar aba) ──
  window.addEventListener('pagehide', () => {
    if (S.isHost) closeRoomAnnouncement();
    if (link) link.close();
  });

  setInterval(() => { if (S.isHost && S.phase === 'waiting') announceRoom(); }, 10000);
  setInterval(() => { if (S.phase === 'playing') updateNetBadge(); }, 3000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
