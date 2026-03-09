// gameLogic.js

const SUITS = ['spades', 'hearts', 'clubs', 'diamonds'];
const WIZARD_SUITS = ['star', 'grape', 'bee', 'seahorse'];
const JESTER_SUITS = ['hex', 'knight', 'atlas', 'dortmund'];

function cardRank(card) {
  if (card.type === 'jester') return 1;
  if (card.type === 'wizard') return 15;
  return card.value;
}

function suitRank(card) {
  if (card.type === 'normal') return SUITS.indexOf(card.suit);
  if (card.type === 'wizard') return WIZARD_SUITS.indexOf(card.suit);
  if (card.type === 'jester') return JESTER_SUITS.indexOf(card.suit);
  return 99;
}

function compareCards(a, b) {
  const rd = cardRank(b) - cardRank(a);
  if (rd !== 0) return rd;
  return suitRank(a) - suitRank(b);
}

function createStandardDeck() {
  const deck = [];
  for (const suit of SUITS)
    for (let value = 2; value <= 14; value++)
      deck.push({ type: 'normal', suit, value });
  for (const suit of WIZARD_SUITS) deck.push({ type: 'wizard', suit, value: 15 });
  for (const suit of JESTER_SUITS) deck.push({ type: 'jester', suit, value: 0 });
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
  return a && b && a.type === b.type && a.suit === b.suit && a.value === b.value;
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
  return { gameDeck: full.slice(0, needed), remainder: full.slice(needed) };
}

function drawSeatingCards(numPlayers) {
  const deck = shuffle(createStandardDeck());
  return deck.slice(0, numPlayers); // unsorted — doSeating assigns and sorts
}

