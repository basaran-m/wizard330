# Wizard 330 + Дразів 🧙🃏

A multiplayer two-stage card game for 2–8 players, playable in the browser. Stage 1 is a trick-taking bidding game called Wizard 330 with custom mechanics. Stage 2 (Дразів) is a reverse trick-taking game where trump is a value rather than a suit. Final scores are the product of both stages.

---

## Deployment

### 1. Put the files on GitHub

1. Go to [github.com](https://github.com) and create a free account if you don't have one
2. Click **"New repository"** → name it `wizard-game` → click **"Create repository"**
3. Upload all files, preserving the folder structure:
   - `server.js`
   - `gameLogic.js`
   - `package.json`
   - `public/index.html` ← create the `public/` folder first

   In the GitHub web UI, click **"Add file"** and type `public/index.html` as the filename — GitHub will create the folder automatically.

### 2. Deploy on Railway

1. Go to [railway.app](https://railway.app) and sign up with your GitHub account
2. Click **"New Project"** → **"Deploy from GitHub repo"**
3. Select your `wizard-game` repository
4. Railway auto-detects Node.js and runs `npm start` — no config needed
5. Click **"Settings"** → **"Generate Domain"** to get a public URL
6. Share that URL with your friends

**Notes:**
- If you update the code on GitHub, Railway redeploys automatically
- Hard-refresh (`Ctrl+Shift+R`) after a redeploy to clear cached JS
- If Railway's free credit runs out, the app is easy to migrate to Render or Fly.io — no code changes needed, just reconnect the GitHub repo

---

## How to Start a Game

1. One player opens the URL and enters their name, then clicks **Create Room**
2. They share the 5-letter room code with everyone else
3. Other players join by entering the code on the same URL
4. The **host** (room creator) selects the number of rounds and clicks **Start Game**
5. A seating draw determines player order and the first dealer
6. Play through all rounds of Stage 1
7. After Stage 1, the host decides whether to continue into Stage 2
8. If Stage 2 is played, the final score is Stage 1 score × Stage 2 score

---

## The Cards

Two standard Wizard decks are shuffled together, meaning every card appears twice. Only the cards needed for the game (players × rounds) are drawn.

**Normal cards:** values 2–14 (Ace = 14), four suits: ♠ ♥ ♣ ♦

**Wizards:** value 15, four variants — star (`*`), grape (`O`), bee (`B`), seahorse (`C`)

**Jesters:** value 0, four variants — hex (`X`), knight (`N`), atlas (`A`), dortmund (`D`)

**Suit rank (high to low):** ♠ > ♥ > ♣ > ♦

**Wizard suit rank (high to low):** star > grape > bee > seahorse

**Jester suit rank (high to low):** hex > knight > atlas > dortmund

---

## Seating Draw

Before the game, one card from a fresh standard deck is dealt to each player. Players are seated in descending order — highest card goes first and becomes the first dealer. Tiebreak uses suit rank as above.

---

## Stage 1 — Wizard 330

### Round Structure

Each round proceeds as follows:

1. **Target selection** — one player is randomly chosen as the target for the round (see Target Mechanic)
2. **Deal** — each player receives a number of cards equal to the current round number
3. **Trump flip** — one additional card is flipped face-up. This determines the trump suit and the super trump:
   - Normal card flipped → that suit is trump; that card is the super trump
   - Wizard flipped → dealer chooses the trump suit; the Wizard is the super trump
   - Jester flipped → no trump this round; the Jester is the super trump
4. **Deferred queues revealed** — if any player had a deferred queue from the previous round, their randomly assigned queue card is now revealed to all (see Queue Mechanic)
5. **Bidding** — starting left of the dealer and going clockwise, each player bids how many tricks they will win. The dealer bids last and cannot bid a number that would make the total bids equal the round number
6. **Play** — tricks are played out (see Trick-Taking Rules)
7. **Scoring** — scores are updated

### Final Round

In the final round there is no trump suit. The super trump is flipped from the remainder of the deck (cards not used in the main draw) rather than from the game deck.

---

## Stage 1 — Trick-Taking Rules

### Following Suit

Players must follow the led suit if they have it. Wizards and Jesters may always be played regardless of hand.

### Leading a Trick

- The first normal card played sets the led suit
- A Wizard played before any normal card cancels the led suit — no one needs to follow suit
- Jesters played before any normal card or Wizard do not set the suit

### Who Wins

Priority order (highest wins):

1. **Super trump** — the exact super trump card beats everything, including Wizards (but must still follow suit if a suit has been led and the super trump is a normal card of a different suit — in that case it can only be played if you have no cards of the led suit)
2. **Wizards** — first Wizard played wins (unless super trump is in the trick)
3. **Trump suit** — highest trump card wins (if no Wizard or super trump)
4. **Led suit** — highest card of the led suit wins (if no trump played)
5. **All Jesters** — if every card in the trick is a Jester, the last Jester played wins

**Duplicate cards:** since the deck is doubled, two identical cards can appear in the same trick. The first one played wins.

### Forced Ace of Hearts

If the King of Hearts is currently winning a trick and you hold the Ace of Hearts and it is a legal play, you are **forced** to play it. The queue rule (see below) takes priority over this — if your queue card is also a legal play, you must play your queue card instead.

---

## Stage 1 — Special Mechanics

### Super Trump

The flipped card at the start of each round is the super trump. It beats everything in the trick. The super trump carries a special interaction with the Toggle (see below).

### Toggle Mechanic

The toggle starts **OFF** at the beginning of the game and persists across all rounds including into Stage 2.

The toggle flips state (OFF→ON or ON→OFF) whenever the flipped trump card's rank equals the round number:
- Jester = rank 1
- Normal cards = face value (2–14)
- Ace = rank 14
- Wizard = rank 15

**When the toggle is ON**, the super trump cycles to a new card each time the current super trump is played in a trick. Cycling happens immediately mid-trick — later cards in the same trick can benefit from the new super trump.

In Stage 1, the super trump cycles through **suits** (value stays the same):
- Normal cards: ♠ → ♥ → ♣ → ♦ → ♠ → …
- Wizards: star → grape → bee → seahorse → star → …
- Jesters: hex → knight → atlas → dortmund → hex → …

If two players both play the super trump in the same trick (because it cycled mid-trick), the **last** super trump played wins.

### Dishonorable Steal

A dishonorable steal is triggered when all of the following apply:
- The led suit is not trump
- The currently winning card is not trump, not a Wizard, and not the super trump
- You play one of the **4 lowest trump cards** (excluding the super trump) — **Variant 1**
- Or: the Ace of the led suit is currently winning and you play the **5th lowest trump** — **Variant 2**

The steal stat is recorded any time the qualifying trump is played in the qualifying situation, whether or not you win the trick. If you **win** the trick, you must also queue a card (see Queue Mechanic).

### Queue Mechanic

A queued card stays in your hand but is visible to all other players on their nameplates. On your turn, if your front queued card is a valid play, you are **forced** to play it. If it is not valid (wrong suit when you must follow), you play normally. Multiple cards can be queued and are played FIFO.

**When you queue a card after a dishonorable steal**, if you have 2 or fewer cards remaining in hand after the steal, the queue is **deferred** to the next round. At the start of the next round, before bidding, a random card from your new hand is automatically assigned as your queue card. You can see which card was chosen during bidding, but it is only revealed to other players after all bids are placed.

**Leading after a steal:** immediately after choosing your queue card, you lead the next trick and may play any card except the queued card itself.

### 330 Death

- A player whose score reaches exactly 330 **dies** — they are marked dead and will finish last if still dead at game end
- A dead player who reaches 330 again is **revived** — the dealer resets their score manually
- Players can die and be revived multiple times
- Dead players are shown with a 💀 marker; revived players (once alive again) with a 🌙 marker

### Target Mechanic

At the start of each round, one player is randomly chosen as the target, weighted by score — higher score means more likely to be chosen. Eligibility rules:
- Score must be ≥ 0 (negative scores are ineligible)
- Cannot be target more than 2 consecutive rounds
- Cannot be target the round immediately after failing as a target

The target is shown with a 🎯 marker. There is no mechanical effect — it is for social pressure only.

---

## Stage 1 — Scoring

| Result | Points |
|--------|--------|
| Hit bid exactly | +20 + (10 × tricks won) |
| Miss bid | −10 × \|bid − tricks won\| |
| Hit exactly 330 | Death |
| Hit 330 while dead | Revival |

At game end, dead players finish last regardless of score. Tied scores are broken by a card draw — each tied player draws one card from a fresh deck; highest card wins. Tiebreak: suit rank ♠>♥>♣>♦; normal cards beat Wizards and Jesters.

---

## Stage 2 — Дразів

After Stage 1, the host may choose to play Stage 2. The Stage 1 winner becomes the dealer and chooses **n** — the number of cards per player (minimum 1, maximum floor(60 / players)).

### Setup

One card is flipped from a fresh standard deck to determine the **trump value** (not suit — any card of this value is trump):
- Normal card flipped → that value is trump
- Jester flipped → dealer chooses the trump value
- Wizard flipped → no trump value this round

**Super trump in Stage 2:** the card that was flipped in the final round of Stage 1 carries over as the Stage 2 super trump. It behaves the same as in Stage 1 — beats everything — and is shown as a small card in the right panel alongside the trump value card.

The toggle state also carries over from Stage 1 into Stage 2.

### Bidding

The dealer bids first, then counter-clockwise. Any bid from 0 to n is allowed. If the total of all bids would equal n after the last bid, the dealer must adjust their bid by ±1 — the interface shows only the valid direction.

### Leading

- Total bids < n → dealer leads the first trick
- Total bids > n → player to dealer's right (counter-clockwise) leads the first trick

### Trick-Taking

Players must follow the **led value** if they can. Wizards and Jesters may always be played.

**Value groups (weakest to strongest):**
1. J / Q / K / A (11–14)
2. 10
3. 2–9
4. Trump value (strongest)

Within a group: the led value beats all other values in that group. Among cards that are not the led value, suit rank (♠>♥>♣>♦) determines the winner. Ties go to the first played.

**Super trump** beats everything — same rules as Stage 1. If the toggle is ON, the super trump cycles downward by **value** each time it is played (suit stays fixed):

A → K → Q → J → 10 → 9 → 8 → 7 → 6 → 5 → 4 → 3 → 2 → Jester → Wizard → A → …

When cycling from a normal card to a Jester or Wizard, the suit maps by position (♠→hex/star, ♥→knight/grape, ♣→atlas/bee, ♦→dortmund/seahorse). When cycling from Wizard back to Ace, the wizard suit maps back to the corresponding normal suit.

**Jesters** beat everything — the last Jester played wins if multiple Jesters are in the trick.

**Wizards** lose to everything — the last Wizard wins only if all cards in the trick are Wizards.

Play goes counter-clockwise. The winner of each trick leads the next.

### Stage 2 Scoring

Same formula as Stage 1: hit bid exactly → +20 + (10 × tricks won). Miss → −10 × |bid − tricks won|.

---

## Final Score

**Final score = Stage 1 score × Stage 2 score**

Players are ranked by category first, then by score within category:

| Category | Condition |
|----------|-----------|
| Positive (best) | Both scores positive |
| Zero | Either score is zero |
| Negative | One score is negative |
| Double negative (worst) | Both scores negative |

Ties are broken by card draw.

### Titles

| Condition | Title |
|-----------|-------|
| Stage 1 winner + final score winner, never died | Wizard + Дразів |
| Stage 1 winner + final score winner, died and revived | Super Wizard + Супер Дразів |
| Stage 1 winner, not final score winner | Wizard (or Super Wizard if revived) |
| Final score winner, not Stage 1 winner, never died or revived | Jester |
| Final score winner, not Stage 1 winner, died without revival | Super Jester |

---

## Statistics

A 📊 button (visible during the game) tracks per-player stats across both stages:
- **Fails** — rounds where the bid was missed
- **Wizards dealt** — Wizards played from hand
- **Jesters dealt** — Jesters played from hand
- **Super trumps dealt** — super trump cards played
- **Queues** — cards queued (including deferred)
- **Dishonorable steals** — qualifying trump plays in qualifying situations
- **Times targeted** — rounds selected as target
- **Target fails** — rounds where the player was target and missed their bid

### Wizard & Jester Counters

The left panel always shows counters for each Wizard and Jester suit. Since the deck is doubled, up to 2 distinct copies of each suit can appear. The **confirmed distinct** counter increments when two copies of the same suit are seen in the same round. The **this round** counter resets each round. Both counters reset at the start of Stage 2.

---

## UI Guide

- **Left panel** — scores, Wizard counters, Jester counters, event log & chat
- **Center** — oval table with player nameplates around it. You are always at the bottom. Played cards appear near the player who played them; the leading card is marked with a **led** badge.
- **Right panel** — trump suit/value, super trump, flipped card(s), toggle state, bids & tricks per player, over/under tally
- **Active player** glows gold during play (not during bidding)
- **Queue cards** are shown on the player's nameplate (e.g. 🔒 7♠)
- **Light/dark mode** toggle button is in the top-right corner on all screens — each player's preference is saved locally and does not affect others
- End-of-game result screens can be minimized to a pill at the bottom-right so you can check statistics before leaving
