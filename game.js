/* ============================================================
   FIND IT! — game.js  v3
   • Fixed layout (game never scrolls)
   • Face-down opponent cards with logo + name
   • Host-approved join from lobby
   • Disconnect detection + notification
   • Better symbol placement (safe circle area)
   • Developed by RafK
   ============================================================ */

// ─── CONFIG ────────────────────────────────────────────────
const SUPABASE_URL  = window.SUPABASE_URL  || 'https://zqqcaqwopkiyekmezglw.supabase.co';
const SUPABASE_ANON = window.SUPABASE_ANON || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpxcWNhcXdvcGtpeWVrbWV6Z2x3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg4ODQ1MzMsImV4cCI6MjA5NDQ2MDUzM30.rAe4lPkYAIqf7IAYH3ohsPWCAS78CtwsfNiUcZq7Dus';

// Logo hospedado no GitHub (raw) — sem necessidade de base64
const LOGO_URL = 'https://raw.githubusercontent.com/rafaelcesar12/finditgame/420d140cb61a117816d9e5e852011ee9b24783e0/logo.png';

// ─── SUPABASE ───────────────────────────────────────────────
let sb           = null;
let channel      = null;
let lobbySub     = null;

function initSupabase() {
  try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON); return true; }
  catch (e) { console.error('Supabase:', e); return false; }
}

// ─── DOBBLE MATH ────────────────────────────────────────────
const ORDER = 7;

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

// ─── SYMBOLS ────────────────────────────────────────────────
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

// ─── STATE ──────────────────────────────────────────────────
let S = {
  name: '', roomCode: '', roomName: 'Sala sem nome',
  isHost: false, players: [], scores: {}, chatLog: [], phase: 'home',
  centerCard: [], myCard: [], playerCards: {}, pile: [], deckRemaining: 0,
  blocked: false, myColorIdx: 0,
};

// ─── LOBBY CHANNEL ───────────────────────────────────────────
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
    // Join requests forwarded through lobby channel to the host
    .on('broadcast', { event: 'join_request' }, ({ payload }) => {
      if (payload.roomCode !== S.roomCode || !S.isHost) return;
      showJoinRequestModal(payload);
    })
    // Responses forwarded back to requester
    .on('broadcast', { event: 'join_response' }, ({ payload }) => {
      if (payload.requesterId !== MY_ID) return;
      hideModal('modalJoinWait');
      if (payload.approved) {
        // Now actually join
        doJoinRoom(payload.roomCode);
      } else {
        showModal('modalJoinDenied');
      }
    })
    .subscribe();
}

