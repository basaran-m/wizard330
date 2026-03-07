# Wizard — Custom Edition 🧙

Multiplayer Wizard card game with custom rules, built with Node.js + Socket.io and hosted on Railway.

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
- Railway's free tier gives you $5 of credit/month — more than enough for casual play sessions
- If you update the code on GitHub, Railway redeploys automatically
- Hard-refresh (`Ctrl+Shift+R`) after a redeploy to clear cached JS

---

## How to Play

1. One player creates a room and shares the 5-letter room code
2. Others join using that code
3. The host selects the number of rounds, then clicks **Start Game**
4. A seating draw determines player order and the first dealer
5. Each round: bid, play cards, score is updated automatically

---

## Game Flow

### Seating Draw
Before the game begins, one card from a fresh standard deck is dealt face-up to each player. Players are ordered highest card first — that player becomes the first dealer. Tiebreak order: spades > hearts > clubs > diamonds (normal cards); star > grape > bee > seahorse (Wizards); hex > knight > atlas > dortmund (Jesters).

### Each Round
1. **Target selection** — one player is randomly chosen as the target (weighted by score). Visible to everyone.
2. **Deal** — each player receives cards equal to the round number
3. **Trump** — one card is flipped to determine trump. If a Wizard is flipped, the dealer chooses the trump suit. If a Jester is flipped, there is no trump. The flipped card also defines the **super trump**.
4. **Bidding** — starting left of the dealer, each player bids how many tricks they'll win. The dealer cannot bid a number that would make the total equal the round number.
5. **Play** — tricks are played. Normal suit-following rules apply.
6. **Scoring** — hit your bid: +20 + 10 per trick. Miss: −10 per trick off.

### Final Round
No trump suit. The super trump is flipped from the remainder of the deck rather than the game deck.

---

## Custom Rules

### Deck
Two standard Wizard decks are shuffled together. Only the cards needed for the game (players × rounds) are used.

### Card Types
- **Normal cards**: values 2–14 (Ace = 14), four suits
- **Wizards**: value 15, four variants — star (`*`), grape (`O`), bee (`B`), seahorse (`C`)
- **Jesters**: value 0, four variants — hex (`X`), knight (`N`), atlas (`A`), dortmund (`D`)

### Jester Lead Rule
The first Wizard played in a trick cancels the led suit entirely. The first normal card played sets the led suit. Jesters played before either do not set the suit.

### Duplicate Cards
Since a double deck is used, duplicate cards can appear. The first played wins (applies to Wizards too). Jesters only win if every card in the trick is a Jester.

### Super Trump
The flipped trump card is the super trump. That exact card in play beats Wizards but must still follow suit if required.

### Toggle Mechanic
The toggle starts **OFF** at the beginning of the game. It flips state (OFF → ON → OFF → …) each time the flipped trump card's value equals the round number (Jester = 1, 2–13 = face value, Ace = 14, Wizard = 15).

When the toggle is **ON**, the super trump cycles through suits of the same card type each time the current super trump is played:
- Normal: spades → hearts → clubs → diamonds → spades → …
- Wizards: star → grape → bee → seahorse → star → …
- Jesters: hex → knight → atlas → dortmund → hex → …

Cycling happens immediately mid-trick — later cards in the same trick can benefit from the new super trump.

### 330 Death
- Hitting exactly 330 points = death. The player is marked dead and finishes last if still dead at game end.
- Hitting 330 again while dead = revived. The dealer manually enters a new score for the revived player.
- Players can die and be revived multiple times.

### Target Mechanic
At the start of each round, one player is randomly chosen as the target. Selection is weighted by score (higher score = more likely). Eligibility rules:
- Score must be ≥ 0 (negative scores are ineligible)
- Cannot be target more than 2 consecutive rounds
- Cannot be target the round immediately after failing as a target
- If no eligible player exists, no target is chosen that round

### Dishonorable Steal
Triggered when all of the following are true:
- The led suit is not trump
- You play one of the 4 lowest trump cards (excluding the super trump) — **variant 1**
- Or: the Ace of the led suit is currently winning and you play the 5th lowest trump — **variant 2**

The stat is counted any time the qualifying trump is played in the qualifying situation, win or lose. If you **win** the trick, you must queue a card (see Queue Mechanic). If you have ≤ 2 cards remaining after the steal, the queue is deferred to the start of the next round (after bidding, before the first play).

### Queue Mechanic
A queued card is chosen by the player and is visible to all. On your turn, if your front queued card is a valid play (follows suit rules), you are **forced** to play it. If it is not valid, it is skipped and you play normally. Multiple cards can be queued (FIFO). All queued cards must be played within the round.

---

## Scoring

| Result | Points |
|--------|--------|
| Hit bid exactly | +20 + (10 × bid) |
| Miss bid | −10 × \|bid − tricks won\| |
| Hit exactly 330 | Death |
| Hit 330 while dead | Revival (score reset by dealer) |

Winner = most points at game end (dead players finish last regardless of score).

---

## Statistics

A statistics popup (📊 button) tracks per player:
- **Fails** — rounds where the bid was missed
- **Wizards dealt** — Wizards played from hand (updates on play)
- **Jesters dealt** — Jesters played from hand
- **Super trumps dealt** — super trump cards played from hand
- **Queues** — times a card was queued
- **Dishonorable steals** — times the qualifying trump was played in a qualifying situation
- **Times targeted** — rounds selected as target
- **Target fails** — rounds where the player was target and missed their bid

### Wizard Counters (always visible)
- **Distinct wizards seen** — starts at 0, increments each time a new confirmed distinct Wizard copy is played (e.g. if two star Wizards are in the deck, the counter goes to 1 on the first play and 2 on the second)
- **Wizards this round** — resets each round, counts all Wizard plays

---

## UI Overview

- **Left panel**: scores, distinct wizards seen, toggle state
- **Center**: oval table with player nameplates arranged around it (you always at the bottom), trick cards in the middle, your hand at the bottom
- **Right panel**: trump, super trump, bids/tricks per player, over/under, wizards played this round
- **Active player** glows gold with a pulsing animation
- **Dead players** are shown in red with a ✝ marker
- **Target** is shown with a 🎯 marker
