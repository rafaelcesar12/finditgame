/* ============================================================
   FIND IT! — game.js  (v2)
   Dobble engine + Supabase Realtime
   Features: lobby list, room name, kick voting
   ============================================================ */

// ─── CONFIG ────────────────────────────────────────────────
const SUPABASE_URL  = window.SUPABASE_URL  || 'https://zqqcaqwopkiyekmezglw.supabase.co';
const SUPABASE_ANON = window.SUPABASE_ANON || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpxcWNhcXdvcGtpeWVrbWV6Z2x3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg4ODQ1MzMsImV4cCI6MjA5NDQ2MDUzM30.rAe4lPkYAIqf7IAYH3ohsPWCAS78CtwsfNiUcZq7Dus';

// ─── SUPABASE ───────────────────────────────────────────────
let sb      = null;
let channel = null;   // game room channel
let lobbyChannel = null; // global lobby channel

function initSupabase() {
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
    return true;
  } catch (e) { console.error('Supabase init:', e); return false; }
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
  return cards; // 57 cards of 8 symbol-indices each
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
  name:        '',
  roomCode:    '',
  roomName:    'Sala sem nome',
  isHost:      false,
  players:     [],   // [{id,name,colorIdx}]
  scores:      {},
  chatLog:     [],
  phase:       'lobby',

  // runtime game state
  centerCard:    [],
  myCard:        [],
  playerCards:   {},
  pile:          [],
  deckRemaining: 0,
  blocked:       false,
  myColorIdx:    0,
};

// ─── LOBBY (global presence channel) ────────────────────────
// Rooms announce themselves on 'findit:lobby' channel
// Payload: {code, name, players, maxPlayers, phase}
const LOBBY_CHANNEL = 'findit:lobby';
let lobbySub = null;
let knownRooms = {};   // code → {code,name,players,maxPlayers,phase,ts}

function joinLobbyChannel() {
  if (!sb) return;
  lobbySub = sb.channel(LOBBY_CHANNEL);
  lobbySub
    .on('broadcast', { event: 'room_announce' }, ({ payload }) => {
      knownRooms[payload.code] = { ...payload, ts: Date.now() };
      renderLobbyList();
    })
    .on('broadcast', { event: 'room_close' }, ({ payload }) => {
      delete knownRooms[payload.code];
      renderLobbyList();
    })
    .subscribe();
}

function announceRoom() {
  if (!lobbySub) return;
  lobbySub.send({
    type: 'broadcast', event: 'room_announce',
    payload: {
      code:       S.roomCode,
      name:       S.roomName,
      players:    S.players.length,
      maxPlayers: 6,
      phase:      S.phase,
    }
  });
}

function closeRoomAnnouncement() {
  if (!lobbySub) return;
  lobbySub.send({
    type: 'broadcast', event: 'room_close',
    payload: { code: S.roomCode }
  });
}

function renderLobbyList() {
  const el = document.getElementById('lobbyList');
  if (!el) return;
  // Prune stale entries (>30s without update)
  const now = Date.now();
  Object.keys(knownRooms).forEach(k => {
    if (now - (knownRooms[k].ts || 0) > 30000) delete knownRooms[k];
  });

  const open = Object.values(knownRooms).filter(r => r.phase === 'waiting' && r.players < r.maxPlayers);
  if (!open.length) {
    el.innerHTML = '<div class="lobby-empty">Nenhuma sala aberta no momento</div>';
    return;
  }
  el.innerHTML = '';
  open.forEach(r => {
    const row = document.createElement('div');
    row.className = 'lobby-row';
    row.innerHTML = `
      <span class="lobby-row-name">${esc(r.name)}</span>
      <span class="lobby-row-code">${r.code}</span>
      <span class="lobby-row-count">${r.players}/${r.maxPlayers} 👤</span>
      <button class="lobby-row-btn" data-code="${r.code}">Entrar</button>
    `;
    row.querySelector('.lobby-row-btn').addEventListener('click', () => {
      document.getElementById('joinCode').value = r.code;
      joinRoom(r.code);
    });
    el.appendChild(row);
  });
}