function announceRoom() {
  if (!lobbySub || !S.isHost) return;
  lobbySub.send({
    type: 'broadcast', event: 'room_announce',
    payload: { code: S.roomCode, name: S.roomName, players: S.players.length, maxPlayers: 6, phase: S.phase }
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
  Object.keys(knownRooms).forEach(k => { if (now - (knownRooms[k].ts||0) > 30000) delete knownRooms[k]; });
  const open = Object.values(knownRooms).filter(r => r.phase === 'waiting' && r.players < r.maxPlayers);
  if (!open.length) { el.innerHTML = '<div class="lobby-empty">Nenhuma sala aberta no momento</div>'; return; }
  el.innerHTML = '';
  open.forEach(r => {
    const row = document.createElement('div');
    row.className = 'lobby-row';
    row.innerHTML = `
      <span class="lobby-row-name">${esc(r.name)}</span>
      <span class="lobby-row-code">${r.code}</span>
      <span class="lobby-row-count">${r.players}/${r.maxPlayers} 👤</span>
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

  // Send request through lobby channel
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
    // Approve — tell the requester
    lobbySub.send({
      type: 'broadcast', event: 'join_response',
      payload: { requesterId: payload.requesterId, roomCode: S.roomCode, approved: true }
    });
    // Pre-add them so they can join immediately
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
    lobbySub.send({
      type: 'broadcast', event: 'join_response',
      payload: { requesterId: payload.requesterId, roomCode: S.roomCode, approved: false }
    });
  };
  showModal('modalJoinRequest');
}

// ─── ROOM CHANNEL ───────────────────────────────────────────
function joinChannel(code) {
  if (channel) channel.unsubscribe();
  channel = sb.channel('room:' + code);
  channel
    .on('broadcast', { event: 'state' },     ({ payload }) => onRoomState(payload))
    .on('broadcast', { event: 'chat'  },     ({ payload }) => onChatMsg(payload))
    .on('broadcast', { event: 'kick_vote' }, ({ payload }) => onKickVote(payload))
    .on('broadcast', { event: 'kicked'    }, ({ payload }) => onKicked(payload))
    .on('broadcast', { event: 'disconnect'},  ({ payload }) => onPlayerDisconnect(payload))
    .subscribe();
}

function bcast(event, payload) {
  if (!channel) return;
  channel.send({ type: 'broadcast', event, payload });
}

function hostBroadcastState(patch = {}) {
  bcast('state', {
    players: S.players, scores: S.scores, phase: S.phase,
    roomName: S.roomName, centerCard: S.centerCard,
    playerCards: S.playerCards, deckRemaining: S.deckRemaining,
    ...patch,
  });
  if (S.isHost) announceRoom();
}

// ─── DISCONNECT DETECTION ────────────────────────────────────
function setupBeforeUnload() {
  window.addEventListener('beforeunload', () => {
    if (S.roomCode && channel) {
      bcast('disconnect', { playerId: MY_ID, playerName: S.name });
    }
  });
  // Also handle visibility change (mobile background)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && S.roomCode && channel) {
      bcast('disconnect', { playerId: MY_ID, playerName: S.name });
    }
  });
}

function onPlayerDisconnect(payload) {
  if (payload.playerId === MY_ID) return;
  const name = payload.playerName || 'Jogador';

  // Remove from player list
  S.players = S.players.filter(p => p.id !== payload.playerId);
  delete S.scores[payload.playerId];

  // Show notification
  document.getElementById('disconnectTitle').textContent = 'Jogador saiu';
  document.getElementById('disconnectBody').textContent = `${name} saiu da partida.`;
  showModal('modalDisconnected');

  // Update displays
  if (S.phase === 'waiting') { renderWaiting(); if (S.isHost) hostBroadcastState({ phase: 'waiting' }); }
  else if (S.phase === 'playing') { renderScores(); renderOpponents(); if (S.isHost) hostBroadcastState({ phase: 'playing' }); }
}

// ─── RECEIVE STATE ───────────────────────────────────────────
function onRoomState(payload) {
  if (payload.join && S.isHost)        { handleJoinRequest(payload.join); return; }
  if (payload.claimMatch && S.isHost)  { handleMatchClaim(payload); return; }

  if (payload.players)         S.players       = payload.players;
  if (payload.scores)          S.scores        = payload.scores;
  if (payload.phase)           S.phase         = payload.phase;
  if (payload.roomName)        S.roomName      = payload.roomName;
  if (payload.centerCard)      S.centerCard    = payload.centerCard;
  if (payload.deckRemaining != null) S.deckRemaining = payload.deckRemaining;
  if (payload.playerCards)     S.myCard        = payload.playerCards[MY_ID] || S.myCard;

  if (payload.lastMatch && payload.lastMatch.id !== MY_ID)
    showMatchFlash(payload.lastMatch.name + ' acertou!');

  if (payload.phase === 'playing')  { showScreen('screen-game'); renderGame(); }
  else if (payload.phase === 'waiting') { showScreen('screen-waiting'); renderWaiting(); }
  else if (payload.phase === 'gameover') { showScreen('screen-gameover'); renderGameOver(); }

  renderScores();
  updateDeckCount();
}

function handleJoinRequest(p) {
  if (S.players.find(x => x.id === p.id) || S.players.length >= 6) return;
  S.players.push(p);
  S.scores[p.id] = 0;
  hostBroadcastState({ phase: 'waiting' });
  broadcastSystemChat(`${p.name} entrou na sala!`);
  renderWaiting();
}

// ─── DIRECT JOIN (after approval or via code) ────────────────
async function doJoinRoom(code) {
  S.roomCode = code.toUpperCase();
  S.phase    = 'waiting';
  S.chatLog  = [];
  joinChannel(S.roomCode);
  await sleep(400);
  bcast('state', { join: { id: MY_ID, name: S.name, colorIdx: S.myColorIdx } });
  showScreen('screen-waiting');
  document.getElementById('displayCode').textContent = S.roomCode;
  showToast('Entrando na sala ' + S.roomCode + '…');
}

// ─── KICK SYSTEM ─────────────────────────────────────────────
function onKickVote(payload) {
  if (!S.isHost) return;
  const { requesterId, requesterName, targetId, targetName } = payload;
  document.getElementById('kickRequesterName').textContent = requesterName;
  document.getElementById('kickTargetName').textContent    = targetName;
  document.getElementById('btnKickApprove').onclick = () => { hideModal('modalKick'); executeKick(targetId, targetName); };
  document.getElementById('btnKickDeny').onclick    = () => { hideModal('modalKick'); broadcastSystemChat(`Host recusou expulsar ${targetName}.`); };
  showModal('modalKick');
}

function executeKick(targetId, targetName) {
  bcast('kicked', { targetId });
  S.players = S.players.filter(p => p.id !== targetId);
  delete S.scores[targetId];
  broadcastSystemChat(`${targetName} foi expulso da sala.`);
  hostBroadcastState({ phase: S.phase });
  if (S.phase === 'waiting') renderWaiting();
  else renderScores();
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
  if (S.isHost) { hostBroadcastState({ phase: 'waiting' }); announceRoom(); }
}

// ─── GAME ENGINE ─────────────────────────────────────────────
function initDeck() {
  const indices = buildDobbleDeck();
  const symMap  = shuffle(SYMBOL_POOL);
  return indices.map(card => card.map(i => symMap[i % symMap.length]));
}

function hostStartGame() {
  const deck = shuffle(initDeck());
  S.centerCard  = deck[0];
  S.playerCards = {};
  S.players.forEach((p, i) => { S.playerCards[p.id] = deck[1 + i]; });
  S.pile          = deck.slice(1 + S.players.length);
  S.deckRemaining = S.pile.length;
  S.scores        = Object.fromEntries(S.players.map(p => [p.id, 0]));
  S.phase         = 'playing';
  S.myCard        = S.playerCards[MY_ID];
  hostBroadcastState({ phase: 'playing' });
  broadcastSystemChat('🎮 O jogo começou! Boa sorte!');
  showScreen('screen-game');
  renderGame();
}

function handleSymbolClick(symbol) {
  if (S.blocked || S.phase !== 'playing') return;
  if (!S.centerCard.includes(symbol)) {
    // Wrong
    S.blocked = true;
    const card = document.getElementById('playerCard');
    if (card) { card.classList.add('wrong', 'blocked'); }
    showOverlayX();
    setTimeout(() => {
      hideOverlayX();
      if (card) { card.classList.remove('wrong', 'blocked'); }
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
  broadcastSystemChat(`⭐ ${playerName} acertou!`);
  renderGame();
}

function advanceDeck(winnerId) {
  S.playerCards[winnerId] = S.centerCard;
  if (S.pile.length > 0) {
    S.centerCard    = S.pile.shift();
    S.deckRemaining = S.pile.length;
    S.myCard        = S.playerCards[MY_ID];
    hostBroadcastState({ phase: 'playing', lastMatch: { id: winnerId, name: S.players.find(p=>p.id===winnerId)?.name||'' } });
  } else {
    S.centerCard = null; S.myCard = S.playerCards[MY_ID];
    broadcastSystemChat('🏁 Baralho esgotado! Fim de jogo!');
    hostBroadcastState({ phase: 'gameover' });
    setTimeout(() => { showScreen('screen-gameover'); renderGameOver(); }, 800);
  }
}

// ─── SYMBOL PLACEMENT ────────────────────────────────────────
// Safe zone: symbols stay within an inner circle (avoid edges)
// Uses polar distribution with a safe radius margin

function cardPositions(n) {
  if (n <= 1) return [{ cx: 50, cy: 50, r: 20 }];

  const positions = [];
  const safeR = 36;   // safe radius as % of card — keeps symbols away from edge

  if (n === 8) {
    // Handcrafted layout for 8: center + 2 rings
    positions.push({ cx: 50, cy: 50, r: 15 });          // center big
    // Inner ring: 3
    const innerR = 22, innerSz = 12;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      positions.push({ cx: 50 + innerR * Math.cos(a), cy: 50 + innerR * Math.sin(a), r: innerSz });
    }
    // Outer ring: 4
    const outerR = 33, outerSz = 11;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 - Math.PI / 6;
      positions.push({ cx: 50 + outerR * Math.cos(a), cy: 50 + outerR * Math.sin(a), r: outerSz });
    }
    return positions;
  }

  // Generic: center + ring(s)
  positions.push({ cx: 50, cy: 50, r: 16 });
  const remaining = n - 1;
  const ringR = Math.min(safeR, 28 + (remaining > 5 ? 5 : 0));
  const sz = Math.max(10, 14 - Math.floor(remaining / 3));
  for (let i = 0; i < remaining; i++) {
    const a = (i / remaining) * Math.PI * 2 - Math.PI / 2;
    const jitter = (Math.random() - 0.5) * 4; // small jitter
    const rx = Math.min(ringR, safeR - sz);
    positions.push({
      cx: 50 + rx * Math.cos(a) + jitter * 0.3,
      cy: 50 + rx * Math.sin(a) + jitter * 0.3,
      r: sz
    });
  }
  return positions;
}

function renderCardEl(id, symbols, clickable) {
  const el = document.getElementById(id);
  if (!el || !symbols || !symbols.length) return;
  el.innerHTML = '';
  const pos = cardPositions(symbols.length);
  const elW = el.offsetWidth || 190;

  symbols.forEach((sym, i) => {
    const p = pos[i] || pos[0];
    const d = document.createElement('div');
    d.className = 'card-symbol';
    // Clamp to safe bounds (4% margin from edge)
    const margin = 4;
    const cx = Math.max(p.r + margin, Math.min(100 - p.r - margin, p.cx));
    const cy = Math.max(p.r + margin, Math.min(100 - p.r - margin, p.cy));
    const pxSize = p.r * 1.55 * elW / 100;
    d.style.cssText = `
      left:${cx - p.r}%;
      top:${cy - p.r}%;
      width:${p.r * 2}%;
      height:${p.r * 2}%;
      font-size:${pxSize}px;
      line-height:1;
    `;
    d.textContent = sym;
    if (clickable) d.addEventListener('click', () => handleSymbolClick(sym));
    el.appendChild(d);
  });

  // Recalc on next frame when layout settles
  requestAnimationFrame(() => {
    const w = el.offsetWidth;
    if (!w) return;
    el.querySelectorAll('.card-symbol').forEach((d, i) => {
      const p = pos[i] || pos[0];
      d.style.fontSize = (p.r * 1.55 * w / 100) + 'px';
    });
  });
}

// ─── OPPONENT FACE-DOWN CARDS ────────────────────────────────
function renderOpponents() {
  const row = document.getElementById('opponentsRow');
  if (!row) return;
  const others = S.players.filter(p => p.id !== MY_ID);
  if (!others.length) { row.innerHTML = ''; return; }

  row.innerHTML = '';
  others.forEach(p => {
    const div = document.createElement('div');
    div.className = 'facedown-card';
    div.innerHTML = `
      <div class="facedown-disc">
        <img src="${LOGO_URL}" alt="FIND IT!" />
      </div>
      <div class="facedown-name">${esc(p.name)}</div>
    `;
    row.appendChild(div);
  });
}

// ─── RENDER ─────────────────────────────────────────────────
function renderGame() {
  const el = document.getElementById('gtbCode');
  if (el) el.textContent = S.roomCode;
  const rn = document.getElementById('gtbRoomName');
  if (rn) rn.textContent = S.roomName;
  renderOpponents();
  renderCardEl('centerCard', S.centerCard, false);
  renderCardEl('playerCard', S.myCard, true);
  renderScores();
  updateDeckCount();
  scrollChatBottom();
}

function renderScores() {
  const list = document.getElementById('scoreList');
  if (!list) return;
  const sorted = [...S.players].sort((a,b) => (S.scores[b.id]||0) - (S.scores[a.id]||0));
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
      <span class="s-pts">${S.scores[p.id]||0}</span>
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
  document.getElementById('btnEditRoomName')[S.isHost ? 'classList' : 'classList'][S.isHost ? 'remove' : 'add']('hidden');
  if (S.isHost) document.getElementById('btnEditRoomName').classList.remove('hidden');
  else document.getElementById('btnEditRoomName').classList.add('hidden');
  if (S.isHost) document.getElementById('btnStartGame').classList.remove('hidden');
  else document.getElementById('btnStartGame').classList.add('hidden');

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

  const s = document.getElementById('waitingStatus');
  if (s) s.textContent = S.players.length < 2 ? '⌛ Aguardando mais jogadores… (mín. 2)' : `✓ ${S.players.length} jogador(es) prontos!`;
  const sb2 = document.getElementById('btnStartGame');
  if (sb2) sb2.disabled = S.players.length < 2;
}

function renderGameOver() {
  const podium = document.getElementById('podium');
  if (!podium) return;
  const sorted = [...S.players].sort((a,b) => (S.scores[b.id]||0) - (S.scores[a.id]||0));
  podium.innerHTML = '';
  sorted.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'podium-row';
    row.style.animationDelay = (i*.1+.1)+'s';
    row.innerHTML = `<span class="p-medal">${MEDALS[i]||'🏅'}</span><span class="p-name">${esc(p.name)}${p.id===MY_ID?' <span style="font-size:.7rem;color:var(--purple2)">(você)</span>':''}</span><span class="p-pts">${S.scores[p.id]||0} pts</span>`;
    podium.appendChild(row);
  });
  spawnConfetti();
  if (S.isHost) document.getElementById('btnPlayAgain')?.classList.remove('hidden');
}

function updateDeckCount() {
  const el = document.getElementById('deckCount');
  if (el) el.textContent = S.deckRemaining ?? '--';
}

// ─── CHAT ────────────────────────────────────────────────────
function appendChatBubble(msg) {
  const box = document.getElementById('chatMessages');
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
  scrollChatBottom();
}

function scrollChatBottom() {
  const box = document.getElementById('chatMessages');
  if (box) box.scrollTop = box.scrollHeight;
}

function broadcastSystemChat(text) {
  const msg = { system: true, text };
  S.chatLog.push(msg); appendChatBubble(msg); bcast('chat', msg);
}

function sendChat(text) {
  if (!text.trim()) return;
  const msg = { system: false, author: S.name, authorId: MY_ID, text: text.trim() };
  S.chatLog.push(msg); appendChatBubble(msg); bcast('chat', msg);
}

function onChatMsg(msg) { S.chatLog.push(msg); appendChatBubble(msg); }

// ─── OVERLAYS ────────────────────────────────────────────────
function showOverlayX()  { document.getElementById('overlayX').classList.remove('hidden'); }
function hideOverlayX()  { document.getElementById('overlayX').classList.add('hidden'); }
function showMatchFlash(msg) {
  const el = document.getElementById('overlayMatch'), me = document.getElementById('matchMsg');
  if (el && me) { me.textContent = msg; el.classList.remove('hidden'); setTimeout(()=>el.classList.add('hidden'),1200); }
}
function showToast(msg, dur=2500) {
  const el = document.getElementById('overlayToast');
  if (!el) return; el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(el._t); el._t = setTimeout(()=>el.classList.add('hidden'), dur);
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

// ─── SCREEN MANAGEMENT ───────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  document.getElementById(id)?.classList.remove('hidden');
}

function rankEmoji(i) { return ['👑','✦','•','·','·','·'][i] || '·'; }
function esc(str) { return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

// ─── LEAVE ───────────────────────────────────────────────────
function leaveRoom() {
  if (S.isHost) closeRoomAnnouncement();
  if (channel)  { channel.unsubscribe(); channel = null; }
  S = { ...S, roomCode:'', roomName:'Sala sem nome', isHost:false, players:[], scores:{}, chatLog:[], phase:'home', centerCard:[], myCard:[], playerCards:{}, pile:[], deckRemaining:0, blocked:false };
  showScreen('screen-home');
  document.getElementById('chatMessages').innerHTML = '';
}

// ─── HELPERS ─────────────────────────────────────────────────
function randCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:4},()=>c[(Math.random()*c.length)|0]).join('');
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function focusShake(id) {
  const el = document.getElementById(id); if (!el) return;
  el.focus(); el.style.borderColor='#ff3b3b'; el.style.animation='shake .4s ease';
  setTimeout(()=>{ el.style.borderColor=''; el.style.animation=''; }, 500);
}

// ─── BOOT ────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {

  // Set logo images from GitHub
  ["splashLogo", "homeLogo"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.src = LOGO_URL;
  });

  await sleep(1800);

  const ready = initSupabase();
  if (!ready) showToast('⚠️ Supabase não configurado. Veja o README.', 8000);
  else joinLobbyChannel();

  // Hide splash
  const splash = document.getElementById('splashScreen');
  if (splash) splash.classList.add('hidden');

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
    S.roomCode = randCode(); S.roomName = 'Sala sem nome';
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

  // ── CHAT ──
  const chatInput = document.getElementById('chatInput');
  document.getElementById('chatSend').addEventListener('click', () => { sendChat(chatInput.value); chatInput.value = ''; });
  chatInput.addEventListener('keydown', e => { if (e.key==='Enter') { sendChat(chatInput.value); chatInput.value=''; } });

  // ── GAME OVER ──
  document.getElementById('btnPlayAgain').addEventListener('click', () => {
    S.chatLog = []; document.getElementById('chatMessages').innerHTML = '';
    hostStartGame();
  });
  document.getElementById('btnBackMenu').addEventListener('click', leaveRoom);

  // ── MODALS ──
  document.getElementById('btnVoteSentClose').addEventListener('click', () => hideModal('modalVoteSent'));
  document.getElementById('btnKickedOk').addEventListener('click', () => { hideModal('modalKicked'); leaveRoom(); });
  document.getElementById('btnCancelJoin').addEventListener('click', () => { hideModal('modalJoinWait'); if (channel){channel.unsubscribe();channel=null;} });
  document.getElementById('btnJoinDeniedOk').addEventListener('click', () => hideModal('modalJoinDenied'));
  document.getElementById('btnDisconnectOk').addEventListener('click', () => hideModal('modalDisconnected'));

  // ── Keep lobby alive ──
  setInterval(() => { if (S.isHost && S.phase==='waiting') announceRoom(); }, 10000);
});
