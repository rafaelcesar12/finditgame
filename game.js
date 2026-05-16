/* ============================================================
   FIND IT! — game.js
   Dobble engine + Supabase Realtime multiplayer
   ============================================================ */

// ─── CONFIG ────────────────────────────────────────────────
// Replace these with your own Supabase project URL and anon key.
// See README.md for setup instructions.
const SUPABASE_URL  = window.SUPABASE_URL  || 'https://zqqcaqwopkiyekmezglw.supabase.co';
const SUPABASE_ANON = window.SUPABASE_ANON || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpxcWNhcXdvcGtpeWVrbWV6Z2x3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg4ODQ1MzMsImV4cCI6MjA5NDQ2MDUzM30.rAe4lPkYAIqf7IAYH3ohsPWCAS78CtwsfNiUcZq7Dus';

// ─── SUPABASE CLIENT ────────────────────────────────────────
let sb = null;
let channel = null;

function initSupabase() {
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
    return true;
  } catch (e) {
    console.error('Supabase init failed:', e);
    return false;
  }
}

// ─── DOBBLE MATH ENGINE ─────────────────────────────────────
const ORDER = 7;                                 // projective plane order
const PER_CARD = ORDER + 1;                      // 8 symbols/card
const TOTAL_CARDS = ORDER * ORDER + ORDER + 1;   // 57 cards

function buildDobbleDeck() {
  const cards = [];

  // Card 0: symbols 0..ORDER
  cards.push(range(ORDER + 1));

  // Cards 1..ORDER  →  {0} ∪ {row i of 7×7 block}
  for (let i = 0; i < ORDER; i++) {
    const c = [0];
    for (let j = 0; j < ORDER; j++) c.push(ORDER + 1 + i * ORDER + j);
    cards.push(c);
  }

  // Cards (ORDER+1)..(ORDER²+ORDER)  →  projective plane rows
  for (let i = 0; i < ORDER; i++) {
    for (let j = 0; j < ORDER; j++) {
      const c = [i + 1];
      for (let k = 0; k < ORDER; k++) {
        c.push(ORDER + 1 + k * ORDER + ((i * k + j) % ORDER));
      }
      cards.push(c);
    }
  }

  return cards;       // 57 cards, each is an array of 8 symbol-indices
}

function range(n) { return Array.from({ length: n }, (_, i) => i); }

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── SYMBOL LIBRARY (57 unique decorative emoji) ─────────────
const SYMBOL_POOL = [
  '🌸','🌺','🌻','🌹','🌷','🌼','🌿','🍀',
  '🦋','🐝','🦚','🦜','🦢','🦩','🕊️','🦄',
  '💎','💍','🔮','🪄','🌙','☀️','🌈','⭐',
  '🍓','🍇','🍑','🍒','🫐','🍋','🥝','🍊',
  '🎨','🎭','🎪','🎠','🎡','🎢','🎈','🎀',
  '🏵️','🎗️','🎆','🎇','✨','💫','⚡','🌟',
  '🐬','🦊','🐼','🦁','🐠','🌊','🔥','❄️',
  '🍄',
];  // 57 symbols — one per unique index in the projective plane

// ─── SESSION STATE ──────────────────────────────────────────
const MY_ID   = 'pid_' + Math.random().toString(36).slice(2, 10);
const COLORS   = ['#e74c3c','#e67e22','#2ecc71','#3498db','#9b59b6','#1abc9c'];
const MEDALS   = ['🥇','🥈','🥉','🏅','🏅','🏅'];

let S = {
  name:       '',
  roomCode:   '',
  isHost:     false,
  players:    [],    // [{id,name,colorIdx}]
  scores:     {},    // {playerId: int}
  chatLog:    [],    // [{system,author,authorId,text}]

  // game state (mirrored from host broadcast)
  deck:          [],   // array of mapped cards (arrays of symbols)
  centerCard:    [],
  myCard:        [],
  deckRemaining: 0,

  blocked:    false,
  myColorIdx: 0,
};

// ─── SUPABASE REALTIME CHANNEL ──────────────────────────────
function joinChannel(roomCode) {
  if (channel) channel.unsubscribe();

  channel = sb.channel('room:' + roomCode, {
    config: { presence: { key: MY_ID } }
  });

  channel
    .on('broadcast', { event: 'state' }, ({ payload }) => onRoomState(payload))
    .on('broadcast', { event: 'chat'  }, ({ payload }) => onChatMsg(payload))
    .on('presence', { event: 'sync'   }, ()            => {})
    .subscribe();
}

