// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  buildGameDeck, drawSeatingCards, dealRound, createDoubleDeck,
  determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isDishonorableSteal, checkTensoring,
  nextSuperTrumpSuit, selectTarget, checkToggle,
  sortHand, cardsMatch, cardRank, shuffle,
  SUITS, WIZARD_SUITS, JESTER_SUITS,
} = require('./gameLogic');
const {
  dealStage2, effectiveLedValue, isValidPlay2,
  determineTrickWinner2, currentTrickWinner2,
  getScoreCategory, categoryRank, computeFinalScore, rankFinalScores,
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
    hostId: null,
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
    seenWizards: {},
    roundWizardsPlayed: 0,
    totalJesters: 0,
    seenJesters: {},
    roundJestersPlayed: 0,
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
    // Stage 2
    stage: 1,               // 1 = Wizard, 2 = Дразів
    stage1Scores: null,     // saved at end of Stage 1
    s2DealerIndex: null,
    s2N: null,
    s2TrumpCard: null,
    s2TrumpValue: null,     // number, 'dealer_choice', or null
    s2Bids: {},
    s2Tricks: {},
    s2Hands: {},
    s2CurrentTrick: [],
    s2CurrentTrickPlayed: new Set(),
    s2CurrentPlayerIndex: 0,
    s2TrickLeaderIndex: 0,
    s2OverUnder: 0,
    s2RoundScore: null,
    s2TiebreakerCards: null,
    finalRankingWithTitles: null,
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
    totalJesters: room.totalJesters,
    seenJesters: room.seenJesters,
    roundJestersPlayed: room.roundJestersPlayed,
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
    // Stage 2
    stage: room.stage,
    stage1Scores: room.stage1Scores,
    s2DealerIndex: room.s2DealerIndex,
    s2N: room.s2N,
    s2TrumpCard: room.s2TrumpCard,
    s2TrumpValue: room.s2TrumpValue,
    s2Bids: room.s2Bids,
    s2Tricks: room.s2Tricks,
    s2CurrentTrick: room.s2CurrentTrick,
    s2CurrentPlayerIndex: room.s2CurrentPlayerIndex,
    s2TrickLeaderIndex: room.s2TrickLeaderIndex,
    s2OverUnder: room.s2OverUnder,
    s2RoundScore: room.s2RoundScore,
    s2TiebreakerCards: room.s2TiebreakerCards,
    finalRankingWithTitles: room.finalRankingWithTitles,
  };
}

function broadcast(room) {
  const summary = roomSummary(room);
  const s2States = ['s2_bidding', 's2_dealer_adjust', 's2_playing', 's2_playing_locked', 's2_waiting_trump', 's2_lobby', 's2_tiebreaker', 'final_end'];
  room.players.forEach((p, i) => {
    const sock = io.sockets.sockets.get(p.id);
    if (sock) {
      const hand = s2States.includes(room.state) ? (room.s2Hands[i] || []) : (room.hands[i] || []);
      sock.emit('game_state', { ...summary, myIndex: i, myHand: hand, isHost: p.id === room.hostId });
    }
  });
}

