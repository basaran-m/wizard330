// gameLogic.js - Core Wizard game logic

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const SPECIAL_SUITS = ['red', 'blue', 'green', 'yellow']; // wizard/jester variants

function createStandardDeck() {
  const deck = [];
  // Number cards 1-13 per suit
  for (const suit of SUITS) {
    for (let value = 1; value <= 13; value++) {
      deck.push({ type: 'normal', suit, value });
    }
  }
  // 4 Wizards (one per special suit)
  for (const specialSuit of SPECIAL_SUITS) {
    deck.push({ type: 'wizard', suit: specialSuit, value: 14 });
  }
  // 4 Jesters (one per special suit)
  for (const specialSuit of SPECIAL_SUITS) {
    deck.push({ type: 'jester', suit: specialSuit, value: 0 });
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
 * Returns { hands: { [playerIndex]: card[] }, trumpCard, trumpSuit, superTrump, remainderFlip }
 * For the last round: flip from remainder instead.
 */
function dealRound(gameDeck, remainder, round, numPlayers, numRounds, dealerIndex) {
  const cardsPerPlayer = round;
  const totalCards = cardsPerPlayer * numPlayers;

  // Slice out cards for this round from gameDeck (cumulative offset)
  // We re-deal from a fresh shuffle each round using the pre-drawn gameDeck
  // Actually: gameDeck is already shuffled, just take next slice
  const roundCards = gameDeck.slice(0, totalCards);
  const remainingGameDeck = gameDeck.slice(totalCards);

  // Deal hands
  const hands = {};
  for (let i = 0; i < numPlayers; i++) {
    hands[i] = [];
  }
  for (let c = 0; c < roundCards.length; c++) {
    hands[c % numPlayers].push(roundCards[c]);
  }

  let trumpCard = null;
  let trumpSuit = null;
  let superTrump = null;
  let remainderFlipCard = null;

  if (round === numRounds) {
    // Last round: flip from remainder
    if (remainder.length > 0) {
      remainderFlipCard = remainder[0];
      trumpCard = remainderFlipCard;
      trumpSuit = null; // No trump suit in last round
      superTrump = remainderFlipCard; // The flipped card IS the super trump definition
    }
  } else {
    // Normal round: flip next card from remainingGameDeck
    if (remainingGameDeck.length > 0) {
      trumpCard = remainingGameDeck[0];
      if (trumpCard.type === 'normal') {
        trumpSuit = trumpCard.suit;
      } else if (trumpCard.type === 'jester') {
        trumpSuit = null; // No trump
      } else if (trumpCard.type === 'wizard') {
        trumpSuit = 'dealer_choice'; // Dealer picks
      }
      superTrump = trumpCard; // The flipped card defines the super trump
    }
  }

  return { hands, trumpCard, trumpSuit, superTrump, remainderFlipCard };
}

/**
 * Determine trick winner.
 * ledSuit: suit of first card played
 * trumpSuit: current trump suit (null if none)
 * superTrump: card definition (type+suit) of the super trump
 * plays: [{ playerIndex, card }] in order played
 */
function determineTrickWinner(plays, ledSuit, trumpSuit, superTrump) {
  if (plays.length === 0) return null;

  // Super trump check: is the super trump in play?
  const superTrumpPlay = plays.find(p => superTrump && cardsMatch(p.card, superTrump));

  // Wizards in play (excluding super trump if it's a wizard)
  const wizardPlays = plays.filter(p => p.card.type === 'wizard');

  // If super trump is played, it beats everything including wizards
  if (superTrumpPlay) {
    // But super trump must follow suit - if it didn't follow suit when required, it's invalid
    // (suit-following is enforced during play, so here we just award the win)
    // If multiple super trumps somehow (shouldn't happen), first one wins
    return superTrumpPlay.playerIndex;
  }

  // First wizard played wins (if any)
  if (wizardPlays.length > 0) {
    return wizardPlays[0].playerIndex;
  }

  // All jesters: first card (lead) wins
  const nonJesters = plays.filter(p => p.card.type !== 'jester');
  if (nonJesters.length === 0) {
    return plays[0].playerIndex;
  }

  // Find highest trump card played
  if (trumpSuit) {
    const trumpPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === trumpSuit);
    if (trumpPlays.length > 0) {
      const highest = trumpPlays.reduce((best, p) => p.card.value > best.card.value ? p : best);
      return highest.playerIndex;
    }
  }

  // Highest led-suit card
  const ledPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === ledSuit);
  if (ledPlays.length > 0) {
    const highest = ledPlays.reduce((best, p) => p.card.value > best.card.value ? p : best);
    return highest.playerIndex;
  }

  // Fallback: first non-jester
  return nonJesters[0].playerIndex;
}

/**
 * Calculate score delta for a round.
 * bid: number of tricks bid
 * tricks: number of tricks won
 */
function calculateScore(bid, tricks) {
  if (bid === tricks) {
    return 20 + bid * 10;
  } else {
    return -10 * Math.abs(bid - tricks);
  }
}

/**
 * Check if a card play is valid (follows suit rules).
 * hand: cards in player's hand
 * card: card being played
 * ledSuit: suit of the trick's lead card (null if this player is leading)
 * trumpSuit: current trump suit
 */
function isValidPlay(hand, card, ledSuit, trumpSuit) {
  if (!ledSuit) return true; // Leading the trick, any card valid

  // Wizards and jesters can always be played
  if (card.type === 'wizard' || card.type === 'jester') return true;

  // Check if player has any cards of led suit
  const hasLedSuit = hand.some(c => c.type === 'normal' && c.suit === ledSuit);
  if (!hasLedSuit) return true; // Can play anything

  // Must follow led suit
  return card.type === 'normal' && card.suit === ledSuit;
}

module.exports = {
  buildGameDeck,
  dealRound,
  determineTrickWinner,
  calculateScore,
  isValidPlay,
  cardId,
  cardsMatch,
  shuffle,
  SUITS,
  SPECIAL_SUITS
};