// ─── ROOM CHANNEL ───────────────────────────────────────────
function joinChannel(roomCode) {
  if (channel) channel.unsubscribe();
  channel = sb.channel('room:' + roomCode);
  channel
    .on('broadcast', { event: 'state' },    ({ payload }) => onRoomState(payload))
    .on('broadcast', { event: 'chat'  },    ({ payload }) => onChatMsg(payload))
    .on('broadcast', { event: 'kick_vote'}, ({ payload }) => onKickVote(payload))
    .on('broadcast', { event: 'kicked'   }, ({ payload }) => onKicked(payload))
    .subscribe();
}

function bcast(event, payload) {
  if (!channel) return;
  channel.send({ type: 'broadcast', event, payload });
}

// ─── HOST: broadcast full state ─────────────────────────────
function hostBroadcastState(patch = {}) {
  bcast('state', {
    players:       S.players,
    scores:        S.scores,
    phase:         S.phase,
    roomName:      S.roomName,
    centerCard:    S.centerCard,
    playerCards:   S.playerCards,
    deckRemaining: S.deckRemaining,
    ...patch,
  });
  // Keep lobby updated
  if (S.isHost) announceRoom();
}

// ─── CLIENT: receive state ───────────────────────────────────
function onRoomState(payload) {
  // Handle join requests (host side)
  if (payload.join && S.isHost) { handleJoinRequest(payload.join); return; }
  // Handle match claims (host side)
  if (payload.claimMatch && S.isHost && S.phase === 'playing') { handleMatchClaim(payload); return; }

  // Update local state from host broadcast
  if (payload.players)    S.players       = payload.players;
  if (payload.scores)     S.scores        = payload.scores;
  if (payload.phase)      S.phase         = payload.phase;
  if (payload.roomName)   S.roomName      = payload.roomName;
  if (payload.centerCard) S.centerCard    = payload.centerCard;
  if (payload.deckRemaining != null) S.deckRemaining = payload.deckRemaining;
  if (payload.playerCards)  S.myCard      = payload.playerCards[MY_ID] || S.myCard;

  // Flash for other player's match
  if (payload.lastMatch && payload.lastMatch.id !== MY_ID) {
    showMatchFlash(payload.lastMatch.name + ' acertou!');
  }

  if (payload.phase === 'playing') { showScreen('screen-game'); renderGame(); }
  else if (payload.phase === 'waiting') { showScreen('screen-waiting'); renderWaiting(); }
  else if (payload.phase === 'gameover') { showScreen('screen-gameover'); renderGameOver(); }

  renderScores();
  updateDeckCount();
}

// ─── JOIN HANDLING ───────────────────────────────────────────
function handleJoinRequest(p) {
  if (S.players.find(x => x.id === p.id)) return;
  if (S.players.length >= 6) return;
  S.players.push(p);
  S.scores[p.id] = 0;
  hostBroadcastState({ phase: 'waiting' });
  broadcastSystemChat(`${p.name} entrou na sala!`);
  renderWaiting();
}

// ─── KICK VOTE SYSTEM ────────────────────────────────────────
// Any player can propose a kick — host approves or denies.
function proposeKick(targetId) {
  const target = S.players.find(p => p.id === targetId);
  if (!target) return;
  if (S.isHost) {
    // Host proposes their own kick directly (unlikely, but handle)
    return;
  }
  bcast('kick_vote', {
    requesterId:   MY_ID,
    requesterName: S.name,
    targetId:      target.id,
    targetName:    target.name,
  });
  showModal('modalVoteSent');
}

function onKickVote(payload) {
  if (!S.isHost) return; // Only host processes vote requests
  const { requesterId, requesterName, targetId, targetName } = payload;
  // Show kick modal to host
  document.getElementById('kickRequesterName').textContent = requesterName;
  document.getElementById('kickTargetName').textContent    = targetName;
  document.getElementById('btnKickApprove').onclick = () => {
    hideModal('modalKick');
    executeKick(targetId, targetName);
  };
  document.getElementById('btnKickDeny').onclick = () => {
    hideModal('modalKick');
    broadcastSystemChat(`Host recusou expulsar ${targetName}.`);
  };
  showModal('modalKick');
}