function nextPlayer(room, idx) {
  return (idx + 1) % room.players.length;
}
function prevPlayer(room, idx) {
  return (idx - 1 + room.players.length) % room.players.length;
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
  const deckToUse = room.testMode ? room.gameDeck : shuffle(room.gameDeck);
  let { hands, trumpCard, trumpSuit, superTrump } = dealRound(
    deckToUse, room.remainder, room.currentRound, n, room.numRounds
  );
  // In test mode, override the trump card with the forced one for this round
  if (room.testMode) {
    const forcedTrumps = {
      1: { type:'jester', value:null, suit:'hex' },
      2: { type:'normal', value:9,    suit:'clubs' },
      3: { type:'normal', value:7,    suit:'hearts' },
      4: { type:'normal', value:11,   suit:'spades' },
      5: { type:'normal', value:5,    suit:'diamonds' },
    };
    const ft = forcedTrumps[room.currentRound];
    if (ft) {
      trumpCard = ft;
      superTrump = ft;
      if (ft.type === 'normal') trumpSuit = ft.suit;
      else if (ft.type === 'jester') trumpSuit = null;
      else trumpSuit = 'dealer_choice';
    }
  }
  room.hands = hands;
  // In test mode round 3: ensure each player has the cycling super trump card
  if (room.testMode && room.currentRound === 3 && n === 3) {
    const cycleCards = [
      { type:'normal', value:7, suit:'hearts' },   // P0 (dealer slot 0)
      { type:'normal', value:7, suit:'clubs' },    // P1
      { type:'normal', value:7, suit:'diamonds' }, // P2
    ];
    // Assign cycling cards by seating position (dealerIndex is slot 0)
    for (let ci = 0; ci < n; ci++) {
      const playerIdx = (room.dealerIndex + ci) % n;
      // Add if not already in hand (avoid duplicate)
      const already = room.hands[playerIdx].some(c =>
        c.type === 'normal' && c.value === 7 && c.suit === cycleCards[ci].suit);
      if (!already) room.hands[playerIdx] = sortHand([...room.hands[playerIdx], cycleCards[ci]]);
    }
  }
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
  room.roundJestersPlayed = 0;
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

  // Count flipped card toward wizard/jester seen tables (not last round of Stage 1)
  // Count flipped card — same logic as played cards.
  // Flipped card is added to seen with current round tag.
  // Counter goes to 1 on first sighting; goes to 2 only if same suit already seen this round
  // (i.e. a played card of same suit in same round confirms 2 distinct copies).
  if (trumpCard && room.currentRound < room.numRounds) {
    if (trumpCard.type === 'wizard') {
      const wizKey = trumpCard.suit;
      if (!room.seenWizards[wizKey]) room.seenWizards[wizKey] = { rounds: [], confirmedDistinct: 0 };
      const wiz = room.seenWizards[wizKey];
      const timesThisRound = wiz.rounds.filter(r => r === room.currentRound).length;
      if (wiz.confirmedDistinct === 0) { wiz.confirmedDistinct = 1; room.totalWizards++; }
      else if (wiz.confirmedDistinct === 1 && timesThisRound >= 1) { wiz.confirmedDistinct = 2; room.totalWizards++; }
      wiz.rounds.push(room.currentRound);
    } else if (trumpCard.type === 'jester') {
      const jestKey = trumpCard.suit;
      if (!room.seenJesters[jestKey]) room.seenJesters[jestKey] = { rounds: [], confirmedDistinct: 0 };
      const jest = room.seenJesters[jestKey];
      const timesThisRound = jest.rounds.filter(r => r === room.currentRound).length;
      if (jest.confirmedDistinct === 0) { jest.confirmedDistinct = 1; room.totalJesters++; }
      else if (jest.confirmedDistinct === 1 && timesThisRound >= 1) { jest.confirmedDistinct = 2; room.totalJesters++; }
      jest.rounds.push(room.currentRound);
    }
  }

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
  // Save Stage 1 scores
  room.stage1Scores = room.players.map((p, i) => ({
    playerIndex: i,
    name: p.name,
    score: p.score,
    dead: p.dead,
    deathCount: p.deathCount || 0,
    reviveCount: p.reviveCount || 0,
  }));

  // Rank Stage 1
  const ranked1 = [...room.players].map((p, i) => ({ ...p, originalIndex: i }));
  ranked1.sort((a, b) => {
    if (a.dead && !b.dead) return 1;
    if (!a.dead && b.dead) return -1;
    return b.score - a.score;
  });

  // Card-draw tiebreaker for tied scores within Stage 1
  const { drawSeatingCards: dsc1, cardRank: cRank1, SUITS: SUITS1, WIZARD_SUITS: WS1, JESTER_SUITS: JS1 } = require('./gameLogic');
  const suitRank1 = (c) => {
    if (c.type === 'normal') return SUITS1.indexOf(c.suit);
    if (c.type === 'wizard') return WS1.indexOf(c.suit);
    if (c.type === 'jester') return JS1.indexOf(c.suit);
    return 99;
  };
  let pos1 = 0;
  while (pos1 < ranked1.length) {
    let end1 = pos1 + 1;
    while (end1 < ranked1.length &&
      ranked1[end1].dead === ranked1[pos1].dead &&
      ranked1[end1].score === ranked1[pos1].score) end1++;
    if (end1 - pos1 > 1) {
      const group1 = ranked1.slice(pos1, end1);
      const drawn1 = dsc1(group1.length);
      const withCards1 = group1.map((p, i) => ({ ...p, tiebreakerCard: drawn1[i] }));
      withCards1.sort((a, b) => {
        const rd = cRank1(b.tiebreakerCard) - cRank1(a.tiebreakerCard);
        return rd !== 0 ? rd : suitRank1(a.tiebreakerCard) - suitRank1(b.tiebreakerCard);
      });
      withCards1.forEach((p, i) => { ranked1[pos1 + i] = p; });
    }
    pos1 = end1;
  }

  room.finalRanking = ranked1;
  room.state = 'stage1_end';
  broadcast(room);
}

