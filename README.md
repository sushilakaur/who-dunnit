# Who Dunnit

Your online Mafia game which requires no god. The server deals the roles, runs the night, counts the votes and calls the winner.

## Run it
You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to install.

    node server.js

It prints two addresses. Open the first on this computer. Friends on the same Wi-Fi open the second on their phones.

## Put it online with Render
[Set it up on Render](https://render.com/deploy?repo=https://github.com/sushilakaur/who-dunnit). `render.yaml` holds the settings and picks the free plan.

- The free plan goes to sleep after 15 minutes with no visitors, and takes about a minute to wake. Open pages check in every 4 minutes, so it stays awake during a game.
- Games live in memory. They end if the server restarts, which includes each new upload to `main`.
- Run one copy only.

## Where things are
- `public/game/engine.js`: every rule. `view()` decides what each player may see.
- `public/game/bots.js`: computer players.
- `server.js`: rooms, joining, live updates.
- `public/app.js`, `art.js`, `style.css`: the screens. Change the game's name with `NAME` in `app.js`, plus the title in `index.html`.
- Practice mode (no server): add `data-practice` to the `<html>` tag.

`npm test` runs the rules, privacy and server tests.