function executeKick(targetId, targetName) {
  // Tell that player they're kicked
  bcast('kicked', { targetId });
  // Remove from player list
  S.players = S.players.filter(p => p.id !== targetId);
  delete S.scores[targetId];
  broadcastSystemChat(`${targetName} foi expulso da sala.`);
  hostBroadcastState({ phase: S.phase });
  renderWaiting();
}

function onKicked(payload) {
  if (payload.targetId !== MY_ID) return;
  // I was kicked!
  if (channel) { channel.unsubscribe(); channel = null; }
  showModal('modalKicked');
}

// ─── ROOM NAME ───────────────────────────────────────────────
function setRoomName(name) {
  S.roomName = name.trim() || 'Sala sem nome';
  document.getElementById('roomNameDisplay').textContent = S.roomName;
  if (S.isHost) {
    hostBroadcastState({ phase: 'waiting' });
    announceRoom();
  }
}

// ─── GAME LOGIC ──────────────────────────────────────────────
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
  S.pile         = deck.slice(1 + S.players.length);
  S.deckRemaining = S.pile.length;
  S.scores       = Object.fromEntries(S.players.map(p => [p.id, 0]));
  S.phase        = 'playing';
  S.myCard       = S.playerCards[MY_ID];

  hostBroadcastState({ phase: 'playing' });
  broadcastSystemChat('🎮 O jogo começou! Boa sorte!');
  showScreen('screen-game');
  renderGame();
}

function handleSymbolClick(symbol) {
  if (S.blocked || S.phase !== 'playing') return;
  const match = S.centerCard.includes(symbol);

  if (match) {
    S.blocked = true;
    S.scores[MY_ID] = (S.scores[MY_ID] || 0) + 1;

    if (S.isHost) {
      advanceDeck(MY_ID);
      renderGame();
    } else {
      bcast('state', { claimMatch: { playerId: MY_ID, playerName: S.name, symbol } });
    }

    showMatchFlash('Você acertou!');
    setTimeout(() => { S.blocked = false; renderGame(); }, 1200);
  } else {
    S.blocked = true;
    const card = document.getElementById('playerCard');
    if (card) { card.classList.add('wrong', 'blocked'); }
    showOverlayX();
    setTimeout(() => {
      hideOverlayX();
      if (card) { card.classList.remove('wrong', 'blocked'); }
      S.blocked = false;
    }, 1000);
  }
}

function handleMatchClaim(payload) {
  const { playerId, playerName, symbol } = payload.claimMatch;
  if (!S.centerCard.includes(symbol)) return; // validate
  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  advanceDeck(playerId);
  broadcastSystemChat(`⭐ ${playerName} acertou!`);
  renderGame();
}

function advanceDeck(winnerId) {
  S.playerCards[winnerId] = S.centerCard; // winner takes old center
  if (S.pile.length > 0) {
    S.centerCard    = S.pile.shift();
    S.deckRemaining = S.pile.length;
    S.myCard        = S.playerCards[MY_ID];
    hostBroadcastState({ phase: 'playing', lastMatch: { id: winnerId, name: S.players.find(p=>p.id===winnerId)?.name || '' } });
  } else {
    S.centerCard = null;
    S.myCard     = S.playerCards[MY_ID];
    broadcastSystemChat('🏁 Baralho esgotado! Fim de jogo!');
    hostBroadcastState({ phase: 'gameover' });
    setTimeout(() => { showScreen('screen-gameover'); renderGameOver(); }, 800);
  }
}

// ─── RENDER ─────────────────────────────────────────────────
function renderGame() {
  const el = document.getElementById('gtbCode');
  if (el) el.textContent = S.roomCode;
  const rn = document.getElementById('gtbRoomName');
  if (rn) rn.textContent = S.roomName;
  renderCardEl('centerCard', S.centerCard, false);
  renderCardEl('playerCard', S.myCard, true);
  renderScores();
  updateDeckCount();
  scrollChatBottom();
}

const POS8 = [
  {cx:50,cy:50,r:17},{cx:24,cy:26,r:13},{cx:76,cy:26,r:13},
  {cx:24,cy:74,r:13},{cx:76,cy:74,r:13},{cx:50,cy:16,r:12},
  {cx:50,cy:84,r:12},{cx:14,cy:50,r:11},
];

