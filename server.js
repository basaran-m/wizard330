// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  buildGameDeck, dealRound, determineTrickWinner,
  calculateScore, isValidPlay, cardId, cardsMatch, shuffle, SPECIAL_SUITS
} = require('./gameLogic');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// ── Room state ──────────────────────────────────────────────────────────────
const rooms = {};

function createRoom(roomCode) {
  return {
    code: roomCode,
    players: [],       // { id, name, score, dead, reviveCount }
    state: 'lobby',    // lobby | bidding | playing | round_end | game_end
    numRounds: 15,
    gameDeck: [],
    remainder: [],
    currentRound: 0,
    dealerIndex: 0,
    hands: {},
    trumpCard: null,
    trumpSuit: null,   // null | suit string | 'dealer_choice'
    superTrump: null,  // card object that IS the super trump (or null)
    bids: {},
    tricks: {},
    currentTrick: [],  // [{ playerIndex, card }]
    ledSuit: null,
    currentPlayerIndex: 0,
    trickLeaderIndex: 0,
    roundScores: [],   // history
    pendingRevival: null, // { playerIndex } waiting for dealer to enter score
  };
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
    bids: room.bids,
    tricks: room.tricks,
    currentTrick: room.currentTrick,
    ledSuit: room.ledSuit,
    currentPlayerIndex: room.currentPlayerIndex,
    trickLeaderIndex: room.trickLeaderIndex,
    roundScores: room.roundScores,
    pendingRevival: room.pendingRevival,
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

// ── Round setup ──────────────────────────────────────────────────────────────
function startRound(room) {
  room.currentRound++;
  const n = room.players.length;

  // Re-shuffle the full game deck each round and re-deal
  // Actually we pre-drew X*N cards; for each round we deal `round` cards per player
  // We need a per-round deal. Easiest: shuffle gameDeck fresh each round.
  const shuffled = shuffle(room.gameDeck);

  const { hands, trumpCard, trumpSuit, superTrump } = dealRound(
    shuffled, room.remainder,
    room.currentRound, n, room.numRounds, room.dealerIndex
  );

  room.hands = hands;
  room.trumpCard = trumpCard;
  room.trumpSuit = trumpSuit;
  room.superTrump = superTrump;
  room.bids = {};
  room.tricks = {};
  for (let i = 0; i < n; i++) room.tricks[i] = 0;
  room.currentTrick = [];
  room.ledSuit = null;

  // Bidding starts left of dealer
  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
  room.trickLeaderIndex = room.currentPlayerIndex;
  room.state = 'bidding';

  broadcast(room);
}

function advanceBidding(room) {
  const n = room.players.length;
  const bidCount = Object.keys(room.bids).length;
  if (bidCount < n) {
    // Find next player who hasn't bid
    let idx = nextPlayer(room, room.dealerIndex);
    for (let i = 0; i < n; i++) {
      if (room.bids[idx] === undefined) {
        room.currentPlayerIndex = idx;
        return;
      }
      idx = nextPlayer(room, idx);
    }
  } else {
    // All bids in — start playing
    room.state = 'playing';
    room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
    room.trickLeaderIndex = room.currentPlayerIndex;
    broadcast(room);
  }
}

function checkDeathAndRevival(room, playerIndex, oldScore, newScore) {
  const DEATH_SCORE = 330;
  const player = room.players[playerIndex];

  if (newScore === DEATH_SCORE) {
    if (!player.dead) {
      // First hit — die
      player.dead = true;
      player.deathCount = (player.deathCount || 0) + 1;
      return 'died';
    } else {
      // Already dead — revival!
      player.dead = false;
      player.reviveCount = (player.reviveCount || 0) + 1;
      return 'revived';
    }
  }
  return null;
}

function endRound(room) {
  const n = room.players.length;
  const roundResult = [];
  const revivals = [];

  for (let i = 0; i < n; i++) {
    const bid = room.bids[i];
    const won = room.tricks[i];
    const delta = calculateScore(bid, won);
    const oldScore = room.players[i].score;
    const newScore = oldScore + delta;

    const deathEvent = checkDeathAndRevival(room, i, oldScore, newScore);
    room.players[i].score = newScore;

    roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent });

    if (deathEvent === 'revived') {
      revivals.push(i);
    }
  }

  room.roundScores.push(roundResult);

  // Advance dealer
  room.dealerIndex = nextPlayer(room, room.dealerIndex);

  if (revivals.length > 0) {
    room.state = 'awaiting_revival';
    room.pendingRevival = { queue: revivals, current: 0 };
    broadcast(room);
  } else if (room.currentRound >= room.numRounds) {
    endGame(room);
  } else {
    room.state = 'round_end';
    broadcast(room);
  }
}

function endGame(room) {
  room.state = 'game_end';
  // Sort players: dead ones go to the back as last place
  const ranked = [...room.players].map((p, i) => ({ ...p, originalIndex: i }));
  ranked.sort((a, b) => {
    if (a.dead && !b.dead) return 1;
    if (!a.dead && b.dead) return -1;
    return b.score - a.score;
  });
  room.finalRanking = ranked;
  broadcast(room);
}

