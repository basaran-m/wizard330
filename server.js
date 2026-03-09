// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  buildGameDeck, drawSeatingCards, dealRound,
  determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isDishonorableSteal, checkTensoring,
  nextSuperTrumpSuit, selectTarget, checkToggle,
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
    players: [],
    state: 'lobby',
    numRounds: null,
    gameDeck: [],
    remainder: [],
    currentRound: 0,
    dealerIndex: 0,
    hands: {},
    queues: {},
    trumpCard: null,
    trumpSuit: null,
    superTrump: null,
    toggleState: false,
    bids: {},
    tricks: {},
    currentTrick: [],
    currentTrickPlayed: new Set(), // playerIndexes who have played this trick
    currentPlayerIndex: 0,
    trickLeaderIndex: 0,
    roundScores: [],
    overUnder: 0,
    target: null,
    targetHistory: {},
    lastTargetFailed: null,
    seatingCards: [],
    totalWizards: 0,
    seenWizards: {},        // { 'suit': roundsSeenIn[] } to detect duplicates
    roundWizardsPlayed: 0,
    dishonorablePending: null,
    justQueued: {},  // { playerIndex: true } — suppress forced queue for one turn
    deferredQueues: [],
    stats: {},
    finalRanking: null,
    lastTrickWinner: null,
    lastTrickCard: null,    // { card, playerIndex } — card that won the trick
    lastDishonorableSteal: null,
    lastDishonorableNeedsQueue: false,
    lastTensoring: null,    // { tensorerIndex, tensoredIndex }
    scoreHistory: {},
    deathRound: {},
    eventLog: [],           // [{type, text, round}] for event window
  };
}

function addEvent(room, text, type = 'event') {
  room.eventLog.push({ text, type, round: room.currentRound, ts: Date.now() });
  if (room.eventLog.length > 60) room.eventLog = room.eventLog.slice(-60);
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
    overUnder: room.overUnder,
    target: room.target,
    seatingCards: room.seatingCards,
    totalWizards: room.totalWizards,
    seenWizards: room.seenWizards,
    roundWizardsPlayed: room.roundWizardsPlayed,
    dishonorablePending: room.dishonorablePending,
    justQueued: room.justQueued,
    deferredQueues: room.deferredQueues,
    stats: room.stats,
    finalRanking: room.finalRanking,
    lastTrickWinner: room.lastTrickWinner,
    lastTrickCard: room.lastTrickCard,
    lastDishonorableSteal: room.lastDishonorableSteal,
    lastDishonorableNeedsQueue: room.lastDishonorableNeedsQueue,
    lastTensoring: room.lastTensoring,
    queues: room.queues,
    eventLog: room.eventLog,
  };
}

function broadcast(room) {
  const summary = roomSummary(room);
  room.players.forEach((p, i) => {
    const sock = io.sockets.sockets.get(p.id);
    if (sock) sock.emit('game_state', { ...summary, myIndex: i, myHand: room.hands[i] || [] });
  });
}

function nextPlayer(room, idx) {
  return (idx + 1) % room.players.length;
}

function getSuitRank(card) {
  if (card.type === 'normal') return SUITS.indexOf(card.suit);
  if (card.type === 'wizard') return WIZARD_SUITS.indexOf(card.suit);
  if (card.type === 'jester') return JESTER_SUITS.indexOf(card.suit);
  return 99;
}

function doSeating(room) {
  const cards = drawSeatingCards(room.players.length);
  const assigned = room.players.map((p, i) => ({ player: p, card: cards[i] }));
  assigned.sort((a, b) => {
    const ra = cardRank(a.card), rb = cardRank(b.card);
    if (rb !== ra) return rb - ra;
    return getSuitRank(a.card) - getSuitRank(b.card);
  });
  room.seatingCards = assigned.map(a => ({ player: a.player.name, card: a.card }));
  room.players = assigned.map(a => a.player);
  room.dealerIndex = 0;
  room.state = 'seating';
  broadcast(room);
}

