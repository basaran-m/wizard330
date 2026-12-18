// server.js — Wizard 330 + Дразів multiplayer server (Express + Socket.io)
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const G = require('./gameLogic');

// ── CONFIG ───────────────────────────────────────────────────────────────────
function envMs(name, fallback) {
  const raw = process.env[name];
  const v = Number(raw);
  return raw !== undefined && raw !== '' && Number.isFinite(v) && v >= 0 ? v : fallback;
}
const TRICK_PAUSE_MS = envMs('TRICK_PAUSE_MS', 2500);              // finished trick stays on the table
const QUEUE_PAUSE_MS = envMs('QUEUE_PAUSE_MS', 1000);              // pause after a queue card is picked
const LOBBY_GRACE_MS = envMs('LOBBY_GRACE_MS', 20000);             // lobby seat kept after a disconnect
const EMPTY_ROOM_TTL_MS = envMs('EMPTY_ROOM_TTL_MS', 30 * 60 * 1000); // room deleted after everyone is gone

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const TOTAL_CARDS = 120;          // Stage 1: two 60-card Wizard decks
const STAGE2_DECK = 60;           // Stage 2: one deck, one card kept back to flip
const DEATH_SCORE = 330;
const MAX_NAME_LENGTH = 20;
const MAX_CHAT_LENGTH = 120;
const ROOM_CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O — easy to read out loud
const S2_HAND_STATES = ['s2_lobby', 's2_waiting_trump', 's2_bidding', 's2_dealer_adjust', 's2_playing', 'final_end'];

// ── HTTP ─────────────────────────────────────────────────────────────────────
const app = express();
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.use(express.static(path.join(__dirname, 'public'), {
  // Browsers revalidate on every load, so a redeploy shows up without a hard refresh
  setHeaders: res => res.setHeader('Cache-Control', 'no-cache'),
}));

const server = http.createServer(app);
const io = new Server(server);

const rooms = {};

// ── SMALL HELPERS ────────────────────────────────────────────────────────────
const maxRoundsFor = n => Math.floor(TOTAL_CARDS / Math.max(n, 1));
const maxS2N = n => Math.floor((STAGE2_DECK - 1) / Math.max(n, 1));
const nextPlayer = (room, i) => (i + 1) % room.players.length;
const prevPlayer = (room, i) => (i - 1 + room.players.length) % room.players.length;
const total = obj => Object.values(obj).reduce((s, v) => s + v, 0);
const asObject = x => (x && typeof x === 'object' ? x : {});
const newToken = () => crypto.randomBytes(16).toString('hex');
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const sumOf = list => list.reduce((s, v) => s + v, 0);
const SUIT_SYMBOL = { spades: '♠', hearts: '♥', clubs: '♣', diamonds: '♦' };
const RANK_NAME = { 1: 'Jester', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace', 15: 'Wizard' };
// The super trump right now (null once it's used up for the round)
const liveSuper = room => (room.superTrumpUsed ? null : room.superTrump);
const liveSuper2 = room => (room.s2SuperTrumpUsed ? null : room.s2SuperTrump);
function listNames(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function cleanText(text, maxLength) {
  if (typeof text !== 'string') return '';
  const flat = text.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, maxLength).join('').trim();
}
const cleanName = name => cleanText(name, MAX_NAME_LENGTH);
const cleanCode = code => (typeof code === 'string' ? code.trim().toUpperCase() : '');

function newRoomCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => ROOM_CODE_LETTERS[crypto.randomInt(ROOM_CODE_LETTERS.length)]).join('');
  } while (rooms[code]);
  return code;
}