function cardPositions(n) {
  if (n === 8) return POS8;
  const pos = [{cx:50,cy:50,r:18}];
  let placed = 1, ring = 0;
  while (placed < n) {
    ring++;
    const rr  = 22 + ring * 15;
    const cnt = Math.min(n - placed, ring * 5);
    for (let i = 0; i < cnt && placed < n; i++) {
      const a = (i / cnt) * Math.PI * 2 - Math.PI / 2;
      pos.push({ cx: 50 + rr * Math.cos(a), cy: 50 + rr * Math.sin(a), r: Math.max(10, 16 - ring * 2) });
      placed++;
    }
  }
  return pos;
}

function renderCardEl(id, symbols, clickable) {
  const el = document.getElementById(id);
  if (!el || !symbols || !symbols.length) return;
  el.innerHTML = '';
  const pos = cardPositions(symbols.length);
  symbols.forEach((sym, i) => {
    const p = pos[i] || pos[0];
    const d = document.createElement('div');
    d.className = 'card-symbol';
    d.dataset.sym = sym;
    d.style.cssText = `left:${p.cx-p.r}%;top:${p.cy-p.r}%;width:${p.r*2}%;height:${p.r*2}%;font-size:${p.r*1.6*(el.offsetWidth/100)}px;line-height:1;`;
    d.textContent = sym;
    if (clickable) d.addEventListener('click', () => handleSymbolClick(sym));
    el.appendChild(d);
  });
  requestAnimationFrame(() => {
    const w = el.offsetWidth;
    el.querySelectorAll('.card-symbol').forEach((d, i) => {
      const p = pos[i] || pos[0];
      d.style.fontSize = (p.r * 1.6 * w / 100) + 'px';
    });
  });
}

function renderScores() {
  const list = document.getElementById('scoreList');
  if (!list) return;
  const sorted = [...S.players].sort((a,b) => (S.scores[b.id]||0) - (S.scores[a.id]||0));
  list.innerHTML = '';
  sorted.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'score-item' + (p.id === MY_ID ? ' is-me' : '');
    div.id = 'score-' + p.id;
    const showKickBtn = S.isHost && p.id !== MY_ID && S.phase === 'playing';
    div.innerHTML = `
      <span class="s-rank">${rankEmoji(i)}</span>
      <div class="s-avatar" style="background:${COLORS[p.colorIdx%COLORS.length]}22;color:${COLORS[p.colorIdx%COLORS.length]}">${p.name[0].toUpperCase()}</div>
      <span class="s-name">${esc(p.name)}</span>
      ${showKickBtn ? `<button class="s-kick-btn" data-id="${p.id}" data-name="${esc(p.name)}">👢</button>` : ''}
      <span class="s-pts">${S.scores[p.id]||0}</span>
    `;
    if (showKickBtn) {
      div.querySelector('.s-kick-btn').addEventListener('click', e => {
        e.stopPropagation();
        const tid = e.target.dataset.id;
        const tn  = e.target.dataset.name;
        if (confirm(`Expulsar ${tn}?`)) executeKick(tid, tn);
      });
    }
    list.appendChild(div);
  });
}

function renderWaiting() {
  document.getElementById('displayCode').textContent = S.roomCode;
  document.getElementById('roomNameDisplay').textContent = S.roomName;

  // Show edit button only to host
  const editBtn = document.getElementById('btnEditRoomName');
  if (editBtn) { S.isHost ? editBtn.classList.remove('hidden') : editBtn.classList.add('hidden'); }
  const startBtn = document.getElementById('btnStartGame');
  if (startBtn) { S.isHost ? startBtn.classList.remove('hidden') : startBtn.classList.add('hidden'); }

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

  // Non-host: show kick vote buttons for all non-me players
  if (!S.isHost) {
    S.players.forEach((p, i) => {
      if (p.id === MY_ID || i === 0) return; // can't kick host
      // Already rendered — find and add vote button if not host
      // Handled below by re-rendering with vote buttons
    });
  }

  const statusEl = document.getElementById('waitingStatus');
  if (statusEl) statusEl.textContent = S.players.length < 2
    ? '⌛ Aguardando mais jogadores… (mín. 2)'
    : `✓ ${S.players.length} jogador(es) prontos!`;

  if (startBtn) startBtn.disabled = S.players.length < 2;
}

