// gameLogic.js — card rules for both stages (pure functions, no sockets or timers)
const crypto = require('crypto');

const SUITS = ['spades', 'hearts', 'clubs', 'diamonds'];
const WIZARD_SUITS = ['star', 'grape', 'bee', 'seahorse'];
const JESTER_SUITS = ['hex', 'knight', 'atlas', 'dortmund'];

// Rank used for the poset, the toggles and card draws: Jester 1, 2–14, Wizard 15
function cardRank(card) {
  if (card.type === 'jester') return 1;
  if (card.type === 'wizard') return 15;
  return card.value;
}

// Position of a card's suit or kind in its own order (♠♥♣♦ / star grape bee seahorse / hex knight atlas dortmund)
function suitRank(card) {
  if (card.type === 'normal') return SUITS.indexOf(card.suit);
  if (card.type === 'wizard') return WIZARD_SUITS.indexOf(card.suit);
  if (card.type === 'jester') return JESTER_SUITS.indexOf(card.suit);
  return 99;
}

// Card order for the seating draw and every tie-break draw: Wizards, then Ace down to 2, then Jesters;
// the same rank is ordered by suit (♠ > ♥ > ♣ > ♦)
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

// Fisher–Yates shuffle with a cryptographically strong random generator
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Every dealt card gets a random id that is only valid for that deal, so the game can
// tell the two copies of a card apart without revealing which physical copy it is.
function newCardId() {
  return crypto.randomBytes(6).toString('hex');
}
function withIds(cards) {
  return cards.map(c => ({ ...c, id: newCardId() }));
}

// Same face (type + suit + value). The two copies of a card match each other.
function cardsMatch(a, b) {
  return !!a && !!b && a.type === b.type && a.suit === b.suit && a.value === b.value;
}