function valueLabel(v) {
  return { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[v] || String(v);
}

function cardDisplayName(card) {
  if (!card) return '?';
  if (card.type === 'wizard') {
    const v = { star: '*', grape: 'O', bee: 'B', seahorse: 'C' }[card.suit] || card.suit;
    return `Wizard ${v}`;
  }
  if (card.type === 'jester') {
    const v = { hex: 'X', knight: 'N', atlas: 'A', dortmund: 'D' }[card.suit] || card.suit;
    return `Jester ${v}`;
  }
  const val = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[card.value] || card.value;
  const suit = { spades: '♠', hearts: '♥', clubs: '♣', diamonds: '♦' }[card.suit] || card.suit;
  return `${val}${suit}`;
}

// ── ROOM STATE ───────────────────────────────────────────────────────────────
function createRoom(code) {
  return {
    code,
    hostToken: null,        // the room creator stays host, even after the seating reorder
    players: [],            // { token, socketId, connected, name, score, dead, deathCount, reviveCount }
    state: 'lobby',
    numRounds: null,
    gameDeck: [],
    currentRound: 0,
    dealerIndex: 0,
    hands: {},              // queued cards stay in the hand until they're played
    queues: {},             // { playerIndex: [card] } first in, first out — visible to everyone
    trumpCard: null,        // the card flipped from a fresh deck this round
    suitOrder: null,        // { rank, labels, covers } — the round's poset on the suits
    superTrump: null,
    superTrumpUsed: false,  // no super trump left this round (no active toggle, or a total of 0 mod 8)
    toggles: [],            // the toggles that are ON (k values)
    activeToggles: [],      // ON toggles that divide this round's number
    toggleTotal: 0,         // their sum: how many steps the super trump moves when played
    toggleActivity: {},     // { k: rounds it was active } (Дразів included)
    lastTrickReason: null,  // why the last trick was won (shown once all cards are down)
    bids: {},
    tricks: {},
    currentTrick: [],       // [{ playerIndex, card, superTrumpAtPlay, steal }]
    currentPlayerIndex: 0,
    trickLeaderIndex: 0,
    roundScores: [],
    overUnder: 0,
    target: null,
    targetHistory: {},      // { playerIndex: [bool per round] } true = was target that round
    lastTargetFailed: null, // last round's target if they missed their bid, otherwise null
    seatingCards: [],
    totalWizards: 0,
    seenWizards: {},
    roundWizardsPlayed: 0,
    totalJesters: 0,
    seenJesters: {},
    roundJestersPlayed: 0,
    dishonorablePending: null,
    justQueued: {},         // { playerIndex: [cardId] } — picked right after a steal: can't be led until the owner has played another card
    deferredQueues: [],     // [{ playerIndex }] — deferred queues owed next round (public)
    pendingQueueCards: [],  // [{ playerIndex, card }] — this round's random deferred picks,
                            // only shown to their owner until bidding is over
    stats: {},
    finalRanking: null,
    lastTrickWinner: null,
    lastTrickCard: null,
    lastDishonorableSteal: null,
    lastDishonorableNeedsQueue: false,
    lastTensoring: null,
    scoreHistory: {},
    deathRound: {},
    eventLog: [],
    // Stage 2
    stage: 1,
    stage1Scores: null,
    s2DealerIndex: null,
    s2N: null,
    s2TrumpCard: null,
    s2SuperTrump: null,
    s2SuperTrumpUsed: false,
    s2ActiveToggles: [],
    s2ToggleTotal: 0,
    s2LastTrickReason: null,
    s2TrumpValue: null,     // number, 'dealer_choice', or null
    s2Bids: {},
    s2Tricks: {},
    s2Hands: {},
    s2CurrentTrick: [],
    s2CurrentPlayerIndex: 0,
    s2TrickLeaderIndex: 0,
    s2LastTrickWinner: null,
    s2OverUnder: 0,
    s2RoundScore: null,
    s2TiebreakerCards: null,
    finalRankingWithTitles: null,
    // timers (never sent to players)
    timer: null,
    cleanupTimer: null,
    leaveTimers: new Map(),
  };
}

function newPlayer(name) {
  return { token: newToken(), socketId: null, connected: false, name, score: 0, dead: false, deathCount: 0, reviveCount: 0, fainted: false };
}

function addEvent(room, text, type = 'event', sender = null) {
  const entry = { text, type, round: room.currentRound, ts: Date.now() };
  if (sender) entry.sender = sender;
  room.eventLog.push(entry);
  if (room.eventLog.length > 60) room.eventLog = room.eventLog.slice(-60);
}

function initStats(room) {
  room.players.forEach((_, i) => {
    room.stats[i] = { fails: 0, wizards: 0, jesters: 0, superTrumps: 0, queues: 0, steals: 0, targeted: 0, targetFails: 0, faints: 0 };
    room.queues[i] = [];
    room.targetHistory[i] = [];
    room.scoreHistory[i] = [];
  });
}

// The creator is host. If they're offline, the first connected player can act for them.
function hostIndex(room) {
  const host = room.players.findIndex(p => p.token === room.hostToken);
  if (host !== -1 && room.players[host].connected) return host;
  const firstOnline = room.players.findIndex(p => p.connected);
  return firstOnline !== -1 ? firstOnline : host;
}

// What everyone may see. Hands, hidden queue picks and playable cards are added per player.
function roomSummary(room) {
  return {
    code: room.code,
    hostIndex: hostIndex(room),
    maxRounds: maxRoundsFor(room.players.length),
    players: room.players.map(p => ({
      name: p.name,
      score: p.score,
      dead: p.dead,
      deathCount: p.deathCount,
      reviveCount: p.reviveCount,
      fainted: p.fainted,
      connected: p.connected,
    })),
    state: room.state,
    numRounds: room.numRounds,
    currentRound: room.currentRound,
    dealerIndex: room.dealerIndex,
    trumpCard: room.trumpCard,
    suitOrder: room.suitOrder,
    superTrump: room.superTrump,
    superTrumpUsed: room.superTrumpUsed,
    // What the super trump becomes the next time it's played (null = nothing: it's used up)
    nextSuperTrump: room.superTrumpUsed ? null : G.moveSuperTrump(room.superTrump, room.toggleTotal),
    toggles: room.toggles,
    activeToggles: room.activeToggles,
    toggleTotal: room.toggleTotal,
    toggleActivity: room.toggleActivity,
    roundDivisors: room.currentRound ? G.divisors(room.currentRound) : [],
    lastTrickReason: room.lastTrickReason,
    bids: room.bids,
    tricks: room.tricks,
    currentTrick: room.currentTrick,
    currentPlayerIndex: room.currentPlayerIndex,
    trickLeaderIndex: room.trickLeaderIndex,
    roundScores: room.roundScores,
    overUnder: room.overUnder,
    target: room.target,
    seatingCards: room.seatingCards,
    totalWizards: room.totalWizards,
    seenWizards: room.seenWizards,
    roundWizardsPlayed: room.roundWizardsPlayed,
    totalJesters: room.totalJesters,
    seenJesters: room.seenJesters,
    roundJestersPlayed: room.roundJestersPlayed,
    dishonorablePending: room.dishonorablePending,
    justQueued: room.justQueued,
    deferredQueues: room.deferredQueues.map(d => ({ playerIndex: d.playerIndex })),
    // How many hidden deferred-queue cards each player has (the cards themselves stay private)
    pendingQueueCounts: room.pendingQueueCards.reduce((m, q) => {
      m[q.playerIndex] = (m[q.playerIndex] || 0) + 1;
      return m;
    }, {}),
    stats: room.stats,
    finalRanking: room.finalRanking,
    stage1WinText: room.stage1WinText || null,
    lastTrickWinner: room.lastTrickWinner,
    lastTrickCard: room.lastTrickCard,
    lastDishonorableSteal: room.lastDishonorableSteal,
    lastDishonorableNeedsQueue: room.lastDishonorableNeedsQueue,
    lastTensoring: room.lastTensoring,
    queues: room.queues,
    eventLog: room.eventLog,
    // Stage 2
    stage: room.stage,
    stage1Scores: room.stage1Scores,
    s2DealerIndex: room.s2DealerIndex,
    s2N: room.s2N,
    s2MaxN: maxS2N(room.players.length),
    s2TrumpCard: room.s2TrumpCard,
    s2SuperTrump: room.s2SuperTrump,
    s2SuperTrumpUsed: room.s2SuperTrumpUsed,
    s2NextSuperTrump: room.s2SuperTrumpUsed ? null : G.moveSuperTrump2(room.s2SuperTrump, room.s2ToggleTotal),
    s2ActiveToggles: room.s2ActiveToggles,
    s2ToggleTotal: room.s2ToggleTotal,
    s2Divisors: room.s2N ? G.divisors(room.s2N) : [],
    s2LastTrickReason: room.s2LastTrickReason,
    s2TrumpValue: room.s2TrumpValue,
    s2Bids: room.s2Bids,
    s2Tricks: room.s2Tricks,
    s2CurrentTrick: room.s2CurrentTrick,
    s2CurrentPlayerIndex: room.s2CurrentPlayerIndex,
    s2TrickLeaderIndex: room.s2TrickLeaderIndex,
    s2LastTrickWinner: room.s2LastTrickWinner,
    s2OverUnder: room.s2OverUnder,
    s2RoundScore: room.s2RoundScore,
    s2TiebreakerCards: room.s2TiebreakerCards,
    finalRankingWithTitles: room.finalRankingWithTitles,
  };
}

// Stage 1: which cards the player may play right now, in rule order:
//  1. follow suit
//  2. a card picked to queue right after a steal can't be led on its owner's next turn: when leading,
//     any card is legal, so they lead another card. When following, nothing changes (rule 3 applies
//     as usual). A revealed deferred card has no such turn: if it's in front, rule 3 forces it at once
//  3. the front queued card must be played if it's one of those cards
//  4. otherwise, if K♥ is winning and the player can play A♥, they must (forced Ace of Hearts)
function playRules(room, idx) {
  const hand = room.hands[idx] || [];
  const trick = room.currentTrick;
  const legal = hand.filter(c => G.isValidPlay(hand, c, trick));
  const leading = trick.length === 0;
  const blocked = new Set(leading ? (room.justQueued[idx] || []) : []);
  let candidates = legal.filter(c => !blocked.has(c.id));
  if (candidates.length === 0) candidates = legal; // safety net: nothing else to lead

  const front = (room.queues[idx] || [])[0];
  if (front && candidates.some(c => c.id === front.id)) {
    return { allowed: candidates.filter(c => c.id === front.id), forced: 'queue' };
  }
  const winner = G.currentTrickWinner(trick, room.suitOrder, liveSuper(room));
  if (winner && winner.card.type === 'normal' && winner.card.suit === 'hearts' && winner.card.value === 13) {
    const aces = candidates.filter(c => c.type === 'normal' && c.suit === 'hearts' && c.value === 14);
    if (aces.length > 0) return { allowed: aces, forced: 'ace' };
  }
  return { allowed: candidates, forced: null };
}

// The cards the player can click right now (computed here so the page and server always agree)
function turnInfo(room, i) {
  const n = room.players.length;
  if (room.state === 'playing' && room.currentPlayerIndex === i &&
      room.currentTrick.length < n && !room.currentTrick.some(p => p.playerIndex === i)) {
    const r = playRules(room, i);
    return { myPlayable: r.allowed.map(c => c.id), myForced: r.forced };
  }
  if (room.state === 's2_playing' && room.s2CurrentPlayerIndex === i &&
      room.s2CurrentTrick.length < n && !room.s2CurrentTrick.some(p => p.playerIndex === i)) {
    const hand = room.s2Hands[i] || [];
    return { myPlayable: hand.filter(c => G.isValidPlay2(hand, c, room.s2CurrentTrick)).map(c => c.id), myForced: null };
  }
  return { myPlayable: [], myForced: null };
}

function broadcast(room) {
  const shared = roomSummary(room);
  const s2Hands = S2_HAND_STATES.includes(room.state);
  room.players.forEach((p, i) => {
    const sock = p.socketId && io.sockets.sockets.get(p.socketId);
    if (!sock) return;
    sock.emit('game_state', {
      ...shared,
      myIndex: i,
      myHand: (s2Hands ? room.s2Hands[i] : room.hands[i]) || [],
      // My own hidden deferred-queue card(s) — never sent to anyone else
      myPendingQueue: room.pendingQueueCards.filter(q => q.playerIndex === i).map(q => q.card),
      ...turnInfo(room, i),
      isHost: i === shared.hostIndex,
    });
  });
}

// Only one pause can be pending per room
function schedule(room, ms, fn) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    room.timer = null;
    try { fn(); } catch (err) { console.error(`[${room.code}] timer error:`, err); }
  }, ms);
}

