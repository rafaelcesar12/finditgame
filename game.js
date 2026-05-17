/* ============================================================
   FIND IT! — game.js  v4
   Modes: Normal | Madness | Tempo
   • Spiral symbol layout (restored)
   • Square player card + square face-down cards
   • Timer (Tempo mode, 3 min)
   • Madness: shared big card, target symbol, symbols vanish
   • Developed by RafK
   ============================================================ */

// ─── CONFIG ────────────────────────────────────────────────
const SUPABASE_URL  = window.SUPABASE_URL  || 'https://zqqcaqwopkiyekmezglw.supabase.co';
const SUPABASE_ANON = window.SUPABASE_ANON || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpxcWNhcXdvcGtpeWVrbWV6Z2x3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg4ODQ1MzMsImV4cCI6MjA5NDQ2MDUzM30.rAe4lPkYAIqf7IAYH3ohsPWCAS78CtwsfNiUcZq7Dus';

const LOGO_URL  = 'https://raw.githubusercontent.com/rafaelcesar12/meus-logos/main/logo.png';
const CARTA_URL = 'https://raw.githubusercontent.com/rafaelcesar12/meus-logos/main/carta.png';

// ─── SUPABASE ───────────────────────────────────────────────
let sb       = null;
let channel  = null;
let lobbySub = null;

function initSupabase() {
  try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON); return true; }
  catch (e) { console.error('Supabase:', e); return false; }
}

// ─── DOBBLE MATH ────────────────────────────────────────────
const ORDER = 7; // projective plane order → 57 cards, 8 symbols each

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
      for (let k = 0; k < ORDER; k++)
        c.push(ORDER + 1 + k * ORDER + ((i * k + j) % ORDER));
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

// ─── SYMBOLS (57 unique) ────────────────────────────────────
const SYMBOL_POOL = [
  '🌸','🌺','🌻','🌹','🌷','🌼','🌿','🍀',
  '🦋','🐝','🦚','🦜','🦢','🦩','🕊️','🦄',
  '💎','💍','🔮','🪄','🌙','☀️','🌈','⭐',
  '🍓','🍇','🍑','🍒','🫐','🍋','🥝','🍊',
  '🎨','🎭','🎪','🎠','🎡','🎢','🎈','🎀',
  '🏵️','🎗️','🎆','🎇','✨','💫','⚡','🌟',
  '🐬','🦊','🐼','🦁','🐠','🌊','🔥','❄️',
  '🍄',
];

// ─── CONSTANTS ──────────────────────────────────────────────
const MY_ID  = 'pid_' + Math.random().toString(36).slice(2, 10);
const COLORS  = ['#e74c3c','#e67e22','#2ecc71','#3498db','#9b59b6','#1abc9c'];
const MEDALS  = ['🥇','🥈','🥉','🏅','🏅','🏅'];
const MODE_LABELS = { normal: '🃏 Normal', madness: '🌀 Madness', tempo: '⏱️ Tempo' };
const TEMPO_SECONDS = 180; // 3 minutes

// ─── STATE ──────────────────────────────────────────────────
let S = {
  name: '', roomCode: '', roomName: 'Sala sem nome',
  isHost: false, players: [], scores: {}, chatLog: [],
  phase: 'home', gameMode: 'normal',
  // Normal / Tempo
  centerCard: [], myCard: [], playerCards: {}, pile: [], deckRemaining: 0,
  // Madness
  madnessCard: [], madnessTarget: null, madnessRemaining: [],
  // Timer
  timerEnd: null,
  blocked: false, myColorIdx: 0,
};

// Timer state
let timerInterval = null;

// ─── LOBBY ───────────────────────────────────────────────────
const LOBBY_CH = 'findit:lobby';
let knownRooms = {};

function joinLobbyChannel() {
  if (!sb) return;
  lobbySub = sb.channel(LOBBY_CH);
  lobbySub
    .on('broadcast', { event: 'room_announce' }, ({ payload }) => {
      knownRooms[payload.code] = { ...payload, ts: Date.now() };
      renderLobbyList();
    })
    .on('broadcast', { event: 'room_close' }, ({ payload }) => {
      delete knownRooms[payload.code];
      renderLobbyList();
    })
    .on('broadcast', { event: 'join_request' }, ({ payload }) => {
      if (payload.roomCode !== S.roomCode || !S.isHost) return;
      showJoinRequestModal(payload);
    })
    .on('broadcast', { event: 'join_response' }, ({ payload }) => {
      if (payload.requesterId !== MY_ID) return;
      hideModal('modalJoinWait');
      if (payload.approved) doJoinRoom(payload.roomCode);
      else showModal('modalJoinDenied');
    })
    .subscribe();
}

function announceRoom() {
  if (!lobbySub || !S.isHost) return;
  lobbySub.send({
    type: 'broadcast', event: 'room_announce',
    payload: { code: S.roomCode, name: S.roomName, players: S.players.length, maxPlayers: 6, phase: S.phase, mode: S.gameMode }
  });
}

function closeRoomAnnouncement() {
  if (!lobbySub) return;
  lobbySub.send({ type: 'broadcast', event: 'room_close', payload: { code: S.roomCode } });
}

function renderLobbyList() {
  const el = document.getElementById('lobbyList');
  if (!el) return;
  const now = Date.now();
  Object.keys(knownRooms).forEach(k => { if (now - (knownRooms[k].ts || 0) > 30000) delete knownRooms[k]; });
  const open = Object.values(knownRooms).filter(r => r.phase === 'waiting' && r.players < r.maxPlayers);
  if (!open.length) { el.innerHTML = '<div class="lobby-empty">Nenhuma sala aberta no momento</div>'; return; }
  el.innerHTML = '';
  open.forEach(r => {
    const modeMap = { normal: '🃏', madness: '🌀', tempo: '⏱️' };
    const row = document.createElement('div');
    row.className = 'lobby-row';
    row.innerHTML = `
      <span class="lobby-row-name">${esc(r.name)}</span>
      <span class="lobby-row-mode">${modeMap[r.mode]||'🃏'} ${r.mode||'normal'}</span>
      <span class="lobby-row-code">${r.code}</span>
      <span class="lobby-row-count">${r.players}/${r.maxPlayers}</span>
      <button class="lobby-row-btn" data-code="${r.code}">Pedir entrada</button>
    `;
    row.querySelector('.lobby-row-btn').addEventListener('click', () => requestJoin(r.code));
    el.appendChild(row);
  });
}

