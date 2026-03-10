# Wizard 330 + Дразів 🧙🃏

Multiplayer two-stage card game built with Node.js + Socket.io, playable in the browser. Stage 1 is a custom edition of Wizard with special mechanics. Stage 2 (Дразів) is a trick-taking game where trump is a value rather than a suit.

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

## How to Play

1. One player creates a room and shares the 5-letter room code
2. Others join using that code
3. The **host** (room creator) selects the number of rounds and clicks **Start Game**
4. A seating draw determines player order and the first dealer
5. Play through all rounds of Stage 1 (Wizard 330)
6. After Stage 1, the host can choose to continue into Stage 2 (Дразів)
7. Final scores are the product of Stage 1 × Stage 2 scores

---

## Stage 1 — Wizard 330

### Seating Draw
One card from a fresh standard deck is dealt to each player. Players are seated highest card first — that player becomes the first dealer. Tiebreak: spades > hearts > clubs > diamonds (normal cards); star > grape > bee > seahorse (Wizards); hex > knight > atlas > dortmund (Jesters).

### Each Round
1. **Target selection** — one player is randomly chosen as the target (weighted by score)
2. **Deal** — each player receives cards equal to the round number
3. **Trump** — one card is flipped to determine trump. Wizard flipped → dealer chooses trump suit. Jester flipped → no trump. The flipped card also defines the **super trump**.
4. **Bidding** — left of dealer, each player bids tricks they'll win. Dealer cannot bid a number that makes the total equal the round number.
5. **Play** — tricks are played with normal suit-following rules
6. **Scoring** — hit bid: +20 + 10/trick. Miss: −10/trick off.

### Final Round
No trump suit. The super trump is flipped from the remainder of the deck.

---

## Stage 1 — Custom Rules

### Deck
Two standard Wizard decks shuffled together. Only the cards needed (players × rounds) are used.

### Card Types
- **Normal cards**: values 2–14 (Ace = 14), four suits
- **Wizards**: value 15, four variants — star (`*`), grape (`O`), bee (`B`), seahorse (`C`)
- **Jesters**: value 0, four variants — hex (`X`), knight (`N`), atlas (`A`), dortmund (`D`)

### Jester Lead Rule
The first Wizard played cancels the led suit. The first normal card sets the led suit. Jesters played before either do not set the suit.

### Duplicate Cards
Two copies of each card can appear. The first played wins. Jesters only win if every card in the trick is a Jester.

### Super Trump
The flipped trump card is the super trump. That exact card in play beats Wizards but must still follow suit if required.

### Toggle Mechanic
Toggle starts **OFF**. It flips state each time the flipped trump card's value equals the round number (Jester = 1, Ace = 14, Wizard = 15).

When **ON**, the super trump cycles through suits each time the current super trump is played:
- Normal: ♠ → ♥ → ♣ → ♦ → ♠ → …
- Wizards: star → grape → bee → seahorse → …
- Jesters: hex → knight → atlas → dortmund → …

Cycling happens immediately mid-trick.

### 330 Death
- Reaching exactly 330 = death. Dead players finish last if still dead at game end.
- Reaching 330 again while dead = revival. Score is recalculated by the dealer.

### Target Mechanic
At round start, one player is randomly chosen as the target (weighted by score, higher = more likely). Rules:
- Score must be ≥ 0
- Cannot be target more than 2 consecutive rounds
- Cannot be target the round immediately after failing as target

### Dishonorable Steal
Triggered when:
- The led suit is not trump, and
- You play one of the 4 lowest trumps (excl. super trump) — **variant 1**, or
- The Ace of the led suit is winning and you play the 5th lowest trump — **variant 2**

If you **win** the trick, you must queue a card. If ≤ 2 cards remain after the steal, the queue is deferred to the start of the next round.

### Queue Mechanic
A queued card is visible to all. On your turn, if your front queued card is a valid play, you are **forced** to play it. Multiple cards queue FIFO.

---

## Stage 1 — Scoring

| Result | Points |
|--------|--------|
| Hit bid exactly | +20 + (10 × tricks won) |
| Miss bid | −10 × \|bid − tricks won\| |
| Hit exactly 330 | Death |
| Hit 330 while dead | Revival |

Tied scores at game end are broken by card draw (highest normal card wins; suit tiebreak ♠>♥>♣>♦; normal beats Wizard/Jester).

---

## Stage 2 — Дразів

The Stage 1 winner acts as dealer and chooses **n** (cards per player, ≥ 1). One card is flipped to determine the **trump value** (not suit). Jester flipped → dealer chooses trump value. Wizard flipped → no trump value.

### Bidding
Dealer bids first, then counter-clockwise. Any bid 0–n. If the last bid would make the total equal n, the dealer must adjust their bid by ±1 (only the valid direction is shown).

### Leading
- Total bids < n → dealer leads
- Total bids > n → player to dealer's left leads

### Trick-taking
Must follow led **value** if possible. Wizards and Jesters can always be played.

**Groups (weakest to strongest):**
1. J / Q / K / A
2. 10
3. 2–9
4. Trump value (strongest)

Within a group: led value beats all others → suit rank (♠>♥>♣>♦) as tiebreak → first played wins.

Jesters beat everything — last Jester wins if multiple.
Wizards lose to everything — last Wizard wins only if all cards are Wizards.

### Stage 2 Scoring
Identical to Stage 1: +20 + 10/trick over bid, −10/trick off.

---

## Final Score

**Final score = Stage 1 score × Stage 2 score**

Ranking categories:
- Both negative → `=` (double negative, lowest)
- One negative → `−` (negative)
- Zero → `0`
- Both positive → positive (highest)

Ties broken by card draw.

### Titles

| Stage 1 winner | Final score winner | Death history | Title |
|---|---|---|---|
| ✓ | ✓ | Never died | Wizard + Дразів |
| ✓ | ✓ | Died and revived | Super Wizard + Супер Дразів |
| ✓ | ✗ | — | Wizard / Super Wizard |
| ✗ | ✓ | Never died or revived | Jester |
| ✗ | ✓ | Died, no revival | Super Jester |

---

## Statistics

A 📊 button tracks per player across both stages:
- **Fails** — rounds where bid was missed
- **Wizards dealt** — Wizards played from hand
- **Jesters dealt** — Jesters played from hand
- **Super trumps dealt** — super trump cards played
- **Queues** — cards queued via dishonorable steal
- **Dishonorable steals** — qualifying trump plays in qualifying situations
- **Times targeted** — rounds selected as target
- **Target fails** — rounds targeted and bid was missed

### Wizard & Jester Counters (always visible, left panel)
- **Confirmed distinct** — counts how many distinct physical copies of each suit have been seen (max 2 per suit since double deck). Increments when two of the same suit appear in the same round. The flipped trump card counts toward this (except in the last round of Stage 1).
- **This round** — resets each round, counts all Wizard/Jester plays this round.

Both counters reset at the start of Stage 2.

---

## UI Overview

- **Left panel**: scores, distinct Wizards seen, distinct Jesters seen, events & chat
- **Center**: oval table with player nameplates (you always at bottom), trick cards in the middle, your hand at the bottom
- **Right panel**: trump/super trump/flipped card, toggle state, bids & tricks per player, over/under
- **Active player** glows gold with a pulsing animation (during play only, not bidding)
- **Dead players** shown in red with a ✝ marker
- **Target** shown with a 🎯 marker
- End-of-game result screens can be minimized to a small pill so you can check statistics before leaving
