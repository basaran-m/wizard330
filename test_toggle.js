/**
 * test_toggle.js — Toggle System Test
 *
 * Simulates a forced 2-player, 15-round game where:
 *   - Round 1:  Jester flipped  → toggle turns ON  (rank 1 == round 1)
 *   - Rounds 2–14: flipped card rank ≠ round      → toggle stays ON
 *   - Round 15: Wizard flipped  → toggle turns OFF (rank 15 == round 15)
 *
 * Rounds 3, 6, 9, 12: super trump is played multiple times to verify cycling.
 * Each round uses real dealRound() output but overrides the trump card so we
 * control exactly which card is flipped.
 *
 * Run with:  node test_toggle.js
 */

'use strict';

const {
  buildGameDeck,
  dealRound,
  checkToggle,
  nextSuperTrumpSuit,
  cardsMatch,
  cardRank,
  determineTrickWinner,
  sortHand,
} = require('./gameLogic.js');

// ── helpers ──────────────────────────────────────────────────────────────────

const SUITS        = ['spades', 'hearts', 'clubs', 'diamonds'];
const WIZARD_SUITS = ['star', 'grape', 'bee', 'seahorse'];
const JESTER_SUITS = ['hex', 'knight', 'atlas', 'dortmund'];

function normal(value, suit) { return { type: 'normal', value, suit }; }
function wizard(suit)        { return { type: 'wizard', value: null, suit }; }
function jester(suit)        { return { type: 'jester', value: null, suit }; }

function label(c) {
  if (!c) return 'none';
  const v = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  if (c.type === 'wizard') return `Wiz(${c.suit})`;
  if (c.type === 'jester') return `Jest(${c.suit})`;
  return `${v[c.value] || c.value}${c.suit[0].toUpperCase()}`;
}

function assert(cond, msg) {
  if (!cond) { console.error(`  ✗ FAIL: ${msg}`); process.exitCode = 1; }
  else         console.log (`  ✓ ${msg}`);
}

// ── trump card overrides ─────────────────────────────────────────────────────
//
// We need cardRank(trumpCard) ≠ round for rounds 2–14 so the toggle stays ON.
// cardRank: jester=1, wizard=15, normal=face value.
// Chosen so rank ≠ round in every case.

const FORCED_TRUMP = {
  1:  jester('hex'),           // rank  1 == round  1  → ON
  2:  normal(5,  'spades'),    // rank  5 ≠  round  2
  3:  normal(7,  'hearts'),    // rank  7 ≠  round  3
  4:  normal(9,  'clubs'),     // rank  9 ≠  round  4
  5:  normal(3,  'diamonds'),  // rank  3 ≠  round  5
  6:  normal(11, 'spades'),    // rank 11 ≠  round  6
  7:  normal(13, 'hearts'),    // rank 13 ≠  round  7
  8:  normal(2,  'clubs'),     // rank  2 ≠  round  8
  9:  normal(4,  'diamonds'),  // rank  4 ≠  round  9
  10: normal(6,  'spades'),    // rank  6 ≠  round 10
  11: normal(8,  'hearts'),    // rank  8 ≠  round 11
  12: normal(10, 'clubs'),     // rank 10 ≠  round 12
  13: normal(14, 'diamonds'),  // rank 14 ≠  round 13
  14: normal(12, 'spades'),    // rank 12 ≠  round 14
  15: wizard('star'),          // rank 15 == round 15  → OFF
};

// Rounds where we'll play the super trump multiple times to test cycling
const MULTI_ROUNDS = new Set([3, 6, 9, 12]);

// ── game state ───────────────────────────────────────────────────────────────

const NUM_PLAYERS = 2;
const NUM_ROUNDS  = 15;

let { gameDeck, remainder } = buildGameDeck(NUM_PLAYERS, NUM_ROUNDS);
let toggleState = false;
let passed = 0, failed = 0;

console.log('═'.repeat(65));
console.log('  TOGGLE SYSTEM TEST — 2 players, 15 rounds');
console.log('═'.repeat(65));

