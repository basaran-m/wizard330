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

function sortHandByValue(hand) {
  return [...hand].sort((a, b) => {
    if (a.type === 'jester' && b.type !== 'jester') return -1;
    if (a.type !== 'jester' && b.type === 'jester') return 1;
    if (a.type === 'wizard' && b.type !== 'wizard') return 1;
    if (a.type !== 'wizard' && b.type === 'wizard') return -1;
    if (a.type === 'normal' && b.type === 'normal') {
      const vd = a.value - b.value;
      if (vd !== 0) return vd;
      return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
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

  // Super trump beats everything — check each card against the super trump active when it was played
  // If multiple super trumps played (cycling), last one wins
  const stPlays = plays.filter(p => {
    const st = p.superTrumpAtPlay !== undefined ? p.superTrumpAtPlay : superTrump;
    return st && cardsMatch(p.card, st);
  });
  if (stPlays.length > 0) return stPlays[stPlays.length - 1];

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



function nextSuperTrumpValue(card) {
  if (card.type === 'wizard') {
    // Wizard → Ace of same suit (map wizard suit back to normal suit by index)
    const wizIdx = WIZARD_SUITS.indexOf(card.suit);
    return { type: 'normal', value: 14, suit: SUITS[wizIdx] };
  }
  if (card.type === 'jester') {
    // Jester → Wizard of same suit mapping
    const jestIdx = JESTER_SUITS.indexOf(card.suit);
    return { type: 'wizard', value: null, suit: WIZARD_SUITS[jestIdx] };
  }
  // Normal card — suit index used to map to jester/wizard suit
  const suitIdx = SUITS.indexOf(card.suit);
  if (card.value === 2) {
    // 2 → Jester of same suit mapping
    return { type: 'jester', value: null, suit: JESTER_SUITS[suitIdx] };
  }
  return { type: 'normal', value: card.value - 1, suit: card.suit };
}

// ── STAGE 2: ДРАЗІВ ──────────────────────────────────────────────────────────

function getValueGroup(value) {
  // Group 1 (weakest): J,Q,K,A = 11,12,13,14
  // Group 2: 10
  // Group 3 (strongest normal): 2-9
  if (value >= 11) return 1;
  if (value === 10) return 2;
  return 3;
}

function dealStage2(numPlayers, n) {
  // One standard deck (60 cards), shuffled
  const deck = shuffle(createStandardDeck());
  const hands = {};
  for (let i = 0; i < numPlayers; i++) {
    hands[i] = sortHandByValue(deck.slice(i * n, (i + 1) * n));
  }
  const trumpCard = deck[numPlayers * n]; // first remaining card
  let trumpValue = null;
  if (trumpCard.type === 'normal') trumpValue = trumpCard.value;
  else if (trumpCard.type === 'jester') trumpValue = 'dealer_choice';
  else if (trumpCard.type === 'wizard') trumpValue = null; // no trump
  return { hands, trumpCard, trumpValue };
}

function effectiveLedValue(trick) {
  // Jester leads → cancels led value (anyone plays anything)
  // Wizard leads → next non-wizard sets led value
  for (const play of trick) {
    if (play.card.type === 'jester') return { value: null, locked: true, canceled: true };
    if (play.card.type === 'wizard') continue; // skip wizards, look for next non-wizard
    if (play.card.type === 'normal') return { value: play.card.value, locked: true, canceled: false };
  }
  return { value: null, locked: false, canceled: false };
}

function isValidPlay2(hand, card, trick) {
  // Wizards and jesters can always be played
  if (card.type === 'wizard' || card.type === 'jester') return true;
  const { value: ledValue, locked, canceled } = effectiveLedValue(trick);
  if (!locked || canceled || !ledValue) return true;
  // Must follow led value if possible
  const hasLedValue = hand.some(c => c.type === 'normal' && c.value === ledValue);
  if (!hasLedValue) return true;
  return card.type === 'normal' && card.value === ledValue;
}

function currentTrickWinner2(plays, trumpValue, superTrump) {
  if (plays.length === 0) return null;

  // Super trump beats everything (check per-play snapshot like Stage 1)
  const stPlays = plays.filter(p => {
    const st = p.superTrumpAtPlay !== undefined ? p.superTrumpAtPlay : superTrump;
    return st && cardsMatch(p.card, st);
  });
  if (stPlays.length > 0) return stPlays[stPlays.length - 1]; // last super trump wins

  // Last jester wins over everything (if any jester present)
  const jesterPlays = plays.filter(p => p.card.type === 'jester');
  if (jesterPlays.length > 0) return jesterPlays[jesterPlays.length - 1];

  // All wizards → last wizard wins
  const nonWizards = plays.filter(p => p.card.type !== 'wizard');
  if (nonWizards.length === 0) return plays[plays.length - 1];

  // From here: only normal cards (wizards lose)
  const normalPlays = nonWizards; // nonWizards are all normal at this point

  // Group 4 (trump value) beats everything
  if (trumpValue && typeof trumpValue === 'number') {
    const trumpPlays = normalPlays.filter(p => p.card.value === trumpValue);
    if (trumpPlays.length > 0) {
      // Highest suit wins; tie → first played
      trumpPlays.sort((a, b) => {
        const sd = SUITS.indexOf(a.card.suit) - SUITS.indexOf(b.card.suit);
        return sd !== 0 ? sd : plays.indexOf(a) - plays.indexOf(b);
      });
      return trumpPlays[0];
    }
  }

  // Find highest group among normal plays
  const groups = normalPlays.map(p => getValueGroup(p.card.value));
  const maxGroup = Math.max(...groups);
  const topGroupPlays = normalPlays.filter(p => getValueGroup(p.card.value) === maxGroup);

  // Within top group:
  // 1. Led value beats all other values
  // 2. Among non-led-value cards, suit rank determines winner
  // 3. Tie on suit → first played
  const { value: ledValue } = effectiveLedValue(plays);
  const ledPlays = ledValue ? topGroupPlays.filter(p => p.card.value === ledValue) : [];
  const nonLedPlays = topGroupPlays.filter(p => !ledValue || p.card.value !== ledValue);

  const candidates = ledPlays.length > 0 ? ledPlays : topGroupPlays;
  candidates.sort((a, b) => {
    const sd = SUITS.indexOf(a.card.suit) - SUITS.indexOf(b.card.suit);
    return sd !== 0 ? sd : plays.indexOf(a) - plays.indexOf(b);
  });
  return candidates[0];
}

function determineTrickWinner2(plays, trumpValue, superTrump) {
  const w = currentTrickWinner2(plays, trumpValue, superTrump);
  return w ? w.playerIndex : null;
}

// Final score product and ranking category
function getScoreCategory(s1, s2) {
  const neg1 = s1 < 0, neg2 = s2 < 0;
  if (neg1 && neg2) return 'double_negative';
  if (neg1 || neg2) return 'negative';
  if (s1 === 0 || s2 === 0) return 'zero';
  return 'positive';
}

function categoryRank(cat) {
  return { double_negative: 0, negative: 1, zero: 2, positive: 3 }[cat] ?? 0;
}

function computeFinalScore(s1, s2) {
  return s1 * s2;
}

function rankFinalScores(players) {
  // Each player: { name, stage1Score, stage2Score, died, revived }
  const scored = players.map(p => {
    const cat = getScoreCategory(p.stage1Score, p.stage2Score);
    const product = computeFinalScore(p.stage1Score, p.stage2Score);
    return { ...p, cat, product, catRank: categoryRank(cat) };
  });

  scored.sort((a, b) => {
    if (b.catRank !== a.catRank) return b.catRank - a.catRank;
    return b.product - a.product;
  });
  return scored;
}

module.exports = {
  buildGameDeck, drawSeatingCards, dealRound, createDoubleDeck,
  determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isDishonorableSteal, checkTensoring,
  nextSuperTrumpSuit, getTrumpCards,
  selectTarget, checkToggle, sortHand, sortHandByValue, cardsMatch, cardRank,
  shuffle, compareCards, suitRank,
  SUITS, WIZARD_SUITS, JESTER_SUITS,
  // Stage 2
  dealStage2, effectiveLedValue, isValidPlay2,
  currentTrickWinner2, determineTrickWinner2, nextSuperTrumpValue,
  getValueGroup, getScoreCategory, categoryRank, computeFinalScore, rankFinalScores,
};
