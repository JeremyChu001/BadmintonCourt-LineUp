# Badminton Line-Up

A badminton doubles app for social groups that people add to their phone's home screen. Anyone can host a session. Players register themselves with the link or a 5-character code, check in when they reach the court, and see when and where they play next. Games are shared out evenly: everyone ends up within one game of each other, and nobody sits out two rounds in a row when that can be avoided.

## How a session works
Courts run on their own, because real games don't all take the same time. When a game finishes, the four players who have waited longest are called to that court.

1. **The host** taps **Create session**: name, date, planned start, number of courts and a rough game length. They get a code (for example `K7QPA`) and a **Share link** button.
2. **Players** open the link or enter the code, and type their name. Each gets their own piece: a coloured pawn with a hat and glasses. Tap it to change it.
3. At the court, players tap **Check in**. The host can check anyone in or out, and can add people who don't have a phone.
4. The host taps **Start play**. The first games are called straight away.
5. During play, each player's phone shows one of these:
   - **Go to Court 2**, with partner and opponents. Tap **We've started**.
   - **On Court 2 · 7 min**. Tap **Game finished** when it ends. The next four are called to that court at once.
   - **Likely next: Court 1, about 19:42**. This is a guess from who is waiting and how long games have been taking.
   - **Rest: skip my turn** takes a player out of the queue until they tap **Ready to play**. They then join the back of the queue. A player in a game can choose **Rest after this game**.
6. Any of the four players in a game, or the host, can mark it started or finished. If it was marked finished by mistake, **Not finished? Put it back** restores it, as long as the next game on that court hasn't started.
7. The host can add or remove a court and end the session. **Mix up groups** (on by default) stops the same four from being called together over and over. The cost is that someone occasionally plays two games in a row.

**Fairness.** The queue is first-come, first-served by when each player last finished, so games even out over the evening. In simulations with random game lengths of 8–18 minutes, everyone ended within 2 games of each other. People who arrive late, or rest, play fewer games. Playing two in a row is unavoidable when there are only a few more players than court places. For example, with 10 players on 2 courts, a finishing court has only 2 people waiting to replace its 4.

**No single phone runs the session.** Every phone in the session can call the next game. Changes go through a database transaction, so two people tapping at once can't overwrite each other. Play continues if the host's phone is locked.

**Trust.** Anyone registered in a session can change its games. This keeps it simple for a club, but someone could deliberately mark other people's games finished.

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
- Times are estimates based on the last few games. Each phone uses its own clock.
- Two players can't share a name in one session. The app asks the second one to add an initial.
- Anyone with the app can create sessions. Fine for a club; it isn't built to resist deliberate abuse.

## Development
No build step. Serve the folder with any static server (`npm start`) and run the scheduler tests with `npm test` (Node 18 or later).

| File | Purpose |
| --- | --- |
| `queue.js` | Court queue: who is called next, pairing, time estimates (pure functions, tested) |
| `scheduler.js` | Earlier fixed-round scheduler (only its name helpers are used now) |
| `pieces.js` | Player pieces: colour, hat and glasses |
| `app.js` | Home, session, host and player screens |
| `store.js` | Firestore with anonymous sign-in (live) or local storage (demo) |
| `firestore.rules` | Who may read and change sessions and players |
| `sw.js` | Offline support |