function renderGameOver() {
  const podium = document.getElementById('podium');
  if (!podium) return;
  const sorted = [...S.players].sort((a,b) => (S.scores[b.id]||0) - (S.scores[a.id]||0));
  podium.innerHTML = '';
  sorted.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'podium-row';
    row.style.animationDelay = (i * .1 + .1) + 's';
    row.innerHTML = `
      <span class="p-medal">${MEDALS[i]||'🏅'}</span>
      <span class="p-name">${esc(p.name)}${p.id===MY_ID?' <span style="font-size:.7rem;color:var(--purple2)">(você)</span>':''}</span>
      <span class="p-pts">${S.scores[p.id]||0} pts</span>
    `;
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
    div.className = 'chat-bubble system';
    div.textContent = msg.text;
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
  S.chatLog.push(msg);
  appendChatBubble(msg);
  bcast('chat', msg);
}

function sendChat(text) {
  if (!text.trim()) return;
  const msg = { system: false, author: S.name, authorId: MY_ID, text: text.trim() };
  S.chatLog.push(msg);
  appendChatBubble(msg);
  bcast('chat', msg);
}

function onChatMsg(msg) { S.chatLog.push(msg); appendChatBubble(msg); }

// ─── OVERLAYS / MODALS ───────────────────────────────────────
function showOverlayX()  { document.getElementById('overlayX').classList.remove('hidden'); }
function hideOverlayX()  { document.getElementById('overlayX').classList.add('hidden'); }
function showMatchFlash(msg) {
  const el = document.getElementById('overlayMatch');
  const me = document.getElementById('matchMsg');
  if (el && me) { me.textContent = msg; el.classList.remove('hidden'); setTimeout(()=>el.classList.add('hidden'),1200); }
}
function showToast(msg, dur = 2500) {
  const el = document.getElementById('overlayToast');
  if (!el) return;
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), dur);
}
function showModal(id) { document.getElementById(id)?.classList.remove('hidden'); }
function hideModal(id) { document.getElementById(id)?.classList.add('hidden'); }

// ─── CONFETTI ────────────────────────────────────────────────
function spawnConfetti() {
  const burst = document.getElementById('confettiBurst');
  if (!burst) return;
  burst.innerHTML = '';
  const cols = ['#f5c842','#a259ff','#38ede4','#ff6eb4','#2ecc71','#ff6b35'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div');
    p.className = 'confetti-piece';
    p.style.cssText = `left:${Math.random()*100}%;background:${cols[i%cols.length]};--dur:${2+Math.random()*2}s;--delay:${Math.random()*.8}s;transform:rotate(${Math.random()*360}deg);border-radius:${Math.random()>.5?'50%':'2px'};`;
    burst.appendChild(p);
  }
}

// ─── SCREENS ─────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  document.getElementById(id)?.classList.remove('hidden');
}

function rankEmoji(i) { return ['👑','✦','•','·','·','·'][i] || '·'; }
function esc(str)      { return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

// ─── JOIN ROOM HELPER ────────────────────────────────────────
async function joinRoom(code) {
  const name = document.getElementById('playerName')?.value.trim();
  if (!name) return focusShake('playerName');
  if (!code || code.length !== 4) return focusShake('joinCode');
  localStorage.setItem('findit_name', name);

  S.name     = name;
  S.isHost   = false;
  S.roomCode = code.toUpperCase();
  S.phase    = 'waiting';
  S.chatLog  = [];
  S.myColorIdx = (Math.random() * COLORS.length) | 0;

  joinChannel(S.roomCode);
  await sleep(400);
  bcast('state', { join: { id: MY_ID, name, colorIdx: S.myColorIdx } });

  showScreen('screen-waiting');
  document.getElementById('displayCode').textContent = S.roomCode;
  showToast('Entrando na sala ' + S.roomCode + '…');
}

// ─── LEAVE ───────────────────────────────────────────────────
function leaveRoom() {
  if (S.isHost) closeRoomAnnouncement();
  if (channel)  { channel.unsubscribe(); channel = null; }
  S = { ...S, roomCode: '', roomName: 'Sala sem nome', isHost: false, players: [], scores: {}, chatLog: [], phase: 'lobby', centerCard: [], myCard: [], playerCards: {}, pile: [], deckRemaining: 0, blocked: false };
  showScreen('screen-home');
  document.getElementById('chatMessages').innerHTML = '';
}

// ─── HELPERS ─────────────────────────────────────────────────
function randCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:4}, ()=>c[(Math.random()*c.length)|0]).join('');
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function focusShake(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus(); el.style.borderColor = '#ff3b3b'; el.style.animation = 'shake .4s ease';
  setTimeout(() => { el.style.borderColor = ''; el.style.animation = ''; }, 500);
}

