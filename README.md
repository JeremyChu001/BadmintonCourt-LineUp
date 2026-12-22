# Badminton Line-Up

A badminton doubles rota that people install on their phone's home screen. It sets out who plays on which court and against whom, and shares games out evenly. Everyone ends up within one game of each other, and nobody sits out two rounds in a row when that can be avoided.

- **Players** open the link, pick their name and see their next round, court, partner and opponents. They can install it as an app.
- **Organisers** sign in to set up blocks (courts and players per hour), mark rounds finished, mark people away and swap players. Every change saves automatically and appears on everyone's phone straight away.

## Setup (about 15 minutes, one time)

### 1. Turn on GitHub Pages
Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**. After a minute the app is at https://jeremychu001.github.io/BadmintonCourt-LineUp/.

Until step 2 is done the app runs in **demo mode**: it works fully, but changes stay on the device you made them on.

### 2. Create the Firebase project (free "Spark" plan)
1. Go to <https://console.firebase.google.com>, **Add project**, name it `badminton-lineup`. You can turn Google Analytics off.
2. **Build → Firestore Database → Create database**. Pick a location near you (for example `europe-west2`, London) and start in **production mode**.
3. **Build → Authentication → Get started → Email/Password → Enable → Save**.
4. **Authentication → Users → Add user**: your email and a password. Do this **before** step 5, so nobody else can register your email address.
5. **Firestore Database → Rules**: paste the contents of `firestore.rules`, replace `organiser@example.com` with your email in lower case, then **Publish**. To add more organisers, list them like this: `['you@example.com', 'friend@example.com']`, and create a user for each in step 4.
6. **Project settings (gear icon) → General → Your apps → Web (`</>`)**, register an app called `badminton-lineup`. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `firebase-config.js` and commit. These values are not secret. The Firestore rules control who can change the rota.
7. **Authentication → Settings → Authorised domains → Add domain**: `jeremychu001.github.io`.

Open the app, tap **Organiser sign in** at the bottom, sign in and tap **Set up a session**.

## Using it
- **Session setup**: one block per change in courts or players. For example, block 1 is 60 minutes on 2 courts with 12 players, and block 2 is 60 minutes on 3 courts with 8 players.
- **Mark finished** on the round that is up next as each game ends.
- **Who is away**: tap someone who has left or is on a break. The remaining rounds are rebuilt without them.
- **Swap**: tap two names in an upcoming round. Every later round is rebuilt to keep games fair, so swap from the earliest round to the latest.
- **Share link** or **Copy as text** sends the schedule to your group chat.

## Installing on a phone
- **iPhone (Safari)**: Share button → **Add to Home Screen**.
- **Android (Chrome)**: tap **Install app** in the banner, or ⋮ menu → **Install app**.

## Limits
- Doubles only. Players who don't make up a full four sit out, and courts beyond the number of full fours stay empty.
- Times are estimates. "Up next" follows the rounds the organiser marks finished, not the clock.
- One current session at a time. **Start a new session** in setup clears it for the next week.

## Development
No build step. Serve the folder with any static server (`npm start`) and run the scheduler tests with `npm test` (Node 18 or later).

| File | Purpose |
| --- | --- |
| `scheduler.js` | Fair rotation and pairing (pure functions, tested) |
| `pieces.js` | Player pieces: colour, hat and glasses |
| `app.js` | Screens and organiser controls |
| `store.js` | Firestore (live) or local storage (demo) |
| `sw.js` | Offline support |