function startRound(room) {
  room.currentRound++;
  const n = room.players.length;
  const shuffled = shuffle(room.gameDeck);
  const { hands, trumpCard, trumpSuit, superTrump } = dealRound(
    shuffled, room.remainder, room.currentRound, n, room.numRounds
  );
  room.hands = hands;
  // Inject any queued cards from previous round into new hands
  if (room.queues) {
    for (const [pi, queue] of Object.entries(room.queues)) {
      const idx = parseInt(pi);
      if (queue && queue.length > 0) {
        // Add queued cards to the new hand (they carry over)
        room.hands[idx] = sortHand([...room.hands[idx], ...queue]);
      }
    }
  }
  room.trumpCard = trumpCard;
  room.trumpSuit = trumpSuit;
  room.superTrump = superTrump;
  room.bids = {};
  room.tricks = {};
  room.roundWizardsPlayed = 0;
  room.lastDishonorableSteal = null;
  room.lastDishonorableNeedsQueue = false;
  room.lastTensoring = null;
  room.lastTrickWinner = null;
  room.lastTrickCard = null;
  room.currentTrick = [];
  room.currentTrickPlayed = new Set();
  room.dishonorablePending = null;
  room.currentDishonorablePlayer = null;
  room.justQueued = {};
  for (let i = 0; i < n; i++) room.tricks[i] = 0;

  const toggleTriggered = checkToggle(trumpCard, room.currentRound);
  if (toggleTriggered) room.toggleState = !room.toggleState;

  room.target = selectTarget(room.players, room.lastTargetFailed, room.targetHistory);
  if (room.target !== null) {
    room.stats[room.target].targeted++;
    room.players.forEach((_, i) => {
      room.targetHistory[i] = [...(room.targetHistory[i] || []), i === room.target];
    });
  }

  const dealer = room.players[room.dealerIndex].name;
  addEvent(room, `Round ${room.currentRound} — ${dealer} is dealing`, 'round');
  if (room.target !== null) addEvent(room, `🎯 Target: ${room.players[room.target].name}`, 'target');

  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
  room.trickLeaderIndex = room.currentPlayerIndex;

  if (trumpSuit === 'dealer_choice') room.state = 'waiting_trump';
  else startBidding(room);

  broadcast(room);
}