function dealRound(gameDeck, remainder, round, numPlayers, numRounds) {
  // ── DEBUG DEALS (2-player only) ──────────────────────────────────────────
  // Dealer rotates each round: round 1 dealer=0, round 2 dealer=1, etc.
  // Leader is always nextPlayer after dealer, so:
  //   Round 1: dealer=0, leader=1 → player 0 steals (not leading)
  //   Round 2: dealer=1, leader=0 → player 1 steals (not leading)
  if (numPlayers === 2) {
    if (round === 1) {
      // Player 1 leads 7♠ (non-trump), player 0 steals with 3♥ (low trump)
      // Player 0 has 4 cards → after trick 3 remain → immediate queue
      // Trump = hearts, super trump = K♥
      return {
        hands: {
          0: sortHand([
            { type: 'normal', suit: 'hearts', value: 3 },
            { type: 'normal', suit: 'spades', value: 5 },
            { type: 'normal', suit: 'spades', value: 6 },
            { type: 'normal', suit: 'spades', value: 7 },
          ]),
          1: sortHand([
            { type: 'normal', suit: 'spades', value: 9 },
            { type: 'normal', suit: 'spades', value: 10 },
            { type: 'normal', suit: 'diamonds', value: 4 },
            { type: 'normal', suit: 'diamonds', value: 5 },
          ]),
        },
        trumpCard: { type: 'normal', suit: 'hearts', value: 13 },
        trumpSuit: 'hearts',
        superTrump: { type: 'normal', suit: 'hearts', value: 13 },
      };
    }
    if (round === 2) {
      // Dealer=1, leader=0
      // Player 0 leads non-trump, player 1 steals with low trump
      // Player 1 has 2 cards → after trick 1 remains → deferred queue
      // Trump card flipped = 2♥ → value=2 = round=2 → toggle fires!
      return {
        hands: {
          0: sortHand([
            { type: 'normal', suit: 'spades', value: 8 },
            { type: 'normal', suit: 'diamonds', value: 7 },
          ]),
          1: sortHand([
            { type: 'normal', suit: 'hearts', value: 4 },
            { type: 'normal', suit: 'clubs', value: 6 },
          ]),
        },
        trumpCard: { type: 'normal', suit: 'hearts', value: 2 },
        trumpSuit: 'hearts',
        superTrump: { type: 'normal', suit: 'hearts', value: 2 },
      };
    }
  }
  // ── END DEBUG DEALS ──────────────────────────────────────────────────────
  const totalCards = round * numPlayers;
  const roundCards = gameDeck.slice(0, totalCards);
  const remainingGameDeck = gameDeck.slice(totalCards);

  const hands = {};
  for (let i = 0; i < numPlayers; i++) hands[i] = [];
  for (let c = 0; c < roundCards.length; c++) hands[c % numPlayers].push(roundCards[c]);
  for (let i = 0; i < numPlayers; i++) hands[i] = sortHand(hands[i]);

  let trumpCard = null, trumpSuit = null, superTrump = null;
  if (round === numRounds) {
    if (remainder.length > 0) { trumpCard = remainder[0]; superTrump = trumpCard; }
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

function nextSuperTrumpSuit(card) {
  if (card.type === 'normal') return SUITS[(SUITS.indexOf(card.suit) + 1) % SUITS.length];
  if (card.type === 'wizard') return WIZARD_SUITS[(WIZARD_SUITS.indexOf(card.suit) + 1) % WIZARD_SUITS.length];
  if (card.type === 'jester') return JESTER_SUITS[(JESTER_SUITS.indexOf(card.suit) + 1) % JESTER_SUITS.length];
  return card.suit;
}

// Get sorted trump cards excluding super trump
function getTrumpCards(trumpSuit, superTrump) {
  if (!trumpSuit || trumpSuit === 'dealer_choice') return [];
  const cards = [];
  for (let v = 2; v <= 14; v++) {
    const c = { type: 'normal', suit: trumpSuit, value: v };
    if (!superTrump || !cardsMatch(c, superTrump)) cards.push(c);
  }
  return cards.sort((a, b) => a.value - b.value);
}

function effectiveLedSuit(trick) {
  for (const play of trick) {
    if (play.card.type === 'wizard') return { suit: null, locked: true };
    if (play.card.type === 'normal') return { suit: play.card.suit, locked: true };
  }
  return { suit: null, locked: false };
}

function currentTrickWinner(plays, trumpSuit, superTrump) {
  if (plays.length === 0) return null;
  const { suit: ledSuit } = effectiveLedSuit(plays);

  // Super trump beats everything
  const stPlay = plays.find(p => superTrump && cardsMatch(p.card, superTrump));
  if (stPlay) return stPlay;

  // First wizard wins
  const wizPlays = plays.filter(p => p.card.type === 'wizard');
  if (wizPlays.length > 0) return wizPlays[0];

  const nonJesters = plays.filter(p => p.card.type !== 'jester');
  if (nonJesters.length === 0) return plays[0]; // all jesters

  // Highest trump
  if (trumpSuit && trumpSuit !== 'dealer_choice') {
    const trumpPlays = nonJesters.filter(p => p.card.type === 'normal' && p.card.suit === trumpSuit);
    if (trumpPlays.length > 0) {
      const maxVal = Math.max(...trumpPlays.map(p => p.card.value));
      return trumpPlays.find(p => p.card.value === maxVal);
    }
  }

  // Highest led suit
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
  const w = currentTrickWinner(plays, trumpSuit, superTrump);
  return w ? w.playerIndex : null;
}

// Check if this play is a dishonorable steal:
// - led suit is not trump
// - currently winning card is NOT a trump card (normal trump, wizard, or super trump)
// - played card is one of 4 lowest trump (variant 1) OR 5th lowest AND ace of led suit is winning (variant 2)
function isDishonorableSteal(playedCard, trick, trumpSuit, superTrump) {
  if (!trumpSuit || trumpSuit === 'dealer_choice') return false;
  if (playedCard.type !== 'normal' || playedCard.suit !== trumpSuit) return false;
  if (superTrump && cardsMatch(playedCard, superTrump)) return false;

  const trickBefore = trick.slice(0, -1); // trick before this card was added
  const { suit: ledSuit } = effectiveLedSuit(trickBefore);
  if (!ledSuit || ledSuit === trumpSuit) return false; // led suit must not be trump

  // Currently winning card before this play must NOT be trump
  const prevWinner = currentTrickWinner(trickBefore, trumpSuit, superTrump);
  if (prevWinner) {
    const wc = prevWinner.card;
    // If winning card is trump, wizard, or super trump → no steal
    if (wc.type === 'wizard') return false;
    if (wc.type === 'normal' && wc.suit === trumpSuit) return false;
    if (superTrump && cardsMatch(wc, superTrump)) return false;
  }

  const trumpCards = getTrumpCards(trumpSuit, superTrump);
  const lowest4 = trumpCards.slice(0, 4);
  const fifth = trumpCards[4] || null;

  // Variant 1: one of 4 lowest trump
  if (lowest4.some(c => cardsMatch(c, playedCard))) return true;

  // Variant 2: 5th lowest AND ace of led suit is currently winning
  if (fifth && cardsMatch(fifth, playedCard) && prevWinner) {
    const wc = prevWinner.card;
    if (wc.type === 'normal' && wc.suit === ledSuit && wc.value === 14) return true;
  }

  return false;
}

// Check for tensoring: a wizard or super trump killed by a super trump
function checkTensoring(trick, trumpSuit, superTrump) {
  // Tensoring: the WINNING card is the super trump, AND there is at least one wizard
  // in the trick that was previously winning (or would have won without the super trump)
  if (!superTrump) return null;
  const stPlay = trick.find(p => cardsMatch(p.card, superTrump));
  if (!stPlay) return null;

  // Check if any wizard or previous super trump was in the trick before the super trump was played
  const stIdx = trick.indexOf(stPlay);
  const before = trick.slice(0, stIdx);

  // Was there a wizard or (previous) super trump that the current super trump beat?
  const tensoredPlay = before.find(p => p.card.type === 'wizard') ||
    before.find(p => superTrump && cardsMatch(p.card, { ...superTrump }));

  if (tensoredPlay) {
    return { tensorerIndex: stPlay.playerIndex, tensoredIndex: tensoredPlay.playerIndex };
  }
  return null;
}

function isValidPlay(hand, card, trick) {
  if (card.type === 'wizard' || card.type === 'jester') return true;
  const { suit: ledSuit, locked } = effectiveLedSuit(trick);
  if (!locked || !ledSuit) return true;
  const hasLedSuit = hand.some(c => c.type === 'normal' && c.suit === ledSuit);
  if (!hasLedSuit) return true;
  return card.type === 'normal' && card.suit === ledSuit;
}

function calculateScore(bid, tricks) {
  if (bid === tricks) return 20 + bid * 10;
  return -10 * Math.abs(bid - tricks);
}

function selectTarget(players, lastTargetFailed, targetHistory) {
  const eligible = players.filter((p, i) => {
    if (p.score < 0) return false;
    if (lastTargetFailed === i) return false;
    const history = targetHistory[i] || [];
    if (history.length >= 2 && history[history.length - 1] && history[history.length - 2]) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  const weights = eligible.map(p => Math.max(p.score, 1));
  const total = weights.reduce((s, w) => s + w, 0);
  let rand = Math.random() * total;
  for (let i = 0; i < eligible.length; i++) {
    rand -= weights[i];
    if (rand <= 0) return players.indexOf(eligible[i]);
  }
  return players.indexOf(eligible[eligible.length - 1]);
}

function checkToggle(trumpCard, round) {
  if (!trumpCard) return false;
  return cardRank(trumpCard) === round;
}

module.exports = {
  buildGameDeck, drawSeatingCards, dealRound,
  determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isDishonorableSteal, checkTensoring,
  nextSuperTrumpSuit, getTrumpCards,
  selectTarget, checkToggle, sortHand, cardsMatch, cardRank,
  shuffle, compareCards, suitRank,
  SUITS, WIZARD_SUITS, JESTER_SUITS,
};