// ─── JOIN REQUEST FLOW ───────────────────────────────────────
function requestJoin(code) {
  const name = document.getElementById('playerName')?.value.trim();
  if (!name) return focusShake('playerName');
  localStorage.setItem('findit_name', name);
  S.name = name;
  S.myColorIdx = (Math.random() * COLORS.length) | 0;
  lobbySub.send({
    type: 'broadcast', event: 'join_request',
    payload: { roomCode: code, requesterId: MY_ID, requesterName: name, colorIdx: S.myColorIdx }
  });
  showModal('modalJoinWait');
}

function showJoinRequestModal(payload) {
  document.getElementById('joinRequesterName').textContent = payload.requesterName;
  document.getElementById('btnJoinApprove').onclick = () => {
    hideModal('modalJoinRequest');
    lobbySub.send({ type: 'broadcast', event: 'join_response', payload: { requesterId: payload.requesterId, roomCode: S.roomCode, approved: true } });
    if (!S.players.find(x => x.id === payload.requesterId)) {
      S.players.push({ id: payload.requesterId, name: payload.requesterName, colorIdx: payload.colorIdx });
      S.scores[payload.requesterId] = 0;
      hostBroadcastState({ phase: 'waiting' });
      broadcastSystemChat(`${payload.requesterName} entrou na sala!`);
      renderWaiting();
      announceRoom();
    }
  };
  document.getElementById('btnJoinDeny').onclick = () => {
    hideModal('modalJoinRequest');
    lobbySub.send({ type: 'broadcast', event: 'join_response', payload: { requesterId: payload.requesterId, roomCode: S.roomCode, approved: false } });
  };
  showModal('modalJoinRequest');
}

// ─── ROOM CHANNEL ────────────────────────────────────────────
function joinChannel(code) {
  if (channel) channel.unsubscribe();
  channel = sb.channel('room:' + code);
  channel
    .on('broadcast', { event: 'state'      }, ({ payload }) => onRoomState(payload))
    .on('broadcast', { event: 'chat'       }, ({ payload }) => onChatMsg(payload))
    .on('broadcast', { event: 'kick_vote'  }, ({ payload }) => onKickVote(payload))
    .on('broadcast', { event: 'kicked'     }, ({ payload }) => onKicked(payload))
    .on('broadcast', { event: 'disconnect' }, ({ payload }) => onPlayerDisconnect(payload))
    .subscribe();
}

function bcast(event, payload) {
  if (!channel) return;
  channel.send({ type: 'broadcast', event, payload });
}

function hostBroadcastState(patch = {}) {
  bcast('state', {
    players: S.players, scores: S.scores, phase: S.phase,
    roomName: S.roomName, gameMode: S.gameMode,
    centerCard: S.centerCard, playerCards: S.playerCards, deckRemaining: S.deckRemaining,
    madnessCard: S.madnessCard, madnessTarget: S.madnessTarget, madnessRemaining: S.madnessRemaining,
    timerEnd: S.timerEnd,
    ...patch,
  });
  announceRoom();
}

// ─── RECEIVE STATE ───────────────────────────────────────────
function onRoomState(payload) {
  if (payload.join && S.isHost)       { handleJoinRequest(payload.join); return; }
  if (payload.claimMatch && S.isHost) { handleMatchClaim(payload); return; }
  if (payload.madnessClaim && S.isHost) { handleMadnessClaim(payload); return; }

  if (payload.players)    S.players    = payload.players;
  if (payload.scores)     S.scores     = payload.scores;
  if (payload.phase)      S.phase      = payload.phase;
  if (payload.roomName)   S.roomName   = payload.roomName;
  if (payload.gameMode)   S.gameMode   = payload.gameMode;
  if (payload.timerEnd != null) S.timerEnd = payload.timerEnd;

  // Normal / Tempo
  if (payload.centerCard)    S.centerCard    = payload.centerCard;
  if (payload.deckRemaining != null) S.deckRemaining = payload.deckRemaining;
  if (payload.playerCards)   S.myCard = payload.playerCards[MY_ID] || S.myCard;

  // Madness
  if (payload.madnessCard)      S.madnessCard      = payload.madnessCard;
  if (payload.madnessTarget != undefined) S.madnessTarget = payload.madnessTarget;
  if (payload.madnessRemaining) S.madnessRemaining = payload.madnessRemaining;

  if (payload.lastMatch && payload.lastMatch.id !== MY_ID)
    showMatchFlash(payload.lastMatch.name + ' acertou!');

  // Navigate to correct screen
  if (payload.phase === 'playing') {
    if (S.gameMode === 'madness') { showScreen('screen-madness'); renderMadness(); }
    else { showScreen('screen-game'); renderGame(); }
  } else if (payload.phase === 'waiting') {
    showScreen('screen-waiting'); renderWaiting();
  } else if (payload.phase === 'gameover') {
    endGame();
  }

  renderScores();
  if (S.gameMode !== 'madness') updateDeckCount();
}

function handleJoinRequest(p) {
  if (S.players.find(x => x.id === p.id) || S.players.length >= 6) return;
  S.players.push(p); S.scores[p.id] = 0;
  hostBroadcastState({ phase: 'waiting' });
  broadcastSystemChat(`${p.name} entrou na sala!`);
  renderWaiting();
}