function broadcast(event, payload) {
  if (!channel) return;
  channel.send({ type: 'broadcast', event, payload });
}

// ─── HOST: builds & broadcasts full room state ───────────────
function hostBroadcastState(patch = {}) {
  const payload = {
    players:    S.players,
    scores:     S.scores,
    phase:      S.phase,
    centerCard: S.centerCard,
    playerCards: S.playerCards,   // {playerId: card}
    deckRemaining: S.deckRemaining,
    ...patch,
  };
  broadcast('state', payload);
}

// ─── CLIENT: receives state update ──────────────────────────
function onRoomState(payload) {
  S.players      = payload.players      || S.players;
  S.scores       = payload.scores       || S.scores;
  S.phase        = payload.phase        || S.phase;
  S.deckRemaining = payload.deckRemaining ?? S.deckRemaining;

  if (payload.centerCard)  S.centerCard = payload.centerCard;
  if (payload.playerCards) S.myCard     = payload.playerCards[MY_ID] || S.myCard;

  if (payload.phase === 'playing') {
    showScreen('screen-game');
    renderGame();
  } else if (payload.phase === 'waiting') {
    showScreen('screen-waiting');
    renderWaiting();
  } else if (payload.phase === 'gameover') {
    showScreen('screen-gameover');
    renderGameOver();
  }

  // If someone else scored, show flash
  if (payload.lastMatch && payload.lastMatch.id !== MY_ID) {
    showMatchFlash(payload.lastMatch.name);
  }

  renderScores();
  updateDeckCount();
}

function onChatMsg(msg) {
  S.chatLog.push(msg);
  appendChatBubble(msg);
}

// ─── GAME LOGIC ──────────────────────────────────────────────
function initDeck() {
  const indices  = buildDobbleDeck();          // 57 cards of symbol indices
  const symMap   = shuffle(SYMBOL_POOL);        // randomize which emoji → which index
  return indices.map(card => card.map(i => symMap[i % symMap.length]));
}

function hostStartGame() {
  const deck = shuffle(initDeck());
  const players = S.players;

  // First card → center; one card per player; rest → pile
  S.centerCard  = deck[0];
  S.playerCards = {};
  players.forEach((p, i) => {
    S.playerCards[p.id] = deck[1 + i];
  });
  const pile = deck.slice(1 + players.length);
  S.pile = pile;
  S.deckRemaining = pile.length;
  S.scores = Object.fromEntries(players.map(p => [p.id, 0]));
  S.phase = 'playing';

  // Store my own card
  S.myCard = S.playerCards[MY_ID];

  hostBroadcastState({ phase: 'playing' });
  broadcastSystemChat('🎮 O jogo começou! Boa sorte!');

  showScreen('screen-game');
  renderGame();
}

function handleSymbolClick(symbol) {
  if (S.blocked || S.phase !== 'playing') return;

  const match = S.centerCard.includes(symbol);

  if (match) {
    // ─ Correct ─
    S.blocked = true;
    S.scores[MY_ID] = (S.scores[MY_ID] || 0) + 1;

    // New state: old center → winner's next card; pull new center from pile
    if (S.isHost) {
      // Host manages pile
      S.playerCards[MY_ID] = S.centerCard;  // winner takes old center
      if (S.pile && S.pile.length > 0) {
        S.centerCard = S.pile.shift();
        S.deckRemaining = S.pile.length;
      } else {
        S.centerCard = null;
      }
      S.myCard = S.playerCards[MY_ID];

      const gameOver = !S.centerCard;
      hostBroadcastState({
        phase: gameOver ? 'gameover' : 'playing',
        lastMatch: { id: MY_ID, name: S.name },
      });

      if (gameOver) {
        broadcastSystemChat('🏁 Baralho esgotado! Fim de jogo!');
        setTimeout(() => { showScreen('screen-gameover'); renderGameOver(); }, 800);
      }
    } else {
      // Non-host: tell host we clicked
      broadcast('state', {
        claimMatch: { playerId: MY_ID, playerName: S.name, symbol }
      });
    }

    showMatchFlash('Você acertou!');
    setTimeout(() => { S.blocked = false; renderGame(); }, 1200);

  } else {
    // ─ Wrong ─
    S.blocked = true;
    const card = document.getElementById('playerCard');
    if (card) { card.classList.add('wrong'); card.classList.add('blocked'); }
    showOverlayX();
    setTimeout(() => {
      hideOverlayX();
      if (card) { card.classList.remove('wrong'); card.classList.remove('blocked'); }
      S.blocked = false;
    }, 1000);
  }
}