function startBidding(room) {
  room.state = 'bidding';
  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
}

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
    if (room.target === i && failed) {
      room.lastTargetFailed = i;
      room.stats[i].targetFails++;
    } else if (room.target !== null && room.target !== i) {
      // lastTargetFailed unchanged
    }

    room.scoreHistory[i] = room.scoreHistory[i] || [];
    room.scoreHistory[i].push({ round: room.currentRound, score: newScore, failed });

    const isDead = room.players[i].dead;
    if (newScore === 330) {
      if (!isDead) {
        room.players[i].dead = true;
        room.players[i].deathCount = (room.players[i].deathCount || 0) + 1;
        room.deathRound[i] = room.currentRound;
        room.players[i].score = newScore;
        roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent: 'died', dead: true });
        addEvent(room, `💀 ${room.players[i].name} hit 330 and died!`, 'death');
      } else {
        // Revival
        room.players[i].dead = false;
        room.players[i].reviveCount = (room.players[i].reviveCount || 0) + 1;
        const dn = room.deathRound[i] || 0;
        const history = (room.scoreHistory[i] || []).filter(h => h.round > dn && h.round <= room.currentRound);
        const maxDist = history.reduce((max, h) => Math.max(max, Math.abs(h.score - 330)), 0);
        const missedBids = history.filter(h => h.failed).length;
        const revivalScore = 330 + maxDist + 20 * missedBids;
        room.players[i].score = revivalScore;
        roundResult.push({ playerIndex: i, bid, won, delta, newScore: revivalScore, deathEvent: 'revived', dead: false });
        addEvent(room, `⚡ ${room.players[i].name} revived with score ${revivalScore}!`, 'revival');
        revivals.push(i);
      }
    } else {
      room.players[i].score = newScore;
      roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent: null, dead: room.players[i].dead });
    }
  }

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
    if (room.players.findIndex(p => p.id === socket.id) !== 0) return;
    const max = Math.floor(120 / room.players.length);
    room.numRounds = Math.max(1, Math.min(parseInt(numRounds) || max, max));
    broadcast(room);
  });

  socket.on('start_game', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    if (room.players.findIndex(p => p.id === socket.id) !== 0) return;
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');
    if (!room.numRounds) room.numRounds = Math.floor(120 / room.players.length);
    doSeating(room);
  });

  socket.on('confirm_seating', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'seating') return;
    if (room.players.findIndex(p => p.id === socket.id) !== 0) return;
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
    if (room.players.findIndex(p => p.id === socket.id) !== room.dealerIndex) return;
    room.trumpSuit = suit;
    addEvent(room, `Trump set to ${suit} by ${room.players[room.dealerIndex].name}`, 'event');
    startBidding(room);
    broadcast(room);
    // Note: deferred queue check happens after bidding completes, not here
  });

  socket.on('place_bid', ({ bid }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'bidding') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const bidNum = parseInt(bid);
    const isDealer = myIndex === room.dealerIndex;
    if (isDealer) {
      const otherSum = Object.values(room.bids).reduce((s, b) => s + b, 0);
      if (otherSum + bidNum === room.currentRound)
        return socket.emit('error', `Dealer can't bid ${bidNum} — bids would sum to ${room.currentRound}`);
    }
    room.bids[myIndex] = bidNum;

    const n = room.players.length;
    let next = nextPlayer(room, myIndex);
    let allIn = true;
    for (let i = 0; i < n; i++) {
      if (room.bids[next] === undefined) { allIn = false; break; }
      next = nextPlayer(room, next);
    }

    if (allIn) {
      const totalBids = Object.values(room.bids).reduce((s, b) => s + b, 0);
      room.overUnder = totalBids - room.currentRound;
      const ouText = room.overUnder > 0 ? `+${room.overUnder} over` : room.overUnder < 0 ? `${room.overUnder} under` : 'exactly right';
      addEvent(room, `Bidding done — ${ouText}`, 'event');
      // Check for deferred queues AFTER bidding is done
      if (room.deferredQueues && room.deferredQueues.length > 0) {
        console.log(`[DEFERRED_QUEUE] state=deferred_queue after bidding, player=${room.deferredQueues[0].playerIndex}`);
        room.state = 'deferred_queue';
        room.currentPlayerIndex = room.deferredQueues[0].playerIndex;
      } else {
        room.state = 'playing';
        room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
        room.trickLeaderIndex = room.currentPlayerIndex;
      }
    } else {
      room.currentPlayerIndex = next;
    }
    broadcast(room);
  });

  socket.on('select_deferred_queue', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'deferred_queue') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    const deferred = room.deferredQueues[0];
    console.log(`[DEFERRED_QUEUE] select from player=${myIndex}, expected=${deferred?.playerIndex}, cardIndex=${cardIndex}`);
    if (!deferred || deferred.playerIndex !== myIndex) return;
    const hand = room.hands[myIndex];
    if (cardIndex < 0 || cardIndex >= hand.length) return;
    const card = hand[cardIndex];
    // Don't remove from hand — card stays until played
    room.queues[myIndex].push(card);
    room.stats[myIndex].queues++;
    room.deferredQueues.shift();
    room.justQueued[myIndex] = true;  // suppress forced play this turn
    addEvent(room, `${room.players[myIndex].name} queued ${cardDisplayName(card)} (deferred)`, 'queue');
    if (room.deferredQueues.length > 0) {
      room.currentPlayerIndex = room.deferredQueues[0].playerIndex;
      broadcast(room);
    } else {
      // All deferred queues resolved — start play
      room.state = 'playing';
      room.currentPlayerIndex = room.trickLeaderIndex;
      broadcast(room);
    }
  });

  socket.on('play_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    // Only accept plays in 'playing' state
    if (!room || room.state !== 'playing') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const hand = room.hands[myIndex];
    if (!hand || cardIndex < 0 || cardIndex >= hand.length) return;

    // Reject if this player already played in this trick
    if (room.currentTrickPlayed && room.currentTrickPlayed.has(myIndex)) return;

    // Immediately lock so no double plays
    room.state = 'playing_locked';
    if (!room.currentTrickPlayed) room.currentTrickPlayed = new Set();
    room.currentTrickPlayed.add(myIndex);

    const card = hand[cardIndex];
    const myQueue = room.queues[myIndex] || [];

    // Check forced queue card
    const isLeading = room.currentTrick.length === 0;
    const justQueuedNow = room.justQueued && room.justQueued[myIndex];
    if (myQueue.length > 0) {
      const qCard = myQueue[0];
      const qCardInHand = hand.some(c => cardsMatch(c, qCard));
      console.log(`[QUEUE_PLAY] myIndex=${myIndex} isLeading=${isLeading} justQueued=${justQueuedNow} qCard=${JSON.stringify(qCard)} cardPlayed=${JSON.stringify(card)}`);
      if (justQueuedNow && isLeading) {
        // Just queued and leading: cannot play the queued card itself
        if (cardsMatch(card, qCard)) {
          room.state = 'playing';
          room.currentTrickPlayed.delete(myIndex);
          return socket.emit('error', 'You cannot lead with your queued card — it is reserved for a future turn!');
        }
      } else if (qCardInHand && isValidPlay(hand, qCard, room.currentTrick)) {
        // Normal forced queue: must play the queue card
        if (!cardsMatch(card, qCard)) {
          room.state = 'playing';
          room.currentTrickPlayed.delete(myIndex);
          return socket.emit('error', 'You must play your queued card!');
        }
      }
    }
    // Clear justQueued after they play their free lead
    if (room.justQueued && room.justQueued[myIndex]) delete room.justQueued[myIndex];

    if (!isValidPlay(hand, card, room.currentTrick)) {
      room.state = 'playing';
      return socket.emit('error', 'Invalid play — must follow suit');
    }

    // Remove from hand
    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);

    // If it was the queued card, remove from queue
    // (card already removed from hand above)
    if (myQueue.length > 0 && cardsMatch(card, myQueue[0])) {
      room.queues[myIndex] = myQueue.slice(1);
    }

    // Stats
    if (card.type === 'wizard') {
      room.stats[myIndex].wizards++;
      room.roundWizardsPlayed++;
      // Distinct wizard tracking:
      // - Increment to 1 on first ever sighting of a suit
      // - Increment to 2 ONLY if the same suit is played twice in the same round
      const wizKey = card.suit;
      if (!room.seenWizards[wizKey]) room.seenWizards[wizKey] = { rounds: [], confirmedDistinct: 0 };
      const wiz = room.seenWizards[wizKey];
      const timesThisRound = wiz.rounds.filter(r => r === room.currentRound).length;
      if (wiz.confirmedDistinct === 0) {
        // First ever sighting of this suit
        wiz.confirmedDistinct = 1;
        room.totalWizards++;
      } else if (wiz.confirmedDistinct === 1 && timesThisRound >= 1) {
        // Second sighting of same suit in the SAME round — confirms 2 distinct copies
        wiz.confirmedDistinct = 2;
        room.totalWizards++;
      }
      wiz.rounds.push(room.currentRound);
    }
    if (card.type === 'jester') room.stats[myIndex].jesters++;
    if (room.superTrump && cardsMatch(card, room.superTrump)) room.stats[myIndex].superTrumps++;

    // Check dishonorable steal BEFORE adding to trick
    room.currentTrick.push({ playerIndex: myIndex, card });

    const effectiveTrump = room.trumpSuit === 'dealer_choice' ? null : room.trumpSuit;
    const isDishonorable = isDishonorableSteal(card, room.currentTrick, effectiveTrump, room.superTrump);
    console.log(`[STEAL CHECK] player=${myIndex} card=${card.type}/${card.suit}/${card.value} trump=${effectiveTrump} trickLen=${room.currentTrick.length} isDishonorable=${isDishonorable}`);
    if (isDishonorable) {
      room.stats[myIndex].steals++;
      room.lastDishonorableSteal = { playerIndex: myIndex, playerName: room.players[myIndex].name };
      room.lastDishonorableNeedsQueue = false;
      room.currentDishonorablePlayer = myIndex; // track who stole, not who plays last
      addEvent(room, `⚔ Dishonorable steal by ${room.players[myIndex].name}!`, 'steal');
    }

    // Toggle: if super trump was played, cycle it
    if (room.toggleState && room.superTrump && cardsMatch(card, room.superTrump)) {
      const nextSuit = nextSuperTrumpSuit(room.superTrump);
      room.superTrump = { ...room.superTrump, suit: nextSuit };
      addEvent(room, `🔀 Super trump cycled to ${nextSuit}!`, 'toggle');
    }

    const n = room.players.length;

    if (room.currentTrick.length === n) {
      // Trick complete — determine winner using final super trump state
      const winnerIndex = determineTrickWinner(room.currentTrick, effectiveTrump, room.superTrump);
      room.tricks[winnerIndex]++;
      room.lastTrickWinner = winnerIndex;
      room.lastTrickCard = room.currentTrick.find(p => p.playerIndex === winnerIndex)?.card || null;

      // Check tensoring
      const tensoring = checkTensoring(room.currentTrick, effectiveTrump, room.superTrump);
      if (tensoring) {
        room.lastTensoring = tensoring;
        const tensorerName = room.players[tensoring.tensorerIndex].name;
        const tensoredName = room.players[tensoring.tensoredIndex].name;
        addEvent(room, `💥 ${tensorerName} tensored ${tensoredName}!`, 'tensor');
      } else {
        room.lastTensoring = null;
      }

      const winnerName = room.players[winnerIndex].name;
      addEvent(room, `${winnerName} won the trick with ${cardDisplayName(room.lastTrickCard)}`, 'trick');

      // If dishonorable steal AND the stealer won, need queue
      const dishPlayer = room.currentDishonorablePlayer;
      if (isDishonorable && winnerIndex === dishPlayer && dishPlayer !== undefined && dishPlayer !== null) {
        console.log(`[QUEUE] Dishonorable steal won by player ${dishPlayer}, cardsLeft=${room.hands[dishPlayer].length}`);
        room.lastDishonorableNeedsQueue = true;
        room.currentDishonorablePlayer = null;
        const cardsLeft = room.hands[dishPlayer].length;
        if (cardsLeft <= 2) {
          room.deferredQueues = [...(room.deferredQueues || []), { playerIndex: dishPlayer }];
          addEvent(room, `${room.players[dishPlayer].name} must queue a card next round`, 'queue');
          room.state = 'playing';
          broadcast(room);
          setTimeout(() => {
            room.currentTrick = [];
            room.currentTrickPlayed = new Set();
            room.lastDishonorableSteal = null;
            room.lastDishonorableNeedsQueue = false;
            room.currentPlayerIndex = winnerIndex;
            const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
            if (totalTricks >= room.currentRound) endRound(room);
            else { room.state = 'playing'; broadcast(room); }
          }, 2500);
          return;
        } else {
          room.dishonorablePending = { playerIndex: dishPlayer };
          room.state = 'queue_select';
          broadcast(room);
          return;
        }
      }
      room.currentDishonorablePlayer = null;

      room.state = 'playing';
      broadcast(room);

      const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
      if (totalTricks >= room.currentRound) {
        setTimeout(() => endRound(room), 2500);
      } else {
        setTimeout(() => {
          room.currentTrick = [];
          room.currentTrickPlayed = new Set();
          room.lastDishonorableSteal = null;
          room.lastDishonorableNeedsQueue = false;
          room.lastTensoring = null;
          room.currentPlayerIndex = winnerIndex;
          room.state = 'playing';
          broadcast(room);
        }, 2500);
      }
    } else {
      room.currentPlayerIndex = nextPlayer(room, myIndex);
      room.state = 'playing';
      broadcast(room);
    }
  });

  socket.on('select_queue_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'queue_select') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (!room.dishonorablePending || room.dishonorablePending.playerIndex !== myIndex) return;
    const hand = room.hands[myIndex];
    if (cardIndex < 0 || cardIndex >= hand.length) return;
    const card = hand[cardIndex];
    // Don't remove from hand yet — card stays in hand AND is queued
    // It will be removed from hand when actually played
    room.queues[myIndex].push(card);
    room.stats[myIndex].queues++;
    room.dishonorablePending = null;
    room.currentDishonorablePlayer = null;
    addEvent(room, `${room.players[myIndex].name} queued ${cardDisplayName(card)}`, 'queue');

    const winnerIndex = room.lastTrickWinner;
    const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
    // Broadcast queue_select state cleared (trick still visible briefly)
    room.state = 'playing';
    room.currentPlayerIndex = winnerIndex;
    broadcast(room);

    setTimeout(() => {
      room.currentTrick = [];
      room.currentTrickPlayed = new Set();
      room.lastDishonorableSteal = null;
      room.lastDishonorableNeedsQueue = false;
      room.lastTensoring = null;
      if (totalTricks >= room.currentRound) {
        endRound(room);
      } else {
        room.currentPlayerIndex = winnerIndex;
        room.state = 'playing';
        broadcast(room);
      }
    }, 1000);
  });

  socket.on('next_round', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'round_end') return;
    if (room.players.findIndex(p => p.id === socket.id) !== room.dealerIndex) return;
    startRound(room);
  });

  socket.on('send_chat', ({ text }) => {
    const room = rooms[socket.roomCode];
    if (!room || !text || !text.trim()) return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    const name = room.players[myIndex]?.name || 'Unknown';
    addEvent(room, text.trim(), 'chat', name);
    // Patch: addEvent doesn't support 4th arg, fix inline
    const last = room.eventLog[room.eventLog.length - 1];
    last.sender = name;
    broadcast(room);
  });

  socket.on('disconnect', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const idx = room.players.findIndex(p => p.id === socket.id);
    if (idx !== -1) { room.players[idx].disconnected = true; broadcast(room); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Wizard 330 server on port ${PORT}`));