async function doJoinRoom(code) {
  S.roomCode = code.toUpperCase(); S.phase = 'waiting'; S.chatLog = [];
  joinChannel(S.roomCode);
  await sleep(400);
  bcast('state', { join: { id: MY_ID, name: S.name, colorIdx: S.myColorIdx } });
  showScreen('screen-waiting');
  document.getElementById('displayCode').textContent = S.roomCode;
  showToast('Entrando na sala ' + S.roomCode + '…');
}

// ─── DISCONNECT ──────────────────────────────────────────────
function setupBeforeUnload() {
  window.addEventListener('beforeunload', () => {
    if (S.roomCode && channel) bcast('disconnect', { playerId: MY_ID, playerName: S.name });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && S.roomCode && channel)
      bcast('disconnect', { playerId: MY_ID, playerName: S.name });
  });
}

function onPlayerDisconnect(payload) {
  if (payload.playerId === MY_ID) return;
  S.players = S.players.filter(p => p.id !== payload.playerId);
  delete S.scores[payload.playerId];
  document.getElementById('disconnectTitle').textContent = 'Jogador saiu';
  document.getElementById('disconnectBody').textContent = `${payload.playerName} saiu da partida.`;
  showModal('modalDisconnected');
  if (S.phase === 'waiting') { renderWaiting(); if (S.isHost) hostBroadcastState({ phase: 'waiting' }); }
  else { renderScores(); renderOpponents(); if (S.isHost) hostBroadcastState({ phase: 'playing' }); }
}

// ─── KICK ────────────────────────────────────────────────────
function onKickVote(payload) {
  if (!S.isHost) return;
  document.getElementById('kickRequesterName').textContent = payload.requesterName;
  document.getElementById('kickTargetName').textContent    = payload.targetName;
  document.getElementById('btnKickApprove').onclick = () => { hideModal('modalKick'); executeKick(payload.targetId, payload.targetName); };
  document.getElementById('btnKickDeny').onclick    = () => { hideModal('modalKick'); broadcastSystemChat(`Host recusou expulsar ${payload.targetName}.`); };
  showModal('modalKick');
}
function executeKick(tid, tn) {
  bcast('kicked', { targetId: tid });
  S.players = S.players.filter(p => p.id !== tid); delete S.scores[tid];
  broadcastSystemChat(`${tn} foi expulso.`);
  hostBroadcastState({ phase: S.phase });
  if (S.phase === 'waiting') renderWaiting(); else renderScores();
}
function onKicked(payload) {
  if (payload.targetId !== MY_ID) return;
  if (channel) { channel.unsubscribe(); channel = null; }
  showModal('modalKicked');
}

// ─── ROOM NAME ───────────────────────────────────────────────
function setRoomName(name) {
  S.roomName = name.trim() || 'Sala sem nome';
  document.getElementById('roomNameDisplay').textContent = S.roomName;
  if (S.isHost) hostBroadcastState({ phase: 'waiting' });
}

// ─── SYMBOL LAYOUT — SPIRAL ──────────────────────────────────
// Generates positions in a true spiral (Archimedean) so symbols spread
// naturally from center outward, never clustering at edges.
function spiralPositions(n, isSquare) {
  if (n === 0) return [];
  if (n === 1) return [{ cx: 50, cy: 50, r: 17 }];

  const positions = [];
  // Center symbol (largest)
  positions.push({ cx: 50, cy: 50, r: 16 });

  const remaining = n - 1;
  if (remaining === 0) return positions;

  // Spiral parameters — safe zone is ~38% radius from center
  // For square cards: use rectangular safe zone approach
  const maxR = isSquare ? 34 : 32;   // max distance from center (%)
  const minR = isSquare ? 16 : 15;   // inner ring distance

  if (remaining <= 7) {
    // Single ring
    const ringR = (minR + maxR) / 2;
    const symR = Math.max(10, 15 - remaining);
    for (let i = 0; i < remaining; i++) {
      const angle = (i / remaining) * Math.PI * 2 - Math.PI / 2;
      positions.push({
        cx: 50 + ringR * Math.cos(angle),
        cy: 50 + ringR * Math.sin(angle),
        r: symR,
      });
    }
  } else {
    // Two rings: inner (3-4) + outer (rest)
    const innerCount = Math.ceil(remaining / 2);
    const outerCount = remaining - innerCount;
    const innerR = minR + 4;
    const outerR = maxR - 2;
    const innerSz = Math.max(10, 14 - Math.floor(innerCount / 2));
    const outerSz = Math.max(9, 12 - Math.floor(outerCount / 3));

    for (let i = 0; i < innerCount; i++) {
      const angle = (i / innerCount) * Math.PI * 2 - Math.PI / 2;
      positions.push({ cx: 50 + innerR * Math.cos(angle), cy: 50 + innerR * Math.sin(angle), r: innerSz });
    }
    for (let i = 0; i < outerCount; i++) {
      const angle = (i / outerCount) * Math.PI * 2 - Math.PI / 4;
      positions.push({ cx: 50 + outerR * Math.cos(angle), cy: 50 + outerR * Math.sin(angle), r: outerSz });
    }
  }

  return positions;
}

// Positions for the madness big card (many symbols, spiral outward)
function madnessPositions(n) {
  const positions = [];
  // Concentric rings from center outward
  const rings = [
    { count: 1,  r: 0,  sz: 11 },
    { count: 6,  r: 14, sz: 10 },
    { count: 12, r: 26, sz: 9  },
    { count: 18, r: 37, sz: 8  },
    { count: 20, r: 46, sz: 7  },
  ];
  let placed = 0;
  for (const ring of rings) {
    if (placed >= n) break;
    const count = Math.min(ring.count, n - placed);
    for (let i = 0; i < count; i++) {
      const angle = ring.r === 0 ? 0 : (i / count) * Math.PI * 2 - Math.PI / 2;
      const jitter = ring.r > 0 ? (Math.random() - 0.5) * 2 : 0;
      positions.push({
        cx: 50 + ring.r * Math.cos(angle) + jitter,
        cy: 50 + ring.r * Math.sin(angle) + jitter,
        r: ring.sz,
      });
      placed++;
    }
  }
  return positions;
}