// ── ROOM LIFECYCLE ───────────────────────────────────────────────────────────
function deleteRoom(room) {
  clearTimeout(room.timer);
  clearTimeout(room.cleanupTimer);
  room.leaveTimers.forEach(t => clearTimeout(t));
  room.leaveTimers.clear();
  if (rooms[room.code] === room) delete rooms[room.code];
  console.log(`[${room.code}] room closed`);
}

// Delete the room once nobody has been connected to it for a while
function updateCleanup(room) {
  if (room.players.some(p => p.connected)) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  } else if (!room.cleanupTimer) {
    room.cleanupTimer = setTimeout(() => deleteRoom(room), EMPTY_ROOM_TTL_MS);
  }
}

// Stage 1 needs players × rounds ≤ 120 cards
function clampRounds(room) {
  if (room.numRounds) room.numRounds = Math.min(room.numRounds, maxRoundsFor(room.players.length));
}

function removeLobbyPlayer(room, token) {
  clearTimeout(room.leaveTimers.get(token));
  room.leaveTimers.delete(token);
  if (room.state !== 'lobby') return;
  const idx = room.players.findIndex(p => p.token === token);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  if (room.hostToken === token) room.hostToken = room.players[0] ? room.players[0].token : null;
  if (room.players.length === 0) return deleteRoom(room);
  clampRounds(room);
  broadcast(room);
}

// ── SEATS & CONNECTIONS ──────────────────────────────────────────────────────
function context(socket) {
  const room = rooms[socket.data.roomCode];
  if (!room) return null;
  const idx = room.players.findIndex(p => p.token === socket.data.token);
  if (idx === -1) return null;
  return { room, idx, player: room.players[idx] };
}

function attach(socket, room, player) {
  // Seat already open in another tab/device → that connection loses it
  if (player.socketId && player.socketId !== socket.id) {
    const old = io.sockets.sockets.get(player.socketId);
    if (old) {
      old.leave(room.code);
      old.data = {};
      old.emit('session_replaced');
    }
  }
  const wasOffline = !player.connected;
  clearTimeout(room.leaveTimers.get(player.token));
  room.leaveTimers.delete(player.token);
  player.socketId = socket.id;
  player.connected = true;
  socket.data.roomCode = room.code;
  socket.data.token = player.token;
  socket.join(room.code);
  socket.emit('joined', { code: room.code, token: player.token, name: player.name });
  if (wasOffline && room.state !== 'lobby') addEvent(room, `✅ ${player.name} is back`, 'event');
  updateCleanup(room);
  broadcast(room);
}

// Give up the seat this socket holds (explicit leave, or before creating/joining another room)
function detach(socket) {
  const c = context(socket);
  socket.data = {};
  if (!c) return;
  const { room, player } = c;
  socket.leave(room.code);
  if (player.socketId !== socket.id) return;
  player.socketId = null;
  player.connected = false;
  if (room.state === 'lobby') return removeLobbyPlayer(room, player.token);
  addEvent(room, `⚠ ${player.name} left the game`, 'event');
  updateCleanup(room);
  broadcast(room);
}

// ── STAGE 1 ──────────────────────────────────────────────────────────────────
function unqueuedCards(room, i) {
  const queued = new Set((room.queues[i] || []).map(c => c.id));
  return (room.hands[i] || []).filter(c => !queued.has(c.id));
}

// Wizard/Jester "seen" tables. A copy is confirmed once it's proven to exist: the counter goes to 1
// on the first sighting of a suit and to 2 only when the same suit is seen twice in one round
// (each physical card can show up at most once per round). `tag` identifies the round.
function noteSeen(room, card, tag) {
  if (card.type !== 'wizard' && card.type !== 'jester') return;
  const isWizard = card.type === 'wizard';
  const table = isWizard ? room.seenWizards : room.seenJesters;
  if (!table[card.suit]) table[card.suit] = { rounds: [], confirmedDistinct: 0 };
  const entry = table[card.suit];
  const timesThisRound = entry.rounds.filter(r => r === tag).length;
  let confirmed = false;
  if (entry.confirmedDistinct === 0) { entry.confirmedDistinct = 1; confirmed = true; }
  else if (entry.confirmedDistinct === 1 && timesThisRound >= 1) { entry.confirmedDistinct = 2; confirmed = true; }
  if (confirmed) {
    if (isWizard) room.totalWizards++;
    else room.totalJesters++;
  }
  entry.rounds.push(tag);
}

function doSeating(room) {
  const cards = G.drawSeatingCards(room.players.length);
  const assigned = room.players.map((player, i) => ({ player, card: cards[i] }));
  assigned.sort((a, b) => G.compareCards(a.card, b.card)); // highest card first
  room.seatingCards = assigned.map(a => ({ player: a.player.name, card: a.card }));
  room.players = assigned.map(a => a.player);
  room.dealerIndex = 0;
  room.state = 'seating';
  console.log(`[${room.code}] game starting: ${room.players.length} players, ${room.numRounds} rounds`);
  broadcast(room);
}