// Was this play the super trump at the moment it was played? (Snapshot stored on the play.)
function isSuperPlay(play, superTrump) {
  const st = play.superTrumpAtPlay !== undefined ? play.superTrumpAtPlay : superTrump;
  return cardsMatch(play.card, st);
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

// The cards used in Stage 1: players × rounds cards drawn from the double deck
function buildGameDeck(numPlayers, numRounds) {
  return { gameDeck: shuffle(createDoubleDeck()).slice(0, numPlayers * numRounds) };
}

function drawSeatingCards(numPlayers) {
  return shuffle(createStandardDeck()).slice(0, numPlayers);
}

// Deals one round from a freshly shuffled game deck
function dealRound(gameDeck, round, numPlayers) {
  const dealt = withIds(shuffle(gameDeck).slice(0, round * numPlayers));
  const hands = {};
  for (let i = 0; i < numPlayers; i++) hands[i] = [];
  dealt.forEach((c, k) => hands[k % numPlayers].push(c));
  for (let i = 0; i < numPlayers; i++) hands[i] = sortHand(hands[i]);
  return { hands };
}

// The round's card is flipped from a completely new, shuffled 60-card deck
function flipCard() {
  return { ...shuffle(createStandardDeck())[0] };
}

// ── SUIT ORDER (POSETS) ──────────────────────────────────────────────────────
// The 15 nontrivial posets on 4 elements, one per card rank (Jester 1 … Wizard 15), as cover
// relations [upper, lower] between the labels 1–4. Rank 0 is the trivial poset (final round).
const POSETS = {
  0: [],
  1: [[1, 4], [2, 4], [3, 4]],          // Jester
  2: [[1, 3], [2, 3], [3, 4]],
  3: [[1, 4]],
  4: [[1, 3], [3, 4], [2, 4]],
  5: [[1, 4], [2, 4]],
  6: [[1, 3], [3, 4]],
  7: [[1, 3], [2, 4]],
  8: [[1, 3], [1, 4], [2, 3], [2, 4]],
  9: [[1, 3], [1, 4], [2, 4]],
  10: [[1, 2], [1, 3], [2, 4], [3, 4]],
  11: [[1, 3], [1, 4]],                 // Jack
  12: [[1, 2], [2, 4], [1, 3]],         // Queen
  13: [[1, 2], [2, 3], [3, 4]],         // King
  14: [[1, 2], [2, 3], [2, 4]],         // Ace
  15: [[1, 2], [1, 3], [1, 4]],         // Wizard
};

// Label 1 is the flipped card's suit (Wizards and Jesters by kind: star/hex = ♠, grape/knight = ♥,
// bee/atlas = ♣, seahorse/dortmund = ♦); labels 2–4 follow ♠ → ♥ → ♣ → ♦, wrapping round.
function suitOrderFor(card, finalRound) {
  const first = card ? suitRank(card) : 0;
  const labels = [0, 1, 2, 3].map(k => SUITS[(first + k) % 4]);
  const rank = !card || finalRound ? 0 : cardRank(card);
  return { rank, labels, covers: POSETS[rank].map(([a, b]) => [labels[a - 1], labels[b - 1]]) };
}

// Is suit a above suit b (directly or through other suits)?
function suitAbove(order, a, b) {
  if (!order || a === b) return false;
  const stack = [a], seen = new Set([a]);
  while (stack.length) {
    const x = stack.pop();
    for (const [up, low] of order.covers) {
      if (up !== x || seen.has(low)) continue;
      if (low === b) return true;
      seen.add(low);
      stack.push(low);
    }
  }
  return false;
}

// Is suit a exactly one step above suit b (joined by a line in the diagram)?
function suitCovers(order, a, b) {
  return !!order && order.covers.some(([up, low]) => up === a && low === b);
}

function effectiveLedSuit(trick) {
  for (const play of trick) {
    if (play.card.type === 'wizard') return { suit: null, locked: true };
    if (play.card.type === 'normal') return { suit: play.card.suit, locked: true };
  }
  return { suit: null, locked: false };
}

// Highest value wins; the first played wins a tie
function highestPlay(list) {
  return list.reduce((best, p) => (p.card.value > best.card.value ? p : best));
}

// Who wins the trick so far, and why. kind: super | wizard | jester | led | above | value
function explainTrick(plays, order, superTrump) {
  if (plays.length === 0) return null;
  const supers = plays.filter(p => isSuperPlay(p, superTrump));
  if (supers.length) return { winner: supers[supers.length - 1], kind: 'super' };   // the last super trump wins
  const wizard = plays.find(p => p.card.type === 'wizard');
  if (wizard) return { winner: wizard, kind: 'wizard' };                               // the first Wizard wins
  const normals = plays.filter(p => p.card.type === 'normal');
  if (!normals.length) return { winner: plays[0], kind: 'jester' };                     // all Jesters: the first wins
  const ledSuit = effectiveLedSuit(plays).suit;
  // Only the led suit and the suits above it can win
  const higher = normals.filter(p => suitAbove(order, p.card.suit, ledSuit));
  if (!higher.length) return { winner: highestPlay(normals.filter(p => p.card.suit === ledSuit)), kind: 'led', ledSuit };
  const suits = [...new Set(higher.map(p => p.card.suit))];
  const topSuits = suits.filter(s => !suits.some(t => suitAbove(order, t, s)));
  const pool = higher.filter(p => topSuits.includes(p.card.suit));
  return { winner: highestPlay(pool), kind: topSuits.length === 1 ? 'above' : 'value', ledSuit, topSuits };
}

function currentTrickWinner(plays, order, superTrump) {
  const e = explainTrick(plays, order, superTrump);
  return e ? e.winner : null;
}

function determineTrickWinner(plays, order, superTrump) {
  const w = currentTrickWinner(plays, order, superTrump);
  return w ? w.playerIndex : null;
}

// A dishonorable steal (trick includes the card just played, last):
//  - the card's suit is exactly one above the led suit
//  - it is one of the four lowest of its suit (skipping the current super trump), or the fifth
//    lowest while the led suit's Ace is winning
//  - the led suit was still winning (not a Wizard, a super trump or a card of a higher suit)
//  - it isn't the super trump itself
// superTrump is the current super trump (null once it's used up).
function isDishonorableSteal(playedCard, trick, order, superTrump) {
  if (playedCard.type !== 'normal') return false;
  if (superTrump && cardsMatch(playedCard, superTrump)) return false;
  const before = trick.slice(0, -1);
  const ledSuit = effectiveLedSuit(before).suit;
  if (!ledSuit || !suitCovers(order, playedCard.suit, ledSuit)) return false;
  const prev = currentTrickWinner(before, order, superTrump);
  if (!prev || prev.card.type !== 'normal' || prev.card.suit !== ledSuit || isSuperPlay(prev, superTrump)) return false;
  const ladder = [];
  for (let v = 2; v <= 14; v++) {
    if (!superTrump || !cardsMatch({ type: 'normal', suit: playedCard.suit, value: v }, superTrump)) ladder.push(v);
  }
  if (ladder.slice(0, 4).includes(playedCard.value)) return true;
  return ladder[4] === playedCard.value && prev.card.value === 14;
}

// Tensoring: the winning card is a super trump, and before it there was a Wizard
// (or, if none, an earlier super trump it beat)
function checkTensoring(trick, order, superTrump) {
  const winner = currentTrickWinner(trick, order, superTrump);
  if (!winner || !isSuperPlay(winner, superTrump)) return null;
  const before = trick.slice(0, trick.indexOf(winner));
  const tensoredPlay = before.find(p => p.card.type === 'wizard') ||
    before.find(p => isSuperPlay(p, superTrump));
  return tensoredPlay ? { tensorerIndex: winner.playerIndex, tensoredIndex: tensoredPlay.playerIndex } : null;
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

// Picks the round's target, weighted by score. Returns a player index or null.
//  - score must be positive (above 0), except in round 1 when everyone is eligible
//  - dead and fainted players can be targeted like anyone else
//  - not last round's target if they failed (only for the very next round)
//  - not someone who was target in each of the last 2 rounds
// targetHistory[i] has one entry per previous round (true = was target that round).
function selectTarget(players, lastTargetFailed, targetHistory, round) {
  const eligible = [];
  players.forEach((p, i) => {
    if (round > 1 && p.score <= 0) return;
    if (lastTargetFailed === i) return;
    const history = targetHistory[i] || [];
    if (history.length >= 2 && history[history.length - 1] && history[history.length - 2]) return;
    eligible.push(i);
  });
  if (eligible.length === 0) return null;
  // Fainted players are only chosen when no eligible player is awake
  const awake = eligible.filter(i => !players[i].fainted);
  const pool = awake.length ? awake : eligible;
  const weights = pool.map(i => Math.max(Math.round(players[i].score), 1));
  const total = weights.reduce((s, w) => s + w, 0);
  let r = crypto.randomInt(total);
  for (let k = 0; k < pool.length; k++) {
    if (r < weights[k]) return pool[k];
    r -= weights[k];
  }
  return pool[pool.length - 1];
}

// ── TOGGLES ─────────────────────────────────────────────────────────────────
// In round n with flipped rank d: if d divides n, the (n/d)-toggle flips (OFF↔ON).
function toggleToSwitch(card, n) {
  if (!card) return null;
  const d = cardRank(card);
  return n % d === 0 ? n / d : null;
}

// An ON k-toggle is active in round n only if k divides n
function activeToggles(onList, n) {
  return onList.filter(k => n % k === 0).sort((a, b) => a - b);
}

function divisors(n) {
  const out = [];
  for (let k = 1; k <= n; k++) if (n % k === 0) out.push(k);
  return out;
}

// Stage 1: each time the super trump is played it moves s steps around the cycle of 8 for its type
// (the 4 suits, two copies each). s ≡ 4 (mod 8) → the other copy of the same card;
// s ≡ 0 (mod 8), or no active toggle → no new super trump (used up after one copy).
function moveSuperTrump(card, s) {
  if (!card || !s || s % 8 === 0) return null;
  const order = card.type === 'normal' ? SUITS : card.type === 'wizard' ? WIZARD_SUITS : JESTER_SUITS;
  return { ...card, suit: order[(order.indexOf(card.suit) + s) % 4] };
}

// Stage 2 cycling, one step up: Jester → 2 → 3 → … → K → A → Wizard → Jester (the suit keeps its position).
// Jesters have value 0 and Wizards value 15, like the real cards, so the new super trump can be matched.
function nextSuperTrumpValue(card) {
  if (card.type === 'jester') return { type: 'normal', value: 2, suit: SUITS[JESTER_SUITS.indexOf(card.suit)] };
  if (card.type === 'wizard') return { type: 'jester', value: 0, suit: JESTER_SUITS[WIZARD_SUITS.indexOf(card.suit)] };
  if (card.value === 14) return { type: 'wizard', value: 15, suit: WIZARD_SUITS[SUITS.indexOf(card.suit)] };
  return { type: 'normal', value: card.value + 1, suit: card.suit };
}

// Stage 2: s steps up the 15-card value cycle (one copy of each card); s ≡ 0 (mod 15) → none
function moveSuperTrump2(card, s) {
  if (!card || !s || s % 15 === 0) return null;
  let c = card;
  for (let i = 0; i < s % 15; i++) c = nextSuperTrumpValue(c);
  return c;
}

// ── STAGE 1 RANKING ─────────────────────────────────────────────────────────
// Not fainted & alive → not fainted & dead → fainted & alive → fainted & dead; then by score
function standingTier(p) {
  return (p.fainted ? 2 : 0) + (p.dead ? 1 : 0);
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
  // One standard deck (60 cards), shuffled. n ≤ floor(59 / players) so a card is left to flip.
  const deck = shuffle(createStandardDeck());
  const hands = {};
  for (let i = 0; i < numPlayers; i++) {
    hands[i] = sortHandByValue(withIds(deck.slice(i * n, (i + 1) * n)));
  }
  const trumpCard = { ...deck[numPlayers * n] }; // first remaining card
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
  const stPlays = plays.filter(p => isSuperPlay(p, superTrump));
  if (stPlays.length > 0) return stPlays[stPlays.length - 1]; // last super trump wins

  // Last jester wins over everything (if any jester present)
  const jesterPlays = plays.filter(p => p.card.type === 'jester');
  if (jesterPlays.length > 0) return jesterPlays[jesterPlays.length - 1];

  // All wizards → last wizard wins
  const nonWizards = plays.filter(p => p.card.type !== 'wizard');
  if (nonWizards.length === 0) return plays[plays.length - 1];

  // From here: only normal cards (wizards lose)
  const normalPlays = nonWizards;

  // Trump value beats every other normal card; highest suit wins, tie → first played
  if (trumpValue && typeof trumpValue === 'number') {
    const trumpPlays = normalPlays.filter(p => p.card.value === trumpValue);
    if (trumpPlays.length > 0) {
      trumpPlays.sort((a, b) => {
        const sd = SUITS.indexOf(a.card.suit) - SUITS.indexOf(b.card.suit);
        return sd !== 0 ? sd : plays.indexOf(a) - plays.indexOf(b);
      });
      return trumpPlays[0];
    }
  }

  // Highest group among the normal cards
  const maxGroup = Math.max(...normalPlays.map(p => getValueGroup(p.card.value)));
  const topGroupPlays = normalPlays.filter(p => getValueGroup(p.card.value) === maxGroup);

  // Within the top group: the led value beats the other values; otherwise suit rank decides
  const { value: ledValue } = effectiveLedValue(plays);
  const ledPlays = ledValue ? topGroupPlays.filter(p => p.card.value === ledValue) : [];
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

// Final score product and ranking category.
// A zero in either stage makes the product 0, which ranks above every negative and
// double-negative result (and below every positive one).
function getScoreCategory(s1, s2) {
  if (s1 === 0 || s2 === 0) return 'zero';
  const neg1 = s1 < 0, neg2 = s2 < 0;
  if (neg1 && neg2) return 'double_negative';
  if (neg1 || neg2) return 'negative';
  return 'positive';
}

function categoryRank(cat) {
  return { double_negative: 0, negative: 1, zero: 2, positive: 3 }[cat] ?? 0;
}

function computeFinalScore(s1, s2) {
  return s1 * s2;
}

function rankFinalScores(players) {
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

// How the bids compare with the number of tricks: exactly one under is "quasi-under"; exactly one over with
// the dealer's bid above 0 is "quasi-over"; otherwise "2 under", "1 over", …
function overUnderWord(diff, dealerBid) {
  if (diff === -1) return 'quasi-under';
  if (diff === 1 && dealerBid > 0) return 'quasi-over';
  if (diff > 0) return `${diff} over`;
  if (diff < 0) return `${-diff} under`;
  return 'even';
}

module.exports = {
  overUnderWord,
  buildGameDeck, drawSeatingCards, dealRound, flipCard, createDoubleDeck, createStandardDeck,
  POSETS, suitOrderFor, suitAbove, suitCovers,
  explainTrick, determineTrickWinner, currentTrickWinner, effectiveLedSuit,
  calculateScore, isValidPlay, isDishonorableSteal, checkTensoring,
  selectTarget, sortHand, sortHandByValue, cardsMatch, isSuperPlay, cardRank,
  toggleToSwitch, activeToggles, divisors, moveSuperTrump, moveSuperTrump2, standingTier,
  shuffle, compareCards, suitRank,
  SUITS, WIZARD_SUITS, JESTER_SUITS,
  // Stage 2
  dealStage2, effectiveLedValue, isValidPlay2,
  currentTrickWinner2, determineTrickWinner2, nextSuperTrumpValue,
  getValueGroup, getScoreCategory, categoryRank, computeFinalScore, rankFinalScores,
};