// ─── CARD RENDERING ──────────────────────────────────────────
function renderCardEl(containerId, symbols, clickable, onClickFn, isSquare = false) {
  const el = document.getElementById(containerId);
  if (!el || !symbols || !symbols.length) return;
  el.innerHTML = '';
  const pos = spiralPositions(symbols.length, isSquare);
  const elW  = el.offsetWidth || (isSquare ? 220 : 190);
  const elH  = el.offsetHeight || elW;
  const safeMargin = isSquare ? 6 : 4; // % margin from edge

  symbols.forEach((sym, i) => {
    const p   = pos[i] || pos[0];
    // Clamp so no symbol bleeds past card edge
    const cx  = Math.max(p.r + safeMargin, Math.min(100 - p.r - safeMargin, p.cx));
    const cy  = Math.max(p.r + safeMargin, Math.min(100 - p.r - safeMargin, p.cy));
    const pxSz = p.r * 1.6 * elW / 100;

    const d = document.createElement('div');
    d.className = 'card-symbol';
    d.dataset.sym = sym;
    d.style.cssText = `left:${cx - p.r}%;top:${cy - p.r}%;width:${p.r*2}%;height:${p.r*2}%;font-size:${pxSz}px;line-height:1;`;
    d.textContent = sym;
    if (clickable && onClickFn) d.addEventListener('click', () => onClickFn(sym, d));
    el.appendChild(d);
  });

  // Recalc font sizes after layout settles
  requestAnimationFrame(() => {
    const w = el.offsetWidth;
    if (!w) return;
    el.querySelectorAll('.card-symbol').forEach((d, i) => {
      const p = pos[i] || pos[0];
      d.style.fontSize = (p.r * 1.6 * w / 100) + 'px';
    });
  });
}

// ─── NORMAL / TEMPO GAME ────────────────────────────────────
function initDeck() {
  const indices = buildDobbleDeck();
  const symMap  = shuffle(SYMBOL_POOL);
  return indices.map(card => card.map(i => symMap[i % symMap.length]));
}

function hostStartGame() {
  S.scores = Object.fromEntries(S.players.map(p => [p.id, 0]));
  S.phase  = 'playing';

  if (S.gameMode === 'madness') {
    hostStartMadness();
  } else {
    hostStartNormal();
  }
}

function hostStartNormal() {
  const deck    = shuffle(initDeck());
  S.centerCard  = deck[0];
  S.playerCards = {};
  S.players.forEach((p, i) => { S.playerCards[p.id] = deck[1 + i]; });
  S.pile          = deck.slice(1 + S.players.length);
  S.deckRemaining = S.pile.length;
  S.myCard        = S.playerCards[MY_ID];

  if (S.gameMode === 'tempo') {
    S.timerEnd = Date.now() + TEMPO_SECONDS * 1000;
  } else {
    S.timerEnd = null;
  }

  hostBroadcastState({ phase: 'playing' });
  broadcastSystemChat('🎮 O jogo começou! Boa sorte!');
  if (S.gameMode === 'tempo') broadcastSystemChat('⏱️ Modo Tempo — 3 minutos!');
  showScreen('screen-game');
  renderGame();
  if (S.gameMode === 'tempo') startTimer();
}

function handleSymbolClick(symbol) {
  if (S.blocked || S.phase !== 'playing') return;
  if (!S.centerCard.includes(symbol)) {
    // Wrong
    S.blocked = true;
    const card = document.getElementById('playerCard');
    if (card) card.classList.add('wrong', 'blocked');
    showOverlayX();
    setTimeout(() => {
      hideOverlayX();
      if (card) card.classList.remove('wrong', 'blocked');
      S.blocked = false;
    }, 1000);
    return;
  }
  // Correct
  S.blocked = true;
  S.scores[MY_ID] = (S.scores[MY_ID] || 0) + 1;
  if (S.isHost) { advanceDeck(MY_ID); renderGame(); }
  else bcast('state', { claimMatch: { playerId: MY_ID, playerName: S.name, symbol } });
  showMatchFlash('Você acertou!');
  setTimeout(() => { S.blocked = false; renderGame(); }, 1200);
}

function handleMatchClaim(payload) {
  const { playerId, playerName, symbol } = payload.claimMatch;
  if (!S.centerCard.includes(symbol)) return;
  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  advanceDeck(playerId);
  renderGame();
}

function advanceDeck(winnerId) {
  S.playerCards[winnerId] = S.centerCard;
  if (S.pile.length > 0 && S.gameMode !== 'tempo') {
    S.centerCard    = S.pile.shift();
    S.deckRemaining = S.pile.length;
    S.myCard        = S.playerCards[MY_ID];
    hostBroadcastState({ phase: 'playing', lastMatch: { id: winnerId, name: nameof(winnerId) } });
  } else if (S.gameMode === 'tempo' && S.pile.length > 0) {
    // Tempo: keep going, just rotate center
    S.centerCard    = S.pile.shift();
    S.deckRemaining = S.pile.length;
    S.myCard        = S.playerCards[MY_ID];
    hostBroadcastState({ phase: 'playing', lastMatch: { id: winnerId, name: nameof(winnerId) } });
  } else {
    // Normal mode ran out
    S.centerCard = null; S.myCard = S.playerCards[MY_ID];
    broadcastSystemChat('🏁 Baralho esgotado!');
    triggerGameOver();
  }
}

// ─── TIMER (Tempo mode) ──────────────────────────────────────
function startTimer() {
  clearInterval(timerInterval);
  const totalCirc = 2 * Math.PI * 18; // svg circle circumference
  timerInterval = setInterval(() => {
    const remaining = Math.max(0, S.timerEnd - Date.now());
    const secs      = Math.ceil(remaining / 1000);
    const mins      = Math.floor(secs / 60);
    const s         = secs % 60;

    const txtEl  = document.getElementById('timerText');
    const circEl = document.getElementById('timerCircle');
    const wrapEl = document.getElementById('timerWrap');
    if (txtEl)  txtEl.textContent  = `${mins}:${String(s).padStart(2,'0')}`;
    if (circEl) circEl.style.strokeDashoffset = (totalCirc * (1 - remaining / (TEMPO_SECONDS * 1000))).toFixed(2);
    if (wrapEl) { secs <= 30 ? wrapEl.classList.add('urgent') : wrapEl.classList.remove('urgent'); }

    if (remaining <= 0) {
      clearInterval(timerInterval);
      if (S.isHost) { broadcastSystemChat('⏱️ Tempo esgotado!'); triggerGameOver(); }
    }
  }, 500);
}