function startRound(room) {
  room.currentRound++;
  const n = room.players.length;
  const round = room.currentRound;
  room.hands = G.dealRound(room.gameDeck, round, n).hands;
  // The round's card comes from a completely new deck. Its rank picks the suit order (poset),
  // its suit labels it, and it is the super trump. The final round has no trump (trivial poset).
  const flipped = G.flipCard();
  room.trumpCard = flipped;
  room.superTrump = { type: flipped.type, suit: flipped.suit, value: flipped.value };
  room.superTrumpUsed = false;
  room.suitOrder = G.suitOrderFor(flipped, round === room.numRounds);
  room.lastTrickReason = null;
  room.bids = {};
  room.tricks = {};
  room.roundWizardsPlayed = 0;
  room.roundJestersPlayed = 0;
  room.lastDishonorableSteal = null;
  room.lastDishonorableNeedsQueue = false;
  room.lastTensoring = null;
  room.lastTrickWinner = null;
  room.lastTrickCard = null;
  room.currentTrick = [];
  room.dishonorablePending = null;
  room.justQueued = {};
  room.pendingQueueCards = [];
  for (let i = 0; i < n; i++) {
    room.tricks[i] = 0;
    room.queues[i] = []; // every queued card was in the hand, so it was played last round
  }

  // Toggles: if the flipped rank d divides the round number n, the (n/d)-toggle flips
  const k = G.toggleToSwitch(flipped, round);
  if (k !== null) {
    const on = room.toggles.includes(k);
    room.toggles = on ? room.toggles.filter(x => x !== k) : [...room.toggles, k].sort((a, b) => a - b);
    addEvent(room, `🔀 The ${k}-toggle is now ${on ? 'OFF' : 'ON'}`, 'toggle');
  }
  room.activeToggles = G.activeToggles(room.toggles, round);
  room.toggleTotal = sumOf(room.activeToggles);
  room.activeToggles.forEach(t => { room.toggleActivity[t] = (room.toggleActivity[t] || 0) + 1; });

  room.target = G.selectTarget(room.players, room.lastTargetFailed, room.targetHistory, room.currentRound);
  room.players.forEach((_, i) => {
    room.targetHistory[i] = [...(room.targetHistory[i] || []), i === room.target];
  });
  if (room.target !== null) room.stats[room.target].targeted++;

  const dealer = room.players[room.dealerIndex].name;
  addEvent(room, `Round ${round} — ${dealer} is dealing`, 'round');
  addEvent(room, round === room.numRounds
    ? `${cardDisplayName(flipped)} flipped: the super trump. The final round has no trump.`
    : `${cardDisplayName(flipped)} flipped: the super trump, and the suit order of the ${RANK_NAME[G.cardRank(flipped)] || G.cardRank(flipped)}`, 'round');
  if (room.activeToggles.length) {
    addEvent(room, `Active toggles: ${listNames(room.activeToggles.map(String))} — the super trump moves ${room.toggleTotal}`, 'toggle');
  }
  if (room.target !== null) addEvent(room, `🎯 Target: ${room.players[room.target].name}`, 'target');

  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
  room.trickLeaderIndex = room.currentPlayerIndex;

  // The flipped card comes from a separate deck, so it doesn't count as seen
  startBidding(room);

  broadcast(room);
}

function startBidding(room) {
  // Deferred queues owed from last round: before bidding, a random card from the stealer's new
  // hand is chosen. Only that player sees it until bidding is over (see revealDeferredQueues).
  const owed = room.deferredQueues;
  room.deferredQueues = [];
  room.pendingQueueCards = [];
  for (const { playerIndex } of owed) {
    const taken = new Set(room.pendingQueueCards.filter(q => q.playerIndex === playerIndex).map(q => q.card.id));
    const options = (room.hands[playerIndex] || []).filter(c => !taken.has(c.id));
    if (options.length === 0) continue;
    const card = options[crypto.randomInt(options.length)];
    room.pendingQueueCards.push({ playerIndex, card });
    addEvent(room, `🎲 A random card from ${room.players[playerIndex].name}'s hand will be queued after bidding`, 'queue');
  }
  room.state = 'bidding';
  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
}

// After bidding: reveal the hidden deferred-queue cards and put them in their owners' queues.
// Unlike a card picked right after a steal, a deferred card isn't "just queued": the queue rule
// applies at once, so if its owner leads the first trick, they must lead it (owner, v1.3.8).
function revealDeferredQueues(room) {
  for (const { playerIndex, card } of room.pendingQueueCards) {
    room.queues[playerIndex].push(card);
    room.stats[playerIndex].queues++;
    addEvent(room, `${room.players[playerIndex].name} queued ${cardDisplayName(card)} (deferred)`, 'queue');
  }
  room.pendingQueueCards = [];
}

function commitPlay(room, idx, card) {
  const current = liveSuper(room);
  const superAtPlay = current ? { ...current } : null;
  const isSuper = G.cardsMatch(card, current);

  room.hands[idx] = room.hands[idx].filter(x => x.id !== card.id);
  room.queues[idx] = (room.queues[idx] || []).filter(x => x.id !== card.id);
  delete room.justQueued[idx]; // they've played since queueing, so the card can be led from now on

  if (card.type === 'wizard') {
    room.stats[idx].wizards++;
    room.roundWizardsPlayed++;
    noteSeen(room, card, room.currentRound);
  }
  if (card.type === 'jester') {
    room.stats[idx].jesters++;
    room.roundJestersPlayed++;
    noteSeen(room, card, room.currentRound);
  }
  if (isSuper) room.stats[idx].superTrumps++;

  // Store the active super trump at the moment this card is played
  const play = { playerIndex: idx, card, superTrumpAtPlay: superAtPlay, steal: false };
  room.currentTrick.push(play);

  // Judged with the super trump as it was when the card was played (before any cycling)
  play.steal = G.isDishonorableSteal(card, room.currentTrick, room.suitOrder, current);
  if (play.steal) {
    room.stats[idx].steals++;
    room.lastDishonorableSteal = { playerIndex: idx, playerName: room.players[idx].name };
    room.lastDishonorableNeedsQueue = false;
    addEvent(room, `⚔ ${room.players[idx].name} played ${cardDisplayName(card)}: a dishonorable steal!`, 'steal');
  }

  // Once played, the super trump moves on by the active toggles' total, or is used up
  if (isSuper) {
    const next = G.moveSuperTrump(current, room.toggleTotal);
    if (!next) {
      room.superTrumpUsed = true;
      addEvent(room, `${cardDisplayName(card)} was the super trump — there's no other super trump this round`, 'toggle');
    } else if (G.cardsMatch(next, current)) {
      addEvent(room, `🔀 The other ${cardDisplayName(next)} is now the super trump`, 'toggle');
    } else {
      room.superTrump = next;
      addEvent(room, `🔀 The super trump moves to ${cardDisplayName(next)}`, 'toggle');
    }
  }

  if (room.currentTrick.length === room.players.length) return resolveTrick(room);
  room.currentPlayerIndex = nextPlayer(room, idx);
  broadcast(room);
}

// One line on why the trick was won (only shown once every card is down)
function trickReason(room, e) {
  const who = `${room.players[e.winner.playerIndex].name} won with ${cardDisplayName(e.winner.card)}`;
  const sym = s => SUIT_SYMBOL[s];
  switch (e.kind) {
    case 'super': return `${who}, the super trump`;
    case 'wizard': return `${who}, the first Wizard`;
    case 'jester': return `${who}: every card was a Jester, so the first one wins`;
    case 'led': return `${who}, the highest ${sym(e.ledSuit)}`;
    case 'above': return `${who}: ${sym(e.topSuits[0])} is above ${sym(e.ledSuit)}`;
    default: return `${who}: ${listNames(e.topSuits.map(sym))} don't beat each other, so the highest value wins`;
  }
}

