# Prize Pocket

A crane game in two versions: one for the browser, one for the Game Boy Color. Win 30 prizes, fill the shelf, and sell duplicates on a moving market to pay for more plays.

## Play

- **Browser:** open `web/index.html`. Arrow keys move, X is A, Z is B, Enter is Start. Touch and gamepads work too.
- **Game Boy Color:** open `prize-pocket.gbc` in an emulator such as mGBA, SameBoy or BGB. Color only, 128 KB, MBC3 with clock, 8 KB battery save.

Press A to drop the claw, then A again just before it touches for a tighter grip. In the arcade, Start opens the options.

## Build

The browser version has no build step. The ROM needs [GBDK-2020 4.3.0](https://github.com/gbdk-2020/gbdk-2020/releases) and Node:

    ./build.sh /path/to/gbdk

`conv.js` runs the browser version in `web/` and turns its art, screens, palettes, tables and music into C data in `gen/`. Change a sprite in `web/art.js`, rebuild, and the ROM follows.

## Source

The browser game is the original: art, screens, tables and music live there. `src/` is a hand port of the game logic to C, so **a rule changed in `web/game.js` needs the same change in `src/`**. Each file starts with an overview; `web/game.js` and `src/core.h` are good places to begin.

JavaScript is formatted with [Prettier](https://prettier.io) and C with `clang-format`, using the settings in the repository root.

| Path | What it holds |
| --- | --- |
| `web/art.js` | Sprites, font and prize data |
| `web/engine.js` | Browser display and sound engine |
| `web/game.js`, `web/main.js` | Browser game screens, input and timing |
| `conv.js` | Converts the browser art, screens and music into C data |
| `src/core.h` | How the ROM is organised, and what its parts share |
| `src/core.c` | ROM display timing, palettes, maps, sprites, main loop |
| `src/sound.c` | Four-channel music and effects |
| `src/crane.c`, `src/shelf.c`, `src/market.c`, `src/menu.c` | ROM game screens |
| `src/data.c` | Market movement and battery saves |
