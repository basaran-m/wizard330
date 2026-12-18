# Wizard 330

A multiplayer two-stage card game for 2–8 players, playable in the browser. Stage 1 is a trick-taking bidding game called Wizard 330 with custom mechanics. Stage 2 (Дразів) is a reverse trick-taking game where trump is a value rather than a suit. Final scores are the product of both stages.

---

## Deployment

### 1. Put the files on GitHub

1. Go to [github.com](https://github.com) and create a free account if you don't have one
2. Click **"New repository"** → name it `wizard-game` → click **"Create repository"**
3. Upload all files, keeping the folder structure:
   - `server.js`
   - `gameLogic.js`
   - `package.json`
   - `README.md`
   - `public/index.html` ← in the GitHub web UI, click **"Add file"** and type `public/index.html` as the filename; GitHub creates the folder for you

To update an existing repository, upload the new files over the old ones (same names, same folders) and commit.

### 2. Deploy on Railway

1. Go to [railway.com](https://railway.com) and sign up with your GitHub account
2. Click **"New Project"** → **"Deploy from GitHub repo"**
3. Select your `wizard-game` repository
4. Railway detects Node.js and runs `npm start`, so no configuration is needed
5. Click **"Settings"** → **"Generate Domain"** to get a public URL
6. Share that URL with your friends

**Notes:**
- When you change the code on GitHub, Railway redeploys automatically. Games are kept in the server's memory, so **a redeploy ends any game in progress**. Update between games.
- Players don't need to hard-refresh after a redeploy: the page is sent with no-cache headers, so a normal reload gets the new version.
- `/healthz` answers `ok` while the server is running. You can use it as the health check path in Railway's service settings.
- Requires Node.js 18 or newer (Railway picks this up from `package.json`).
- If Railway's free credit runs out, the app is easy to move to Render or Fly.io. No code changes are needed; just connect the GitHub repo there.

### Optional settings

You can set these as environment variables (in Railway: your service → **Variables**). Leave them out to use the defaults.

| Variable | Default | What it does |
|----------|---------|--------------|
| `TRICK_PAUSE_MS` | 2500 | How long a finished trick stays on the table (milliseconds) |
| `QUEUE_PAUSE_MS` | 1000 | Pause after a queue card is picked |
| `LOBBY_GRACE_MS` | 20000 | How long a seat in the waiting room is kept after someone disconnects |
| `EMPTY_ROOM_TTL_MS` | 1800000 | A room is deleted this long after everyone has left (30 minutes) |

---

## How to Start a Game

1. One player opens the URL, enters their name and clicks **Create room**
2. They share the 5-letter room code with everyone else (the **Copy code** button copies it; codes never use I, L or O, so they're easy to read out)
3. Other players open the same URL, choose **Join a room** and enter the code. Names can be up to 20 characters and must be different from everyone else's in the room
4. The **host** (the room's creator) sets the number of rounds (type it, use − and +, or **Maximum**: up to 120 ÷ players) and clicks **Start game**
5. A seating draw decides the player order and the first dealer
6. Play through all rounds of Stage 1
7. After Stage 1, the host decides whether to continue into Stage 2 (Дразів)
8. If Stage 2 is played, the final score is Stage 1 score × Stage 2 score

### Reconnecting

- **Refresh or lost connection:** the page reconnects and puts you back in your seat by itself. A banner shows while the connection is down.
- **New tab or browser window on the same device:** the lobby shows a **Rejoin** button.
- **Another device:** join with the same room code and the **same name** while your old seat is offline, and you get your seat (and cards) back.
- A seat can only be open in one place: opening it somewhere new closes the old copy ("This seat was opened in another tab or device").
- In the waiting room, a seat is kept for 20 seconds after a disconnect. Once the game has started, seats are kept for the whole game, and everyone sees who is offline.
- **Host:** the creator stays host for the whole game. While the creator is offline, the first connected player can use the host buttons.

---

## The Cards

Two standard Wizard decks are shuffled together, so every card appears twice. Only the cards needed for the game (players × rounds) are used, and they are reshuffled and dealt again every round.

**Normal cards:** values 2–14 (Ace = 14), four suits: ♠ ♥ ♣ ♦

**Wizards:** value 15, four kinds: star (`*`), grape (`O`), bee (`B`), seahorse (`C`)

**Jesters:** value 0, four kinds: hex (`X`), knight (`N`), atlas (`A`), dortmund (`D`)

**Suit order (high to low), used for draws and labels:** ♠ > ♥ > ♣ > ♦ — Wizards: star > grape > bee > seahorse — Jesters: hex > knight > atlas > dortmund

**Rank** of a card, used by the suit order and the toggles: Jester 1, 2–10 as printed, Jack 11, Queen 12, King 13, Ace 14, Wizard 15.

---

## Seating Draw

Before the game, each player is dealt one card from a fresh standard deck (60 cards). Players are seated from the highest card down; the highest card becomes the first dealer.

**Card order for draws** (the seating draw and every tie-break draw): Wizards are highest, then Ace down to 2, then Jesters. Cards of the same rank are ordered by the suit order above.

---

## Stage 1 — Wizard 330

### Round Structure

Each round goes like this:

1. **Deal:** each player receives as many cards as the round number
2. **Flip:** one card is flipped from a **fresh, full 60-card deck** (not from the cards in the game). The flipped card:
   - is the round's **super trump**
   - picks the round's **suit order** by its rank, with its suit as label 1 (see Suit Order)
   - can switch a **toggle** (see Toggles)
3. **Target selection:** one player may be chosen as the target for the round (see Target)
4. **Hidden queue pick:** if a player owes a deferred queue from last round, a random card from their new hand is chosen. Only that player can see which card it is (🎲 Hidden queue); everyone else only sees that a hidden card was chosen (see Queues)
5. **Bidding:** starting left of the dealer and going clockwise, each player bids how many tricks they will win. The dealer bids last and can't bid a number that makes the total equal the round number
6. **Reveal:** once all bids are in, the hidden queue cards are revealed and go to the back of their owners' queues
7. **Play:** the player left of the dealer leads the first trick (see Trick-Taking Rules)
8. **Scoring:** scores are updated, players who missed their bid faint (see Fainting), and the round's results are shown

Because the flip comes from a separate deck, both copies of the super trump card can be in players' hands. The flipped card never counts toward the Wizard and Jester counters.

### Final Round

The final round has **no trump**: its suit order is empty, so no suit is above any other. A card is still flipped from a fresh deck and is the super trump as usual.

---

## Stage 1 — Suit Order

There is no trump suit. Instead, the flipped card's **rank** picks one of the 15 diagrams below, which say which suits are **above** which. "a > b" means a is above b, and "above" carries through: in 1 > 3 > 4, suit 1 is above suit 4 too. Suits with no line between them don't beat each other.

| Flipped card | Suit order |
|---|---|
| Jester | 1 > 4, 2 > 4, 3 > 4 |
| 2 | 1 > 3, 2 > 3, 3 > 4 |
| 3 | 1 > 4 |
| 4 | 1 > 3 > 4, 2 > 4 |
| 5 | 1 > 4, 2 > 4 |
| 6 | 1 > 3 > 4 |
| 7 | 1 > 3, 2 > 4 |
| 8 | 1 > 3, 1 > 4, 2 > 3, 2 > 4 |
| 9 | 1 > 3, 1 > 4, 2 > 4 |
| 10 | 1 > 2, 1 > 3, 2 > 4, 3 > 4 |
| Jack | 1 > 3, 1 > 4 |
| Queen | 1 > 2 > 4, 1 > 3 |
| King | 1 > 2 > 3 > 4 |
| Ace | 1 > 2, 2 > 3, 2 > 4 |
| Wizard | 1 > 2, 1 > 3, 1 > 4 |
| *Final round* | *nothing: no suit is above another* |

**Labels:** label 1 is the flipped card's suit, and labels 2–4 follow down the suit order ♠ → ♥ → ♣ → ♦, wrapping round. For example 5♠ gives ♠ ♥ ♣ ♦, and 5♣ gives ♣ ♦ ♠ ♥. A flipped Wizard or Jester takes its suit by kind: star and hex = ♠, grape and knight = ♥, bee and atlas = ♣, seahorse and dortmund = ♦.

The Wizard diagram with label 1 = ♥ is exactly "hearts are trump", so a flipped grape Wizard plays like the old game, without the dealer choosing.

The page draws the round's diagram in the middle of the table. During a trick, the led suit has a ring around it. Suits that aren't joined to anything sit halfway up the diagram.

---

## Stage 1 — Trick-Taking Rules

### Following Suit

You must follow the led suit if you can. Wizards and Jesters can always be played.

### Leading a Trick

- The first normal card played sets the led suit
- A Wizard played before any normal card cancels the led suit: no one needs to follow suit
- Jesters played before any normal card or Wizard don't set the suit

### Who Wins

In this order:

1. **Super trump:** beats everything, including Wizards. If more than one super trump is played in a trick, the **last** one played wins (see Super Trump)
2. **Wizards:** the first Wizard played wins
3. **All Jesters:** if every card in the trick is a Jester, the **first** Jester played wins
4. **Suits:** otherwise only the **led suit and the suits above it** can win. A suit that isn't above the led suit can never win the trick, however high the card.
   - If no card of a suit above the led suit was played, the highest card of the led suit wins
   - Otherwise, look at the higher suits that were played and keep the top ones (those with no other played suit above them). If there is one, its highest card wins. If there are several, they don't beat each other, so the **highest value** among them wins
   - A tie (same value, including the two copies of a card) goes to the card played first

**Examples** (5♠ flipped: ♠ > ♦ and ♥ > ♦, ♣ on its own):
- ♦ led: K♦, Q♣, 9♦, 3♥ → clubs aren't above diamonds, so Q♣ can't win; **3♥ wins**
- ♣ led: 4♣, A♠, 7♣, 9♥ → nothing is above clubs; **7♣ wins**

With 4♠ flipped (♠ > ♣ > ♦ and ♥ > ♦), ♦ led: 7♦, 3♥, K♣, 2♠ → 3♥ is winning, K♣ takes over (higher value, and ♣ and ♥ don't beat each other), 2♠ knocks out K♣ (♠ is above ♣) but loses to 3♥ on value → **3♥ wins**.

Once the last card of a trick is down, the winning card lights up and one line explains why (for example "Ana won with 3♥: ♥ is above ♦"). Until then the page doesn't say who is winning.

### Forced Ace of Hearts

If the King of Hearts is currently winning the trick and you hold the Ace of Hearts as a legal play, you **must** play it. The queue rule (see below) comes first: if your front queued card is a legal play, you play that instead.

On your turn, the cards you may play are raised and the others are dimmed, so a forced card is the only one raised.

---

## Stage 1 — Special Mechanics

### Super Trump

The card flipped at the start of each round is the super trump. It beats everything in the trick, and it is **never** a dishonorable steal.

A card counts as the super trump if it was the super trump **when it was played**, and it keeps that power for the rest of the trick. If a later card in the same trick is the super trump by then, that later card wins: the last super trump played wins.

What happens after the super trump is played depends on the toggles (next section):
- **No active toggle** (or a total that is a multiple of 8): the super trump is **used up** after its first copy is played. For the rest of the round there is no super trump, and the other copy is an ordinary card, including for the steal rule's "four lowest"
- **Active toggles:** the super trump **moves** each time it is played (see Toggles)

Beside your hand, the page shows the super trump and the **next** super trump (the card it moves to the next time it's played), or "None" when it will be used up.

### Toggles

Each toggle has a number k (1-toggle, 2-toggle, …) and is ON or OFF. All toggles start OFF and keep their state from round to round, into Дразів.

**Switching:** let d be the flipped card's rank and n the round number. If d divides n, the **(n ÷ d)-toggle** switches (OFF → ON or ON → OFF).

**Active toggles:** an ON k-toggle is active in round n only if k divides n. The active toggles add up to one total, **s**. For example, with the 2- and 3-toggles ON: round 6 → s = 5, round 7 → no toggle, round 8 → s = 2. A toggle that was just switched ON in round n is always active in round n.

**Moving:** each time the super trump is played, it moves **s steps** around a circle of 8: the four suits, with both copies of each card. The suits go ♠ → ♥ → ♣ → ♦ (Wizards star → grape → bee → seahorse; Jesters hex → knight → atlas → dortmund). It moves straight away, so a later card in the same trick can already be the new super trump.
- s = 1: the next suit; going round twice covers both copies of each card
- s = 4 (or 4 more than a multiple of 8): the **other copy of the same card** becomes the super trump. If it's played later in the same trick, it beats the first copy
- s = 8, 16, …: like no toggle: used up after one copy

The page shows the toggles that can act this round (the divisors of the round number), with the active ones lit.

### Tensoring

When the winning super trump beats an earlier Wizard (or, if there's no Wizard before it, an earlier super trump) in the same trick, the player of the super trump **tensors** that player. It's announced in the event log.

### Dishonorable Steal

A card is a dishonorable steal when all of these apply:
- Its suit is **exactly one above** the led suit: joined to it directly by a line in the diagram. If several suits are directly above the led suit, any of them counts. A suit two steps above doesn't
- It is low: one of the **4 lowest** cards of its suit (skipping the current super trump), or the **5th lowest** if the Ace of the led suit is currently winning
- The **led suit is still winning** (not a Wizard, not a super trump, not a card of a suit above it)
- It is not the super trump

A steal is announced the moment it's played (a "dishonorable steal" tag on the card and a line in the event log), and it counts in the statistics whether or not you win the trick. If you **win** the trick with it, from any position in the trick, you must queue a card (see Queues).

**Examples:** with the King diagram and ♠ as label 1 (♠ > ♥ > ♣ > ♦), when K♦ is led, 2♣ is a steal; a following 2♥ wins the trick but isn't a steal, because hearts are two steps above diamonds. With 5♠ flipped and ♦ led (10♦, 2♠, 2♥, J♦): 2♠ is a steal (the four lowest spades are 2, 3, 4 and 6, skipping the 5♠ super trump); 2♥ isn't, because spades are already winning; the two 2s tie and the first one played, **2♠, wins**.

### Queues

**Queueing after a steal:** if there are **more than 2 tricks left** in the round (cards that are already queued count, since they are still tricks to play) and you have a card that isn't queued yet, you choose a card to queue right away: a popup in the middle of the table asks you to pick one from your hand, and the **Queue** button in the popup confirms it. Otherwise the queue is **deferred** to the next round.

**Queued cards** stay in your hand. Everyone sees them as small locked cards with a coral border next to your seat; in your hand they have a **🔒 Queued** ribbon (numbered if you have several). Queues are first in, first out: on your turn, if your front queued card is a legal play, you **must** play it. If it isn't (you have to follow suit with another card), you play normally.

**Just queued:** you can't **lead** a card you've just picked to queue after a steal; you lead another card instead (when you lead, any card is legal, so there's always another one). This covers the trick you lead right after the steal. After you've played one card, the restriction is over. When you're **following**, the normal queue rule applies: the card is forced if it's legal. An older queued card in front of it is forced as usual, even when you lead.

**Deferred queue:** before bidding in the next round, a random card from your new hand is chosen. Only you can see it during bidding (🎲 Hidden queue). When bidding is over it's revealed and goes to the back of your queue (your queue is empty at the start of a round, so it's in front). It doesn't count as just queued: the normal queue rule applies straight away, so if you lead the first trick, you **must lead it**, and if you're following, you must play it when it's legal.

Queues never carry into Дразів, which has no queue.

### Fainting

- At the end of each round, every player who **missed their bid faints** (😵)
- Fainting is a status: a fainted player **stays fainted**, even after hitting later bids, until **every** player has fainted. Then everyone wakes up at the end of that round (🌅). Earlier faints count: if Ana faints in round 2 and everyone else misses in round 5, everyone wakes up at the end of round 5
- Fainted players keep playing and scoring. They can still be the target, but only when nobody who isn't fainted can be
- Fainting decides the Stage 1 ranking (see Stage 1 — Scoring): **only a player who isn't fainted can win Stage 1**
- Fainting is separate from the 330 death below, and doesn't affect titles or Дразів
- The round results say who fainted. When everyone wakes up, a player who had fainted in an earlier round shows "woke up (fainted in round 3)", and one who fainted in that same round shows "fainted, woke up"

### 330 Death

- A player whose score reaches exactly 330 **dies** (💀). Dead players keep playing and scoring
- A dead player who reaches exactly 330 again is **revived** automatically. Their new score is **330 + the furthest their score got from 330 while dead + 20 for each missed bid while dead** (the round that revives them counts too)
- Players can die and be revived any number of times
- Revived players are shown with a 🌙 marker

### Target

At the start of each round, one player is chosen as the target, at random but weighted by score (a higher score makes it more likely). The target is shown with a 🎯 marker. It has no effect on scoring; it's there for social pressure.

Who can be the target:
- Round 1: everyone (with all scores at 0, everyone has the same chance)
- Later rounds: only players with a **positive** score; dead players can be targeted too
- Nobody can be the target more than 2 rounds in a row
- A player who missed their bid as target can't be the target in the very next round
- **Fainted players** are only chosen when none of the players who qualify is awake; otherwise the target is drawn from the awake ones
- If nobody qualifies, there is no target that round

---

## Stage 1 — Scoring

| Result | Points |
|--------|--------|
| Hit bid exactly | +20 + (10 × tricks won) |
| Miss bid | −10 × \|bid − tricks won\|, and you faint |
| Score reaches exactly 330 | Death |
| Score reaches exactly 330 while dead | Revival |

**End of Stage 1 ranking,** from the top:
1. Not fainted and alive
2. Not fainted and dead
3. Fainted and alive
4. Fainted and dead

Within each group, the higher score ranks first. Tied scores are broken by a card draw from a fresh deck (see Seating Draw for the card order); the drawn cards are shown on the results screen.

When Stage 1 ends, the game log and the results screen say who won and why: with the highest score, as the only player who isn't fainted, or because the players who scored as much or more are fainted or dead, or lost the card draw (for example "🏆 Dmitri wins Stage 1 with -10 points: Bob (0) scored more but is fainted"). During Дразів, the Stage 1 scores in the right panel keep the 😵 marks, so the order is clear. Since everyone wakes up when everyone has fainted, at least one player is always not fainted, and the winner comes from the top groups.

---

## Stage 2 — Дразів

After Stage 1, the host chooses whether to play Stage 2. The Stage 1 winner becomes the dealer and chooses **n**, the number of cards per player: at least 1 and at most 59 ÷ players (rounded down), because one card must stay in the deck to flip.

Stage 2 uses a single 60-card deck, so there are no duplicate cards. There are no suit diagrams in Дразів.

### Setup

One card is flipped to decide the **trump value** (a value, not a suit: every card of that value is trump):
- Normal card flipped → that value is trump
- Jester flipped → the dealer chooses the trump value (2 to Ace)
- Wizard flipped → no trump value this round

**Super trump in Stage 2:** the card that was flipped in the final round of Stage 1, even if it moved or was used up during that round. It beats everything, as in Stage 1. The Дразів trump card and trump value are separate from it.

**Toggles in Stage 2:** the toggles keep their state from Stage 1. Дразів counts as round n (the number of cards each player got): the ON toggles that divide n are active, and they add up to s. The Дразів flip doesn't switch any toggle. While the dealer chooses n, the page shows the toggles that are ON, lights up the ones that would be active with the number shown, and says how far the super trump would move (for example "toggles 1 and 2 are active. The super trump moves 3 steps up each time it's played: 7♥ → 10♥").

The Wizard and Jester counters start again from zero, and the card flipped for Stage 2 counts.

### Bidding

The dealer bids first, then play goes counter-clockwise. Any bid from 0 to n is allowed. If the bids add up to exactly n after the last bid, the dealer must change their bid by ±1. The page only shows the directions that are possible.

### Leading

- The **dealer** leads the first trick if the total of the bids is under n, or if the dealer bid 0
- Otherwise the player to the **dealer's left** leads the first trick, so the dealer plays second

Play goes counter-clockwise. The winner of each trick leads the next one.

### Following

You must follow the **led value** if you can. Wizards and Jesters can always be played.
- The first normal card played sets the led value
- A Jester played before any normal card cancels the led value: no one needs to follow
- Wizards don't set or cancel the led value

### Who Wins

1. **Super trump:** beats everything; if more than one is played, the last one wins (same as Stage 1)
2. **Jesters:** if there is a Jester in the trick, the **last** Jester played wins, even against normal cards and the trump value (only a super trump beats it)
3. **Wizards** lose to everything. If every card in the trick is a Wizard, the last Wizard wins
4. **Normal cards** are compared by value group. From strongest to weakest:
   1. Trump value
   2. 2–9
   3. 10
   4. J / Q / K / A (11–14)

   The strongest group in the trick wins. Within that group, a card of the led value beats the other values; otherwise suit order (♠ > ♥ > ♣ > ♦) decides.

**Super trump moving:** each time the super trump is played, it moves **s steps up by value** (the suit stays the same) around this circle of 15 cards:

Jester → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → J → Q → K → A → Wizard → Jester → …

With no active toggle (or s a multiple of 15), it's used up once played. When it moves from an Ace to a Wizard, from a Wizard to a Jester, or from a Jester to a 2, the suit keeps its position (♠ = star = hex, ♥ = grape = knight, ♣ = bee = atlas, ♦ = seahorse = dortmund). The Jester and Wizard it moves to are real cards, so whoever holds that card next holds the super trump.

### Stage 2 Scoring

Same formula as Stage 1: hit your bid exactly → +20 + (10 × tricks won). Miss → −10 × |bid − tricks won|. Nobody faints in Дразів.

---

## Final Score

**Final score = Stage 1 score × Stage 2 score**

Players are ranked by category first, then by final score within the category:

| Category | Condition | Shown as |
|----------|-----------|----------|
| Positive (best) | Both scores positive | 600 |
| Zero | Either score is zero, so the final score is 0 | 0 |
| Negative | One score positive, the other negative | −600 |
| Double negative (worst) | Both scores negative | =600 |

A double negative is marked with **=** (two minus signs): the product of two negative scores is positive, but it ranks last.

A final score of 0 beats every negative and double-negative result. Ties are broken by a card draw (same card order as the seating draw).

### Titles

| Condition | Title |
|-----------|-------|
| Stage 1 winner and final winner, never died | Wizard + Дразів |
| Stage 1 winner and final winner, died at some point | Super Wizard + Супер Дразів |
| Stage 1 winner, not the final winner | Wizard (Super Wizard if they ever died) |
| Final winner, not the Stage 1 winner | Jester (Super Jester if they died and were never revived) |

Titles depend only on the 330 death, not on fainting.

---

## Statistics

The **Statistics** button (top bar; on phones in the ⋯ menu) shows, for both stages:
- **Missed bids:** rounds where the bid was missed
- **Faints:** times the player fainted
- **Wizards / Jesters:** Wizards and Jesters played from hand
- **Super trumps:** super trump cards played
- **Steals:** dishonorable steals played
- **Queues:** cards queued (including deferred ones)
- **Targeted:** rounds as the target
- **Missed as target:** rounds as the target where the bid was missed
- **Toggles:** every toggle that has been switched, whether it's ON now, and how many rounds it was active (Дразів included)

### Wizard & Jester Counters

Below the standings, "Confirmed so far" shows how many **different** Wizards and Jesters have been confirmed: each counter goes from 0 to 8 (4 kinds, 2 copies each).
- A kind counts once when it is first played
- Its second copy is only confirmed when both copies are seen **in the same round**. Seeing the same kind once in two different rounds doesn't prove there are two of them
- In Stage 1 the flipped card doesn't count, because it comes from a separate deck. In Дразів the flipped card counts
- The counters start again from zero when Дразів begins

---

## Interface Guide

**Table.** You are always at the bottom; play goes clockwise in Stage 1 and counter-clockwise in Дразів. Each seat shows the player's name, a dealer button (D), status markers (😵 fainted, 💀 dead, 🌙 revived, 🎯 target, offline), and this round's bid: "bid 2" while the bidding is going on, then dots that fill in as tricks are won (red when over the bid) with "1 of 2". A zero bid shows "0 of 0", and "1 of 0" with a red dot once that player has taken a trick. The player whose turn it is glows.

**Middle of the table.** In Stage 1, the round's suit diagram; the led suit gets a ring during a trick. In Дразів, the card flipped for the trump value, beside the trump value (with "chosen by …" when a Jester was flipped and the dealer picked it). That card is not part of the trick. When it's your turn to bid, your bid buttons appear here, under the diagram (the dealer's forbidden bid is crossed out); the same goes for choosing the Дразів trump value and the dealer's bid change.

**Trick.** From the start of every trick, an empty place for each player (labelled with their name, "your card" for you) shows where the cards will go. Cards land in front of the player who played them. The first card is marked **led**, and a steal is tagged **dishonorable steal** the moment it's played. Nothing else is shown until the last card is down; then the winning card lights up and the explanation appears.

**Queues.** A queued card shows as a small locked card with a coral border next to its owner's seat ("queued"); a hidden deferred card shows face down. In your own hand, queued cards have a 🔒 Queued ribbon and a coral glow, and your hidden deferred card has a 🎲 Hidden queue ribbon. When you have to queue a card after a steal, a coral popup in the middle of the table says so: click a card in your hand to pick it (it rises with a coral ring), then press **Queue …** in the popup. Until then you can pick another card; nothing is queued before you confirm.

**Cards.** Every normal card shows its suit large in the middle (a little larger on Aces) and its value in the corners.

**Your hand.** Your cards overlap a little (about two thirds of each card shows) and sit together in the middle; a big hand overlaps more, and a very big one scrolls sideways. On your turn the cards you may play are raised and the rest are greyed out; click (or tap, or Tab and Enter) to play. The prompt beside it only says "Your turn" or whose turn it is.

**Beside your hand.** The super trump and the next super trump ("None" if it will be used up; greyed out once used), the toggles that can act this round with the active ones lit, and the bid total once everyone has bid: "quasi-under" when the bids are exactly one under the number of tricks, "quasi-over" when they're exactly one over and the dealer bid more than 0, otherwise "2 under", "1 over" and so on, with "13 bid for 12 tricks" under it. The game log uses the same words when bidding ends.

**Right panel.** Standings in the order of the end-of-Stage-1 ranking, with statuses; the confirmed Wizard and Jester counts; the game log and the chat in tabs (a badge counts unread messages). The log follows new events only while you're scrolled to the bottom.

**Results.** Round results, the Stage 1 ranking and the final results appear over the table. **Look at the table** hides them; **Show results** brings them back.

**Phones.** At the top, a strip with the super trump (labelled), the suit diagram (in Дразів, the card flipped for the trump value, labelled with the value), the toggles, the next super trump and the bid total; then the seats in a grid, the trick in a row (or your bid buttons, or the queue popup, when it's your turn to choose), and Standings / Log / Chat tabs. Your hand stays fixed at the bottom of the screen.

**Light and dark mode:** the ☾ / ☀ button (top right; on phones in the ⋯ menu). Each player's choice is saved on their own device.

---

## Changes in version 1.3.8

- **Deferred queue:** if you lead the first trick of a round, you must lead the card that was queued for you at random. Before, it counted as just queued and you had to lead another card. A card you pick to queue right after a steal still can't be led on your next turn.
- **Bigger cards in your hand:** about 20% bigger on computers and a little bigger on phones. They still fit in the bar under the table, so the table keeps its size.
- On phones, the 🔒 Queued ribbon on a queued card you can play is no longer cut off at the top.

## Changes in version 1.3.7

- **Your hand:** the cards overlap a little and sit together in the middle, instead of spreading across the whole bar. Cards you can't play are solid grey instead of see-through, so overlapping cards no longer show through each other.
- **Queueing after a steal:** a popup in the middle of the table tells the player to choose a card. Clicking a card only picks it; the **Queue** button in the popup confirms it. Before, clicking a card queued it straight away.
- **Choosing the number of cards for Дразів:** the dealer sees the toggles that are ON, lit when they'd be active with the number shown, and how far the super trump would move. The other players see the toggles that are ON while they wait.
- **Card places:** on computers, the empty places with the players' names show from the start of every trick. Before, they only appeared once the first card was played. Phones already showed them.
- **Final results:** a double negative shows as "=600". The words "one negative", "two negatives" and "zero" are gone.

## Changes in version 1.3.6

- The bid total says "quasi-under" when the bids are exactly one under the number of tricks, and "quasi-over" when they're exactly one over and the dealer's bid is above 0 (one over with the dealer on 0 still says "1 over"). Same in Дразів (with its number of cards) and in the game log ("Bidding done — quasi-under").
- The game log no longer puts a sign in front of the bid total: "2 under" instead of "-2 under", "1 over" instead of "+1 over".

## Changes in version 1.3.5

- Once bidding is over, a zero bid shows tricks won like any other bid ("0 of 0", then "1 of 0" with a red dot when the player goes over), instead of always "bid 0".

## Changes in version 1.3.4

- Target: fainted players are only chosen when none of the players who qualify is awake. Before, fainted players were as likely to be chosen as anyone else.

## Changes in version 1.3.3

- While the bidding is going on, each seat shows the player's bid ("bid 1") instead of tricks won so far ("0 of 1"). Once everyone has bid (in Дразів, after the dealer's change if needed), the seats switch to tricks won.

## Changes in version 1.3.2

- When Stage 1 ends, the game log and the results screen announce who won Stage 1 and why.
- During Дразів, the Stage 1 scores in the right panel still mark who was fainted at the end of Stage 1, which explains their order.

## Changes in version 1.3.1

- Дразів display fix: the card flipped for the trump value could look like an extra card in the middle of the trick. It's now small, beside its value, and says "chosen by …" when a Jester was flipped. On phones, the super trump is labelled "Super trump" (before, in Дразів it looked like the trump card), and the card flipped for the trump value is shown too, labelled with the value.

## Changes in version 1.3

- **Дразів super trump moves up:** each time it's played it moves s steps up by value (Jester → 2 → … → A → Wizard → Jester). Before, it moved down.
- **Дразів first lead:** the dealer leads if the bids are under or the dealer bid 0; otherwise the player to the dealer's left leads, and the dealer plays second. Before, the player to the dealer's right led whenever the bids were over.
- **Redrawn suit-order diagrams:** every diagram is centred and symmetric where it should be, suits that aren't joined to anything sit halfway up, and the suit symbols are drawn as shapes so they sit exactly in the middle of their circles on every device.
- The led and steal tags of the cards at the top and bottom of the table sit beside the card, clear of the diagram. In Дразів, the trump card sits beside its value, so it no longer crowds the cards in the trick.

## Changes in version 1.2.2

- Round results: when everyone wakes up, each player's note says in which round they had fainted ("woke up (fainted in round 3)"), and players who are still fainted show "still fainted since round 3". Before, a player who had fainted rounds earlier and made their bid in the wake-up round just showed "woke up", which looked as if they had never fainted.

## Changes in version 1.2.1

- Bids appear in the middle of the table (on phones, the middle of the page) when it's your turn to bid, instead of the bottom-left corner. Choosing the Дразів trump value and the dealer's bid change moved there too.
- Every normal card, J, Q, K and A included, shows its suit in the middle; the value stays in the corners.
- The lobby just says "Wizard 330", and its panel uses the full width on phones.
- In the standings, a player with several statuses shows just their icons, so names aren't cut off on narrow screens.

## Changes in version 1.2

### New rules
- **Fresh-deck flip:** every round's card is flipped from a fresh, full deck. Both copies of the super trump can be in play; with no active toggle the first copy played is the super trump and then it's used up. The final round always has a super trump. The flip no longer counts toward the Wizard and Jester counters (the Дразів flip still does).
- **Suit order:** the trump suit is replaced by the 15 suit diagrams, picked by the flipped card's rank and labelled from its suit. Only the led suit and suits above it can win; several top suits are decided by value. The dealer no longer chooses a trump suit when a Wizard is flipped, and a flipped Jester no longer means "no trump".
- **Dishonorable steal** follows the diagrams: a low card of a suit exactly one above the led suit, while the led suit is winning.
- **Multiple toggles:** the (n ÷ d)-toggle switches when the flipped rank d divides the round number n; active toggles add up and move the super trump that many steps (4 steps: the other copy of the same card). The same toggles work in Дразів with n = cards per player.
- **Fainting:** missing a bid makes you faint until everyone has fainted; only a player who isn't fainted can win Stage 1.

### New interface
- A redesigned table on a star chart, with the suit diagram in the middle, cards that land in front of their players, the led card and steals tagged, and a one-line explanation of who won each trick.
- Queued cards are much easier to see, on the seats and in your hand.
- The super trump, the next super trump, the toggles and the bid total sit beside your hand.
- New lobby, waiting room (type the number of rounds), seating draw, results, Дразів screens, statistics (faints and toggles added) and a short rules sheet; light mode throughout; a phone layout with the hand fixed at the bottom.

---

## Changes in version 1.1

### Rules fixes
- A dishonorable steal now makes its winner queue a card from **any position** in the trick. Before, it only did when the stealer happened to play last.
- A refused card no longer locks you out. Before, after one card was refused, your legal card could be refused too and the trick got stuck.
- A card that is already queued can't be queued again. Before, the same card could be queued twice and then came back as an extra card in the next round's hand.
- Deferred queue: the card is now chosen at random **before bidding**, only its owner sees it until bidding ends, and it's revealed and queued afterwards. Before, the hidden card was sent to every player's browser (and written to the server log).
- You can't lead a card you've just queued (right after a steal, or on the first trick after your deferred card is revealed). When following, the normal queue rule applies.
- "Tricks left" counts queued cards. If every remaining card is already queued, the queue is deferred.
- The last super trump played wins, and a super trump keeps its power after the toggle moves on. Tensoring is now detected when a super trump beats an earlier super trump after cycling, and a trump card is no longer wrongly called a steal when an earlier (since-cycled) super trump is winning.
- The super trump is never a dishonorable steal.
- Forced Ace of Hearts: only forced when the King of Hearts is really winning the trick (the page used to ignore trump, super trump and the led suit).
- Targets need a positive score (except in round 1), and "missed as target" only blocks the next round.
- The Wizard and Jester counters count the flipped card every round, including the final round. *(Changed again in 1.2: Stage 1 flips no longer count.)*
- Final ranking: if either stage score is zero, the final score is 0 and ranks as Zero, above every negative and double-negative result. Before, 0 with a negative score ranked as Negative.

### Дразів fixes
- When a Jester is flipped, the dealer now gets the trump-value buttons. Before, the game got stuck.
- Super trump cycling past 2 now becomes a real Jester and then a real Wizard. Before, the cycled card didn't match any real card, so the cycle stopped working.
- The Stage 2 super trump is the card flipped in the final round of Stage 1, even if the toggle moved it.
- Maximum n is 59 ÷ players, so a card is always left to flip. The dealer sees an error message for a number that's too big.
- The statistics window keeps updating during Дразів.

### Reliability and security
- Bad or unexpected messages can no longer crash the server. Before, joining without a room code crashed the whole server and ended every game.
- The server checks every move before changing anything and works out which cards each player may click, so the page and the server always agree.
- Card ids are random and shuffles use a cryptographically strong random generator, so hidden cards can't be guessed.
- Names are trimmed, limited to 20 characters and must be unique in a room; chat messages are limited to 120 characters; room codes are 5 letters and never repeat an active room.
- Empty rooms are cleaned up, and players see a notice if the server restarts.
- Removed unused code: an old tiebreaker screen, client-side copies of the rules, and debug logs.

### Reconnecting, layout and screens
- Refresh, new tab and other-device rejoining (see Reconnecting); offline players are marked; the host role passes on while the creator is offline.
- Phone and tablet layouts.
- The last round's results are shown on the end screens, and the status line shows who won each trick.
- The header shows Дразів during Stage 2; Enter submits the lobby forms; a favicon; small display fixes.
- No hard refresh needed after a redeploy; `/healthz` for health checks.

### README corrections
- Stage 1 all-Jester tricks go to the first Jester (the old text said the last).
- Revival is automatic, with the score formula above (the old text said the dealer resets it by hand).
- Stage 2 maximum n is 59 ÷ players (the old text said 60 ÷ players).
- Tie-break draws use the seating order: Wizards beat Aces, Aces beat Kings, and so on down to Jesters (the old text said normal cards beat Wizards and Jesters).
- Railway's address is railway.com.
