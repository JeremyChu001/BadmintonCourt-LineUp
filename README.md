# Badminton Line-Up

A badminton doubles app for social groups that people add to their phone's home screen. Anyone can host a session. Players register themselves with the link or a 5-character code, check in when they reach the court, and see when and where they play next. Games are shared out evenly: everyone ends up within one game of each other, and nobody sits out two rounds in a row when that can be avoided.

## How a session works
1. **Host** opens the app and taps **Create session**: name, date, planned start, length, courts and minutes per game. They get a code (for example `K7QPA`) and a **Share link** button.
2. **Players** open the link (or enter the code) and type their name. Each gets their own piece: a coloured pawn with a hat and glasses. Tap it to change it.
3. At the court, players tap **Check in**. The host can check anyone in or out, and can add people who don't have a phone.
4. The host taps **Start play**. Round 1 goes on court straight away, and times are counted from then.
5. During play:
   - The host taps **Round N finished** as each round ends.
   - Players see **You're on court now** or **Next game: Round N · Court X** with their partner and opponents.
   - **Check out / check in** at any time. Late arrivals go into the next round that hasn't started and get a fair share of the time left.
   - **Rest round N**: a player can ask to sit out the next round. A rest they ask for doesn't earn them catch-up games.
   - The host can add or remove a court, change the session length, reshuffle, or swap two players in an upcoming round. Changes start from the round after the one on court.

**The host's phone does the scheduling.** When someone checks in, checks out or asks to rest, the host's app rebuilds the upcoming rounds and sends them to everyone. If the host's app is closed, those changes wait until it's opened again, so the host should keep it open during play. Only the phone that created a session can host it.

## Setup (about 10 minutes, one time)

### 1. Turn on GitHub Pages
Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**. After a minute the app is at https://jeremychu001.github.io/BadmintonCourt-LineUp/

Until step 2 is done the app runs in **demo mode**, where sessions only exist on the one phone. Useful for trying it out, but players can't join from their own phones.

### 2. Create the Firebase project (free "Spark" plan, no card needed)
1. Go to <https://console.firebase.google.com>, **Create a project**, name it `badminton-lineup`. You can turn Google Analytics off.
2. **Build → Firestore Database → Create database**. Pick a location near you (for example `europe-west2`, London) and start in **production mode**.
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save**. Nobody needs a password: each phone gets its own anonymous login automatically.
4. **Firestore Database → Rules**: replace everything with the contents of `firestore.rules`, then **Publish**.
5. **Project settings (gear icon) → General → Your apps → Web (`</>`)**, register an app called `badminton-lineup`. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `firebase-config.js` and commit. These values are not secret. The rules decide who can change what.
6. **Authentication → Settings → Authorised domains → Add domain**: `jeremychu001.github.io`.

## Installing on a phone
- **iPhone (Safari)**: Share button → **Add to Home Screen**.
- **Android (Chrome)**: tap **Install app** in the banner, or ⋮ menu → **Install app**.

## Limits
- Doubles only. Players who don't make up a full four sit out, and courts beyond the number of full fours stay empty.
- Times are estimates. "On court now" follows the rounds the host marks finished, not the clock.
- Two players can't share a name in one session. The app asks the second one to add an initial.
- Anyone with the app can create sessions. Fine for a club; it isn't built to resist deliberate abuse.

## Development
No build step. Serve the folder with any static server (`npm start`) and run the scheduler tests with `npm test` (Node 18 or later).

| File | Purpose |
| --- | --- |
| `scheduler.js` | Fair rotation and pairing (pure functions, tested) |
| `pieces.js` | Player pieces: colour, hat and glasses |
| `app.js` | Home, session, host and player screens |
| `store.js` | Firestore with anonymous sign-in (live) or local storage (demo) |
| `firestore.rules` | Who may read and change sessions and players |
| `sw.js` | Offline support |
