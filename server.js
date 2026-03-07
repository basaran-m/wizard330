// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  buildGameDeck, drawSeatingCards, dealRound,
  determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isQueueCardPlayable,
  isDishonorableSteal, getTrumpTiers, nextSuperTrumpSuit,
  selectTarget, countWizardsInDeck, checkToggle,
  sortHand, cardsMatch, cardRank, shuffle,
  SUITS, WIZARD_SUITS, JESTER_SUITS,
} = require('./gameLogic');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

const rooms = {};

function createRoom(code) {
  return {
    code,
    players: [],       // { id, name, score, dead, reviveCount, deathCount }
    state: 'lobby',    // lobby | seating | waiting_trump | bidding | queue_select | deferred_queue | playing | round_end | awaiting_revival | game_end
    numRounds: null,
    gameDeck: [],
    remainder: [],
    currentRound: 0,
    dealerIndex: 0,
    hands: {},
    queues: {},        // { playerIndex: [card, ...] } FIFO
    trumpCard: null,
    trumpSuit: null,
    superTrump: null,
    toggleState: false,
    bids: {},
    tricks: {},
    currentTrick: [],
    currentPlayerIndex: 0,
    trickLeaderIndex: 0,
    roundScores: [],
    pendingRevival: null,
    overUnder: 0,
    target: null,              // playerIndex or null
    targetHistory: {},         // { playerIndex: [bool, bool, ...] } true = was target that round
    lastTargetFailed: null,    // playerIndex who was target and failed last round
    consecutiveTarget: {},     // { playerIndex: count }
    seatingCards: [],          // drawn cards for seating
    totalWizards: 0,
    seenWizards: {},
    roundWizardsPlayed: 0,
    dishonorablePending: null, // { playerIndex, cardsLeft } waiting for queue selection
    deferredQueues: [],        // [{ playerIndex }] queues deferred to next round
    stats: {},                 // { playerIndex: { fails, wizards, jesters, superTrumps, queues, steals, targeted, targetFails } }
    finalRanking: null,
    lastTrickWinner: null,
    lastDishonorableSteal: null, // { playerIndex, playerName } for display
    scoreHistory: {},   // { playerIndex: [{round, score, failed}] }
    deathRound: {},     // { playerIndex: round } — round they most recently died
  };
}

function initStats(room) {
  room.players.forEach((_, i) => {
    room.stats[i] = { fails: 0, wizards: 0, jesters: 0, superTrumps: 0, queues: 0, steals: 0, targeted: 0, targetFails: 0 };
    room.queues[i] = [];
    room.targetHistory[i] = [];
    room.scoreHistory[i] = [];
  });
}

function roomSummary(room) {
  return {
    code: room.code,
    players: room.players,
    state: room.state,
    numRounds: room.numRounds,
    currentRound: room.currentRound,
    dealerIndex: room.dealerIndex,
    trumpCard: room.trumpCard,
    trumpSuit: room.trumpSuit,
    superTrump: room.superTrump,
    toggleState: room.toggleState,
    bids: room.bids,
    tricks: room.tricks,
    currentTrick: room.currentTrick,
    currentPlayerIndex: room.currentPlayerIndex,
    trickLeaderIndex: room.trickLeaderIndex,
    roundScores: room.roundScores,
    pendingRevival: room.pendingRevival,
    overUnder: room.overUnder,
    target: room.target,
    seatingCards: room.seatingCards,
    totalWizards: room.totalWizards,
    seenWizards: room.seenWizards,
    roundWizardsPlayed: room.roundWizardsPlayed,
    dishonorablePending: room.dishonorablePending,
    deferredQueues: room.deferredQueues,
    stats: room.stats,
    finalRanking: room.finalRanking,
    lastTrickWinner: room.lastTrickWinner,
    lastDishonorableSteal: room.lastDishonorableSteal,
    scoreHistory: room.scoreHistory,
    deathRound: room.deathRound,
    queues: room.queues,
  };
}

function broadcast(room) {
  const summary = roomSummary(room);
  room.players.forEach((p, i) => {
    const sock = io.sockets.sockets.get(p.id);
    if (sock) {
      sock.emit('game_state', {
        ...summary,
        myIndex: i,
        myHand: room.hands[i] || [],
      });
    }
  });
}