// ─── BOOT ────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  await sleep(1800);

  const ready = initSupabase();
  if (!ready) showToast('⚠️ Supabase não configurado. Veja o README.', 8000);
  else joinLobbyChannel();

  showScreen('screen-home');
  renderLobbyList();

  const saved = localStorage.getItem('findit_name');
  if (saved) document.getElementById('playerName').value = saved;

  // ── Home ──
  document.getElementById('btnCreate').addEventListener('click', async () => {
    const name = document.getElementById('playerName').value.trim();
    if (!name) return focusShake('playerName');
    localStorage.setItem('findit_name', name);

    S.name      = name;
    S.isHost    = true;
    S.myColorIdx = 0;
    S.players   = [{ id: MY_ID, name, colorIdx: 0 }];
    S.scores    = { [MY_ID]: 0 };
    S.phase     = 'waiting';
    S.chatLog   = [];
    S.roomCode  = randCode();
    S.roomName  = 'Sala sem nome';

    joinChannel(S.roomCode);
    // Listen for joins and claims on the host side
    channel.on('broadcast', { event: 'state' }, ({ payload }) => onRoomState(payload));

    showScreen('screen-waiting');
    document.getElementById('displayCode').textContent = S.roomCode;
    renderWaiting();
    announceRoom();
    showToast('Sala criada! Código: ' + S.roomCode);
  });

  document.getElementById('btnJoin').addEventListener('click', () => {
    const code = document.getElementById('joinCode').value.trim().toUpperCase();
    joinRoom(code);
  });

  document.getElementById('btnRefreshLobby').addEventListener('click', () => {
    document.getElementById('lobbyList').innerHTML = '<div class="lobby-empty">Atualizando…</div>';
    setTimeout(renderLobbyList, 300);
  });

  // ── Waiting ──
  document.getElementById('btnCopyCode').addEventListener('click', () => {
    navigator.clipboard.writeText(S.roomCode).then(() => showToast('Código copiado!'));
  });

  document.getElementById('btnEditRoomName').addEventListener('click', () => {
    document.getElementById('roomNameInput').value = S.roomName === 'Sala sem nome' ? '' : S.roomName;
    document.getElementById('roomNameEditRow').classList.remove('hidden');
    document.getElementById('roomNameInput').focus();
  });

  document.getElementById('btnSaveRoomName').addEventListener('click', () => {
    const val = document.getElementById('roomNameInput').value.trim();
    setRoomName(val || 'Sala sem nome');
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

  // ── Chat ──
  const chatInput = document.getElementById('chatInput');
  document.getElementById('chatSend').addEventListener('click', () => { sendChat(chatInput.value); chatInput.value = ''; });
  chatInput.addEventListener('keydown', e => { if (e.key==='Enter') { sendChat(chatInput.value); chatInput.value=''; } });

  // ── Game Over ──
  document.getElementById('btnPlayAgain').addEventListener('click', () => {
    S.chatLog = []; document.getElementById('chatMessages').innerHTML = '';
    hostStartGame();
  });
  document.getElementById('btnBackMenu').addEventListener('click', leaveRoom);

  // ── Kick modals ──
  document.getElementById('btnVoteSentClose').addEventListener('click', () => hideModal('modalVoteSent'));
  document.getElementById('btnKickedOk').addEventListener('click', () => {
    hideModal('modalKicked');
    leaveRoom();
  });

  // Periodic lobby announce (host)
  setInterval(() => { if (S.isHost && S.phase === 'waiting') announceRoom(); }, 10000);
});