function stopTimer() { clearInterval(timerInterval); }

// ─── MADNESS MODE ────────────────────────────────────────────
function hostStartMadness() {
  // Madness: one shared card with all symbols, show one target at a time
  const symMap        = shuffle([...SYMBOL_POOL]);
  S.madnessCard       = symMap;              // all 57 shuffled symbols
  S.madnessRemaining  = [...symMap];         // symbols still to find
  // Pick first target randomly
  const firstIdx = Math.floor(Math.random() * S.madnessRemaining.length);
  S.madnessTarget = S.madnessRemaining[firstIdx];
  S.timerEnd          = null;

  hostBroadcastState({ phase: 'playing' });
  broadcastSystemChat('🌀 Modo MADNESS! Encontre o símbolo em destaque!');
  showScreen('screen-madness');
  renderMadness();
}

function handleMadnessClick(symbol, el) {
  if (S.blocked || S.phase !== 'playing') return;
  if (symbol !== S.madnessTarget) {
    // Wrong symbol
    S.blocked = true;
    el.style.animation = 'shake .3s ease';
    showOverlayX();
    setTimeout(() => {
      hideOverlayX();
      el.style.animation = '';
      S.blocked = false;
    }, 800);
    return;
  }
  // Correct!
  S.blocked = true;
  S.scores[MY_ID] = (S.scores[MY_ID] || 0) + 1;
  if (S.isHost) {
    advanceMadness(MY_ID, symbol);
    renderMadness();
  } else {
    bcast('state', { madnessClaim: { playerId: MY_ID, playerName: S.name, symbol } });
  }
  showMatchFlash('Você acertou!');
  setTimeout(() => { S.blocked = false; renderMadness(); }, 1000);
}

function handleMadnessClaim(payload) {
  const { playerId, playerName, symbol } = payload.madnessClaim;
  if (symbol !== S.madnessTarget) return; // validate
  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  advanceMadness(playerId, symbol);
  broadcastSystemChat(`⭐ ${playerName} acertou ${symbol}!`);
  renderMadness();
}

function advanceMadness(winnerId, foundSymbol) {
  // Remove found symbol from remaining
  S.madnessRemaining = S.madnessRemaining.filter(s => s !== foundSymbol);

  if (S.madnessRemaining.length > 0) {
    // Pick RANDOM next target from remaining symbols
    const randIdx = Math.floor(Math.random() * S.madnessRemaining.length);
    S.madnessTarget = S.madnessRemaining[randIdx];
    hostBroadcastState({ phase: 'playing', lastMatch: { id: winnerId, name: nameof(winnerId) } });
  } else {
    // All symbols found!
    broadcastSystemChat('🏁 Todos os símbolos foram encontrados!');
    triggerGameOver();
  }
}

function renderMadness() {
  const el = document.getElementById('madnessCode');
  if (el) el.textContent = S.roomCode;
  const rn = document.getElementById('madnessRoomName');
  if (rn) rn.textContent = S.roomName;

  // Target display — animate on change
  const tgt = document.getElementById('targetSymbol');
  if (tgt && S.madnessTarget) {
    if (tgt.textContent !== S.madnessTarget) {
      tgt.style.animation = 'none';
      requestAnimationFrame(() => { tgt.style.animation = ''; });
    }
    tgt.textContent = S.madnessTarget;
  }

  // Symbol count
  const sc = document.getElementById('madnessSymCount');
  if (sc) sc.textContent = S.madnessRemaining.length;

  // Render big GRID card — each symbol in its own cell, big and clickable
  const cardEl = document.getElementById('madnessCard');
  if (!cardEl || !S.madnessCard.length) return;

  cardEl.innerHTML = '';
  // Use CSS grid directly on the element
  const n = S.madnessCard.length;
  // ~8 columns looks great for 57 symbols (7 rows of ~8)
  const cols = 8;
  cardEl.style.cssText = `
    display: grid;
    grid-template-columns: repeat(${cols}, 1fr);
    gap: 6px;
    padding: 16px;
    background: linear-gradient(145deg, #ffffff, #f0e8ff);
    border-radius: 20px;
    border: 4px solid rgba(162,89,255,.5);
    box-shadow: 0 0 60px rgba(162,89,255,.3);
    width: 100%;
    max-width: 700px;
    overflow-y: auto;
    position: static;
    height: auto;
    cursor: default;
  `;

  S.madnessCard.forEach((sym) => {
    const isRemoved = !S.madnessRemaining.includes(sym);
    // No highlight — player must find the symbol by themselves!

    const cell = document.createElement('div');
    cell.className = 'madness-cell' + (isRemoved ? ' removed' : '');
    cell.dataset.sym = sym;
    cell.textContent = sym;
    cell.title = isTarget ? 'Este é o símbolo!' : sym;

    if (!isRemoved) {
      cell.style.cursor = 'pointer';
      cell.addEventListener('click', () => handleMadnessClick(sym, cell));
    }
    cardEl.appendChild(cell);
  });

  renderScores('madnessScoreList');
  scrollChatBottom('madnessChatMessages');
}

// ─── GAME OVER ───────────────────────────────────────────────
function triggerGameOver() {
  S.phase = 'gameover';
  stopTimer();
  hostBroadcastState({ phase: 'gameover' });
  endGame();
}

function endGame() {
  stopTimer();
  showScreen('screen-gameover');
  const badge = document.getElementById('gameoverModeBadge');
  if (badge) badge.textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';
  renderGameOver();
}