function startStage2Tiebreaker(room) {
  // Draw one card per tied player to determine Stage 2 dealer
  const top = room.finalRanking[0].score;
  const tied = room.finalRanking.filter(p => p.score === top && !p.dead);
  if (tied.length <= 1) {
    // No tiebreaker needed
    room.s2DealerIndex = room.players.findIndex(p => p.name === room.finalRanking[0].name);
    room.state = 's2_lobby';
    broadcast(room);
    return;
  }
  // Draw cards
  const { shuffle: shuf } = require('./gameLogic');
  const deck = shuffle(require('./gameLogic').createStandardDeck ? require('./gameLogic').createStandardDeck() : []);
  // Actually use the imported shuffle + drawSeatingCards approach
  const cards = shuffle([...Array(60)].map((_, i) => i)).slice(0, tied.length);
  // Use drawSeatingCards style: shuffle standard deck, take n cards
  const tiedIndices = tied.map(p => room.players.findIndex(pl => pl.name === p.name));
  const deckForTie = shuffle(require('./gameLogic').SUITS
    ? [...Array(60)] // placeholder, will use gameLogic
    : []);
  // Simpler: just draw from gameLogic's drawSeatingCards
  room.s2TiebreakerCards = null; // will be set below
  room.state = 's2_tiebreaker';
  broadcast(room);
}

function doStage2Tiebreaker(room) {
  const top = room.finalRanking[0].score;
  const isDead = room.finalRanking[0].dead;
  const tied = room.finalRanking.filter(p => {
    const orig = room.players.find(pl => pl.name === p.name);
    return p.score === top && !p.dead;
  });
  const tiedIndices = tied.map(p => room.players.findIndex(pl => pl.name === p.name));

  const { drawSeatingCards, cardRank: cRank, SUITS } = require('./gameLogic');
  const cards = drawSeatingCards(tiedIndices.length);
  const suitRankFn = (c) => {
    if (c.type === 'normal') return SUITS.indexOf(c.suit);
    if (c.type === 'wizard') return require('./gameLogic').WIZARD_SUITS.indexOf(c.suit);
    if (c.type === 'jester') return require('./gameLogic').JESTER_SUITS.indexOf(c.suit);
    return 99;
  };

  const assigned = tiedIndices.map((pi, i) => ({ playerIndex: pi, name: room.players[pi].name, card: cards[i] }));
  assigned.sort((a, b) => {
    const rd = cRank(b.card) - cRank(a.card);
    if (rd !== 0) return rd;
    return suitRankFn(a.card) - suitRankFn(b.card);
  });

  room.s2TiebreakerCards = assigned;
  room.s2DealerIndex = assigned[0].playerIndex;
  room.state = 's2_tiebreaker';
  broadcast(room);
}

function startStage2Lobby(room) {
  room.state = 's2_lobby';
  broadcast(room);
}

