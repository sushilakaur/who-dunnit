# Who Dunnit

Your online Mafia game which requires no god, for 4 to 25 players. The game deals the roles, runs the night, counts the votes and calls the winner.

## Play on GitHub Pages
The `docs` folder is the whole site. In the repo's Settings, under Pages, choose **Deploy from a branch**, then `main` and `/docs`.

Pages can't run a server, so the person who starts a game runs it in their browser and friends connect to it.

- The host keeps the page open. If they leave, the game ends. A refresh or a sleeping phone only pauses it.
- Secret roles are kept in the host's browser. The game never shows them, but a host who digs through developer tools could find them.
- Players find each other through the free public [PeerJS](https://peerjs.com) service. A few strict work or school networks may block the connection.

## Run it with a server instead
`server.js` runs the same game with no host and keeps the roles on the server. You need [Node.js](https://nodejs.org) 20 or newer.

    node server.js

It prints an address for this computer and one for phones on the same Wi-Fi.

To put it online, [set it up on Render](https://render.com/deploy?repo=https://github.com/sushilakaur/who-dunnit). `render.yaml` picks the free plan. It sleeps after 15 minutes with no visitors and takes about a minute to wake; open pages check in every 4 minutes, so it stays awake during a game. Games end if the server restarts. Run one copy only.

## Where things are
- `docs/game/engine.js`: every rule. `view()` decides what each player may see.
- `docs/game/bots.js`: computer players.
- `docs/peer.js`: games run by the host's browser.
- `server.js`: rooms, joining, live updates.
- `docs/app.js`, `art.js`, `style.css`: the screens. Change the game's name with `NAME` in `app.js`, plus the title in `index.html`.
- `data-net` on the `<html>` tag picks how players connect: `peer`, `server` or `practice` (alone). `server.js` sets it by itself.

`npm test` runs the rules, privacy and server tests.