// ─── RENDER: NORMAL / TEMPO ──────────────────────────────────
function renderGame() {
  const gc = document.getElementById('gtbCode');
  if (gc) gc.textContent = S.roomCode;
  const rn = document.getElementById('gtbRoomName');
  if (rn) rn.textContent = S.roomName;
  const gm = document.getElementById('gtbMode');
  if (gm) gm.textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';

  // Timer visibility
  const tw = document.getElementById('timerWrap');
  if (tw) { S.gameMode === 'tempo' ? tw.classList.remove('hidden') : tw.classList.add('hidden'); }
  if (S.gameMode === 'tempo' && S.timerEnd && !timerInterval) startTimer();

  renderOpponents();
  renderCardEl('centerCard', S.centerCard, false, null, false);
  renderCardEl('playerCard', S.myCard, true, handleSymbolClick, true); // square player card
  renderScores('scoreList');
  updateDeckCount();
  scrollChatBottom('chatMessages');
}

function renderOpponents() {
  const row = document.getElementById('opponentsRow');
  if (!row) return;
  const others = S.players.filter(p => p.id !== MY_ID);
  row.innerHTML = '';
  others.forEach(p => {
    const div = document.createElement('div');
    div.className = 'facedown-card';
    // Use carta.png for the face-down card image
    div.innerHTML = `
      <div class="facedown-disc">
        <img src="${CARTA_URL}" alt="" onerror="this.src='${LOGO_URL}'" />
      </div>
      <div class="facedown-name">${esc(p.name)}</div>
    `;
    row.appendChild(div);
  });
}

function renderScores(listId = 'scoreList') {
  const list = document.getElementById(listId);
  if (!list) return;
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  list.innerHTML = '';
  sorted.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'score-item' + (p.id === MY_ID ? ' is-me' : '');
    const showKick = S.isHost && p.id !== MY_ID;
    div.innerHTML = `
      <span class="s-rank">${rankEmoji(i)}</span>
      <div class="s-avatar" style="background:${COLORS[p.colorIdx%COLORS.length]}22;color:${COLORS[p.colorIdx%COLORS.length]}">${p.name[0].toUpperCase()}</div>
      <span class="s-name">${esc(p.name)}</span>
      ${showKick ? `<button class="s-kick-btn" data-id="${p.id}" data-name="${esc(p.name)}">👢</button>` : ''}
      <span class="s-pts">${S.scores[p.id] || 0}</span>
    `;
    if (showKick) {
      div.querySelector('.s-kick-btn').addEventListener('click', e => {
        const tid = e.target.dataset.id, tn = e.target.dataset.name;
        if (confirm(`Expulsar ${tn}?`)) executeKick(tid, tn);
      });
    }
    list.appendChild(div);
  });
}

function renderWaiting() {
  document.getElementById('displayCode').textContent = S.roomCode;
  document.getElementById('roomNameDisplay').textContent = S.roomName;

  const editBtn  = document.getElementById('btnEditRoomName');
  const startBtn = document.getElementById('btnStartGame');
  const modeWrap = document.getElementById('modeSelectorWrap');
  const modeDisp = document.getElementById('modeDisplayWrap');
  const modeVal  = document.getElementById('modeDisplayVal');

  if (editBtn)  S.isHost ? editBtn.classList.remove('hidden')  : editBtn.classList.add('hidden');
  if (startBtn) S.isHost ? startBtn.classList.remove('hidden') : startBtn.classList.add('hidden');
  if (modeWrap) S.isHost ? modeWrap.classList.remove('hidden') : modeWrap.classList.add('hidden');
  if (modeDisp) S.isHost ? modeDisp.classList.add('hidden')    : modeDisp.classList.remove('hidden');
  if (modeVal)  modeVal.textContent = MODE_LABELS[S.gameMode] || '🃏 Normal';

  const container = document.getElementById('waitingPlayers');
  if (!container) return;
  container.innerHTML = '';
  S.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-item';
    const canKick = S.isHost && p.id !== MY_ID;
    div.innerHTML = `
      <div class="player-avatar" style="background:${COLORS[p.colorIdx%COLORS.length]}22;color:${COLORS[p.colorIdx%COLORS.length]}">${p.name[0].toUpperCase()}</div>
      <span class="player-name">${esc(p.name)}</span>
      ${i === 0 ? '<span class="host-badge">Host</span>' : ''}
      ${p.id === MY_ID ? '<span class="me-badge">Você</span>' : ''}
      ${canKick ? `<button class="kick-btn" data-id="${p.id}" data-name="${esc(p.name)}">👢 Expulsar</button>` : ''}
    `;
    if (canKick) {
      div.querySelector('.kick-btn').addEventListener('click', e => {
        const tid = e.target.dataset.id, tn = e.target.dataset.name;
        if (confirm(`Expulsar ${tn}?`)) executeKick(tid, tn);
      });
    }
    container.appendChild(div);
  });

  const st = document.getElementById('waitingStatus');
  if (st) st.textContent = S.players.length < 2 ? '⌛ Aguardando mais jogadores… (mín. 2)' : `✓ ${S.players.length} jogador(es) prontos!`;
  if (startBtn) startBtn.disabled = S.players.length < 2;
}

function renderGameOver() {
  const podium = document.getElementById('podium');
  if (!podium) return;
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  podium.innerHTML = '';
  sorted.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'podium-row';
    row.style.animationDelay = (i * .1 + .1) + 's';
    row.innerHTML = `<span class="p-medal">${MEDALS[i]||'🏅'}</span><span class="p-name">${esc(p.name)}${p.id===MY_ID?' <span style="font-size:.7rem;color:var(--purple2)">(você)</span>':''}</span><span class="p-pts">${S.scores[p.id]||0} pts</span>`;
    podium.appendChild(row);
  });
  spawnConfetti();
  if (S.isHost) document.getElementById('btnPlayAgain')?.classList.remove('hidden');
}