// ── round loop ───────────────────────────────────────────────────────────────

for (let round = 1; round <= NUM_ROUNDS; round++) {

  // Deal the round normally to consume cards from gameDeck
  const dealt = dealRound(gameDeck, remainder, round, NUM_PLAYERS, NUM_ROUNDS);
  // Advance the deck pointer (remove cards used this round + 1 for trump)
  const usedCards = round * NUM_PLAYERS + (round < NUM_ROUNDS ? 1 : 0);
  gameDeck = gameDeck.slice(usedCards);

  // Override the trump card with our forced card
  const trumpCard = FORCED_TRUMP[round];
  const trumpSuit = trumpCard.type === 'normal' ? trumpCard.suit
                  : trumpCard.type === 'jester' ? null
                  : 'dealer_choice';
  let superTrump = { ...trumpCard };

  // Check toggle
  const shouldFlip = checkToggle(trumpCard, round);
  if (shouldFlip) toggleState = !toggleState;

  const flipMark = shouldFlip ? (toggleState ? '▲ ON ' : '▼ OFF') : '     ';
  console.log(`\n┌─ Round ${String(round).padStart(2)} ─────────────────────────────────────────────`);
  console.log(`│  Flipped:  ${label(trumpCard).padEnd(14)} rank=${cardRank(trumpCard)}`);
  console.log(`│  Toggle:   ${toggleState ? 'ON ' : 'OFF'}  ${flipMark}`);

  // ── assertions: toggle state ──────────────────────────────────────────────
  if (round === 1)  assert(toggleState === true,  `Round 1: toggle turned ON`);
  if (round === 15) assert(toggleState === false, `Round 15: toggle turned OFF`);
  if (round > 1 && round < 15) assert(toggleState === true, `Round ${round}: toggle still ON`);

  // ── cycling test for multi-rounds ─────────────────────────────────────────
  if (MULTI_ROUNDS.has(round)) {
    console.log(`│`);
    console.log(`│  Playing super trump 3 times (toggle=${toggleState ? 'ON' : 'OFF'}):`);

    const startSuit = superTrump.suit;
    const plays = [];

    for (let play = 1; play <= 3; play++) {
      const before = label(superTrump);
      // Simulate playing the super trump card
      if (toggleState && cardsMatch(superTrump, superTrump)) {
        const nextSuit = nextSuperTrumpSuit(superTrump);
        superTrump = { ...superTrump, suit: nextSuit };
      }
      const after = label(superTrump);
      plays.push({ play, before, after });
      console.log(`│    Play ${play}: ${before.padEnd(14)} → cycles to ${after}`);
    }

    // After 3 plays the suit should have advanced 3 steps
    const suitArr = superTrump.type === 'normal'  ? SUITS
                  : superTrump.type === 'wizard'  ? WIZARD_SUITS
                  : JESTER_SUITS;
    const startIdx   = suitArr.indexOf(startSuit);
    const expectedIdx = (startIdx + 3) % suitArr.length;
    const expectedSuit = suitArr[expectedIdx];

    assert(
      superTrump.suit === expectedSuit,
      `Round ${round}: after 3 plays super trump suit is ${superTrump.suit} (expected ${expectedSuit})`
    );

    // Verify all 3 plays produced distinct suits
    const suits = [startSuit, plays[0].after.slice(-1) !== ')' ? plays[0].after : plays[0].after.slice(4,-1), superTrump.suit];
    const allDifferent = new Set([startSuit, ...plays.map(p => p.after)]).size >= 3;
    assert(allDifferent, `Round ${round}: each play cycled to a new suit`);
  }
}

// ── final summary ─────────────────────────────────────────────────────────────

console.log('\n' + '═'.repeat(65));
assert(toggleState === false, 'Final toggle state is OFF after round 15');
console.log('═'.repeat(65));
console.log('\nDone. If all lines show ✓ the toggle system is working correctly.\n');