// ─── HOST: handle match claims from other players ────────────
function onMatchClaim(payload) {
  const { playerId, playerName, symbol } = payload.claimMatch;
  if (!S.centerCard.includes(symbol)) return; // validate

  S.scores[playerId] = (S.scores[playerId] || 0) + 1;
  S.playerCards[playerId] = S.centerCard;

  if (S.pile && S.pile.length > 0) {
    S.centerCard = S.pile.shift();
    S.deckRemaining = S.pile.length;
  } else {
    S.centerCard = null;
  }

  const gameOver = !S.centerCard;
  hostBroadcastState({
    phase: gameOver ? 'gameover' : 'playing',
    lastMatch: { id: playerId, name: playerName },
  });

  broadcastSystemChat(`⭐ ${playerName} acertou!`);
  if (gameOver) {
    broadcastSystemChat('🏁 Fim de jogo!');
    setTimeout(() => { showScreen('screen-gameover'); renderGameOver(); }, 800);
  }
}

// ─── RENDER ──────────────────────────────────────────────────
function renderGame() {
  document.getElementById('gtbCode').textContent = S.roomCode;
  renderCardEl('centerCard', S.centerCard, false);
  renderCardEl('playerCard', S.myCard, true);
  renderScores();
  updateDeckCount();
  scrollChatBottom();
}

const POSITIONS_8 = [
  { cx: 50, cy: 50, r: 17 },
  { cx: 24, cy: 26, r: 13 },
  { cx: 76, cy: 26, r: 13 },
  { cx: 24, cy: 74, r: 13 },
  { cx: 76, cy: 74, r: 13 },
  { cx: 50, cy: 16, r: 12 },
  { cx: 50, cy: 84, r: 12 },
  { cx: 14, cy: 50, r: 11 },
];

function cardPositions(n) {
  if (n === 8) return POSITIONS_8;
  const pos = [{ cx: 50, cy: 50, r: 18 }];
  const radii = [0, 28, 42];
  const counts = [1, 4, 3];
  let placed = 1, ring = 0;
  while (placed < n) {
    ring++;
    const rr = radii[ring] || 30 + ring * 14;
    const cnt = Math.min(n - placed, counts[ring] || ring * 6);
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
    // Convert percentages to px-like positioning within the circle element
    const fontSize = p.r * 1.6;
    d.style.cssText = `
      left:${p.cx - p.r}%;
      top:${p.cy - p.r}%;
      width:${p.r * 2}%;
      height:${p.r * 2}%;
      font-size:${fontSize * (el.offsetWidth / 100)}px;
      line-height:1;
    `;
    d.textContent = sym;
    if (clickable) d.addEventListener('click', () => handleSymbolClick(sym));
    el.appendChild(d);
  });

  // Recalculate font sizes after layout
  requestAnimationFrame(() => {
    const elW = el.offsetWidth;
    el.querySelectorAll('.card-symbol').forEach((d, i) => {
      const p = pos[i] || pos[0];
      d.style.fontSize = (p.r * 1.6 * elW / 100) + 'px';
    });
  });
}

function renderScores() {
  const list = document.getElementById('scoreList');
  if (!list) return;
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  list.innerHTML = '';
  sorted.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'score-item' + (p.id === MY_ID ? ' is-me' : '');
    div.id = 'score-' + p.id;
    div.innerHTML = `
      <span class="s-rank">${rankEmoji(i)}</span>
      <div class="s-avatar" style="background:${COLORS[p.colorIdx % COLORS.length]}22;color:${COLORS[p.colorIdx % COLORS.length]}">${p.name[0].toUpperCase()}</div>
      <span class="s-name">${esc(p.name)}</span>
      <span class="s-pts">${S.scores[p.id] || 0}</span>
    `;
    list.appendChild(div);
  });
}

