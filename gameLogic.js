// gameLogic.js - Core Wizard game logic

const SUITS = ['spades', 'hearts', 'clubs', 'diamonds']; // order for tiebreak & cycling
const WIZARD_SUITS = ['star', 'grape', 'bee', 'seahorse']; // * O B C
const JESTER_SUITS = ['hex', 'knight', 'atlas', 'dortmund']; // X N A D

// Card value in the 1-15 numbering system
function cardRank(card) {
  if (card.type === 'jester') return 1;
  if (card.type === 'wizard') return 15;
  return card.value; // 2-14
}

function suitRank(card) {
  if (card.type === 'normal') return SUITS.indexOf(card.suit);
  if (card.type === 'wizard') return WIZARD_SUITS.indexOf(card.suit);
  if (card.type === 'jester') return JESTER_SUITS.indexOf(card.suit);
  return 99;
}

// Compare two cards: higher rank wins, lower suitRank wins tiebreak (index 0 = best)
function compareCards(a, b) {
  const rd = cardRank(b) - cardRank(a);
  if (rd !== 0) return rd;
  return suitRank(a) - suitRank(b);
}

function createStandardDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let value = 2; value <= 14; value++) {
      deck.push({ type: 'normal', suit, value });
    }
  }
  for (const suit of WIZARD_SUITS) {
    deck.push({ type: 'wizard', suit, value: 15 });
  }
  for (const suit of JESTER_SUITS) {
    deck.push({ type: 'jester', suit, value: 0 });
  }
  return deck;
}

function createDoubleDeck() {
  return [...createStandardDeck(), ...createStandardDeck()];
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function cardsMatch(a, b) {
  return a.type === b.type && a.suit === b.suit && a.value === b.value;
}

function sortHand(hand) {
  return [...hand].sort((a, b) => {
    if (a.type === 'jester' && b.type !== 'jester') return -1;
    if (a.type !== 'jester' && b.type === 'jester') return 1;
    if (a.type === 'wizard' && b.type !== 'wizard') return 1;
    if (a.type !== 'wizard' && b.type === 'wizard') return -1;
    if (a.type === 'normal' && b.type === 'normal') {
      const sd = SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
      if (sd !== 0) return sd;
      return a.value - b.value;
    }
    return suitRank(a) - suitRank(b);
  });
}

function buildGameDeck(numPlayers, numRounds) {
  const full = shuffle(createDoubleDeck());
  const needed = numPlayers * numRounds;
  const gameDeck = full.slice(0, needed);
  const remainder = full.slice(needed);
  return { gameDeck, remainder };
}

// Draw seating cards from a fresh single deck, return sorted player order
function drawSeatingCards(numPlayers) {
  const deck = shuffle(createStandardDeck());
  const drawn = deck.slice(0, numPlayers);
  // Sort highest to lowest (index 0 = dealer)
  drawn.sort(compareCards);
  return drawn;
}

function dealRound(gameDeck, remainder, round, numPlayers, numRounds) {
  const totalCards = round * numPlayers;
  const roundCards = gameDeck.slice(0, totalCards);
  const remainingGameDeck = gameDeck.slice(totalCards);

  const hands = {};
  for (let i = 0; i < numPlayers; i++) hands[i] = [];
  for (let c = 0; c < roundCards.length; c++) {
    hands[c % numPlayers].push(roundCards[c]);
  }
  for (let i = 0; i < numPlayers; i++) {
    hands[i] = sortHand(hands[i]);
  }

  let trumpCard = null;
  let trumpSuit = null;
  let superTrump = null;

  if (round === numRounds) {
    if (remainder.length > 0) {
      trumpCard = remainder[0];
      trumpSuit = null;
      superTrump = trumpCard;
    }
  } else {
    if (remainingGameDeck.length > 0) {
      trumpCard = remainingGameDeck[0];
      if (trumpCard.type === 'normal') trumpSuit = trumpCard.suit;
      else if (trumpCard.type === 'jester') trumpSuit = null;
      else if (trumpCard.type === 'wizard') trumpSuit = 'dealer_choice';
      superTrump = trumpCard;
    }
  }

  return { hands, trumpCard, trumpSuit, superTrump };
}

// Get the next suit in the cycling order for toggle super trump
function nextSuperTrumpSuit(card) {
  if (card.type === 'normal') {
    const idx = SUITS.indexOf(card.suit);
    return SUITS[(idx + 1) % SUITS.length];
  } else if (card.type === 'wizard') {
    const idx = WIZARD_SUITS.indexOf(card.suit);
    return WIZARD_SUITS[(idx + 1) % WIZARD_SUITS.length];
  } else if (card.type === 'jester') {
    const idx = JESTER_SUITS.indexOf(card.suit);
    return JESTER_SUITS[(idx + 1) % JESTER_SUITS.length];
  }
  return card.suit;
}

// Get the 4 lowest trump cards (excluding super trump) and the 5th lowest
function getTrumpTiers(trumpSuit, superTrump, gameDeck) {
  if (!trumpSuit || trumpSuit === 'dealer_choice') return { lowest4: [], fifth: null };

  // All distinct normal trump cards (2-14) excluding super trump
  let trumpCards = [];
  for (let v = 2; v <= 14; v++) {
    const card = { type: 'normal', suit: trumpSuit, value: v };
    if (!superTrump || !cardsMatch(card, superTrump)) {
      trumpCards.push(card);
    }
  }
  trumpCards.sort((a, b) => a.value - b.value);

  const lowest4 = trumpCards.slice(0, 4);
  const fifth = trumpCards[4] || null;
  return { lowest4, fifth };
}

function isDishonorableSteal(playedCard, ledSuit, trumpSuit, superTrump, currentWinner, plays, gameDeck) {
  if (!trumpSuit || trumpSuit === 'dealer_choice') return false;
  if (!ledSuit || ledSuit === trumpSuit) return false; // must be non-trump lead
  if (playedCard.type !== 'normal' || playedCard.suit !== trumpSuit) return false;

  const { lowest4, fifth } = getTrumpTiers(trumpSuit, superTrump, gameDeck);

  // Check variant 1: one of the 4 lowest trump
  const isLow4 = lowest4.some(c => cardsMatch(c, playedCard));
  if (isLow4) return true;

  // Check variant 2: fifth lowest AND current winner is Ace of led suit
  if (fifth && cardsMatch(fifth, playedCard)) {
    const aceOfLed = { type: 'normal', suit: ledSuit, value: 14 };
    if (currentWinner && cardsMatch(currentWinner.card, aceOfLed)) return true;
  }

  return false;
}

// Effective led suit from trick: wizard cancels, first normal sets it
function effectiveLedSuit(trick) {
  for (const play of trick) {
    if (play.card.type === 'wizard') return { suit: null, locked: true };
    if (play.card.type === 'normal') return { suit: play.card.suit, locked: true };
  }
  return { suit: null, locked: false };
}

// Determine current trick winner (before trick is complete, for dishonorable check)
function currentTrickWinner(plays, trumpSuit, superTrump) {
  if (plays.length === 0) return null;
  const { suit: ledSuit } = effectiveLedSuit(plays);

  const superTrumpPlay = plays.find(p => superTrump && cardsMatch(p.card, superTrump));
  if (superTrumpPlay) return superTrumpPlay;

  const wizardPlays = plays.filter(p => p.card.type === 'wizard');
  if (wizardPlays.length > 0) return wizardPlays[0];

  const nonJesters = plays.filter(p => p.card.type !== 'jester');
  if (nonJesters.length === 0) return plays[0];

  if (trumpSuit && trumpSuit !== 'dealer_choice') {
    const trumpPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === trumpSuit);
    if (trumpPlays.length > 0) {
      const maxVal = Math.max(...trumpPlays.map(p => p.card.value));
      return trumpPlays.find(p => p.card.value === maxVal);
    }
  }

  if (ledSuit) {
    const ledPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === ledSuit);
    if (ledPlays.length > 0) {
      const maxVal = Math.max(...ledPlays.map(p => p.card.value));
      return ledPlays.find(p => p.card.value === maxVal);
    }
  }

  return nonJesters[0];
}

