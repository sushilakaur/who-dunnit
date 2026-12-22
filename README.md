# Who Dunnit

Your online Mafia game which requires no god.
Mafia with no moderator. The server deals the roles, runs the night, counts the votes and calls the winner.

## Run it
You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to install.

    node server.js

It prints two addresses. Open the first on this computer. Friends on the same Wi-Fi open the second on their phones.

To play with people elsewhere, put it on a host that runs Node: start command `node server.js`, port from `PORT`. Run one copy only, because games live in memory and end if the server restarts.

## Where things are
- `public/game/engine.js`: every rule. `view()` decides what each player may see.
- `public/game/bots.js`: computer players.
- `server.js`: rooms, joining, live updates.
- `public/app.js`, `art.js`, `style.css`: the screens. Change the game's name with `NAME` in `app.js`, plus the title in `index.html`.
- Practice mode (no server): add `data-practice` to the `<html>` tag.

`npm test` runs the rules, privacy and server tests.
