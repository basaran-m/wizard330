// gameLogic.js - Core Wizard game logic

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const WIZARD_SUITS = ['star', 'grape', 'bee', 'seahorse']; // * O B C
const JESTER_SUITS = ['hex', 'knight', 'atlas', 'dortmund']; // X N A D

function createStandardDeck() {
  const deck = [];
  // Number cards 2-13 + Ace (14) per suit — Ace is highest normal card
  for (const suit of SUITS) {
    for (let value = 2; value <= 14; value++) {
      deck.push({ type: 'normal', suit, value });
    }
  }
  // 4 Wizards (one per wizard suit) — value 15 beats Ace
  for (const suit of WIZARD_SUITS) {
    deck.push({ type: 'wizard', suit, value: 15 });
  }
  // 4 Jesters (one per jester suit)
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

function cardId(card) {
  return `${card.type}_${card.suit}_${card.value}`;
}

function cardsMatch(a, b) {
  return a.type === b.type && a.suit === b.suit && a.value === b.value;
}

/**
 * Sort a hand: Jesters first, then normal cards by suit then value, then Wizards last.
 */
function sortHand(hand) {
  const suitOrder = { hearts: 0, diamonds: 1, clubs: 2, spades: 3 };
  return [...hand].sort((a, b) => {
    if (a.type === 'jester' && b.type !== 'jester') return -1;
    if (a.type !== 'jester' && b.type === 'jester') return 1;
    if (a.type === 'wizard' && b.type !== 'wizard') return 1;
    if (a.type !== 'wizard' && b.type === 'wizard') return -1;
    if (a.type === 'normal' && b.type === 'normal') {
      const sd = suitOrder[a.suit] - suitOrder[b.suit];
      if (sd !== 0) return sd;
      return a.value - b.value;
    }
    return a.suit.localeCompare(b.suit);
  });
}

/**
 * Build the game deck: draw X*N cards from shuffled double deck.
 * Returns { gameDeck, remainder }
 */
function buildGameDeck(numPlayers, numRounds) {
  const full = shuffle(createDoubleDeck());
  const needed = numPlayers * numRounds;
  const gameDeck = full.slice(0, needed);
  const remainder = full.slice(needed);
  return { gameDeck, remainder };
}

/**
 * Deal cards for a given round (1-indexed).
 * Returns { hands, trumpCard, trumpSuit, superTrump }
 * For the last round: flip from remainder instead.
 */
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
    // Last round: flip from remainder — super trump only, no trump suit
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

/**
 * Determine the effective led suit from a trick in progress.
 * - A Wizard played before any normal card cancels the suit (returns null).
 * - The first normal card sets the led suit.
 * - Jesters before that don't set the suit.
 * Also returns suitLocked: true once a wizard or normal card has been played.
 */
function effectiveLedSuit(trick) {
  for (const play of trick) {
    if (play.card.type === 'wizard') return { suit: null, locked: true };
    if (play.card.type === 'normal') return { suit: play.card.suit, locked: true };
    // jester: continue
  }
  return { suit: null, locked: false };
}

/**
 * Determine trick winner.
 * plays: [{ playerIndex, card }] in play order
 * trumpSuit: current trump suit (null if none)
 * superTrump: card definition of the super trump (or null)
 */
function determineTrickWinner(plays, trumpSuit, superTrump) {
  if (plays.length === 0) return null;

  const { suit: ledSuit } = effectiveLedSuit(plays);

  // Super trump beats everything including wizards. First instance wins.
  const superTrumpPlay = plays.find(p => superTrump && cardsMatch(p.card, superTrump));
  if (superTrumpPlay) return superTrumpPlay.playerIndex;

  // First wizard wins. Duplicate wizards: first played wins.
  const wizardPlays = plays.filter(p => p.card.type === 'wizard');
  if (wizardPlays.length > 0) return wizardPlays[0].playerIndex;

  // All jesters: first jester wins
  const nonJesters = plays.filter(p => p.card.type !== 'jester');
  if (nonJesters.length === 0) return plays[0].playerIndex;

  // Highest trump. Duplicates: first played wins.
  if (trumpSuit) {
    const trumpPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === trumpSuit);
    if (trumpPlays.length > 0) {
      const maxVal = Math.max(...trumpPlays.map(p => p.card.value));
      return trumpPlays.find(p => p.card.value === maxVal).playerIndex;
    }
  }

  // Highest led-suit card. Duplicates: first played wins.
  if (ledSuit) {
    const ledPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === ledSuit);
    if (ledPlays.length > 0) {
      const maxVal = Math.max(...ledPlays.map(p => p.card.value));
      return ledPlays.find(p => p.card.value === maxVal).playerIndex;
    }
  }

  return nonJesters[0].playerIndex;
}

/**
 * Calculate score delta for a round.
 */
function calculateScore(bid, tricks) {
  if (bid === tricks) return 20 + bid * 10;
  return -10 * Math.abs(bid - tricks);
}

/**
 * Check if a card play is valid.
 * Uses effectiveLedSuit logic: suit only locks after first wizard or normal card.
 */
function isValidPlay(hand, card, trick) {
  if (card.type === 'wizard' || card.type === 'jester') return true;
  const { suit: ledSuit, locked } = effectiveLedSuit(trick);
  if (!locked || !ledSuit) return true;
  const hasLedSuit = hand.some(c => c.type === 'normal' && c.suit === ledSuit);
  if (!hasLedSuit) return true;
  return card.type === 'normal' && card.suit === ledSuit;
}

module.exports = {
  buildGameDeck,
  dealRound,
  determineTrickWinner,
  effectiveLedSuit,
  calculateScore,
  isValidPlay,
  sortHand,
  cardId,
  cardsMatch,
  shuffle,
  SUITS,
  WIZARD_SUITS,
  JESTER_SUITS,
};