function startStage2(room) {
  room.stage = 2;
  const n = room.s2N;
  const { hands, trumpCard, trumpValue } = dealStage2(room.players.length, n);
  room.s2Hands = hands;
  room.s2TrumpCard = trumpCard;
  room.s2TrumpValue = trumpValue;
  room.s2Bids = {};
  room.s2Tricks = {};
  room.s2CurrentTrick = [];
  room.s2CurrentTrickPlayed = new Set();
  room.s2RoundScore = null;
  room.totalJesters = 0;
  room.seenJesters = {};
  room.roundJestersPlayed = 0;
  room.totalWizards = 0;
  room.seenWizards = {};
  room.roundWizardsPlayed = 0;

  for (let i = 0; i < room.players.length; i++) room.s2Tricks[i] = 0;

  addEvent(room, `Дразів begins! Dealer: ${room.players[room.s2DealerIndex].name}`, 'round');

  // Count flipped card toward wizard/jester tables in Stage 2
  if (trumpCard) {
    const S2_FLIP_ROUND = -1; // sentinel round tag for stage 2 flipped card
    if (trumpCard.type === 'wizard') {
      const wizKey = trumpCard.suit;
      if (!room.seenWizards[wizKey]) room.seenWizards[wizKey] = { rounds: [], confirmedDistinct: 0 };
      const wiz = room.seenWizards[wizKey];
      const timesThisRound = wiz.rounds.filter(r => r === S2_FLIP_ROUND).length;
      if (wiz.confirmedDistinct === 0) { wiz.confirmedDistinct = 1; room.totalWizards++; }
      else if (wiz.confirmedDistinct === 1 && timesThisRound >= 1) { wiz.confirmedDistinct = 2; room.totalWizards++; }
      wiz.rounds.push(S2_FLIP_ROUND);
    } else if (trumpCard.type === 'jester') {
      const jestKey = trumpCard.suit;
      if (!room.seenJesters[jestKey]) room.seenJesters[jestKey] = { rounds: [], confirmedDistinct: 0 };
      const jest = room.seenJesters[jestKey];
      const timesThisRound = jest.rounds.filter(r => r === S2_FLIP_ROUND).length;
      if (jest.confirmedDistinct === 0) { jest.confirmedDistinct = 1; room.totalJesters++; }
      else if (jest.confirmedDistinct === 1 && timesThisRound >= 1) { jest.confirmedDistinct = 2; room.totalJesters++; }
      jest.rounds.push(S2_FLIP_ROUND);
    }
  }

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


function startS2Play(room) {
  const n = room.players.length;
  const total = Object.values(room.s2Bids).reduce((s, b) => s + b, 0);
  // Under: dealer leads. Over: player to dealer's right leads (counter-clockwise from dealer)
  if (total < room.s2N) {
    room.s2CurrentPlayerIndex = room.s2DealerIndex;
  } else {
    room.s2CurrentPlayerIndex = prevPlayer(room, room.s2DealerIndex);
  }
  room.s2TrickLeaderIndex = room.s2CurrentPlayerIndex;
  room.s2CurrentTrick = [];
  room.s2CurrentTrickPlayed = new Set();
  room.state = 's2_playing';
}

function startS2Bidding(room) {
  room.state = 's2_bidding';
  // Dealer bids first
  room.s2CurrentPlayerIndex = room.s2DealerIndex;
}

function endS2Round(room) {
  const n = room.players.length;
  const scores = [];
  for (let i = 0; i < n; i++) {
    const bid = room.s2Bids[i];
    const won = room.s2Tricks[i];
    const delta = calculateScore(bid, won);
    const s2Score = delta; // just this round's score
    scores.push({ playerIndex: i, name: room.players[i].name, bid, won, delta });
    addEvent(room, `${room.players[i].name}: bid ${bid}, won ${won} → ${delta > 0 ? '+' : ''}${delta}`, 'event');
  }
  room.s2RoundScore = scores;

  // Compute final rankings
  const finalData = room.players.map((p, i) => {
    const s1 = room.stage1Scores.find(s => s.playerIndex === i);
    const s2 = scores.find(s => s.playerIndex === i);
    return {
      playerIndex: i,
      name: p.name,
      stage1Score: s1.score,
      stage2Score: s2.delta,
      dead: s1.dead,
      deathCount: s1.deathCount || 0,
      reviveCount: s1.reviveCount || 0,
    };
  });

  let ranked = rankFinalScores(finalData);

  // Check for ties in final product — do card draw tiebreaker
  const { drawSeatingCards, cardRank: cRank, SUITS, WIZARD_SUITS, JESTER_SUITS } = require('./gameLogic');
  const suitRankFn = (c) => {
    if (c.type === 'normal') return SUITS.indexOf(c.suit);
    if (c.type === 'wizard') return WIZARD_SUITS.indexOf(c.suit);
    if (c.type === 'jester') return JESTER_SUITS.indexOf(c.suit);
    return 99;
  };
  // Group players by rank position; break ties within each group
  let pos = 0;
  const finalTiebreakerCards = {}; // playerIndex -> card drawn
  while (pos < ranked.length) {
    let end = pos + 1;
    while (end < ranked.length && ranked[end].catRank === ranked[pos].catRank && ranked[end].product === ranked[pos].product) end++;
    if (end - pos > 1) {
      // Tied group — draw cards
      const group = ranked.slice(pos, end);
      const drawnCards = drawSeatingCards(group.length);
      const withCards = group.map((p, i) => ({ ...p, tiebreakerCard: drawnCards[i] }));
      withCards.sort((a, b) => {
        const rd = cRank(b.tiebreakerCard) - cRank(a.tiebreakerCard);
        return rd !== 0 ? rd : suitRankFn(a.tiebreakerCard) - suitRankFn(b.tiebreakerCard);
      });
      withCards.forEach((p, i) => {
        finalTiebreakerCards[p.playerIndex] = p.tiebreakerCard;
        ranked[pos + i] = p;
      });
    }
    pos = end;
  }
  // Attach tiebreaker cards to ranked entries
  ranked = ranked.map(r => ({ ...r, tiebreakerCard: finalTiebreakerCards[r.playerIndex] || null }));

  // Determine titles
  const winner1Idx = ranked.findIndex(r => r.catRank === ranked[0].catRank && r.product === ranked[0].product);
  // Stage 1 winner(s)
  const s1MaxScore = Math.max(...room.stage1Scores.filter(s => !s.dead).map(s => s.score),
    ...room.stage1Scores.filter(s => s.dead).map(s => s.score));
  // Actually: stage1 winner = top of finalRanking (already computed)
  const s1WinnerName = room.finalRanking[0].name;

  ranked.forEach((r, rank) => {
    const isS1Winner = r.name === s1WinnerName;
    const isFinalWinner = rank === 0;
    const neverDied = r.deathCount === 0;
    const diedAndRevived = r.deathCount > 0 && r.reviveCount > 0;
    const diedNoRevival = r.deathCount > 0 && r.reviveCount === 0;

    let title = null;
    if (isS1Winner && isFinalWinner) {
      title = neverDied ? 'Wizard + Дразів' : 'Super Wizard + Супер Дразів';
    } else if (isS1Winner && !isFinalWinner) {
      title = neverDied ? 'Wizard' : 'Super Wizard';
    } else if (!isS1Winner && isFinalWinner) {
      if (diedNoRevival) title = 'Super Jester';
      else title = 'Jester';
    }
    r.title = title;
  });

  room.finalRankingWithTitles = ranked;
  room.state = 'final_end';
  broadcast(room);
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

// ── Toggle test deck (3 players, 5 rounds) ───────────────────────────────────
// Round 1: Jester(hex) flipped → toggle ON  (rank 1 = round 1)
// Round 2: 9♣ flipped           → toggle stays ON (rank 9 ≠ 2)
// Round 3: 7♥ flipped (super trump) → toggle stays ON. P0 gets 7♥, P1 gets 7♣ (next cycle suit)
// Round 4: 11♠ (J♠) flipped     → toggle stays ON (rank 11 ≠ 4)
// Round 5: 5♦ flipped            → toggle OFF (rank 5 = round 5)
function buildToggleTestDeck3() {
  const n = 3, rounds = 5;
  const SUITS = ['spades','hearts','clubs','diamonds'];
  const nrm = (v,s) => ({ type:'normal', value:v, suit:s });
  const wiz = s => ({ type:'wizard', value:null, suit:s });
  const jest = s => ({ type:'jester', value:null, suit:s });

  // Forced trump cards per round
  const trumps = {
    1: jest('hex'),       // rank 1 = round 1 → ON
    2: nrm(9,'clubs'),    // rank 9 ≠ 2
    3: nrm(7,'hearts'),   // rank 7 ≠ 3  — super trump = 7♥
    4: nrm(11,'spades'),  // rank 11 ≠ 4
    5: nrm(5,'diamonds'), // rank 5 = round 5 → OFF
  };

  // For round 3 cycling test: ensure P0 gets 7♥ and P1 gets 7♣
  // Round 3: 9 hand cards dealt round-robin (positions 0-8), trump at position 9
  // position 0→P0, 1→P1, 2→P2, 3→P0, 4→P1, 5→P2, 6→P0, 7→P1, 8→P2
  // Put 7♥ at position 0 (→P0), 7♣ at position 1 (→P1)

  // Build filler pool — double deck minus all special cards
  const { createDoubleDeck, shuffle } = require('./gameLogic.js');
  const special = new Set([
    'normal-hearts-7','normal-clubs-7','normal-diamonds-7','normal-clubs-9',
    'normal-spades-11','normal-diamonds-5',
    'jester-hex-null',
  ]);
  const pool = shuffle(createDoubleDeck().filter(c => {
    const key = c.type+'-'+c.suit+'-'+c.value;
    return !special.has(key);
  }));
  let pi = 0;
  const filler = () => pool[pi++];

  // gameDeck is consumed cumulatively: round R uses positions 0..(R*n-1) for hands,
  // position R*n for trump. So all rounds share the same starting positions.
  // Round 1 (n=3): hands=0-2, trump=3
  // Round 2 (n=3): hands=0-5, trump=6
  // Round 3 (n=3): hands=0-8, trump=9
  // Round 4 (n=3): hands=0-11, trump=12
  // Round 5 (n=3): hands=0-14, trump=remainder[0]
  //
  // For cycling trick in round 3:
  //   P0 gets positions 0,3,6 → put 7♥ at pos 6 (only used from round 3 onward)
  //   P1 gets positions 1,4,7 → put 7♣ at pos 7
  //   P2 gets positions 2,5,8 → put 7♦ at pos 8
  //   trump at pos 9 = 7♥ (super trump)
  //
  // For round 1 trump at pos 3: Jester(hex)
  // For round 2 trump at pos 6... wait, pos 6 is also a hand card for round 3 (P0 gets 7♥)
  // So trump for round 2 must be at pos 6 too — but that's 7♥.
  // That means round 2 super trump = 7♥ as well. Fine — toggle stays ON, just an early preview.
  // For round 4 trump at pos 12, round 5 trump from remainder.

  const gameDeck = new Array(15).fill(null);

  // Forced trump positions
  gameDeck[3]  = { ...trumps[1] }; // round 1 trump: Jester → toggle ON
  // round 2 trump is at pos 6 — we'll put 7♥ there (same as P0's round-3 card)
  gameDeck[6]  = nrm(7,'hearts');  // round 2 trump = 7♥ AND P0's 3rd card in round 3
  gameDeck[7]  = nrm(7,'clubs');   // P1's 3rd card in round 3
  gameDeck[8]  = nrm(7,'diamonds');// P2's 3rd card in round 3
  gameDeck[9]  = { ...trumps[3] }; // round 3 trump = 7♥ (super trump for cycling trick)
  gameDeck[12] = { ...trumps[4] }; // round 4 trump: J♠ → toggle stays ON

  // Fill remaining positions with filler
  for (let i = 0; i < gameDeck.length; i++) {
    if (!gameDeck[i]) gameDeck[i] = filler();
  }

  // Remainder: trump for round 5 (5♦ → toggle OFF) + rest of pool
  const remainder = [{ ...trumps[5] }, ...pool.slice(pi)];

  return { gameDeck, remainder };
}

io.on('connection', (socket) => {

  socket.on('create_room', ({ name, testMode }) => {
    const code = testMode ? 'TEST2' : Math.random().toString(36).substring(2, 7).toUpperCase();
    if (testMode && rooms[code]) { socket.emit('error', 'Test room already in use, try again shortly'); return; }
    const room = createRoom(code);
    rooms[code] = room;
    room.hostId = socket.id;
    room.testMode = !!testMode;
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
    if (code.toUpperCase() === 'TEST2') room.testMode = true;
    socket.join(code.toUpperCase());
    socket.roomCode = code.toUpperCase();
    broadcast(room);
  });

  socket.on('set_num_rounds', ({ numRounds }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'lobby') return;
    if (socket.id !== room.hostId) return;
    const max = Math.floor(120 / room.players.length);
    room.numRounds = Math.max(1, Math.min(parseInt(numRounds) || max, max));
    broadcast(room);
  });

  socket.on('start_game', () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    if (socket.id !== room.hostId) return;
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');
    if (!room.numRounds) room.numRounds = Math.floor(120 / room.players.length);
    doSeating(room);
  });

  socket.on('confirm_seating', () => {
    const room = rooms[socket.roomCode];
    console.log(`[SEATING] socketId=${socket.id} roomCode=${socket.roomCode} hostId=${room?.hostId} state=${room?.state}`);
    if (!room || room.state !== 'seating') return;
    if (socket.id !== room.hostId) { console.log(`[SEATING] BLOCKED: not host`); return; }
    initStats(room);
    let gameDeck, remainder;
    if (room.testMode) {
      room.numRounds = 5;
      ({ gameDeck, remainder } = buildToggleTestDeck3());
    } else {
      ({ gameDeck, remainder } = buildGameDeck(room.players.length, room.numRounds));
    }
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
    if (card.type === 'jester') {
      room.stats[myIndex].jesters++;
      room.roundJestersPlayed++;
      const jestKey = card.suit;
      if (!room.seenJesters[jestKey]) room.seenJesters[jestKey] = { rounds: [], confirmedDistinct: 0 };
      const jest = room.seenJesters[jestKey];
      const timesThisRound = jest.rounds.filter(r => r === room.currentRound).length;
      if (jest.confirmedDistinct === 0) {
        jest.confirmedDistinct = 1;
        room.totalJesters++;
      } else if (jest.confirmedDistinct === 1 && timesThisRound >= 1) {
        jest.confirmedDistinct = 2;
        room.totalJesters++;
      }
      jest.rounds.push(room.currentRound);
    }
    if (room.superTrump && cardsMatch(card, room.superTrump)) room.stats[myIndex].superTrumps++;

    // Store the active super trump at the moment this card is played
    const superTrumpAtPlay = room.superTrump ? { ...room.superTrump } : null;
    room.currentTrick.push({ playerIndex: myIndex, card, superTrumpAtPlay });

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
          room.currentDishonorablePlayer = null;
          room.currentPlayerIndex = winnerIndex;
          room.trickLeaderIndex = winnerIndex;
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
    room.justQueued[myIndex] = true;  // suppress forced queue play for the immediate lead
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


  // ── STAGE 2: ДРАЗІВ HANDLERS ─────────────────────────────────────────────

  socket.on('start_stage2', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'stage1_end') return;
    if (socket.id !== room.hostId) return; // host only
    // Stage 1 tiebreaker already resolved via card draw in endGame — finalRanking[0] is the winner
    room.s2DealerIndex = room.players.findIndex(p => p.name === room.finalRanking[0].name);
    startStage2Lobby(room);
  });

  socket.on('skip_stage2', () => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 'stage1_end') return;
    if (socket.id !== room.hostId) return;
    // End game with Stage 1 scores only
    room.state = 'game_end';
    broadcast(room);
  });

  socket.on('s2_set_n', ({ n }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 's2_lobby') return;
    if (room.players.findIndex(p => p.id === socket.id) !== room.s2DealerIndex) return;
    const maxN = Math.floor((60 - 1) / room.players.length);
    if (!Number.isInteger(n) || n < 1 || n > maxN) return;
    room.s2N = n;
    startStage2(room);
  });

  socket.on('s2_set_trump', ({ value }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 's2_waiting_trump') return;
    if (room.players.findIndex(p => p.id === socket.id) !== room.s2DealerIndex) return;
    if (!Number.isInteger(value) || value < 2 || value > 14) return;
    room.s2TrumpValue = value;
    addEvent(room, `Trump value set to ${valueLabel(value)} by ${room.players[room.s2DealerIndex].name}`, 'event');
    startS2Bidding(room);
    broadcast(room);
  });

  socket.on('s2_place_bid', ({ bid }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 's2_bidding') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.s2CurrentPlayerIndex) return;
    const n = room.players.length;
    const maxBid = room.s2N;
    if (!Number.isInteger(bid) || bid < 0 || bid > maxBid) return;
    room.s2Bids[myIndex] = bid;

    // Determine next player (counter-clockwise = previous index)
    const prev = (myIndex - 1 + n) % n;
    // Check if all have bid
    let allBid = true;
    let next = prev;
    let checked = 0;
    // Count from dealer going counter-clockwise
    let cur = room.s2DealerIndex;
    let bidCount = 0;
    for (let i = 0; i < n; i++) {
      if (room.s2Bids[cur] !== undefined) bidCount++;
      cur = (cur - 1 + n) % n;
    }
    if (bidCount >= n) {
      // All bids placed — check dealer adjustment
      const total = Object.values(room.s2Bids).reduce((s, b) => s + b, 0);
      if (total === room.s2N) {
        // Last bid made total = n, dealer must adjust ±1
        room.state = 's2_dealer_adjust';
        room.s2CurrentPlayerIndex = room.s2DealerIndex;
      } else {
        const ouText = total > room.s2N ? `+${total - room.s2N} over` : `${total - room.s2N} under`;
        addEvent(room, `Дразів bidding done — ${ouText}`, 'event');
        room.s2OverUnder = total - room.s2N;
        startS2Play(room);
      }
    } else {
      // Next bidder counter-clockwise
      room.s2CurrentPlayerIndex = (myIndex - 1 + n) % n;
    }
    broadcast(room);
  });

  socket.on('s2_dealer_adjust', ({ adjustment }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 's2_dealer_adjust') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.s2DealerIndex) return;
    if (adjustment !== 1 && adjustment !== -1) return;
    room.s2Bids[room.s2DealerIndex] += adjustment;
    if (room.s2Bids[room.s2DealerIndex] < 0 || room.s2Bids[room.s2DealerIndex] > room.s2N) {
      // Reject invalid adjustment
      room.s2Bids[room.s2DealerIndex] -= adjustment;
      return;
    }
    const total = Object.values(room.s2Bids).reduce((s, b) => s + b, 0);
    const ouText = total > room.s2N ? `+${total - room.s2N} over` : `${total - room.s2N} under`;
    addEvent(room, `Дразів bidding done — ${ouText}`, 'event');
    room.s2OverUnder = total - room.s2N;
    startS2Play(room);
    broadcast(room);
  });

  socket.on('s2_play_card', ({ cardIndex }) => {
    const room = rooms[socket.roomCode];
    if (!room || room.state !== 's2_playing') return;
    const myIndex = room.players.findIndex(p => p.id === socket.id);
    if (myIndex !== room.s2CurrentPlayerIndex) return;
    if (room.s2CurrentTrickPlayed.has(myIndex)) return;
    const hand = room.s2Hands[myIndex];
    if (!hand || cardIndex < 0 || cardIndex >= hand.length) return;
    const card = hand[cardIndex];
    if (!isValidPlay2(hand, card, room.s2CurrentTrick)) {
      return socket.emit('error', 'Invalid play — must follow led value');
    }
    room.state = 's2_playing_locked';
    room.s2CurrentTrickPlayed.add(myIndex);
    room.s2Hands[myIndex] = hand.filter((_, i) => i !== cardIndex);
    // Track wizard/jester stats for stage 2
    if (card.type === 'wizard') {
      room.stats[myIndex].wizards++;
      room.roundWizardsPlayed++;
      const wizKey = card.suit;
      if (!room.seenWizards[wizKey]) room.seenWizards[wizKey] = { rounds: [], confirmedDistinct: 0 };
      const wiz = room.seenWizards[wizKey];
      const timesThisRound = wiz.rounds.filter(r => r === room.s2N).length;
      if (wiz.confirmedDistinct === 0) { wiz.confirmedDistinct = 1; room.totalWizards++; }
      else if (wiz.confirmedDistinct === 1 && timesThisRound >= 1) { wiz.confirmedDistinct = 2; room.totalWizards++; }
      wiz.rounds.push(room.s2N);
    }
    if (card.type === 'jester') {
      room.stats[myIndex].jesters++;
      room.roundJestersPlayed++;
      const jestKey = card.suit;
      if (!room.seenJesters[jestKey]) room.seenJesters[jestKey] = { rounds: [], confirmedDistinct: 0 };
      const jest = room.seenJesters[jestKey];
      const timesThisRound = jest.rounds.filter(r => r === room.s2N).length;
      if (jest.confirmedDistinct === 0) { jest.confirmedDistinct = 1; room.totalJesters++; }
      else if (jest.confirmedDistinct === 1 && timesThisRound >= 1) { jest.confirmedDistinct = 2; room.totalJesters++; }
      jest.rounds.push(room.s2N);
    }
    room.s2CurrentTrick.push({ playerIndex: myIndex, card });
    const n = room.players.length;
    if (room.s2CurrentTrick.length === n) {
      const winnerIndex = determineTrickWinner2(room.s2CurrentTrick, room.s2TrumpValue);
      room.s2Tricks[winnerIndex]++;
      const winnerName = room.players[winnerIndex].name;
      const winCard = room.s2CurrentTrick.find(p => p.playerIndex === winnerIndex)?.card;
      addEvent(room, `${winnerName} won the trick with ${cardDisplayName(winCard)}`, 'trick');
      room.state = 's2_playing';
      broadcast(room);
      const totalTricks = Object.values(room.s2Tricks).reduce((s, t) => s + t, 0);
      if (totalTricks >= room.s2N) {
        setTimeout(() => endS2Round(room), 2500);
      } else {
        setTimeout(() => {
          room.s2CurrentTrick = [];
          room.s2CurrentTrickPlayed = new Set();
          room.s2CurrentPlayerIndex = winnerIndex;
          room.s2TrickLeaderIndex = winnerIndex;  // winner leads next trick, play goes counter-clockwise
          room.state = 's2_playing';
          broadcast(room);
        }, 2500);
      }
    } else {
      room.s2CurrentPlayerIndex = prevPlayer(room, myIndex);
      room.state = 's2_playing';
      broadcast(room);
    }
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
