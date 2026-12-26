# Badminton Line-Up

A badminton doubles app for social groups that people add to their phone's home screen. Anyone can host a session. Players register themselves with the link or a 5-character code, check in when they reach the court, and see when and where they play next. Games are shared out evenly: everyone ends up within one game of each other, and nobody sits out two rounds in a row when that can be avoided.

## How a session works
Courts run on their own, because real games don't all take the same time. When a game finishes, the four players who have waited longest are called to that court.

1. **The first page** has two big buttons, **Join a session** and **Host a session**, plus **Your character**: pick a colour, hat, hat colour, eyes and smash level (🪶 Light, 🏸 Medium or 💥 Heavy smasher). The character and name are saved on that phone, so joining next week takes one tap.
2. **The host** chooses a name, date, the time the first hour starts and a rough game length. Then, for each hour, they tap the numbers of the courts booked (1–18), for example 19:00–20:00 on courts 3 and 7, then 20:00–21:00 on courts 3, 7 and 12. **Save as preset** keeps these settings on the host's phone for next time. They then get a code and a **Share link** button.
3. **Players** open the link or enter the code and join with their character. At the court they tap **Check in**. The host can check anyone in or out, and can add people who don't have a phone.
4. The host taps **Start play**, and the first games are called straight away.
   **The host's screen** has four tabs: **Play** (your own game if you're playing, Start play, then every court with its Game finished button and Up next), **Players** (check-ins, adding people), **Log** (results and awards so far) and **Settings** (booked courts, Mix up groups, End session). Hosts can play too: tick "I'm playing too" when creating the session, or tap **Join as …** on the Play tab.
5. **During play:**
   - Each player's **My game** tab shows just their next court, partner and opponents. The Courts, Players, Log (and Host) tabs hold the rest.
   - When a game ends, one player taps **Game finished** and picks **We won**, **They won** or **Just finished**. Nobody needs to tap anything when a game starts, so not everyone needs their phone on court.
   - A result is **confirmed** once someone from the other team taps **That's right**. **That's wrong** marks it disputed, and the host can set the winner from Log → Finished games. Wins and losses show on each player's card and in the player list; disputed results don't count.
   - **Skip a game** moves a player four places lower in the queue (behind the next four people to join it), with no need to come back and tap anything. Tap again to skip up to 3 games. While playing, **Sit out a game after this** does the same once the game ends. The host can do it for anyone from the Players tab. For a longer break, check out.
   - Courts change on the hour to match the booking. A game still going when its court's booking ends can finish, but nobody new is called there. After the last booked hour, no new games are called. The host can **+ Add another hour** or change courts at any time.
   - **Not finished? Put it back** undoes a mistaken "Game finished", as long as the next game on that court hasn't started.
   - The **Live log** at the bottom shows who joined, checked in or rested, and each court starting and ending.
6. **When the host ends the session**, everyone sees the **Awards**: 🏆 Most wins, 🤝 Best pair, 🎯 Sharpest shooter (best win rate, 3+ games), 🔥 On fire (3+ wins in a row), 🫁 Iron lungs (most games), 🦋 Social butterfly (most different partners) and 🐢 Marathon match (longest game). An award shared by more than three people is left out, except Most wins. **Copy results for the group chat** gives a text version. During play, the Log tab shows "Awards so far".
7. **Your record:** each phone keeps the player's own wins and losses from every session, shown on the first page and under Your character. It is stored on that phone and in that browser only.
8. **Rejoining on a new phone or browser:** someone who joins with a name already in the session is asked **"Is that you?"**. Saying yes takes over the old entry, with the same games, character and check-in. This relies on trust: anyone could claim a name. Note that the iPhone home-screen app and Safari count as different browsers.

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