// ── Socket events ────────────────────────────────────────────────────────────
io.on('connection', (socket) => {

  socket.on('create_room', ({ name, numRounds }) => {
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    const room = createRoom(code);
    room.numRounds = parseInt(numRounds) || 15;
    rooms[code] = room;

    room.players.push({ id: socket.id, name, score: 0, dead: false, reviveCount: 0 });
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

    room.players.push({ id: socket.id, name, score: 0, dead: false, reviveCount: 0 });
    socket.join(code.toUpperCase());
    socket.roomCode = code.toUpperCase();
    broadcast(room);
  });

  socket.on('start_game', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');

    const n = room.players.length;
    const { gameDeck, remainder } = buildGameDeck(n, room.numRounds);
    room.gameDeck = gameDeck;
    room.remainder = remainder;
    room.dealerIndex = 0;

    startRound(room);
  });

  socket.on('set_trump', ({ suit }) => {
    // Dealer chooses trump when wizard was flipped
    const room = rooms[socket.roomCode];
    if (!room || room.trumpSuit !== 'dealer_choice') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.dealerIndex) return;
    room.trumpSuit = suit;
    broadcast(room);
  });

  socket.on('place_bid', ({ bid }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'bidding') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const n = room.players.length;
    const bidNum = parseInt(bid);

    // Dealer restriction: can't make sum equal round number
    const isDealer = myIndex === room.dealerIndex;
    if (isDealer) {
      const otherBidsSum = Object.values(room.bids).reduce((s, b) => s + b, 0);
      if (otherBidsSum + bidNum === room.currentRound) {
        return socket.emit('error', `Dealer can't bid ${bidNum} (bids would sum to ${room.currentRound})`);
      }
    }

    room.bids[myIndex] = bidNum;

    // Move to next bidder
    let next = nextPlayer(room, myIndex);
    let found = false;
    for (let i = 0; i < n; i++) {
      if (room.bids[next] === undefined) { found = true; break; }
      next = nextPlayer(room, next);
    }

    if (!found) {
      // All bids placed
      room.state = 'playing';
      room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
      room.trickLeaderIndex = room.currentPlayerIndex;
    } else {
      room.currentPlayerIndex = next;
    }

    broadcast(room);
  });

  socket.on('play_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'playing') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.currentPlayerIndex) return;

    const hand = room.hands[myIndex];
    if (!hand || cardIndex < 0 || cardIndex >= hand.length) return;

    const card = hand[cardIndex];

    // Validate play
    if (!isValidPlay(hand, card, room.ledSuit, room.trumpSuit)) {
      return socket.emit('error', 'Invalid play — must follow suit');
    }

    // Remove card from hand
    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);

    // Add to trick
    room.currentTrick.push({ playerIndex: myIndex, card });

    // Set led suit
    if (room.currentTrick.length === 1) {
      if (card.type === 'normal') room.ledSuit = card.suit;
      else if (card.type === 'wizard') room.ledSuit = null; // wizard lead: no led suit
      else room.ledSuit = null;
    }

    const n = room.players.length;

    if (room.currentTrick.length === n) {
      // Trick complete — find winner
      const effectiveTrump = (room.trumpSuit === 'dealer_choice') ? null : room.trumpSuit;
      const winnerIndex = determineTrickWinner(
        room.currentTrick, room.ledSuit, effectiveTrump, room.superTrump
      );
      room.tricks[winnerIndex]++;
      room.trickLeaderIndex = winnerIndex;

      // Emit trick result before clearing
      broadcast(room);

      // Check if round over
      const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
      if (totalTricks >= room.currentRound) {
        setTimeout(() => {
          endRound(room);
        }, 2000);
      } else {
        setTimeout(() => {
          room.currentTrick = [];
          room.ledSuit = null;
          room.currentPlayerIndex = winnerIndex;
          broadcast(room);
        }, 2000);
      }
    } else {
      room.currentPlayerIndex = nextPlayer(room, myIndex);
      broadcast(room);
    }
  });

  socket.on('next_round', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'round_end') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.dealerIndex) return;
    startRound(room);
  });

  socket.on('submit_revival_score', ({ score }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'awaiting_revival') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.dealerIndex) return;

    const { queue, current } = room.pendingRevival;
    const revivedIndex = queue[current];
    room.players[revivedIndex].score = parseInt(score);

    if (current + 1 < queue.length) {
      room.pendingRevival.current++;
      broadcast(room);
    } else {
      room.pendingRevival = null;
      if (room.currentRound >= room.numRounds) {
        endGame(room);
      } else {
        room.state = 'round_end';
        broadcast(room);
      }
    }
  });

  socket.on('disconnect', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const idx = room.players.findIndex(p => p.id === socket.id);
    if (idx !== -1) {
      room.players[idx].disconnected = true;
      broadcast(room);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Wizard server running on port ${PORT}`));