function resolveTrick(room) {
  const current = liveSuper(room);
  const result = G.explainTrick(room.currentTrick, room.suitOrder, current);
  const win = result.winner;
  const w = win.playerIndex;
  const name = room.players[w].name;
  room.tricks[w]++;
  room.lastTrickWinner = w;
  room.lastTrickCard = win.card;
  room.lastTrickReason = trickReason(room, result);

  room.lastTensoring = G.checkTensoring(room.currentTrick, room.suitOrder, current);
  if (room.lastTensoring) {
    const t = room.lastTensoring;
    addEvent(room, `💥 ${room.players[t.tensorerIndex].name} tensored ${room.players[t.tensoredIndex].name}!`, 'tensor');
  }
  addEvent(room, room.lastTrickReason, 'trick');

  // Won with a dishonorable steal (from any position in the trick) → must queue a card
  if (win.steal) {
    room.lastDishonorableNeedsQueue = true;
    // "Cards left" = tricks left in the round, so queued cards count too
    const tricksLeft = room.hands[w].length;
    if (tricksLeft > 2 && unqueuedCards(room, w).length > 0) {
      room.dishonorablePending = { playerIndex: w };
      room.state = 'queue_select';
      broadcast(room);
      return;
    }
    // 2 or fewer tricks left (or every card left is already queued): deferred to next round
    if (room.currentRound < room.numRounds) {
      room.deferredQueues.push({ playerIndex: w });
      addEvent(room, `${name} must queue a card next round (a random card)`, 'queue');
    } else {
      addEvent(room, `${name}'s queue carries into Дразів, which has no queue`, 'queue');
    }
  }
  room.state = 'playing';
  broadcast(room);
  schedule(room, TRICK_PAUSE_MS, () => finishTrick(room));
}

function finishTrick(room) {
  if (room.state !== 'playing' || room.currentTrick.length < room.players.length) return;
  const w = room.lastTrickWinner;
  room.currentTrick = [];
  room.lastDishonorableSteal = null;
  room.lastDishonorableNeedsQueue = false;
  room.lastTensoring = null;
  room.lastTrickReason = null;
  if (total(room.tricks) >= room.currentRound) return endRound(room);
  room.currentPlayerIndex = w;
  room.trickLeaderIndex = w;
  broadcast(room);
}

// Revival score: 330 + furthest distance from 330 while dead + 20 per missed bid while dead
function revivalScore(room, i) {
  const diedIn = room.deathRound[i] || 0;
  const history = (room.scoreHistory[i] || []).filter(h => h.round > diedIn && h.round <= room.currentRound);
  const maxDist = history.reduce((m, h) => Math.max(m, Math.abs(h.score - DEATH_SCORE)), 0);
  const missed = history.filter(h => h.failed).length;
  return DEATH_SCORE + maxDist + 20 * missed;
}

function endRound(room) {
  const roundResult = [];
  room.players.forEach((p, i) => {
    const bid = room.bids[i];
    const won = room.tricks[i];
    const delta = G.calculateScore(bid, won);
    const failed = bid !== won;
    let newScore = p.score + delta;

    if (failed) room.stats[i].fails++;
    if (room.target === i && failed) room.stats[i].targetFails++;
    room.scoreHistory[i] = room.scoreHistory[i] || [];
    room.scoreHistory[i].push({ round: room.currentRound, score: newScore, failed });

    let deathEvent = null;
    if (newScore === DEATH_SCORE) {
      if (!p.dead) {
        p.dead = true;
        p.deathCount = (p.deathCount || 0) + 1;
        room.deathRound[i] = room.currentRound;
        deathEvent = 'died';
        addEvent(room, `💀 ${p.name} hit 330 and died!`, 'death');
      } else {
        p.dead = false;
        p.reviveCount = (p.reviveCount || 0) + 1;
        newScore = revivalScore(room, i);
        deathEvent = 'revived';
        addEvent(room, `⚡ ${p.name} revived with score ${newScore}!`, 'revival');
      }
    }
    p.score = newScore;
    // Fainting: a missed bid makes a player faint; they stay fainted until everyone has fainted
    let faintEvent = null;
    if (failed && !p.fainted) {
      p.fainted = true;
      room.stats[i].faints++;
      faintEvent = 'fainted';
    }
    roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent, dead: p.dead, faintEvent, fainted: p.fainted });
  });
  const newlyFainted = roundResult.filter(r => r.faintEvent === 'fainted').map(r => room.players[r.playerIndex].name);
  if (newlyFainted.length) addEvent(room, `😵 ${listNames(newlyFainted)} fainted`, 'faint');
  if (room.players.every(p => p.fainted)) {
    room.players.forEach(p => { p.fainted = false; });
    roundResult.forEach(r => { r.faintEvent = 'woke'; r.fainted = false; });
    addEvent(room, '🌅 Everyone has fainted, so everyone wakes up', 'faint');
  }

  // "Not target right after failing" only applies to the very next round
  const t = room.target;
  room.lastTargetFailed = t !== null && room.bids[t] !== room.tricks[t] ? t : null;

  room.roundScores.push(roundResult);
  room.dealerIndex = nextPlayer(room, room.dealerIndex);

  if (room.currentRound >= room.numRounds) return endGame(room);
  room.state = 'round_end';
  broadcast(room);
}

// Sort tied entries by a card draw (highest card first, suit order breaks ties)
function breakTiesByCardDraw(list, sameRank) {
  let pos = 0;
  while (pos < list.length) {
    let end = pos + 1;
    while (end < list.length && sameRank(list[end], list[pos])) end++;
    if (end - pos > 1) {
      const drawn = G.drawSeatingCards(end - pos);
      const group = list.slice(pos, end).map((p, k) => ({ ...p, tiebreakerCard: drawn[k] }));
      group.sort((a, b) => G.compareCards(a.tiebreakerCard, b.tiebreakerCard));
      group.forEach((p, k) => { list[pos + k] = p; });
    }
    pos = end;
  }
  return list;
}

// One line saying who won Stage 1 and why: the players who scored as much or more lost because they're
// fainted or dead, or on the card draw
function stage1WinText(ranking) {
  const w = ranking[0];
  if (!w) return '';
  const others = ranking.slice(1);
  const pts = n => `${n} point${Math.abs(n) === 1 ? '' : 's'}`;
  if (others.length && others.every(r => r.fainted)) {
    return `🏆 ${w.name} wins Stage 1 with ${pts(w.score)}, as the only player who isn't fainted`;
  }
  const rivals = others.filter(r => r.score >= w.score);
  if (!rivals.length) return `🏆 ${w.name} wins Stage 1 with the highest score, ${pts(w.score)}`;
  const fainted = rivals.filter(r => r.fainted);
  const dead = rivals.filter(r => !r.fainted && r.dead && !w.dead);
  const tied = rivals.filter(r => !fainted.includes(r) && !dead.includes(r)); // same group and score: card draw
  const who = group => listNames(group.map(r => `${r.name} (${r.score})`));
  const scored = group => group.every(r => r.score > w.score) ? 'scored more' : group.every(r => r.score === w.score) ? 'scored the same' : 'scored as much or more';
  const are = group => (group.length > 1 ? 'are' : 'is');
  const parts = [];
  if (fainted.length) parts.push(`${who(fainted)} ${scored(fainted)} but ${are(fainted)} fainted`);
  if (dead.length) parts.push(`${who(dead)} ${scored(dead)} but ${are(dead)} dead`);
  if (tied.length) {
    parts.push(`tied with ${listNames(tied.map(r => r.name))} and won the card draw, ${cardDisplayName(w.tiebreakerCard)} against ${listNames(tied.map(r => cardDisplayName(r.tiebreakerCard)))}`);
  }
  return `🏆 ${w.name} wins Stage 1 with ${pts(w.score)}: ${listNames(parts)}`;
}