function nextPlayer(room, idx) {
  return (idx + 1) % room.players.length;
}

// ── SEATING ──────────────────────────────────────────────────────────────────
function doSeating(room) {
  const n = room.players.length;
  const cards = drawSeatingCards(n);
  room.seatingCards = cards;

  // Reorder players according to seating cards (highest = index 0 = dealer)
  const newOrder = cards.map((card, rank) => ({
    ...room.players[rank] || room.players[0],
    _seatingCard: card,
    _seatingRank: rank,
  }));

  // We drew n cards, assign one per player in current order then sort
  // Actually: assign one card per current player, sort by card
  const assigned = room.players.map((p, i) => ({ player: p, card: cards[i] }));
  assigned.sort((a, b) => {
    // highest card first
    const rankA = cardRank(a.card);
    const rankB = cardRank(b.card);
    if (rankB !== rankA) return rankB - rankA;
    // tiebreak: lower suitRank index = better
    const suitA = getSuitRank(a.card);
    const suitB = getSuitRank(b.card);
    return suitA - suitB;
  });

  room.seatingCards = assigned.map(a => ({ player: a.player.name, card: a.card }));
  room.players = assigned.map(a => a.player);
  room.dealerIndex = 0;
  room.state = 'seating';
  broadcast(room);
}

function getSuitRank(card) {
  if (card.type === 'normal') return SUITS.indexOf(card.suit);
  if (card.type === 'wizard') return WIZARD_SUITS.indexOf(card.suit);
  if (card.type === 'jester') return JESTER_SUITS.indexOf(card.suit);
  return 99;
}

// ── ROUND START ───────────────────────────────────────────────────────────────
function startRound(room) {
  room.currentRound++;
  const n = room.players.length;
  const shuffled = shuffle(room.gameDeck);

  const { hands, trumpCard, trumpSuit, superTrump } = dealRound(
    shuffled, room.remainder, room.currentRound, n, room.numRounds
  );

  room.hands = hands;
  room.trumpCard = trumpCard;
  room.trumpSuit = trumpSuit;
  room.superTrump = superTrump;
  room.bids = {};
  room.tricks = {};
  room.roundWizardsPlayed = 0;
  room.lastDishonorableSteal = null;
  room.lastTrickWinner = null;
  for (let i = 0; i < n; i++) {
    room.tricks[i] = 0;
    room.queues[i] = room.queues[i] || [];
  }
  room.currentTrick = [];

  // Check toggle
  const toggleTriggered = checkToggle(trumpCard, room.currentRound);
  if (toggleTriggered) room.toggleState = !room.toggleState;

  // Select target
  room.target = selectTarget(room.players, room.lastTargetFailed, room.lastTargetFailed, room.targetHistory);
  if (room.target !== null) {
    room.stats[room.target].targeted++;
    room.targetHistory[room.target] = [...(room.targetHistory[room.target] || []), true];
    // Update others' history
    room.players.forEach((_, i) => {
      if (i !== room.target) {
        room.targetHistory[i] = [...(room.targetHistory[i] || []), false];
      }
    });
  }

  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
  room.trickLeaderIndex = room.currentPlayerIndex;

  if (trumpSuit === 'dealer_choice') {
    room.state = 'waiting_trump';
  } else {
    startBidding(room);
  }

  broadcast(room);
}

function startBidding(room) {
  // Handle deferred queues (from previous round)
  if (room.deferredQueues && room.deferredQueues.length > 0) {
    room.state = 'deferred_queue';
    broadcast(room);
    return;
  }
  room.state = 'bidding';
  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
}