function updateDeckCount() {
  const el = document.getElementById('deckCount');
  if (el) el.textContent = S.gameMode === 'tempo' ? '∞' : (S.deckRemaining ?? '--');
  const lbl = document.getElementById('deckLabel');
  if (lbl) lbl.textContent = S.gameMode === 'tempo' ? 'modo tempo' : 'cartas no baralho';
}

// ─── CHAT ────────────────────────────────────────────────────
function appendChatBubble(msg, boxId = 'chatMessages') {
  const box = document.getElementById(boxId);
  if (!box) return;
  const div = document.createElement('div');
  if (msg.system) {
    div.className = 'chat-bubble system'; div.textContent = msg.text;
  } else {
    div.className = 'chat-bubble ' + (msg.authorId === MY_ID ? 'mine' : 'other');
    const idx = S.players.findIndex(p => p.id === msg.authorId);
    const col = COLORS[idx >= 0 ? idx % COLORS.length : 0];
    div.innerHTML = `<div class="cb-author" style="color:${col}">${esc(msg.author)}</div><div class="cb-text">${esc(msg.text)}</div>`;
  }
  box.appendChild(div);
  scrollChatBottom(boxId);
}

function scrollChatBottom(boxId = 'chatMessages') {
  const box = document.getElementById(boxId);
  if (box) box.scrollTop = box.scrollHeight;
}

function broadcastSystemChat(text) {
  const msg = { system: true, text };
  S.chatLog.push(msg);
  appendChatBubble(msg, 'chatMessages');
  appendChatBubble(msg, 'madnessChatMessages');
  bcast('chat', msg);
}

function sendChat(text, boxId = 'chatMessages') {
  if (!text.trim()) return;
  const msg = { system: false, author: S.name, authorId: MY_ID, text: text.trim() };
  S.chatLog.push(msg);
  appendChatBubble(msg, boxId);
  bcast('chat', msg);
}

function onChatMsg(msg) {
  S.chatLog.push(msg);
  appendChatBubble(msg, 'chatMessages');
  appendChatBubble(msg, 'madnessChatMessages');
}

// ─── OVERLAYS ────────────────────────────────────────────────
function showOverlayX()  { document.getElementById('overlayX').classList.remove('hidden'); }
function hideOverlayX()  { document.getElementById('overlayX').classList.add('hidden'); }
function showMatchFlash(msg) {
  const el = document.getElementById('overlayMatch'), me = document.getElementById('matchMsg');
  if (el && me) { me.textContent = msg; el.classList.remove('hidden'); setTimeout(() => el.classList.add('hidden'), 1100); }
}
function showToast(msg, dur = 2500) {
  const el = document.getElementById('overlayToast');
  if (!el) return; el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), dur);
}
function showModal(id) { document.getElementById(id)?.classList.remove('hidden'); }
function hideModal(id) { document.getElementById(id)?.classList.add('hidden'); }

// ─── CONFETTI ────────────────────────────────────────────────
function spawnConfetti() {
  const burst = document.getElementById('confettiBurst');
  if (!burst) return; burst.innerHTML = '';
  const cols = ['#f5c842','#a259ff','#38ede4','#ff6eb4','#2ecc71','#ff6b35'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div'); p.className = 'confetti-piece';
    p.style.cssText = `left:${Math.random()*100}%;background:${cols[i%cols.length]};--dur:${2+Math.random()*2}s;--delay:${Math.random()*.8}s;transform:rotate(${Math.random()*360}deg);border-radius:${Math.random()>.5?'50%':'2px'};`;
    burst.appendChild(p);
  }
}

// ─── HELPERS ─────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  document.getElementById(id)?.classList.remove('hidden');
}
function rankEmoji(i) { return ['👑','✦','•','·','·','·'][i] || '·'; }
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function nameof(id) { return S.players.find(p => p.id === id)?.name || ''; }
function randCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:4},()=>c[(Math.random()*c.length)|0]).join('');
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function focusShake(id) {
  const el = document.getElementById(id); if (!el) return;
  el.focus(); el.style.borderColor = '#ff3b3b'; el.style.animation = 'shake .4s ease';
  setTimeout(() => { el.style.borderColor = ''; el.style.animation = ''; }, 500);
}

function leaveRoom() {
  if (S.isHost) closeRoomAnnouncement();
  stopTimer();
  if (channel) { channel.unsubscribe(); channel = null; }
  S = { ...S, roomCode:'', roomName:'Sala sem nome', isHost:false, players:[], scores:{}, chatLog:[], phase:'home', gameMode:'normal', centerCard:[], myCard:[], playerCards:{}, pile:[], deckRemaining:0, madnessCard:[], madnessTarget:null, madnessRemaining:[], timerEnd:null, blocked:false };
  showScreen('screen-home');
  document.getElementById('chatMessages').innerHTML = '';
  document.getElementById('madnessChatMessages').innerHTML = '';
}