function renderWaiting() {
  document.getElementById('displayCode').textContent = S.roomCode;
  document.getElementById('gtbCode') && (document.getElementById('gtbCode').textContent = S.roomCode);

  const container = document.getElementById('waitingPlayers');
  if (!container) return;
  container.innerHTML = '';
  S.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-item';
    div.innerHTML = `
      <div class="player-avatar" style="background:${COLORS[p.colorIdx%COLORS.length]}22;color:${COLORS[p.colorIdx%COLORS.length]}">${p.name[0].toUpperCase()}</div>
      <span class="player-name">${esc(p.name)}</span>
      ${i === 0 ? '<span class="host-badge">Host</span>' : ''}
      ${p.id === MY_ID ? '<span class="me-badge">Você</span>' : ''}
    `;
    container.appendChild(div);
  });

  const status = document.getElementById('waitingStatus');
  const btnStart = document.getElementById('btnStartGame');

  if (S.players.length < 2) {
    if (status) status.textContent = '⌛ Aguardando mais jogadores... (mínimo 2)';
    if (btnStart) btnStart.disabled = true;
  } else {
    if (status) status.textContent = `✓ ${S.players.length} jogador(es) prontos!`;
    if (btnStart) btnStart.disabled = false;
  }

  if (S.isHost && btnStart) btnStart.classList.remove('hidden');
}

function renderGameOver() {
  const podium = document.getElementById('podium');
  if (!podium) return;
  const sorted = [...S.players].sort((a, b) => (S.scores[b.id] || 0) - (S.scores[a.id] || 0));
  podium.innerHTML = '';
  sorted.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'podium-row';
    row.style.animationDelay = (i * 0.1 + 0.1) + 's';
    row.innerHTML = `
      <span class="p-medal">${MEDALS[i] || '🏅'}</span>
      <span class="p-name">${esc(p.name)}${p.id === MY_ID ? ' <span style="font-size:.7rem;color:var(--purple2)">(você)</span>' : ''}</span>
      <span class="p-pts">${S.scores[p.id] || 0} pts</span>
    `;
    podium.appendChild(row);
  });

  spawnConfetti();

  if (S.isHost) {
    document.getElementById('btnPlayAgain') && document.getElementById('btnPlayAgain').classList.remove('hidden');
  }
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
    const colorIdx = S.players.findIndex(p => p.id === msg.authorId);
    const color = COLORS[colorIdx >= 0 ? colorIdx % COLORS.length : 0];
    div.innerHTML = `<div class="cb-author" style="color:${color}">${esc(msg.author)}</div><div class="cb-text">${esc(msg.text)}</div>`;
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
  broadcast('chat', msg);
}

function sendChat(text) {
  if (!text.trim()) return;
  const msg = { system: false, author: S.name, authorId: MY_ID, text: text.trim() };
  S.chatLog.push(msg);
  appendChatBubble(msg);
  broadcast('chat', msg);
}

// ─── OVERLAYS ────────────────────────────────────────────────
function showOverlayX() {
  document.getElementById('overlayX').classList.remove('hidden');
}
function hideOverlayX() {
  document.getElementById('overlayX').classList.add('hidden');
}
function showMatchFlash(msg) {
  const el = document.getElementById('overlayMatch');
  const msgEl = document.getElementById('matchMsg');
  if (el && msgEl) {
    msgEl.textContent = msg;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 1200);
  }
}
function showToast(msg, duration = 2500) {
  const el = document.getElementById('overlayToast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), duration);
}

// ─── CONFETTI ────────────────────────────────────────────────
function spawnConfetti() {
  const burst = document.getElementById('confettiBurst');
  if (!burst) return;
  burst.innerHTML = '';
  const colors = ['#f5c842','#a259ff','#38ede4','#ff6eb4','#2ecc71','#ff6b35'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div');
    p.className = 'confetti-piece';
    p.style.cssText = `
      left:${Math.random() * 100}%;
      background:${colors[i % colors.length]};
      --dur:${2 + Math.random() * 2}s;
      --delay:${Math.random() * 0.8}s;
      transform:rotate(${Math.random() * 360}deg);
      border-radius:${Math.random() > 0.5 ? '50%' : '2px'};
    `;
    burst.appendChild(p);
  }
}

// ─── SCREEN MANAGEMENT ───────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function rankEmoji(i) {
  return ['👑','✦','•','·','·','·'][i] || '·';
}

function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