// ── END ROUND ─────────────────────────────────────────────────────────────────
function endRound(room) {
  const n = room.players.length;
  const roundResult = [];
  const revivals = [];

  for (let i = 0; i < n; i++) {
    const bid = room.bids[i];
    const won = room.tricks[i];
    const delta = calculateScore(bid, won);
    const newScore = room.players[i].score + delta;
    const failed = bid !== won;

    if (failed) room.stats[i].fails++;

    // Target tracking
    if (room.target === i && failed) {
      room.lastTargetFailed = i;
      room.stats[i].targetFails++;
    } else {
      if (room.target !== i) {
        // don't update lastTargetFailed if this player wasn't target
      }
    }

    // Record score history before applying death/revival
    room.scoreHistory[i] = room.scoreHistory[i] || [];
    room.scoreHistory[i].push({ round: room.currentRound, score: newScore, failed });

    const deathEvent = checkDeathAndRevival(room, i, newScore);
    if (deathEvent === 'died') {
      room.deathRound[i] = room.currentRound;
    }
    if (deathEvent === 'revived') {
      // Calculate revival score
      const dn = room.deathRound[i] || 0;
      const dm = room.currentRound;
      const history = (room.scoreHistory[i] || []).filter(h => h.round > dn && h.round <= dm);
      const maxDist = history.reduce((max, h) => Math.max(max, Math.abs(h.score - 330)), 0);
      const missedBids = history.filter(h => h.failed).length;
      const revivalScore = 330 + maxDist + 20 * missedBids;
      room.players[i].score = revivalScore;
      roundResult.push({ playerIndex: i, bid, won, delta, newScore: revivalScore, deathEvent, dead: room.players[i].dead, revivalScore });
      revivals.push(i);
      continue;
    }
    room.players[i].score = newScore;
    roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent, dead: room.players[i].dead });
    if (deathEvent === 'revived') revivals.push(i);
  }

  // If target didn't fail, clear lastTargetFailed restriction
  if (room.target !== null) {
    const targetFailed = room.bids[room.target] !== room.tricks[room.target];
    if (!targetFailed) room.lastTargetFailed = null;
  }

  room.roundScores.push(roundResult);
  room.dealerIndex = nextPlayer(room, room.dealerIndex);

  if (room.currentRound >= room.numRounds) {
    endGame(room);
  } else {
    room.state = 'round_end';
    broadcast(room);
  }
}

function checkDeathAndRevival(room, playerIndex, newScore) {
  const DEATH_SCORE = 330;
  const player = room.players[playerIndex];
  if (newScore === DEATH_SCORE) {
    if (!player.dead) {
      player.dead = true;
      player.deathCount = (player.deathCount || 0) + 1;
      return 'died';
    } else {
      player.dead = false;
      player.reviveCount = (player.reviveCount || 0) + 1;
      return 'revived';
    }
  }
  return null;
}

function endGame(room) {
  room.state = 'game_end';
  const ranked = [...room.players].map((p, i) => ({ ...p, originalIndex: i }));
  ranked.sort((a, b) => {
    if (a.dead && !b.dead) return 1;
    if (!a.dead && b.dead) return -1;
    return b.score - a.score;
  });
  room.finalRanking = ranked;
  broadcast(room);
}

