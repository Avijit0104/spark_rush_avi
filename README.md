# Spark Rush

**Play it: https://spark-rush.avibose000.workers.dev**

Hold to fly, flick to dodge, race through glowing checkpoints to the finish line. Every checkpoint takes you to another world. Pick a small, medium or large track, and Easy, Medium or Hard: Medium and Hard send obstacles in quick bursts, and Hard adds fighter kites and bobbing lanterns. Solo against three bots, or in rooms of 2 to 8 friends and bots.

- **Play on this PC:** double-click `play.bat`, then open http://localhost:5178
- **Phones on the same Wi-Fi:** run `play.bat --lan` and open the address it prints.
- **Hosting:** Cloudflare Workers, set up in `wrangler.jsonc`. No build step. Every push to `main` updates the live game.
- **Tests:** `node test/room.test.mjs` and `node test/worker.test.mjs`. For pretend friends in a running room: `node test/friends.mjs CODE 3`
- **Force a quality level:** use the Graphics button on the title screen, or add `?q=high`, `medium`, `low` or `lowest` to the address. Auto times the device while loading and lowers the level if it runs slowly.

Friend's Night: opens rooms with `/?room=CODE#name=Someone`, and reads player counts and open rooms from `/live`.

| File | What it holds |
|---|---|
| `public/src/sim.js` | Game rules, shared by the browser and the server, including the three modes and their bursts |
| `server/room.js` | One room: players, bots, the track size and mode, the race and finish order |
| `server/worker.js` | Runs rooms on Cloudflare |
| `server/dev.mjs` | Runs the same rooms on this PC |
| `public/src/net.js` | Connection and shared clock |
| `public/src/main.js` | Controls, camera, lobby, screens |
| `public/src/map.js` | The see-through mini map in the top left corner |
| `public/src/worlds.js`, `actors.js`, `post.js` | Worlds, cranes, picture effects |
| `public/src/audio.js` | Music and effects, generated live |