// ─── BOOT ────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  // Set logos — try primary URL, show text fallback if image fails
  const logoUrls = [
    LOGO_URL,
    'https://raw.githubusercontent.com/rafaelcesar12/finditgame/main/logo.png',
    'https://raw.githubusercontent.com/rafaelcesar12/finditgame/420d140cb61a117816d9e5e852011ee9b24783e0/logo.png',
  ];
  function tryLoadLogo(ids, urlIndex = 0) {
    if (urlIndex >= logoUrls.length) {
      // All URLs failed — show inline SVG fallback crystal ball logo
      ids.forEach(id => {
        const e = document.getElementById(id);
        if (!e) return;
        // Replace img with an inline SVG that looks like a logo placeholder
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
          <defs>
            <radialGradient id="bg" cx="50%" cy="40%" r="50%">
              <stop offset="0%" stop-color="#7c3aed"/>
              <stop offset="100%" stop-color="#2d0e6e"/>
            </radialGradient>
          </defs>
          <circle cx="60" cy="55" r="50" fill="url(#bg)" stroke="#f5c842" stroke-width="3"/>
          <text x="60" y="50" text-anchor="middle" font-size="36" fill="white">🔮</text>
          <text x="60" y="80" text-anchor="middle" font-size="11" font-weight="bold" fill="#f5c842" font-family="sans-serif">FIND IT!</text>
          <rect x="20" y="105" width="80" height="12" rx="6" fill="#4c1d95"/>
          <text x="60" y="115" text-anchor="middle" font-size="8" fill="#f5c842" font-family="sans-serif">FIND IT!</text>
        </svg>`;
        const blob = new Blob([svg], {type:'image/svg+xml'});
        e.src = URL.createObjectURL(blob);
        e.style.display = '';
      });
      return;
    }
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.onerror = () => tryLoadLogo(ids, urlIndex + 1);
      el.onload  = () => { el.style.display = ''; };
      el.src = logoUrls[urlIndex];
    });
  }
  tryLoadLogo(['splashLogo','homeLogo']);

  await sleep(1800);

  const ready = initSupabase();
  if (!ready) showToast('⚠️ Supabase não configurado. Veja o README.', 8000);
  else joinLobbyChannel();

  document.getElementById('splashScreen')?.classList.add('hidden');
  showScreen('screen-home');
  renderLobbyList();
  setupBeforeUnload();

  const saved = localStorage.getItem('findit_name');
  if (saved) document.getElementById('playerName').value = saved;

  // ── HOME ──
  document.getElementById('btnCreate').addEventListener('click', async () => {
    const name = document.getElementById('playerName').value.trim();
    if (!name) return focusShake('playerName');
    localStorage.setItem('findit_name', name);
    S.name = name; S.isHost = true; S.myColorIdx = 0;
    S.players = [{ id: MY_ID, name, colorIdx: 0 }];
    S.scores = { [MY_ID]: 0 };
    S.phase = 'waiting'; S.chatLog = [];
    S.roomCode = randCode(); S.roomName = 'Sala sem nome'; S.gameMode = 'normal';
    joinChannel(S.roomCode);
    showScreen('screen-waiting');
    document.getElementById('displayCode').textContent = S.roomCode;
    renderWaiting(); announceRoom();
    showToast('Sala criada! Código: ' + S.roomCode);
  });

  document.getElementById('btnJoin').addEventListener('click', () => {
    const name = document.getElementById('playerName').value.trim();
    const code = document.getElementById('joinCode').value.trim().toUpperCase();
    if (!name) return focusShake('playerName');
    if (code.length !== 4) return focusShake('joinCode');
    localStorage.setItem('findit_name', name);
    S.name = name; S.myColorIdx = (Math.random() * COLORS.length) | 0;
    doJoinRoom(code);
  });

  document.getElementById('btnRefreshLobby').addEventListener('click', () => {
    document.getElementById('lobbyList').innerHTML = '<div class="lobby-empty">Atualizando…</div>';
    setTimeout(renderLobbyList, 300);
  });

  // ── MODE BUTTONS ──
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      S.gameMode = btn.dataset.mode;
      if (S.isHost) hostBroadcastState({ phase: 'waiting' });
    });
  });

  // ── WAITING ──
  document.getElementById('btnCopyCode').addEventListener('click', () => {
    navigator.clipboard.writeText(S.roomCode).then(() => showToast('Código copiado!'));
  });
  document.getElementById('btnEditRoomName').addEventListener('click', () => {
    document.getElementById('roomNameInput').value = S.roomName === 'Sala sem nome' ? '' : S.roomName;
    document.getElementById('roomNameEditRow').classList.remove('hidden');
    document.getElementById('roomNameInput').focus();
  });
  document.getElementById('btnSaveRoomName').addEventListener('click', () => {
    setRoomName(document.getElementById('roomNameInput').value);
    document.getElementById('roomNameEditRow').classList.add('hidden');
  });
  document.getElementById('roomNameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('btnSaveRoomName').click();
  });
  document.getElementById('btnStartGame').addEventListener('click', () => {
    if (S.players.length < 2) return showToast('Precisa de pelo menos 2 jogadores!');
    hostStartGame();
  });
  document.getElementById('btnLeaveWaiting').addEventListener('click', leaveRoom);

  // ── CHAT (normal screen) ──
  const ci = document.getElementById('chatInput');
  document.getElementById('chatSend').addEventListener('click', () => { sendChat(ci.value); ci.value=''; });
  ci.addEventListener('keydown', e => { if (e.key==='Enter') { sendChat(ci.value); ci.value=''; } });

  // ── CHAT (madness screen) ──
  const mci = document.getElementById('madnessChatInput');
  document.getElementById('madnessChatSend').addEventListener('click', () => { sendChat(mci.value,'madnessChatMessages'); mci.value=''; });
  mci.addEventListener('keydown', e => { if (e.key==='Enter') { sendChat(mci.value,'madnessChatMessages'); mci.value=''; } });

  // ── GAME OVER ──
  document.getElementById('btnPlayAgain').addEventListener('click', () => {
    S.chatLog = [];
    document.getElementById('chatMessages').innerHTML = '';
    document.getElementById('madnessChatMessages').innerHTML = '';
    hostStartGame();
  });
  document.getElementById('btnBackMenu').addEventListener('click', leaveRoom);

  // ── MODALS ──
  document.getElementById('btnVoteSentClose').addEventListener('click', () => hideModal('modalVoteSent'));
  document.getElementById('btnKickedOk').addEventListener('click', () => { hideModal('modalKicked'); leaveRoom(); });
  document.getElementById('btnCancelJoin').addEventListener('click', () => { hideModal('modalJoinWait'); if (channel){channel.unsubscribe();channel=null;} });
  document.getElementById('btnJoinDeniedOk').addEventListener('click', () => hideModal('modalJoinDenied'));
  document.getElementById('btnDisconnectOk').addEventListener('click', () => hideModal('modalDisconnected'));

  // ── Periodic lobby announce ──
  setInterval(() => { if (S.isHost && S.phase === 'waiting') announceRoom(); }, 10000);
});