// ─── BOOT + EVENT WIRING ─────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  // Simulate splash
  await sleep(1800);

  const ready = initSupabase();
  if (!ready) {
    showToast('⚠️ Supabase não configurado. Veja o README.', 8000);
  }

  showScreen('screen-home');

  // Prefill name if saved
  const saved = localStorage.getItem('findit_name');
  if (saved) document.getElementById('playerName').value = saved;

  // ── Home buttons ──
  document.getElementById('btnCreate').addEventListener('click', async () => {
    const name = document.getElementById('playerName').value.trim();
    if (!name) return focusShake('playerName');
    localStorage.setItem('findit_name', name);

    S.name   = name;
    S.isHost = true;
    S.myColorIdx = 0;
    S.players = [{ id: MY_ID, name, colorIdx: 0 }];
    S.scores  = { [MY_ID]: 0 };
    S.phase   = 'waiting';
    S.chatLog = [];
    S.roomCode = randCode();

    joinChannel(S.roomCode);
    setupHostListener();

    showScreen('screen-waiting');
    document.getElementById('displayCode').textContent = S.roomCode;
    renderWaiting();
    showToast('Sala criada! Compartilhe o código com seus amigos.');
  });

  document.getElementById('btnJoin').addEventListener('click', async () => {
    const name = document.getElementById('playerName').value.trim();
    const code = document.getElementById('joinCode').value.trim().toUpperCase();
    if (!name) return focusShake('playerName');
    if (code.length !== 4) return focusShake('joinCode');
    localStorage.setItem('findit_name', name);

    S.name    = name;
    S.isHost  = false;
    S.roomCode = code;
    S.phase   = 'waiting';
    S.chatLog = [];

    const colorIdx = (Math.random() * COLORS.length) | 0;
    S.myColorIdx = colorIdx;

    joinChannel(code);

    // Announce presence
    await sleep(400);
    broadcast('state', {
      join: { id: MY_ID, name, colorIdx }
    });

    showScreen('screen-waiting');
    document.getElementById('displayCode').textContent = code;
    // Host will re-broadcast state
    showToast('Entrando na sala ' + code + '…');
  });

  // ── Waiting screen ──
  document.getElementById('btnCopyCode').addEventListener('click', () => {
    navigator.clipboard.writeText(S.roomCode).then(() => showToast('Código copiado!'));
  });

  document.getElementById('btnStartGame').addEventListener('click', () => {
    if (S.players.length < 2) return showToast('Precisa de pelo menos 2 jogadores!');
    hostStartGame();
  });

  document.getElementById('btnLeaveWaiting').addEventListener('click', leaveRoom);

  // ── Chat ──
  const chatInput = document.getElementById('chatInput');
  document.getElementById('chatSend').addEventListener('click', () => {
    sendChat(chatInput.value); chatInput.value = '';
  });
  chatInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { sendChat(chatInput.value); chatInput.value = ''; }
  });

  // ── Game over ──
  document.getElementById('btnPlayAgain').addEventListener('click', () => {
    S.chatLog = [];
    document.getElementById('chatMessages').innerHTML = '';
    hostStartGame();
  });

  document.getElementById('btnBackMenu').addEventListener('click', leaveRoom);
});

// ─── HOST LISTENER ───────────────────────────────────────────
function setupHostListener() {
  // Listen for join requests & match claims
  if (!channel) return;
  channel.on('broadcast', { event: 'state' }, ({ payload }) => {
    if (!S.isHost) return;

    if (payload.join) {
      const p = payload.join;
      if (S.players.find(x => x.id === p.id)) return;
      if (S.players.length >= 6) return;
      S.players.push(p);
      S.scores[p.id] = 0;
      // Re-broadcast updated player list
      hostBroadcastState({ phase: 'waiting' });
      broadcastSystemChat(`${p.name} entrou na sala!`);
      renderWaiting();
    }

    if (payload.claimMatch && S.phase === 'playing') {
      onMatchClaim(payload);
      renderGame();
    }

    if (payload.chatMsg) {
      onChatMsg(payload.chatMsg);
    }
  });
}

// ─── LEAVE ───────────────────────────────────────────────────
function leaveRoom() {
  if (channel) { channel.unsubscribe(); channel = null; }
  S = {
    name: S.name, roomCode: '', isHost: false,
    players: [], scores: {}, chatLog: [],
    deck: [], centerCard: [], myCard: [], deckRemaining: 0,
    blocked: false, myColorIdx: 0,
  };
  showScreen('screen-home');
  document.getElementById('chatMessages').innerHTML = '';
}

// ─── HELPERS ─────────────────────────────────────────────────
function randCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => chars[(Math.random() * chars.length) | 0]).join('');
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function focusShake(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus();
  el.style.borderColor = '#ff3b3b';
  el.style.animation = 'shake 0.4s ease';
  setTimeout(() => { el.style.borderColor = ''; el.style.animation = ''; }, 500);
}