// ── SOCKET EVENTS ─────────────────────────────────────────────────────────────
io.on('connection', (socket) => {

  socket.on('create_room', ({ name }) => {
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    const room = createRoom(code);
    rooms[code] = room;
    room.players.push({ id: socket.id, name, score: 0, dead: false, reviveCount: 0, deathCount: 0 });
    socket.join(code);
    socket.roomCode = code;
    socket.emit('room_created', { code });
    broadcast(room);
  });

  socket.on('join_room', ({ name, code }) => {
    const room = rooms[code.toUpperCase()];
    if (!room) return socket.emit('error', 'Room not found');
    if (room.state !== 'lobby') return socket.emit('error', 'Game already started');
    if (room.players.length >= 8) return socket.emit('error', 'Room full (max 8)');
    room.players.push({ id: socket.id, name, score: 0, dead: false, reviveCount: 0, deathCount: 0 });
    socket.join(code.toUpperCase());
    socket.roomCode = code.toUpperCase();
    broadcast(room);
  });

  socket.on('set_num_rounds', ({ numRounds }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'lobby') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== 0) return;
    const max = Math.floor(120 / room.players.length);
    room.numRounds = Math.max(1, Math.min(parseInt(numRounds) || max, max));
    broadcast(room);
  });

  socket.on('start_game', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== 0) return;
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');
    if (!room.numRounds) room.numRounds = Math.floor(120 / room.players.length);

    // Do seating first
    doSeating(room);
  });

  socket.on('confirm_seating', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'seating') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== 0) return; // host confirms

    initStats(room);
    const { gameDeck, remainder } = buildGameDeck(room.players.length, room.numRounds);
    room.gameDeck = gameDeck;
    room.remainder = remainder;
    room.totalWizards = 0;
    room.seenWizards = {};
    startRound(room);
  });

  socket.on('set_trump', ({ suit }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.trumpSuit !== 'dealer_choice') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.dealerIndex) return;
    room.trumpSuit = suit;
    room.state = 'bidding';
    room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
    broadcast(room);
  });

  socket.on('place_bid', ({ bid }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'bidding') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const bidNum = parseInt(bid);
    const isDealer = myIndex === room.dealerIndex;
    if (isDealer) {
      const otherBidsSum = Object.values(room.bids).reduce((s, b) => s + b, 0);
      if (otherBidsSum + bidNum === room.currentRound) {
        return socket.emit('error', `Dealer can't bid ${bidNum} — bids would sum to ${room.currentRound}`);
      }
    }

    room.bids[myIndex] = bidNum;

    const n = room.players.length;
    let next = nextPlayer(room, myIndex);
    let found = false;
    for (let i = 0; i < n; i++) {
      if (room.bids[next] === undefined) { found = true; break; }
      next = nextPlayer(room, next);
    }

    if (!found) {
      // All bids in — calculate over/under
      const totalBids = Object.values(room.bids).reduce((s, b) => s + b, 0);
      room.overUnder = totalBids - room.currentRound;
      room.state = 'playing';
      room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
      room.trickLeaderIndex = room.currentPlayerIndex;
    } else {
      room.currentPlayerIndex = next;
    }

    broadcast(room);
  });

  // Deferred queue selection (start of play phase, next round)
  socket.on('select_deferred_queue', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'deferred_queue') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    const deferred = room.deferredQueues[0];
    if (!deferred || deferred.playerIndex !== myIndex) return;

    const hand = room.hands[myIndex];
    if (cardIndex < 0 || cardIndex >= hand.length) return;

    const card = hand[cardIndex];
    room.queues[myIndex].push(card);
    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);
    room.stats[myIndex].queues++;
    room.deferredQueues.shift();

    if (room.deferredQueues.length > 0) {
      broadcast(room);
    } else {
      room.state = 'bidding';
      room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
      broadcast(room);
    }
  });

  socket.on('play_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'playing') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const hand = room.hands[myIndex];
    if (!hand || cardIndex < 0 || cardIndex >= hand.length) return;

    // Lock immediately
    room.state = 'playing_locked';

    const card = hand[cardIndex];
    const myQueue = room.queues[myIndex] || [];
    const { suit: ledSuit, locked } = effectiveLedSuit(room.currentTrick);

    // Check if queue card is forced
    if (myQueue.length > 0) {
      const qCard = myQueue[0];
      if (isQueueCardPlayable(qCard, hand, room.currentTrick)) {
        // Must play queue card — check if played card matches
        if (!cardsMatch(card, qCard)) {
          room.state = 'playing';
          return socket.emit('error', 'You must play your queued card!');
        }
      }
    }

    if (!isValidPlay(hand, card, room.currentTrick)) {
      room.state = 'playing';
      return socket.emit('error', 'Invalid play — must follow suit');
    }

    // Update stats when card hits table
    if (card.type === 'wizard') {
      room.stats[myIndex].wizards++;
      room.roundWizardsPlayed++;
      // Track distinct wizards seen: only increment totalWizards on confirmed new distinct
      const wizKey = `wizard_${card.suit}`;
      room.seenWizards[wizKey] = (room.seenWizards[wizKey] || 0) + 1;
      if (room.seenWizards[wizKey] === 1) {
        // First time this wizard suit seen — could be 1 or 2 in deck, count as 1 confirmed
        room.totalWizards++;
      } else if (room.seenWizards[wizKey] === 2) {
        // Second copy played — confirms 2 distinct copies exist
        room.totalWizards++;
      }
    }
    if (card.type === 'jester') room.stats[myIndex].jesters++;
    if (room.superTrump && cardsMatch(card, room.superTrump)) room.stats[myIndex].superTrumps++;

    // Remove from hand (or queue if it was the queue card)
    const queueIdx = (myQueue.length > 0 && cardsMatch(card, myQueue[0])) ? 0 : -1;
    if (queueIdx >= 0) {
      room.queues[myIndex] = myQueue.slice(1);
    }
    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);

    // Get current winning play before adding this card (for dishonorable check)
    const prevWinner = currentTrickWinner(room.currentTrick,
      room.trumpSuit === 'dealer_choice' ? null : room.trumpSuit, room.superTrump);

    room.currentTrick.push({ playerIndex: myIndex, card });

    // Toggle super trump cycling: if current super trump was played, advance it
    if (room.toggleState && room.superTrump && cardsMatch(card, room.superTrump)) {
      const nextSuit = nextSuperTrumpSuit(room.superTrump);
      room.superTrump = { ...room.superTrump, suit: nextSuit };
    }

    // Check dishonorable steal
    const effectiveTrump = room.trumpSuit === 'dealer_choice' ? null : room.trumpSuit;
    const { suit: trickLedSuit } = effectiveLedSuit(room.currentTrick.slice(0, -1)); // before this card
    const isDishonorable = isDishonorableSteal(
      card, trickLedSuit, effectiveTrump, room.trumpSuit === 'dealer_choice' ? null : room.superTrump,
      prevWinner, room.currentTrick, room.gameDeck
    );

    if (isDishonorable) {
      room.stats[myIndex].steals++;
      room.lastDishonorableSteal = { playerIndex: myIndex, playerName: room.players[myIndex].name };
    }

    const n = room.players.length;

    if (room.currentTrick.length === n) {
      // Trick complete
      const winnerIndex = determineTrickWinner(room.currentTrick, effectiveTrump, room.superTrump);
      room.tricks[winnerIndex]++;
      room.lastTrickWinner = winnerIndex;

      // Check if winner did a dishonorable steal
      if (isDishonorable && winnerIndex === myIndex) {
        const cardsLeft = room.hands[myIndex].length;
        if (cardsLeft <= 2) {
          // Defer queue to next round
          room.deferredQueues = [...(room.deferredQueues || []), { playerIndex: myIndex }];
          room.state = 'playing';
          room.currentTrick = [...room.currentTrick]; // keep for display
          broadcast(room);
          setTimeout(() => {
            room.currentTrick = [];
            room.currentPlayerIndex = winnerIndex;
            const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
            if (totalTricks >= room.currentRound) {
              endRound(room);
            } else {
              room.state = 'playing';
              broadcast(room);
            }
          }, 2000);
          return;
        } else {
          // Queue selection now
          room.dishonorablePending = { playerIndex: myIndex };
          room.state = 'queue_select';
          broadcast(room);
          return;
        }
      }

      room.state = 'playing';
      broadcast(room);

      const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
      if (totalTricks >= room.currentRound) {
        setTimeout(() => endRound(room), 2000);
      } else {
        setTimeout(() => {
          room.currentTrick = [];
          room.lastDishonorableSteal = null;
          room.currentPlayerIndex = winnerIndex;
          broadcast(room);
        }, 2000);
      }
    } else {
      room.currentPlayerIndex = nextPlayer(room, myIndex);
      room.state = 'playing';
      broadcast(room);
    }
  });

  // Player selects card to queue after dishonorable steal
  socket.on('select_queue_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'queue_select') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (!room.dishonorablePending || room.dishonorablePending.playerIndex !== myIndex) return;

    const hand = room.hands[myIndex];
    if (cardIndex < 0 || cardIndex >= hand.length) return;

    const card = hand[cardIndex];
    room.queues[myIndex].push(card);
    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);
    room.stats[myIndex].queues++;
    room.dishonorablePending = null;

    const winnerIndex = room.lastTrickWinner;
    const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);

    setTimeout(() => {
      room.currentTrick = [];
      room.lastDishonorableSteal = null;
      if (totalTricks >= room.currentRound) {
        endRound(room);
      } else {
        room.state = 'playing';
        room.currentPlayerIndex = winnerIndex;
        broadcast(room);
      }
    }, 500);

    broadcast(room);
  });

  socket.on('next_round', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'round_end') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.dealerIndex) return;
    startRound(room);
  });

  // Revival scores are now auto-calculated — no manual input needed

  socket.on('disconnect', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const idx = room.players.findIndex(p => p.id === socket.id);
    if (idx !== -1) { room.players[idx].disconnected = true; broadcast(room); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Wizard server on port ${PORT}`));
