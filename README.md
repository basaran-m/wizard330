# Wizard — Custom Edition 🧙

Multiplayer Wizard card game with custom rules, hosted on Railway.

## How to deploy on Railway

### 1. Put the files on GitHub
1. Go to [github.com](https://github.com) and create a free account if you don't have one
2. Click **"New repository"** → name it `wizard-game` → click **"Create repository"**
3. Upload all 4 files to the repo:
   - `server.js`
   - `gameLogic.js`
   - `package.json`
   - `public/index.html` ← make sure to create a `public/` folder first

   You can drag & drop files directly in the GitHub web UI. For `index.html`, click **"Add file"**, type `public/index.html` as the filename — GitHub will create the folder automatically.

### 2. Deploy on Railway
1. Go to [railway.app](https://railway.app) and sign up with your GitHub account
2. Click **"New Project"** → **"Deploy from GitHub repo"**
3. Select your `wizard-game` repository
4. Railway auto-detects Node.js and runs `npm start` — no config needed
5. Click **"Settings"** → **"Generate Domain"** to get a public URL like `https://wizard-game-production.up.railway.app`
6. Share that URL with your friends!

### Notes
- Railway's free tier gives you $5 of credit/month — more than enough for casual play sessions
- The app sleeps after inactivity; the first load may take ~5 seconds to wake up
- If you update the code on GitHub, Railway redeploys automatically

## How to play

1. **One player** creates a room and shares the 5-letter code
2. **Others** join using that code
3. Host clicks **Start Game**
4. Play proceeds automatically — bid, play cards, score is tracked

## Custom Rules implemented

- **Double deck**: 2 standard Wizard decks, X×N cards drawn randomly
- **Super Trump**: The flipped trump card defines a super trump — that exact card in play beats Wizards but must follow suit
- **Dealer bidding restriction**: Dealer's bid can't make the total equal the round number
- **330 Death**: Hitting exactly 330 points = death. Hit 330 again = revived. Dead at end = last place.
- **Last round**: No trump suit; super trump comes from the unused remainder deck

## Card colors (Wizard/Jester suits)
- 🔴 Red, 🔵 Blue, 🟢 Green, 🟡 Yellow