function endGame(room) {
  room.stage1Scores = room.players.map((p, i) => ({
    playerIndex: i,
    name: p.name,
    score: p.score,
    dead: p.dead,
    fainted: p.fainted,
    deathCount: p.deathCount || 0,
    reviveCount: p.reviveCount || 0,
  }));

  // Stage 1 ranking: not fainted & alive → not fainted & dead → fainted & alive → fainted & dead,
  // then by score; ties broken by a card draw. Only a player who isn't fainted can win.
  const ranked = room.stage1Scores.map(s => ({ ...s }));
  ranked.sort((a, b) => (G.standingTier(a) - G.standingTier(b)) || (b.score - a.score));
  room.finalRanking = breakTiesByCardDraw(ranked, (a, b) => G.standingTier(a) === G.standingTier(b) && a.score === b.score);
  room.stage1WinText = stage1WinText(room.finalRanking);
  addEvent(room, room.stage1WinText, 'win');
  room.state = 'stage1_end';
  console.log(`[${room.code}] stage 1 over — ${room.finalRanking.map(r => `${r.name} ${r.score}`).join(', ')}`);
  broadcast(room);
}

// ── STAGE 2: ДРАЗІВ ──────────────────────────────────────────────────────────
function startStage2(room) {
  room.stage = 2;
  // The card flipped in the final round of Stage 1 is the Stage 2 super trump,
  // even if the toggle moved the super trump during that round.
  room.s2SuperTrump = room.trumpCard
    ? { type: room.trumpCard.type, suit: room.trumpCard.suit, value: room.trumpCard.value }
    : null;
  room.s2SuperTrumpUsed = false;
  room.s2LastTrickReason = null;
  // Дразів's round number is the number of cards each player gets
  room.s2ActiveToggles = G.activeToggles(room.toggles, room.s2N);
  room.s2ToggleTotal = sumOf(room.s2ActiveToggles);
  room.s2ActiveToggles.forEach(t => { room.toggleActivity[t] = (room.toggleActivity[t] || 0) + 1; });
  const { hands, trumpCard, trumpValue } = G.dealStage2(room.players.length, room.s2N);
  room.s2Hands = hands;
  room.s2TrumpCard = trumpCard;
  room.s2TrumpValue = trumpValue;
  room.s2Bids = {};
  room.s2Tricks = {};
  room.s2CurrentTrick = [];
  room.s2RoundScore = null;
  room.s2LastTrickWinner = null;
  room.totalJesters = 0;
  room.seenJesters = {};
  room.roundJestersPlayed = 0;
  room.totalWizards = 0;
  room.seenWizards = {};
  room.roundWizardsPlayed = 0;
  for (let i = 0; i < room.players.length; i++) room.s2Tricks[i] = 0;

  addEvent(room, `Дразів begins! Dealer: ${room.players[room.s2DealerIndex].name}`, 'round');
  if (room.s2ActiveToggles.length) {
    addEvent(room, `Active toggles: ${listNames(room.s2ActiveToggles.map(String))} — the super trump moves ${room.s2ToggleTotal}`, 'toggle');
  }
  if (trumpCard) noteSeen(room, trumpCard, 'S2');

  if (trumpValue === 'dealer_choice') {
    room.state = 's2_waiting_trump';
    room.s2CurrentPlayerIndex = room.s2DealerIndex;
  } else {
    if (trumpValue !== null) addEvent(room, `Trump value: ${valueLabel(trumpValue)}`, 'event');
    else addEvent(room, 'No trump value this round', 'event');
    startS2Bidding(room);
  }
  broadcast(room);
}

function startS2Bidding(room) {
  room.state = 's2_bidding';
  room.s2CurrentPlayerIndex = room.s2DealerIndex; // dealer bids first
}

function startS2Play(room) {
  const sumBids = total(room.s2Bids);
  const dealer = room.s2DealerIndex;
  // The dealer leads when the bids are under, or when the dealer bid 0. Otherwise the player to the dealer's left
  // leads; play goes counter-clockwise, so the dealer plays second.
  room.s2CurrentPlayerIndex = sumBids < room.s2N || room.s2Bids[dealer] === 0 ? dealer : nextPlayer(room, dealer);
  room.s2TrickLeaderIndex = room.s2CurrentPlayerIndex;
  room.s2CurrentTrick = [];
  room.state = 's2_playing';
}

function finishS2Trick(room) {
  if (room.state !== 's2_playing' || room.s2CurrentTrick.length < room.players.length) return;
  const w = room.s2LastTrickWinner;
  room.s2CurrentTrick = [];
  room.s2LastTrickReason = null;
  if (total(room.s2Tricks) >= room.s2N) return endS2Round(room);
  room.s2CurrentPlayerIndex = w;
  room.s2TrickLeaderIndex = w; // winner leads the next trick, play goes counter-clockwise
  broadcast(room);
}

function endS2Round(room) {
  const scores = room.players.map((p, i) => {
    const bid = room.s2Bids[i];
    const won = room.s2Tricks[i];
    const delta = G.calculateScore(bid, won);
    addEvent(room, `${p.name}: bid ${bid}, won ${won} → ${delta > 0 ? '+' : ''}${delta}`, 'event');
    return { playerIndex: i, name: p.name, bid, won, delta };
  });
  room.s2RoundScore = scores;

  const finalData = room.players.map((p, i) => {
    const s1 = room.stage1Scores.find(s => s.playerIndex === i);
    return {
      playerIndex: i,
      name: p.name,
      stage1Score: s1.score,
      stage2Score: scores[i].delta,
      dead: s1.dead,
      deathCount: s1.deathCount || 0,
      reviveCount: s1.reviveCount || 0,
    };
  });

  // Ranked by category, then product; ties broken by a card draw
  let ranked = G.rankFinalScores(finalData);
  ranked = breakTiesByCardDraw(ranked, (a, b) => a.catRank === b.catRank && a.product === b.product);
  ranked = ranked.map(r => ({ ...r, tiebreakerCard: r.tiebreakerCard || null }));

  const s1WinnerIndex = room.finalRanking[0].playerIndex;
  ranked.forEach((r, rank) => {
    const isS1Winner = r.playerIndex === s1WinnerIndex;
    const isFinalWinner = rank === 0;
    const neverDied = r.deathCount === 0;
    const diedNoRevival = r.deathCount > 0 && r.reviveCount === 0;
    let title = null;
    if (isS1Winner && isFinalWinner) title = neverDied ? 'Wizard + Дразів' : 'Super Wizard + Супер Дразів';
    else if (isS1Winner) title = neverDied ? 'Wizard' : 'Super Wizard';
    else if (isFinalWinner) title = diedNoRevival ? 'Super Jester' : 'Jester';
    r.title = title;
  });

  room.finalRankingWithTitles = ranked;
  room.state = 'final_end';
  console.log(`[${room.code}] game over`);
  broadcast(room);
}

