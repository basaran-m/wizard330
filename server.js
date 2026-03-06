// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  buildGameDeck, dealRound, determineTrickWinner,
  effectiveLedSuit, calculateScore, isValidPlay,
  cardId, cardsMatch, shuffle, WIZARD_SUITS, JESTER_SUITS
} = require('./gameLogic');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const rooms = {};

function createRoom(roomCode) {
  return {
    code: roomCode,
    players: [],
    state: 'lobby',
    numRounds: null, // set by host in waiting room
    gameDeck: [],
    remainder: [],
    currentRound: 0,
    dealerIndex: 0,
    hands: {},
    trumpCard: null,
    trumpSuit: null,
    superTrump: null,
    bids: {},
    tricks: {},
    currentTrick: [],
    currentPlayerIndex: 0,
    trickLeaderIndex: 0,
    roundScores: [],
    pendingRevival: null,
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
    currentPlayerIndex: room.currentPlayerIndex,
    trickLeaderIndex: room.trickLeaderIndex,
    roundScores: room.roundScores,
    pendingRevival: room.pendingRevival,
    finalRanking: room.finalRanking || null,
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

function startRound(room) {
  room.currentRound++;
  const n = room.players.length;
  const shuffled = shuffle(room.gameDeck);

  const { hands, trumpCard, trumpSuit, superTrump } = dealRound(
    shuffled, room.remainder,
    room.currentRound, n, room.numRounds
  );

  room.hands = hands;
  room.trumpCard = trumpCard;
  room.trumpSuit = trumpSuit;
  room.superTrump = superTrump;
  room.bids = {};
  room.tricks = {};
  for (let i = 0; i < n; i++) room.tricks[i] = 0;
  room.currentTrick = [];

  room.currentPlayerIndex = nextPlayer(room, room.dealerIndex);
  room.trickLeaderIndex = room.currentPlayerIndex;
  room.state = 'bidding';

  broadcast(room);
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

function endRound(room) {
  const n = room.players.length;
  const roundResult = [];
  const revivals = [];

  for (let i = 0; i < n; i++) {
    const bid = room.bids[i];
    const won = room.tricks[i];
    const delta = calculateScore(bid, won);
    const newScore = room.players[i].score + delta;
    const deathEvent = checkDeathAndRevival(room, i, newScore);
    room.players[i].score = newScore;
    roundResult.push({ playerIndex: i, bid, won, delta, newScore, deathEvent, dead: room.players[i].dead });
    if (deathEvent === 'revived') revivals.push(i);
  }

  room.roundScores.push(roundResult);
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
  const ranked = [...room.players].map((p, i) => ({ ...p, originalIndex: i }));
  ranked.sort((a, b) => {
    if (a.dead && !b.dead) return 1;
    if (!a.dead && b.dead) return -1;
    return b.score - a.score;
  });
  room.finalRanking = ranked;
  broadcast(room);
}

io.on('connection', (socket) => {

  socket.on('create_room', ({ name }) => {
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    const room = createRoom(code);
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

  socket.on('set_num_rounds', ({ numRounds }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'lobby') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== 0) return; // only host
    const max = Math.floor(120 / room.players.length);
    const n = Math.max(1, Math.min(parseInt(numRounds) || max, max));
    room.numRounds = n;
    broadcast(room);
  });

  socket.on('start_game', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== 0) return;
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');
    if (!room.numRounds) {
      room.numRounds = Math.floor(120 / room.players.length);
    }
    const { gameDeck, remainder } = buildGameDeck(room.players.length, room.numRounds);
    room.gameDeck = gameDeck;
    room.remainder = remainder;
    room.dealerIndex = 0;
    startRound(room);
  });

  socket.on('set_trump', ({ suit }) => {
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

    if (!isValidPlay(hand, card, room.currentTrick)) {
      return socket.emit('error', 'Invalid play — must follow suit');
    }

    room.hands[myIndex] = hand.filter((_, i) => i !== cardIndex);
    room.currentTrick.push({ playerIndex: myIndex, card });

    const n = room.players.length;

    if (room.currentTrick.length === n) {
      const effectiveTrump = (room.trumpSuit === 'dealer_choice') ? null : room.trumpSuit;
      const winnerIndex = determineTrickWinner(room.currentTrick, effectiveTrump, room.superTrump);
      room.tricks[winnerIndex]++;
      room.trickLeaderIndex = winnerIndex;

      broadcast(room);

      const totalTricks = Object.values(room.tricks).reduce((s, t) => s + t, 0);
      if (totalTricks >= room.currentRound) {
        setTimeout(() => endRound(room), 2000);
      } else {
        setTimeout(() => {
          room.currentTrick = [];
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