function determineTrickWinner(plays, trumpSuit, superTrump) {
  const winner = currentTrickWinner(plays, trumpSuit, superTrump);
  return winner ? winner.playerIndex : null;
}

function calculateScore(bid, tricks) {
  if (bid === tricks) return 20 + bid * 10;
  return -10 * Math.abs(bid - tricks);
}

function isValidPlay(hand, card, trick) {
  if (card.type === 'wizard' || card.type === 'jester') return true;
  const { suit: ledSuit, locked } = effectiveLedSuit(trick);
  if (!locked || !ledSuit) return true;
  const hasLedSuit = hand.some(c => c.type === 'normal' && c.suit === ledSuit);
  if (!hasLedSuit) return true;
  return card.type === 'normal' && card.suit === ledSuit;
}

// Check if queued card is playable given current hand and trick
function isQueueCardPlayable(queueCard, hand, trick) {
  return isValidPlay(hand, queueCard, trick);
}

// Select target player for the round
function selectTarget(players, prevTarget, prevTargetFailed, roundTargetHistory) {
  const eligible = players.filter((p, i) => {
    if (p.score < 0) return false;
    // Can't be target if they failed as target last round
    if (prevTargetFailed === i) return false;
    // Can't be target 3 rounds in a row (max 2 consecutive)
    const history = roundTargetHistory[i] || [];
    if (history.length >= 2 && history[history.length - 1] && history[history.length - 2]) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  // Weight by score (minimum weight 1 for score=0)
  const weights = eligible.map(p => Math.max(p.score, 1));
  const total = weights.reduce((s, w) => s + w, 0);
  let rand = Math.random() * total;
  for (let i = 0; i < eligible.length; i++) {
    rand -= weights[i];
    if (rand <= 0) return players.indexOf(eligible[i]);
  }
  return players.indexOf(eligible[eligible.length - 1]);
}

// Count total wizards in the game deck
function countWizardsInDeck(gameDeck) {
  return gameDeck.filter(c => c.type === 'wizard').length;
}

// Check toggle: does flipped card value match round number?
function checkToggle(trumpCard, round) {
  if (!trumpCard) return false;
  return cardRank(trumpCard) === round;
}

module.exports = {
  buildGameDeck,
  drawSeatingCards,
  dealRound,
  determineTrickWinner,
  currentTrickWinner,
  effectiveLedSuit,
  calculateScore,
  isValidPlay,
  isQueueCardPlayable,
  isDishonorableSteal,
  getTrumpTiers,
  nextSuperTrumpSuit,
  selectTarget,
  countWizardsInDeck,
  checkToggle,
  sortHand,
  cardsMatch,
  cardRank,
  suitRank,
  compareCards,
  shuffle,
  SUITS,
  WIZARD_SUITS,
  JESTER_SUITS,
};