// ── SOCKET EVENTS ────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  // Wrap every handler so a bad message can never crash the server (and every game with it)
  const on = (event, handler) => socket.on(event, (payload) => {
    try {
      handler(asObject(payload));
    } catch (err) {
      console.error(`Error handling "${event}":`, err);
      socket.emit('error', 'Something went wrong on the server — please try again');
    }
  });
  const fail = msg => socket.emit('error', msg);
  // This socket's room + seat, if the room is in one of the given states
  const seat = (...states) => {
    const c = context(socket);
    return c && states.includes(c.room.state) ? c : null;
  };

  on('create_room', ({ name }) => {
    const clean = cleanName(name);
    if (!clean) return fail('Please enter your name');
    detach(socket);
    const room = createRoom(newRoomCode());
    rooms[room.code] = room;
    const player = newPlayer(clean);
    room.players.push(player);
    room.hostToken = player.token;
    console.log(`[${room.code}] room created`);
    attach(socket, room, player);
  });

  on('join_room', ({ name, code }) => {
    const clean = cleanName(name);
    if (!clean) return fail('Please enter your name');
    const room = rooms[cleanCode(code)];
    if (!room) return fail('Room not found');
    const current = context(socket);
    if (current && current.room === room) return broadcast(room); // already in (double click)

    const existing = room.players.find(p => sameName(p.name, clean));
    if (room.state === 'lobby' && !existing) {
      if (room.players.length >= MAX_PLAYERS) return fail(`Room full (max ${MAX_PLAYERS})`);
      detach(socket);
      const player = newPlayer(clean);
      room.players.push(player);
      clampRounds(room);
      return attach(socket, room, player);
    }
    // A disconnected player can take their seat back by typing the same name
    // (e.g. from another device). Their old device's saved session stops working.
    if (existing && !existing.connected) {
      detach(socket);
      const fresh = newToken();
      if (room.hostToken === existing.token) room.hostToken = fresh;
      existing.token = fresh;
      return attach(socket, room, existing);
    }
    if (existing) {
      return fail(room.state === 'lobby' ? 'That name is already taken in this room' : `${existing.name} is already connected to this game`);
    }
    return fail('Game already started');
  });

  // Automatic reconnect with the session saved in the browser
  on('rejoin', ({ code, token }) => {
    const room = rooms[cleanCode(code)];
    const player = room && typeof token === 'string' && room.players.find(p => p.token === token);
    if (!player) return socket.emit('rejoin_failed');
    const current = context(socket);
    if (current && current.player !== player) detach(socket);
    attach(socket, room, player);
  });

  on('leave_room', () => detach(socket));

  on('set_num_rounds', ({ numRounds }) => {
    const c = seat('lobby');
    if (!c || c.idx !== hostIndex(c.room)) return;
    const r = Number(numRounds);
    if (!Number.isInteger(r)) return;
    c.room.numRounds = Math.max(1, Math.min(r, maxRoundsFor(c.room.players.length)));
    broadcast(c.room);
  });

  on('start_game', () => {
    const c = seat('lobby');
    if (!c || c.idx !== hostIndex(c.room)) return;
    const { room } = c;
    if (room.players.length < MIN_PLAYERS) return fail(`Need at least ${MIN_PLAYERS} players`);
    const offline = room.players.find(p => !p.connected);
    if (offline) return fail(`${offline.name} is reconnecting — try again in a moment`);
    clampRounds(room);
    if (!room.numRounds) room.numRounds = maxRoundsFor(room.players.length);
    doSeating(room);
  });

  on('confirm_seating', () => {
    const c = seat('seating');
    if (!c || c.idx !== hostIndex(c.room)) return;
    const { room } = c;
    initStats(room);
    room.gameDeck = G.buildGameDeck(room.players.length, room.numRounds).gameDeck;
    room.totalWizards = 0;
    room.seenWizards = {};
    room.totalJesters = 0;
    room.seenJesters = {};
    startRound(room);
  });

  on('place_bid', ({ bid }) => {
    const c = seat('bidding');
    if (!c) return;
    const { room, idx } = c;
    if (idx !== room.currentPlayerIndex || room.bids[idx] !== undefined) return;
    const b = Number(bid);
    if (!Number.isInteger(b) || b < 0 || b > room.currentRound) {
      return fail(`Bid must be a whole number from 0 to ${room.currentRound}`);
    }
    if (idx === room.dealerIndex && total(room.bids) + b === room.currentRound) {
      return fail(`Dealer can't bid ${b} — bids would sum to ${room.currentRound}`);
    }
    room.bids[idx] = b;

    let next = nextPlayer(room, idx);
    let allIn = true;
    for (let k = 0; k < room.players.length; k++) {
      if (room.bids[next] === undefined) { allIn = false; break; }
      next = nextPlayer(room, next);
    }

    if (allIn) {
      room.overUnder = total(room.bids) - room.currentRound;
      const ouText = G.overUnderWord(room.overUnder, room.bids[room.dealerIndex]);
      addEvent(room, `Bidding done — ${ouText}`, 'event');
      revealDeferredQueues(room);
      room.state = 'playing';
      room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
      room.trickLeaderIndex = room.currentPlayerIndex;
    } else {
      room.currentPlayerIndex = next;
    }
    broadcast(room);
  });

  on('play_card', ({ cardId }) => {
    const c = seat('playing');
    if (!c) return;
    const { room, idx } = c;
    if (idx !== room.currentPlayerIndex) return;
    if (room.currentTrick.length >= room.players.length) return; // trick over, waiting for the next
    if (room.currentTrick.some(p => p.playerIndex === idx)) return; // already played this trick
    const card = room.hands[idx].find(x => x.id === cardId);
    if (!card) return fail('That card is not in your hand');

    // Every check happens before anything changes, so a refused card never blocks the player
    const rules = playRules(room, idx);
    if (!rules.allowed.some(x => x.id === card.id)) {
      if (rules.forced === 'queue') return fail(`You must play your queued card (${cardDisplayName(rules.allowed[0])})!`);
      if (rules.forced === 'ace') return fail('You must play the Ace of Hearts — it is forced!');
      if ((room.justQueued[idx] || []).includes(card.id)) return fail("You can't lead the card you just queued — lead another card");
      return fail('Invalid play — must follow suit');
    }
    commitPlay(room, idx, card);
  });

  // Queue pick right after winning a trick with a dishonorable steal
  on('select_queue_card', ({ cardId }) => {
    const c = seat('queue_select');
    if (!c) return;
    const { room, idx } = c;
    if (!room.dishonorablePending || room.dishonorablePending.playerIndex !== idx) return;
    const card = unqueuedCards(room, idx).find(x => x.id === cardId);
    if (!card) return fail('Pick a card from your hand that is not already queued');

    // The card stays in the hand AND is queued; it can't be played on the very next turn
    room.queues[idx].push(card);
    room.stats[idx].queues++;
    room.dishonorablePending = null;
    room.justQueued[idx] = [...(room.justQueued[idx] || []), card.id];
    addEvent(room, `${room.players[idx].name} queued ${cardDisplayName(card)}`, 'queue');
    room.state = 'playing';
    room.currentPlayerIndex = room.lastTrickWinner;
    broadcast(room);
    schedule(room, QUEUE_PAUSE_MS, () => finishTrick(room));
  });

  on('next_round', () => {
    const c = seat('round_end');
    if (!c || c.idx !== c.room.dealerIndex) return;
    startRound(c.room);
  });

  // ── Stage 2 ──
  on('start_stage2', () => {
    const c = seat('stage1_end');
    if (!c || c.idx !== hostIndex(c.room)) return;
    // Stage 1 ties were already broken by a card draw in endGame, so finalRanking[0] is the winner
    c.room.s2DealerIndex = c.room.finalRanking[0].playerIndex;
    c.room.state = 's2_lobby';
    broadcast(c.room);
  });

  on('skip_stage2', () => {
    const c = seat('stage1_end');
    if (!c || c.idx !== hostIndex(c.room)) return;
    c.room.state = 'game_end';
    broadcast(c.room);
  });

  on('s2_set_n', ({ n }) => {
    const c = seat('s2_lobby');
    if (!c || c.idx !== c.room.s2DealerIndex) return;
    const maxN = maxS2N(c.room.players.length);
    if (!Number.isInteger(n) || n < 1 || n > maxN) return fail(`Choose a number from 1 to ${maxN}`);
    c.room.s2N = n;
    startStage2(c.room);
  });

  on('s2_set_trump', ({ value }) => {
    const c = seat('s2_waiting_trump');
    if (!c || c.idx !== c.room.s2DealerIndex) return;
    if (!Number.isInteger(value) || value < 2 || value > 14) return fail('Pick a value from 2 to Ace');
    const { room } = c;
    room.s2TrumpValue = value;
    addEvent(room, `Trump value set to ${valueLabel(value)} by ${room.players[room.s2DealerIndex].name}`, 'event');
    startS2Bidding(room);
    broadcast(room);
  });

  on('s2_place_bid', ({ bid }) => {
    const c = seat('s2_bidding');
    if (!c) return;
    const { room, idx } = c;
    if (idx !== room.s2CurrentPlayerIndex || room.s2Bids[idx] !== undefined) return;
    if (!Number.isInteger(bid) || bid < 0 || bid > room.s2N) return fail(`Bid must be from 0 to ${room.s2N}`);
    room.s2Bids[idx] = bid;

    const n = room.players.length;
    if (Object.keys(room.s2Bids).length >= n) {
      const sumBids = total(room.s2Bids);
      if (sumBids === room.s2N) {
        // The total may not equal n: the dealer must adjust their bid by ±1
        room.state = 's2_dealer_adjust';
        room.s2CurrentPlayerIndex = room.s2DealerIndex;
      } else {
        room.s2OverUnder = sumBids - room.s2N;
        const ouText = G.overUnderWord(sumBids - room.s2N, room.s2Bids[room.s2DealerIndex]);
        addEvent(room, `Дразів bidding done — ${ouText}`, 'event');
        startS2Play(room);
      }
    } else {
      room.s2CurrentPlayerIndex = prevPlayer(room, idx); // next bidder counter-clockwise
    }
    broadcast(room);
  });

  on('s2_dealer_adjust', ({ adjustment }) => {
    const c = seat('s2_dealer_adjust');
    if (!c || c.idx !== c.room.s2DealerIndex) return;
    if (adjustment !== 1 && adjustment !== -1) return;
    const { room } = c;
    const adjusted = room.s2Bids[room.s2DealerIndex] + adjustment;
    if (adjusted < 0 || adjusted > room.s2N) return fail('That would put your bid out of range');
    room.s2Bids[room.s2DealerIndex] = adjusted;
    const sumBids = total(room.s2Bids);
    const ouText = G.overUnderWord(sumBids - room.s2N, room.s2Bids[room.s2DealerIndex]);
    addEvent(room, `Дразів bidding done — ${ouText}`, 'event');
    room.s2OverUnder = sumBids - room.s2N;
    startS2Play(room);
    broadcast(room);
  });

  on('s2_play_card', ({ cardId }) => {
    const c = seat('s2_playing');
    if (!c) return;
    const { room, idx } = c;
    if (idx !== room.s2CurrentPlayerIndex) return;
    if (room.s2CurrentTrick.length >= room.players.length) return;
    if (room.s2CurrentTrick.some(p => p.playerIndex === idx)) return;
    const hand = room.s2Hands[idx];
    const card = hand.find(x => x.id === cardId);
    if (!card) return fail('That card is not in your hand');
    if (!G.isValidPlay2(hand, card, room.s2CurrentTrick)) return fail('Invalid play — must follow led value');

    room.s2Hands[idx] = hand.filter(x => x.id !== card.id);
    if (card.type === 'wizard') {
      room.stats[idx].wizards++;
      room.roundWizardsPlayed++;
      noteSeen(room, card, 'S2');
    }
    if (card.type === 'jester') {
      room.stats[idx].jesters++;
      room.roundJestersPlayed++;
      noteSeen(room, card, 'S2');
    }
    // Super trump snapshot before it moves on
    const current = liveSuper2(room);
    const superAtPlay = current ? { ...current } : null;
    const isSuper = G.cardsMatch(card, current);
    room.s2CurrentTrick.push({ playerIndex: idx, card, superTrumpAtPlay: superAtPlay });
    if (isSuper) {
      room.stats[idx].superTrumps++;
      const next = G.moveSuperTrump2(current, room.s2ToggleTotal);
      if (next) {
        room.s2SuperTrump = next;
        addEvent(room, `🔀 The super trump moves to ${cardDisplayName(next)}`, 'toggle');
      } else {
        room.s2SuperTrumpUsed = true;
        addEvent(room, `${cardDisplayName(card)} was the super trump — there's no other super trump`, 'toggle');
      }
    }

    if (room.s2CurrentTrick.length === room.players.length) {
      const winner = G.currentTrickWinner2(room.s2CurrentTrick, room.s2TrumpValue, liveSuper2(room));
      const w = winner.playerIndex;
      room.s2Tricks[w]++;
      room.s2LastTrickWinner = w;
      room.s2LastTrickReason = `${room.players[w].name} won with ${cardDisplayName(winner.card)}`;
      addEvent(room, room.s2LastTrickReason, 'trick');
      broadcast(room);
      schedule(room, TRICK_PAUSE_MS, () => finishS2Trick(room));
    } else {
      room.s2CurrentPlayerIndex = prevPlayer(room, idx);
      broadcast(room);
    }
  });

  on('send_chat', ({ text }) => {
    const c = context(socket);
    if (!c) return;
    const clean = cleanText(text, MAX_CHAT_LENGTH);
    if (!clean) return;
    addEvent(c.room, clean, 'chat', c.player.name);
    broadcast(c.room);
  });

  socket.on('disconnect', () => {
    const c = context(socket);
    if (!c) return;
    const { room, player } = c;
    if (player.socketId !== socket.id) return;
    player.socketId = null;
    player.connected = false;
    if (room.state === 'lobby') {
      clearTimeout(room.leaveTimers.get(player.token));
      room.leaveTimers.set(player.token, setTimeout(() => {
        if (!player.connected) removeLobbyPlayer(room, player.token);
      }, LOBBY_GRACE_MS));
    } else {
      addEvent(room, `⚠ ${player.name} disconnected — waiting for them to come back`, 'event');
    }
    updateCleanup(room);
    broadcast(room);
  });
});

// ── START ────────────────────────────────────────────────────────────────────
function start(port = process.env.PORT || 3000) {
  return new Promise(resolve => {
    server.listen(port, () => {
      console.log(`Wizard 330 server on port ${server.address().port}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  start();
  // Railway sends SIGTERM before a redeploy/restart; games live in memory and will be lost
  process.on('SIGTERM', () => {
    for (const room of Object.values(rooms)) {
      addEvent(room, '⚠ The server is restarting — this game will end', 'event');
      broadcast(room);
    }
    setTimeout(() => process.exit(0), 500);
  });
}

module.exports = { app, server, io, rooms, start };
